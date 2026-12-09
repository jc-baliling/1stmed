import Link from "next/link";
import { Suspense } from "react";
import { complianceField } from "@/features/compliance/schema";
import { RegisterTools } from "@/features/compliance/register-tools";
import { getInventoryContext } from "@/features/inventory/queries";
import { requirePermission } from "@/lib/auth/access";
import { branchDateWithOffset } from "@/lib/time-zone";
import { Button } from "@/components/ui/button";

const types = [
  "opening_balance",
  "receipt",
  "dispense",
  "dispense_reversal",
  "adjustment",
  "writeoff",
  "transfer_in",
  "transfer_out",
];
const columns = [
  "Seq",
  "Date",
  "Movement",
  "Product",
  "Batch",
  "Quantity",
  "Balance",
  "Patient",
  "Prescriber",
  "Rx",
  "Pharmacist",
];
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

type Props = {
  searchParams: Promise<{
    branch?: string;
    product?: string;
    batch?: string;
    from?: string;
    to?: string;
    type?: string;
  }>;
};

async function Register({ searchParams }: Props) {
  const [access, filters] = await Promise.all([
    requirePermission("controlled.register.read"),
    searchParams,
  ]);
  const { branch, branches, supabase, error } = await getInventoryContext(access, filters.branch);
  if (!branch || error) return <p role="alert">Could not load the branch.</p>;
  const [products, integrity] = await Promise.all([
    supabase
      .from("products")
      .select("id, brand_name, sku")
      .eq("rx_class", "controlled")
      .order("brand_name"),
    supabase.rpc("check_controlled_integrity").eq("branch_id", branch.id),
  ]);
  const query = supabase
    .from("v_controlled_register")
    .select(
      "id, seq, created_at, entry_type, brand_name, batch_no, quantity, balance_after, patient_name, prescriber_name_snapshot, rx_no, pharmacist_name_snapshot",
    )
    .eq("branch_id", branch.id)
    .order("created_at", { ascending: false })
    .order("id")
    .limit(100);
  if (products.data?.some((product) => product.id === filters.product))
    query.eq("product_id", filters.product!);
  if (filters.batch?.trim()) query.eq("batch_no", filters.batch.trim());
  if (filters.type && types.includes(filters.type)) query.eq("entry_type", filters.type);
  if (filters.from && datePattern.test(filters.from))
    query.gte("created_at", `${filters.from}T00:00:00+08:00`);
  if (filters.to && datePattern.test(filters.to))
    query.lte("created_at", `${filters.to}T23:59:59.999999+08:00`);
  const entries = await query;
  return (
    <>
      <p className="text-sm">{branch.name}</p>
      <form className="flex flex-wrap items-end gap-3 print:hidden">
        <label className="grid gap-1 text-sm">
          Branch
          <select className={complianceField} name="branch" defaultValue={branch.id}>
            {branches.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Product
          <select className={complianceField} name="product" defaultValue={filters.product}>
            <option value="">All products</option>
            {products.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.brand_name} · {item.sku}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Movement
          <select className={complianceField} name="type" defaultValue={filters.type}>
            <option value="">All movements</option>
            {types.map((type) => (
              <option key={type} value={type}>
                {type.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Batch
          <input className={complianceField} name="batch" defaultValue={filters.batch} />
        </label>
        <label className="grid gap-1 text-sm">
          From
          <input className={complianceField} name="from" type="date" defaultValue={filters.from} />
        </label>
        <label className="grid gap-1 text-sm">
          To
          <input className={complianceField} name="to" type="date" defaultValue={filters.to} />
        </label>
        <Button type="submit" variant="outline">
          Apply filters
        </Button>
      </form>
      <RegisterTools filters={{ ...filters, branch: branch.id }} />
      <div className="hidden print:block">
        <p>
          Printed by {access.fullName} · {filters.from || "Earliest entry"} to{" "}
          {filters.to || "Latest entry"}
        </p>
        <p className="mt-3">Pharmacist-in-charge signature __________________________</p>
      </div>
      {integrity.error ? (
        <p role="alert">Could not check register balances.</p>
      ) : integrity.data.length ? (
        <ul className="space-y-1 rounded-xl border bg-card p-4 text-sm text-destructive">
          {integrity.data.map(
            (item: { product_id: string; register_balance: number; stock_qty: number }) => (
              <li key={item.product_id}>
                {products.data?.find((product) => product.id === item.product_id)?.brand_name ??
                  item.product_id}{" "}
                · Register {item.register_balance} · Stock {item.stock_qty}
              </li>
            ),
          )}
        </ul>
      ) : (
        <p role="status" className="rounded-xl border bg-card p-4 text-sm">
          Register balances match stock on hand.
        </p>
      )}
      {entries.error ? (
        <p role="alert">Could not load register entries.</p>
      ) : entries.data.length ? (
        <div className="overflow-x-auto rounded-xl border bg-card print:overflow-visible">
          <table className="w-full text-start text-sm print:text-xs">
            <caption className="p-2 text-start text-muted-foreground">
              Latest 100 matching entries
            </caption>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col" className="p-2 text-start">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.data.map((entry) => (
                <tr key={entry.id} className="border-t">
                  {[
                    entry.seq,
                    branchDateWithOffset(new Date(entry.created_at), branch.timezone, 0),
                    entry.entry_type.replaceAll("_", " "),
                    entry.brand_name,
                    entry.batch_no,
                    entry.quantity,
                    entry.balance_after,
                    entry.patient_name,
                    entry.prescriber_name_snapshot,
                    entry.rx_no,
                    entry.pharmacist_name_snapshot,
                  ].map((value, index) => (
                    <td key={columns[index]} className="p-2">
                      {value ?? "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No matching register entries.</p>
      )}
    </>
  );
}

export default function ControlledRegisterPage(props: Props) {
  return (
    <section className="space-y-4">
      <Link href="/prescriptions" className="text-sm text-primary hover:underline print:hidden">
        Back to prescriptions
      </Link>
      <h1 className="font-heading text-3xl font-semibold">Controlled drug register</h1>
      <Suspense fallback={<p role="status">Loading register…</p>}>
        <Register {...props} />
      </Suspense>
    </section>
  );
}
