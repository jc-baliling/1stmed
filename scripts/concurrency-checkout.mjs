import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

try {
  process.loadEnvFile(".env.local");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

function required(key) {
  const value = process.env[key];
  if (!value) throw new Error(`Set ${key} for the development checkout test.`);
  return value;
}

const url = required("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/u, "");
assert.equal(
  url,
  required("POS_TEST_DEV_URL").replace(/\/$/u, ""),
  "Supabase URL must match the explicitly selected development project",
);
assert.equal(new URL(url).protocol, "https:");
const key =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? required("NEXT_PUBLIC_SUPABASE_ANON_KEY");

function unwrap(response, message) {
  if (response.error) throw new Error(`${message}: ${response.error.message}`);
  return response.data;
}

async function cashier(suffix, registerName) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const login = unwrap(
    await client.auth.signInWithPassword({
      email: required(`POS_TEST_CASHIER_${suffix}_EMAIL`),
      password: required(`POS_TEST_CASHIER_${suffix}_PASSWORD`),
    }),
    "Could not sign in as a test cashier",
  );
  const { user } = login;
  const assignment = unwrap(
    await client
      .from("user_roles")
      .select("branch_id")
      .eq("user_id", user.id)
      .eq("role", "cashier")
      .single(),
    "Cashier fixture role missing",
  );
  const branch = unwrap(
    await client.from("branches").select("id,code").eq("id", assignment.branch_id).single(),
    "Cashier branch missing",
  );
  assert.equal(
    branch.code,
    "POS-LOAD",
    "Cashiers must be assigned to the dedicated POS load-test branch",
  );
  const register = unwrap(
    await client
      .from("registers")
      .select("id")
      .eq("branch_id", branch.id)
      .eq("name", registerName)
      .single(),
    "Test register missing",
  );
  return { client, user, branch, register, shift: null, cash: 0 };
}

function checkout(actor, product, attempt) {
  return actor.client.rpc("checkout_sale", {
    p_register_id: actor.register.id,
    p_branch_id: actor.branch.id,
    p_idempotency_key: attempt,
    p_payload: {
      items: [{ product_id: product.id, qty: 1 }],
      payments: [
        { method: "cash", amount: product.selling_price, tendered: product.selling_price },
      ],
    },
  });
}

const actors = await Promise.all([
  cashier("A", "Load Register 1"),
  cashier("B", "Load Register 2"),
]);
const [first] = actors;
assert.notEqual(actors[0].user.id, actors[1].user.id, "Use two separate test cashier accounts");
const products = unwrap(
  await first.client
    .from("products")
    .select("id, sku, selling_price")
    .in("sku", ["POS-LOAD-00001", "POS-LOAD-00002"]),
  "Load-test products missing",
);
const lastUnit = products.find((product) => product.sku === "POS-LOAD-00001");
const repeat = products.find((product) => product.sku === "POS-LOAD-00002");
assert.ok(lastUnit && repeat, "Apply the Phase 3 dev seed first");
const stock = unwrap(
  await first.client
    .rpc("stock_on_hand", { p_since: null })
    .in("product_id", [lastUnit.id, repeat.id]),
  "Could not query fixture stock",
);
assert.equal(
  stock.find((row) => row.product_id === lastUnit.id)?.on_hand,
  1,
  "Last-unit fixture must have exactly one unit",
);
assert.ok(
  (stock.find((row) => row.product_id === repeat.id)?.on_hand ?? 0) >= 1,
  "Replay fixture needs stock",
);

try {
  for (const actor of actors) {
    actor.shift = unwrap(
      await actor.client.rpc("open_shift", {
        p_register_id: actor.register.id,
        p_branch_id: actor.branch.id,
        p_opening_cash: 0,
      }),
      "Could not open load-test shift",
    );
  }
  const begin = performance.now();
  const outcomes = await Promise.all(
    actors.map((actor) => checkout(actor, lastUnit, crypto.randomUUID())),
  );
  const winner = outcomes.findIndex((response) => !response.error && response.data?.sale_id);
  if (winner !== -1) actors[winner].cash += lastUnit.selling_price;
  assert.equal(outcomes.filter((response) => !response.error && response.data?.sale_id).length, 1);
  assert.equal(outcomes.find((response) => response.error)?.error?.message, "insufficient_stock");
  console.log(
    `Last-unit checkout: one sale, one rejection in ${Math.round(performance.now() - begin)} ms.`,
  );

  const attempt = crypto.randomUUID();
  const replays = await Promise.all(
    Array.from({ length: 5 }, () => checkout(first, repeat, attempt)),
  );
  const completed = replays.find((response) => !response.error && response.data?.sale_id);
  if (completed) first.cash += repeat.selling_price;
  const sales = replays.map((response) => unwrap(response, "Same-key checkout failed"));
  assert.equal(new Set(sales.map((sale) => sale.sale_id)).size, 1);
  assert.equal(sales.filter((sale) => sale.replayed === false).length, 1);
  const stored = unwrap(
    await first.client.from("sales").select("id").eq("idempotency_key", attempt),
    "Could not verify the saved sale",
  );
  assert.equal(stored.length, 1);
  assert.deepEqual(
    unwrap(await first.client.rpc("check_stock_integrity"), "Stock integrity check failed"),
    [],
  );
  console.log("Five identical keys returned the same sale. The stock ledger reconciles.");
} finally {
  for (const actor of actors) {
    if (!actor.shift) continue;
    const { error } = await actor.client.rpc("close_shift", {
      p_shift_id: actor.shift,
      p_counted_cash: actor.cash,
      p_denominations: {},
      p_notes: "Development concurrency test",
    });
    if (error) {
      console.error("A development test shift could not be closed.");
      process.exitCode = 1;
    }
  }
}
