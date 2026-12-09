# Phase 3: POS Core (shifts, terminal, checkout, receipts, voids and refunds)

> Companion to `PHARMACY_POS_PLAN.md` (Sections 7, 9, 10, 11, 14) and `PHASE_2_CATALOG_INVENTORY.md`. Phases 0 to 2 are done. Do **only** Phase 3. **Supabase is used through the website (the hosted dashboard), not a local installation.** Section 0.1 below replaces the CLI workflow from Phase 2 Section 3: Codex writes SQL files, and the human applies them in the dashboard's SQL Editor. Do not run any `supabase` CLI command and do not start Docker.

## 0. Read this first

1. Read every existing migration and the Phase 2 code before writing anything. Reuse `jwt_role()`, `jwt_branch()`, `get_setting()`, `next_document_no()`, the audit and `updated_at` triggers, `apply_stock_movement()`, `check_stock_integrity()`, `lib/permissions.ts`, `lib/db-errors.ts`, `lib/money.ts`, `PermissionGate`, `DataTable`, `Kbd`, `Money`. If a name here differs from the repo, the repo wins; list differences in your report.
2. Follow `AGENTS.md`. Most important here: **no TypeScript decides a final price, tax or stock outcome.** The cart in the browser is a preview; `checkout_sale` recomputes everything. Sales, payments, shifts, refunds and stock are written **only** by RPC functions.
3. Money rule: prices are `numeric(12,2)` in the database; TypeScript math uses integer centavos through `lib/money.ts`. Both sides must produce **identical** results for the golden cases in Section 7.
4. No new npm dependencies. Everything needed (Zustand, Dexie, MiniSearch, TanStack, shadcn, sonner) is already approved.

### 0.1 Working with the Supabase website (read before any database task)

Codex cannot open the Supabase dashboard. Codex writes SQL files into the repo; the human runs them in the **SQL Editor** of the **development project** and reports back. Work in this loop for every migration:

| Step | Who   | What                                                                                                                                                                           |
| ---- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | Codex | Writes `supabase/migrations/<timestamp>_<name>.sql` and the matching `supabase/tests/<name>.test.sql`, then **stops and waits**                                                |
| 2    | Human | Dashboard, SQL Editor, New query: paste the migration, Run, paste the result or error back to Codex                                                                            |
| 3    | Codex | Fixes errors by writing a **new** file (never edit a file that was already applied); once the human confirms success, adds a row to `supabase/APPLIED.md` (file, date, result) |
| 4    | Human | Pastes the test file into a new query and runs it; pastes the visible result back                                                                                              |
| 5    | Human | Regenerates types (see below) and commits                                                                                                                                      |
| 6    | Codex | Continues only after the test shows `PASS`                                                                                                                                     |

**Rules for migration files**

- Start with `begin;` and end with `commit;` so a failure leaves nothing half-applied.
- Make them safe to re-run: `create or replace function`, `create table if not exists`, `drop trigger if exists` before `create trigger`, `insert ... on conflict do nothing`.
- No statements that cannot run inside a transaction (for example `create index concurrently`).
- One concern per file and small enough to paste (under about 600 lines); split larger work into `_part1`, `_part2`.
- Never create or change tables, policies or functions by clicking in the dashboard's table editor. Everything goes through SQL files so the repo stays the source of truth.
- `supabase/APPLIED.md` records what has been applied to which project. If the Supabase CLI is adopted later, these files can be marked as applied with `supabase migration repair`; that is not needed now.
- Production gets the same files, in the same order, after Phase 3 is accepted on the dev project.

**Rules for test files (SQL Editor shows only the last result)**

The SQL Editor displays only the final statement's result, and classic pgTAP files print one result per assertion. So each test file must be **one script that shows one result and leaves no data behind**:

- Use a single `do $$ ... $$` block with plpgsql `assert` statements.
- Create all fixtures (branch, users, profiles, products, batches, stock) inside the block. If inserting into `auth.users` is impractical, reuse the existing dev test users and make only writes that the rollback removes.
- Impersonate a user with `perform set_config('request.jwt.claims', json_build_object('sub', <uuid>, 'role', 'authenticated', 'app_role', '<role>', 'branch_id', <uuid>)::text, true); set local role authenticated;` and return to the admin role with `reset role;`.
- Finish with `raise exception 'PASS: % checks', v_checks;`. That message is the visible result, and the exception rolls back every fixture. A failed `assert` shows its own message instead.
- Give every assertion a clear message and increment a counter after each one.

```sql
do $$
declare v_checks int := 0; v_branch uuid; v_cashier uuid;
begin
  -- fixtures (rolled back automatically)
  -- ...
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_cashier, 'role', 'authenticated',
                      'app_role', 'cashier', 'branch_id', v_branch)::text, true);
  set local role authenticated;
  assert (select count(*) from public.sales) = 0, 'cashier sees no foreign sales';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks', v_checks;
end $$;
```

If the human prefers pgTAP (enable it under Database, Extensions), it is allowed only if the file still produces one visible result and rolls back.

**Types:** the human regenerates `src/types/database.types.ts` after every applied migration. Look for **Generate types** in the dashboard's Database section and paste the output into the file. If that is hard to find, run `npx supabase gen types typescript --project-id <project-ref> > src/types/database.types.ts`; this needs only `supabase login` with an access token, not Docker or a local database. Codex must not run it; Codex asks the human.

**Concurrency and end-to-end scripts** (Section 8.3 and 8.4) are not run in the SQL Editor. They run on the human's computer with the dev project's URL and anon key from `.env.local` and the test users' credentials, over HTTPS. They must never be pointed at production.

## 1. Scope

**In scope**

- Registers, shifts (open and close, blind cash count, Z-report), cash movements (pay in, pay out, drop).
- Pricing and tax engine (`_price_cart`, `preview_cart`), VAT, Senior/PWD discount, manual discounts with role caps and manager approval.
- `checkout_sale` (FEFO allocation, idempotent, atomic), payments (cash, card, GCash, Maya, bank transfer, split).
- `void_sale`, `refund_sale`, manager PIN verification with lockout.
- Held carts.
- POS terminal at `/pos` (search, scanner, hotkeys, cart, payment dialog, success screen, recent sales drawer).
- Receipts (`/receipts/[saleId]` print view, ESC/POS over Web Serial, browser print fallback, cash drawer pulse).
- Back-office `/sales` history, shift reports, registers settings, receipt and POS settings.

**Out of scope (do not build, do not stub beyond what is written here)**

Prescription verification and controlled-drug register (Phase 4), customers, loyalty, coupons, promotions, refill reminders (Phase 5), Realtime and dashboards (Phase 6), offline queue and PWA (Phase 7), card or e-wallet gateways (payments are recorded manually with a reference number), HMO and credit payment methods, price override at the terminal, customer-facing display.

## 2. Prerequisites (verify, then stop and report if any fails)

- [ ] `git tag phase-2-done` exists and every Phase 2 test script shows `PASS` when run in the dev project's SQL Editor.
- [ ] `check_stock_integrity()` returns no rows on the dev project.
- [ ] Dev project has the Phase 2 seed data (about 200 products with stock, some expired and near-expiry batches).
- [ ] Test users exist in the dev branch: cashier, pharmacist, manager (with a PIN set, see 6.A.5), owner.
- [ ] Settings table accepts the new keys in Section 4.1.

## 3. Decisions locked for Phase 3

1. **Prices are VAT-inclusive** (retail shelf price). `products.selling_price` is the price per **base unit**. A sale line may use another unit: unit price is `product_units.price` if set, otherwise `selling_price * conversion_factor`. Stock always moves in base units (`qty * conversion_factor`).
2. **Rounding:** round each line to 2 decimals (half up). Sale totals are the sum of rounded lines, so receipts always reconcile.
3. **Prescription and controlled items are blocked** at checkout in this phase. `checkout_sale` raises `rx_not_enabled` for any product where `rx_class <> 'otc'` or `requires_pharmacist` is true. Mark the check with `-- TODO(phase4): replace with prescription verification`. In the terminal, show these items with their badge, allow search, but refuse to add them to the cart with a clear message.
4. **Customers do not exist yet.** `sales.customer_id` is a nullable `uuid` **without** a foreign key (Phase 5 adds the FK). The terminal has no customer picker; hide the F4 hint.
5. **Idempotency:** the client creates one UUID per sale attempt (when the Pay dialog opens) and sends it with every retry. `sales.idempotency_key` is unique. A replay returns the original sale and writes nothing.
6. **One open shift per cashier and one per register** (partial unique indexes). Selling requires an open shift owned by the caller on a register of the caller's branch.
7. **Void and refund always need manager or owner approval.** If the caller is not a manager or owner, they pass `approver_id` and `approver_pin`; the function verifies the PIN inside the same call. PINs are never stored or logged.
8. **Receipts are not claimed as BIR-compliant.** The receipt layout is configurable (header lines, footer, legal text, TIN from the branch). A note in the README says the format must be reviewed by an accountant before launch.
9. **Senior/PWD rules are configuration, not code.** Rate, VAT exemption and eligibility live in settings and in `products.senior_pwd_eligible`. Verify current legal rules with an accountant before going live.
10. **Owners have a null `branch_id` claim.** Owners can open shifts and sell only on a register of a branch they pick explicitly; pass `p_branch_id` and verify it exists. Everyone else's `p_branch_id` is ignored in favor of `jwt_branch()`.
11. **Lock order** (prevents deadlocks): in `checkout_sale`, process items sorted by `product_id`; for each product lock candidate stock rows `order by expiry_date, batch_id for update`; take the receipt-number counter lock **last**.
12. Employee-visible errors use stable codes (see 5.4) mapped in `lib/db-errors.ts`.

### 3.1 New settings (migration inserts global defaults, `branch_id` null)

| key                        | default                                                 | meaning                                                                        |
| -------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `vat_rate`                 | `12`                                                    | VAT percent                                                                    |
| `prices_include_vat`       | `true`                                                  | Must stay true in Phase 3                                                      |
| `senior_pwd`               | `{"enabled":true,"rate":20,"vat_exempt":true}`          | Senior and PWD discount rules                                                  |
| `manual_discount_caps`     | `{"cashier":5,"pharmacist":5,"manager":20,"owner":100}` | Max manual discount percent per line by role                                   |
| `pin_lockout`              | `{"attempts":5,"minutes":10}`                           | PIN failure lockout                                                            |
| `blind_cash_count`         | `true`                                                  | Cashier does not see expected cash before counting                             |
| `receipt_header_lines`     | `[]`                                                    | Extra header lines                                                             |
| `receipt_footer`           | `"Thank you!"`                                          | Footer text                                                                    |
| `receipt_legal_text`       | `""`                                                    | Legal or accreditation text printed on the receipt                             |
| `void_requires_open_shift` | `true`                                                  | A sale can be voided only while its shift is open; later reversals use refunds |
| `refund_window_days`       | `7`                                                     | Refund allowed within this many days                                           |

## 4. Permissions (extend `lib/permissions.ts` and SQL checks together)

| Permission                      | cashier          | pharmacist       | inventory_clerk | manager | owner |
| ------------------------------- | ---------------- | ---------------- | --------------- | ------- | ----- |
| `pos.sell`                      | yes              | yes              | no              | yes     | yes   |
| `pos.hold`                      | yes              | yes              | no              | yes     | yes   |
| `shift.open` / `shift.close`    | yes (own)        | yes (own)        | no              | yes     | yes   |
| `cash.move` (pay in, out, drop) | yes              | yes              | no              | yes     | yes   |
| `discount.manual` (within cap)  | yes              | yes              | no              | yes     | yes   |
| `sale.read`                     | own sales        | branch           | no              | branch  | all   |
| `sale.void` / `sale.refund`     | via approver PIN | via approver PIN | no              | yes     | yes   |
| `register.manage`               | no               | no               | no              | yes     | yes   |
| `settings.pos`                  | no               | no               | no              | yes     | yes   |

Nav: add **POS** (`pos.sell`, opens `/pos`), **Sales** (`sale.read`), and under Settings: **Registers**, **POS and receipts**.

## 5. Database specification

One concern per migration, pushed and tested in order. UUID primary keys, `created_at`, `updated_at` triggers, audit triggers on every table below except `held_carts`.

### 5.A Registers, shifts, cash

1. `*_registers_shifts.sql`
   - `registers` (id, branch_id, name, is_active, config jsonb default `{"print_mode":"browser","paper_width":80,"auto_print":true,"open_drawer_on_cash":false}`; unique (branch_id, name)).
   - `shifts` (id, branch_id, register_id, cashier_id, status check in (`open`,`closed`), opened_at, opening_cash numeric(12,2), closed_at, expected_cash, counted_cash, variance, denominations jsonb, notes). Partial unique indexes: `(cashier_id) where status = 'open'` and `(register_id) where status = 'open'`.
   - `cash_movements` (id, shift_id, branch_id, type check in (`pay_in`,`pay_out`,`drop`), amount numeric(12,2) > 0, reason text not null, created_by, created_at).
2. RLS: registers: SELECT own branch (owner all), write manager and owner. shifts and cash_movements: SELECT cashier own rows, pharmacist and manager the branch, owner all; **no direct writes**.
3. RPCs (`SECURITY DEFINER`, `search_path = ''`, role and branch checks first):
   - `open_shift(p_register_id uuid, p_opening_cash numeric, p_branch_id uuid default null) returns uuid`
   - `record_cash_movement(p_shift_id uuid, p_type text, p_amount numeric, p_reason text) returns uuid` (shift must be open and owned by the caller)
   - `get_shift_report(p_shift_id uuid) returns jsonb` (Z-report, see below)
   - `close_shift(p_shift_id uuid, p_counted_cash numeric, p_denominations jsonb, p_notes text) returns jsonb` (computes `expected_cash`, stores variance, sets `closed`, returns the Z-report)

`expected_cash = opening_cash + cash applied on completed sales − cash refunds + pay_in − pay_out − drops`, counting only rows from this shift. The Z-report JSON contains: shift info, number of sales, gross (`subtotal`), `vat_exemption_amount`, `discount_total`, `grand_total`, VAT breakdown (`vatable_sales`, `vat_exempt_sales`, `zero_rated_sales`, `vat_amount`), totals by payment method, voids (count and amount), refunds (count and amount), cash movements, `expected_cash`, `counted_cash`, `variance`. When `blind_cash_count` is true, the **UI** hides expected cash until the count is submitted (the RPC may return it only after close).

### 5.B Sales tables

`*_sales_tables.sql`

- Add `senior_pwd_eligible boolean not null default true` to `products`, **and** `grant update (senior_pwd_eligible) on public.products to authenticated;` (Phase 2 limits column updates). Add the field to the product form.
- `sales` (id uuid default `gen_random_uuid()`, branch_id, register_id, shift_id, cashier_id, customer_id uuid null **no FK**, receipt_no text, status check in (`completed`,`voided`,`refunded`,`partially_refunded`), subtotal, vat_exemption_amount, discount_total, vatable_sales, vat_exempt_sales, zero_rated_sales, vat_amount, grand_total, amount_paid, change_due, idempotency_key uuid not null unique, source text default `'online'`, notes, voided_at, voided_by, void_reason, approved_by, completed_at default now()). Unique `(branch_id, receipt_no)`. Index `(branch_id, completed_at desc)`, `(shift_id)`, `(cashier_id, completed_at desc)`.
- `sale_items` (id, sale_id, branch_id, product_id, batch_id, unit_id nullable, unit_name text, conversion_factor integer, qty integer (in the sold unit), base_qty integer, unit_price numeric, line_gross numeric, vat_exemption_amount numeric, discount_amount numeric, vat_amount numeric, line_total numeric, vat_type text, cost_snapshot numeric (batch cost per base unit), product_name_snapshot text).
- `payments` (id, sale_id, branch_id, shift_id, method check in (`cash`,`card`,`gcash`,`maya`,`bank_transfer`), amount numeric (applied to the sale), tendered numeric (cash given, cash only), reference_no, created_at).
- `sale_discounts` (id, sale_id, sale_item_id nullable, type check in (`senior`,`pwd`,`manual`), rate numeric, amount numeric, id_no text, approved_by uuid).
- `refunds` (id, sale_id, branch_id, shift_id, refund_no text, reason, method, amount, approved_by, created_by, created_at) and `refund_items` (id, refund_id, sale_item_id, qty integer, base_qty integer, amount numeric, restocked boolean).
- `held_carts` (id, branch_id, cashier_id, register_id, label text, payload jsonb, created_at).
- `pin_attempts` (id, user_id, success boolean, created_at) and column `profiles.pin_hash` (exists from Phase 1; reuse).
- RLS: `sales`, `sale_items`, `payments`, `sale_discounts`, `refunds`, `refund_items`: SELECT by role scope (cashier own `cashier_id = auth.uid()`, pharmacist and manager branch, owner all); **no direct writes**. `held_carts`: SELECT and DELETE for any `pos.hold` user in the branch; INSERT only with `cashier_id = auth.uid()` and the caller's branch; UPDATE by the creator. `pin_attempts`: no direct access.

### 5.C Pricing engine

`*_pricing.sql`: one internal function used by both preview and checkout.

`public._price_cart(p_branch uuid, p_role text, p_payload jsonb) returns jsonb` (`SECURITY DEFINER`, not callable by `authenticated` directly; revoke execute).

Payload (shared by `preview_cart` and `checkout_sale`):

```jsonc
{
  "items": [
    {
      "product_id": "uuid",
      "unit_id": "uuid | null",
      "qty": 2,
      "batch_id": "uuid | null", // optional manual batch override
      "manual_discount": { "type": "percent|amount", "value": 5 },
    }, // optional
  ],
  "discounts": [{ "type": "senior|pwd", "id_no": "string", "item_indexes": [0, 1] }], // item_indexes optional = all eligible
  "approver": { "user_id": "uuid", "pin": "string" }, // only when a cap is exceeded
  "payments": [{ "method": "cash", "amount": 500.0, "tendered": 500.0, "reference_no": null }],
}
```

Per line the function:

1. Loads the product and unit, validates `qty > 0`, active, not deleted, `rx_class = 'otc'` and `requires_pharmacist = false` (else `rx_not_enabled`).
2. `unit_price` (see decision 1), `line_gross = round(unit_price * qty, 2)`.
3. Applies a manual discount first (percent or amount) to the VAT-inclusive gross; checks it against the role cap (`manual_discount_caps`); if above the cap requires a valid `approver` whose own cap allows it, else raises `discount_cap_exceeded`.
4. Applies Senior/PWD if requested, the setting is enabled, the product has `senior_pwd_eligible`, and `id_no` is non-empty: with `vat_exempt` true, `net = gross_after_manual / (1 + vat_rate/100)`, `vat_exemption_amount = gross_after_manual − net` (only if the product is `vatable`; zero for `exempt`/`zero`), `discount = round(net * rate/100, 2)`, `line_total = net − discount`, VAT is 0 and the line counts as VAT-exempt sales (`vat_exempt_sales += net`).
5. Otherwise by `vat_type` with VAT-inclusive prices: `vatable`: `vat = round(line_total * rate / (100 + rate), 2)`, `vatable_sales += line_total − vat`; `exempt`: no VAT, `vat_exempt_sales += line_total`; `zero`: `zero_rated_sales += line_total`.
6. Sale level: `subtotal = Σ line_gross`, `discount_total = Σ (manual + senior/pwd discount amounts)`, `vat_exemption_amount = Σ`, `grand_total = subtotal − vat_exemption_amount − discount_total`. Assert `grand_total = Σ line_total`; if not, raise `pricing_mismatch` (this must never happen; the golden tests guard it).

Returns `{ lines: [...], totals: {...}, warnings: [...] }`.

`public.preview_cart(p_payload jsonb) returns jsonb`: authenticated, role check, calls `_price_cart`, adds availability warnings (`low_stock`, `insufficient_stock`, `near_expiry` per `near_expiry_days`) **without locking or writing**. The terminal calls this when the Pay dialog opens and shows any difference from the local preview.

### 5.D `checkout_sale`

`public.checkout_sale(p_payload jsonb, p_idempotency_key uuid, p_register_id uuid, p_branch_id uuid default null) returns jsonb` (`SECURITY DEFINER`).

Steps, in one transaction:

1. Auth, role must have `pos.sell`. Resolve branch (decision 10).
2. If a sale with `p_idempotency_key` exists, return `{ sale_id, receipt_no, totals, replayed: true }` immediately. Handle the race: wrap the final insert in `exception when unique_violation` and return the existing sale.
3. Require an open shift owned by the caller on `p_register_id` in this branch (`shift_required`).
4. Price with `_price_cart` (this also enforces Rx blocking and discount caps).
5. For each item (sorted by `product_id`), compute `base_qty = qty * conversion_factor`. Allocate **FEFO**:

```sql
select b.id, b.expiry_date, b.cost_price, sl.quantity
  from public.batches b
  join public.stock_levels sl on sl.batch_id = b.id and sl.branch_id = b.branch_id
 where b.branch_id = v_branch and b.product_id = v_product
   and sl.quantity > 0 and b.expiry_date >= current_date
 order by b.expiry_date, b.id
 for update of sl;
```

Walk the rows taking `least(remaining, quantity)` until `remaining = 0`; if stock runs out raise `insufficient_stock` naming the product. A manual `batch_id` override must belong to the branch and product, be unexpired and have enough quantity (`batch_expired`, `insufficient_stock`). One request line can produce several `sale_items` rows (one per batch); split `line_total`, VAT and discount proportionally by `base_qty`, with the last row taking the rounding remainder so the sum matches exactly. 6. Validate payments: methods allowed, amounts `> 0`. `Σ amount` (applied) must equal `grand_total`. Only `cash` may have `tendered > amount`; `change_due = tendered − amount` for cash. Non-cash payments require a `reference_no` for `card`, `gcash`, `maya`, `bank_transfer`. Errors: `payment_mismatch`, `reference_required`. 7. Get the receipt number last: `next_document_no(v_branch, 'RCPT', 'R')` (the counter update is part of this transaction, so a rollback leaves no gap). 8. Insert `sales`, `sale_items`, `payments`, `sale_discounts`; insert one `stock_movements` row per allocated batch (`type = 'sale'`, negative `quantity` = `base_qty`, `reference_type = 'sale'`, `reference_id = sale_id`); the existing trigger updates `stock_levels`. 9. Return `{ sale_id, receipt_no, totals, change_due, warnings, replayed: false }`.

### 5.E Void, refund, PIN

- `verify_manager_pin(p_user_id uuid, p_pin text) returns boolean`: the user must be an active manager or owner in the caller's branch (owner: any). Compare with `extensions.crypt(p_pin, pin_hash)` (on Supabase, pgcrypto lives in the `extensions` schema, so qualify it). Record every attempt in `pin_attempts`. If `pin_lockout.attempts` failures occurred within `pin_lockout.minutes`, raise `pin_locked` without checking the PIN. Not callable by `anon`.
- `set_my_pin(p_old_pin text, p_new_pin text)`: 4 to 8 digits, stores `extensions.crypt(new, extensions.gen_salt('bf'))`. First-time set (null hash) needs only the new PIN. Add a small "Set PIN" screen in the user menu.
- `list_approvers() returns table(user_id uuid, full_name text, role text)`: active managers and owners of the caller's branch (for the PIN dialog).
- `void_sale(p_sale_id uuid, p_reason text, p_approver_id uuid default null, p_approver_pin text default null) returns jsonb`: manager/owner directly, others with a verified approver; reason required; sale must be `completed`, not already refunded, and (if `void_requires_open_shift`) its shift must still be open; for each `sale_items` row insert a `return` movement for `base_qty` into the **original batch** (`reference_type = 'void'`); set `status = 'voided'`, `voided_at`, `voided_by`, `void_reason`, `approved_by`. Voiding twice raises `already_voided`. Cash payments of a voided sale are excluded from `expected_cash` (the report query must filter on `status`).
- `refund_sale(p_sale_id uuid, p_items jsonb, p_reason text, p_method text, p_approver_id uuid default null, p_approver_pin text default null) returns jsonb`: `p_items = [{ "sale_item_id": "...", "qty": 1 }]`; sale `completed` or `partially_refunded` and within `refund_window_days`; refund quantity cannot exceed sold minus already refunded (`refund_exceeds_sold`); refund amount = proportional `line_total` (last unit takes the remainder); restock **only** if the product is `otc`, not `is_cold_chain`, and the original batch is unexpired (insert a `return` movement into the original batch, `restocked = true`); otherwise `restocked = false` and no stock movement. Refund number from `next_document_no(branch, 'RFND', 'RF')`. A cash refund is subtracted in `expected_cash`; the refund is recorded in the **current open shift** of the caller (`shift_required` if none). Update the sale status.

### 5.F Terminal support RPCs

- `catalog_snapshot(p_since timestamptz default null) returns jsonb`: for the caller's branch, active products with: id, sku, barcode, all `product_barcodes`, brand and generic names, strength, form, category name, `selling_price`, `base_unit`, units (id, name, factor, price), `vat_type`, `rx_class`, `requires_pharmacist`, `senior_pwd_eligible`, `reorder_level`, `on_hand` (sum of unexpired stock), `nearest_expiry`, `updated_at`, `deleted` flag. With `p_since`, return only rows changed since then (products, barcodes, units; stock changes handled by a separate cheap call).
- `stock_on_hand(p_since timestamptz default null) returns table(product_id uuid, on_hand integer, nearest_expiry date)`: current numbers for the branch, polled by the terminal.
- `get_receipt(p_sale_id uuid) returns jsonb`: everything needed to print (branch name, address, phone, TIN, license, register, cashier name, receipt no, date, lines with names and units, discounts, VAT breakdown, payments, change, footer and legal text from settings).

## 6. Application code

```text
src/features/pos/
  components/  Terminal, ProductSearch, SearchResults, Cart, CartLine, TotalsPanel,
               PaymentDialog, DiscountDialog, ManagerPinDialog, HeldCartsDialog,
               RecentSalesDrawer, SaleSuccess, ShiftBar, CashMovementDialog
  store.ts              Zustand cart (persisted with Dexie)
  pricing.ts            TypeScript mirror of _price_cart (centavos)
  actions.ts            checkoutSale, previewCart, holdCart, resumeCart, voidSale, refundSale, recordCashMovement
  schema.ts             Zod for every payload above
  hooks/                useScanner, useHotkeys, useCatalog, useStockPoll
  offline/db.ts         Dexie database (catalog, stock, cart); outbox comes in Phase 7
src/features/shifts/    open/close screens, Z-report view
src/features/sales/     list, detail, reprint, void and refund dialogs
src/lib/print/          escpos.ts, receipt-text.ts, browser-print.ts
src/app/(pos)/pos/      layout.tsx, page.tsx, shift/open/page.tsx, shift/close/page.tsx
src/app/(app)/sales/    page.tsx, [id]/page.tsx
src/app/(app)/settings/registers, settings/pos
src/app/receipts/[saleId]/page.tsx
```

### 6.1 Route guard `(pos)/layout.tsx`

Server component: require a session and `pos.sell`. If the caller has no open shift, redirect to `/pos/shift/open` (except on that route). Pass the open shift and register to a client provider. Owners first choose a branch.

### 6.2 Open and close shift screens

- Open: pick register (list of active registers in the branch that have no open shift), enter opening cash, confirm. Show a keyboard-friendly numeric pad on tablets.
- Close: denomination counter (PHP: 1000, 500, 200, 100, 50, 20 notes; 20, 10, 5, 1 and 0.25 coins; configurable list in code), total auto-sums, optional notes, **Submit count** → `close_shift`. Then show the Z-report with expected, counted and variance (variance colored `error` if not zero) and a print button. If held carts remain for this cashier, warn and offer to discard.
- Cash movement dialog (pay in, pay out, drop) with required reason, reachable from the shift bar.

### 6.3 Terminal layout (see Plan Section 9)

Top bar (branch, register, cashier, shift timer, held count badge, online indicator, theme toggle), left search and favorites, right cart and totals, bottom hotkey bar. Landscape 1024px first. Primary **Pay** button is large, `brand` color, disabled when the cart is empty.

**Hotkeys** (via `useHotkeys`, ignored while typing in a dialog input unless noted):

| Key                     | Action                                         |
| ----------------------- | ---------------------------------------------- |
| F2                      | Focus search/scan field                        |
| F6                      | Discount dialog (manual, Senior, PWD)          |
| F7                      | Held carts list                                |
| F8                      | Hold current cart                              |
| F9                      | Pay                                            |
| Esc                     | Close dialog, then clear search                |
| `5*` then scan or Enter | Quantity multiplier for the next item          |
| Up / Down               | Select cart line                               |
| `+` / `-`               | Change selected line quantity                  |
| Delete                  | Remove selected line (confirm if quantity > 1) |
| F10                     | Recent sales drawer                            |

### 6.4 Scanner and search

- `useScanner`: a document-level key listener that treats a burst of at least 6 characters with under 30 ms between keys, ending in Enter, as a scan. It sends the code to `addByBarcode()` regardless of focus (except inside password and PIN inputs), then restores focus to the search field. Test with simulated typing.
- Catalog: on terminal load call `catalog_snapshot`, store in Dexie (`catalog` table), build a MiniSearch index in memory (fields: brand, generic, strength, sku, barcodes; boost brand). Search target under 50 ms for 5,000 products; debounce 80 ms. Exact barcode and SKU hits come first. If the local catalog is empty (first load) show a skeleton and fall back to the `search_products` RPC.
- Delta refresh: every 5 minutes call `catalog_snapshot(p_since)`; poll `stock_on_hand` every 30 seconds and on window focus; refresh the affected products right after a successful sale. (Realtime replaces polling in Phase 6.)
- Search results show brand, generic, strength, form, unit prices, on hand, nearest expiry, badges (Rx blue-light, controlled orange, low stock warning, out of stock error, near expiry warning). Out-of-stock items can be viewed but not added.

### 6.5 Cart store and local math

- Store lines (`lineId`, `productId`, `unitId`, `qty`, `manualDiscount`, snapshot of name/price/vat_type/flags), discounts (`senior`/`pwd` with `idNo`), notes, `heldCartId`, `saleAttemptKey` (UUID created when the Pay dialog opens; reused on retry; cleared after success).
- Persist to Dexie so a refresh never loses the cart.
- `pricing.ts` implements `_price_cart` exactly (Section 5.C) with integer centavos. Same item added twice merges into one line.
- When Pay opens, call `previewCart`; if server totals differ from local totals show a banner with both numbers and use the server's.

### 6.6 Payment dialog

Total, remaining, and a list of payments. Quick buttons: **Exact**, nearest bills (50, 100, 200, 500, 1000 above total), custom amount. Methods: cash, card, GCash, Maya, bank transfer (reference number required, validated non-empty). Split payments allowed; change shown large. **Complete sale** calls `checkoutSale` once (disable the button while pending, and retry with the same key on network errors). On success: clear cart, show success screen with receipt number, change due, **Print** (auto if configured), **New sale** focused. Map errors with `lib/db-errors.ts` (`insufficient_stock`, `batch_expired`, `shift_required`, `payment_mismatch`, `reference_required`, `discount_cap_exceeded`, `rx_not_enabled`, `pin_locked`, `forbidden`).

### 6.7 Discounts and approvals

- Discount dialog: per-line manual percent or amount, **Senior** and **PWD** toggles (require ID number, apply to eligible lines). Over-cap entries open `ManagerPinDialog` (choose approver from `list_approvers`, enter PIN) and send `approver` with the checkout payload.
- Display each discount and the VAT exemption as separate lines in the totals panel.

### 6.8 Held carts, recent sales, void and refund

- Hold (F8): label (optional), save payload to `held_carts`, clear the cart. Resume (F7): list for the branch (own first), loads into the cart, deletes the held row. Show age; warn on carts older than 24 hours.
- Recent sales drawer (F10): last 20 sales of the current shift: receipt no, time, total, status; actions **Reprint**, **Void** (if shift open), **Refund**. Void and refund dialogs collect reason and, for non-managers, the approver PIN.

### 6.9 Receipts and printing

- `/receipts/[saleId]`: server page using `get_receipt`; styled for 80 mm (and 58 mm via `?w=58`) with `@page { size: 80mm auto; margin: 0 }`, monospace numbers, VAT breakdown, discounts, payments, change, footer, legal text. `?print=1` calls `window.print()` on load.
- `lib/print/escpos.ts`: builds ESC/POS bytes (init, align, bold, lines wrapped at 48 columns for 80 mm or 32 for 58 mm, cut, optional drawer pulse `ESC p 0 25 250`). Sends them with the **Web Serial API** using a port the user granted once (store the choice in Dexie; reuse `navigator.serial.getPorts()`). If Web Serial is unavailable or denied, fall back to opening `/receipts/[id]?print=1` in a hidden iframe.
- Print behavior comes from `registers.config` (`print_mode`: `escpos_serial | browser | none`, `paper_width`, `auto_print`, `open_drawer_on_cash`). The registers settings page edits it and has a **Test print** button.
- Voided receipts print a clear VOID marker; refunds print a refund slip from `get_receipt`-style data.

### 6.10 Back office

- `/sales`: DataTable (receipt no, date, register, cashier, status, total, payment methods), filters (date range, cashier, status, receipt number search), detail page with lines, payments, discounts, refunds, audit history, **Reprint**, **Void**, **Refund** (permission gated), CSV export.
- `/shifts` (under Sales or Reports): list of shifts with variance, open the Z-report again, reprint.
- `/settings/registers`: CRUD registers and print config. `/settings/pos`: edit the settings in 3.1 with validation (caps 0 to 100, PIN lockout ranges).

## 7. Golden pricing cases (must pass in the SQL test script **and** Vitest with identical numbers)

`vat_rate = 12`, prices VAT-inclusive. `net` means amount excluding VAT.

| #   | Cart                                                                            | subtotal | vat_exemption_amount | discount_total | vatable_sales | vat_exempt_sales | vat_amount | grand_total |
| --- | ------------------------------------------------------------------------------- | -------- | -------------------- | -------------- | ------------- | ---------------- | ---------- | ----------- |
| 1   | 1 × vatable at 112.00                                                           | 112.00   | 0.00                 | 0.00           | 100.00        | 0.00             | 12.00      | 112.00      |
| 2   | 2 × VAT-exempt at 50.00                                                         | 100.00   | 0.00                 | 0.00           | 0.00          | 100.00           | 0.00       | 100.00      |
| 3   | Case 1 + Case 2 items                                                           | 212.00   | 0.00                 | 0.00           | 100.00        | 100.00           | 12.00      | 212.00      |
| 4   | Senior, 1 × vatable 112.00 (eligible)                                           | 112.00   | 12.00                | 20.00          | 0.00          | 100.00           | 0.00       | 80.00       |
| 5   | Senior, 1 × VAT-exempt 50.00 (eligible)                                         | 50.00    | 0.00                 | 10.00          | 0.00          | 50.00            | 0.00       | 40.00       |
| 6   | 10% manual discount, 1 × vatable 112.00                                         | 112.00   | 0.00                 | 11.20          | 90.00         | 0.00             | 10.80      | 100.80      |
| 7   | 3 × vatable 33.33 (rounding)                                                    | 99.99    | 0.00                 | 0.00           | 89.28         | 0.00             | 10.71      | 99.99       |
| 8   | 1 box (factor 10, unit price 95.00) of a vatable item whose base price is 10.00 | 95.00    | 0.00                 | 0.00           | 84.82         | 0.00             | 10.18      | 95.00       |
| 9   | Senior with a non-eligible product (`senior_pwd_eligible = false`) 112.00       | 112.00   | 0.00                 | 0.00           | 100.00        | 0.00             | 12.00      | 112.00      |

If Codex computes different numbers for any case, **stop and report** instead of changing the table; the table is the specification. Also test that case 8 consumes 10 base units of stock, and that a Senior line on a product with `vat_type = 'zero'` yields no VAT exemption.

## 8. Tests

### 8.1 Database tests (`supabase/tests/*.test.sql`, run in the SQL Editor, one visible result, auto-rollback; format in Section 0.1)

- `pricing.test.sql`: all golden cases through `preview_cart`; `grand_total = Σ line_total` always.
- `checkout_sale.test.sql`: happy path (stock reduced, movements `sale`, receipt number `R-000001` style, payments saved); split payment; cash change; exact payment; non-cash without reference rejected; payment sum mismatch rejected; FEFO order (earlier expiry first); sale spanning two batches creates two `sale_items` and two movements and the line sums match exactly; expired batch skipped; only-expired stock gives `insufficient_stock`; manual batch override rules; `rx_not_enabled`; no open shift; shift of another cashier; wrong branch; **idempotent replay** returns the same sale and creates no new rows or movements; receipt numbers sequential and gapless after a rolled-back attempt.
- `discount_approval.test.sql`: cashier within cap passes; above cap without approver fails; with a valid manager PIN passes; wrong PIN fails and is recorded; lockout after 5 failures; lockout expires.
- `void_refund.test.sql`: void restores exact quantities to original batches once; double void rejected; void after shift closed rejected; partial refund amounts and rounding; restock rules (cold chain, expired batch, non-otc); refund above sold quantity rejected; refund outside window rejected; refund recorded in the caller's open shift; cashier without approver rejected.
- `shifts.test.sql`: open shift constraints (one per cashier and per register); cash movements; `expected_cash` math with sales, cash refunds, pay in, pay out, drops, voids excluded; variance; closed shift cannot sell.
- `pos_rls.test.sql`: cashier sees only own sales and shifts; pharmacist and manager see the branch; branch isolation; no direct INSERT/UPDATE/DELETE on sales tables for any role; `held_carts` rules; `_price_cart` not executable by `authenticated`.
- Run `check_stock_integrity()` at the end of the checkout and void tests; it must return no rows.

### 8.2 Vitest

`pricing.ts` golden cases (same numbers as 7), centavo rounding helpers, `useScanner` burst detection with fake timers, cart store (merge, multiplier, quantity change, persistence), Zod schemas, ESC/POS byte output snapshots for a sample receipt (80 mm and 58 mm), `db-errors` mapping.

### 8.3 Concurrency scripts (dev project only, never production)

- `scripts/concurrency-checkout.ts`: two signed-in cashiers on two registers sell the last unit of the same batch with `Promise.all`; exactly one succeeds, the other gets `insufficient_stock`; `check_stock_integrity()` is clean afterwards.
- Same script, second scenario: fire the **same idempotency key** 5 times in parallel; exactly one sale exists and all calls return it.
- Add `npm run test:concurrency`.

### 8.4 Playwright (dev project)

Cashier signs in → opens shift → scans a barcode with simulated fast typing → adds a second item with `3*` → opens F6, applies Senior with an ID number → pays split cash and GCash with reference → success screen → receipt page renders → New sale. Then: hold and resume a cart; refund with a manager PIN; Rx item cannot be added; close shift with a counted amount and see the Z-report; a cashier cannot open `/settings/registers`. Measure and assert that adding to cart takes under 50 ms (performance marks) and that a 5,000-product catalog search averages under 50 ms.

## 9. Task list and Codex prompts

Commit after every task. For every migration follow the loop in Section 0.1: Codex writes the SQL file and stops; the human applies it in the SQL Editor of the dev project and reports the result; the human runs the matching test script; the human regenerates types; Codex continues only after the test shows `PASS`.

**Part A: database (tests first)**

- [ ] A1 Registers, shifts, cash movements, settings defaults, RPCs, `shifts.test.sql`.
- [ ] A2 Sales tables, `senior_pwd_eligible`, RLS, `pos_rls.test.sql`.
- [ ] A3 `_price_cart`, `preview_cart`, `pricing.test.sql` (golden cases).
- [ ] A4 `checkout_sale`, `checkout_sale.test.sql`.
- [ ] A5 PIN functions, `void_sale`, `refund_sale`, `discount_approval.test.sql`, `void_refund.test.sql`.
- [ ] A6 `catalog_snapshot`, `stock_on_hand`, `get_receipt`, held carts.

Prompt for A1 to A3:

```text
Read AGENTS.md, PHARMACY_POS_PLAN.md, PHASE_2_CATALOG_INVENTORY.md and PHASE_3_POS_CORE.md.
Do Tasks A1, A2 and A3 only. First read all existing migrations and reuse jwt_role(),
jwt_branch(), get_setting(), next_document_no(), audit and updated_at triggers.
Write the SQL test scripts (Section 0.1 format) BEFORE the migrations. The golden pricing table in Section 7 is the
specification: if your results differ, stop and report. Supabase is used through the website:
follow Section 0.1. Write SQL files only, do not run any supabase CLI command or Docker,
and stop after each migration and test file so I can run them in the SQL Editor and paste
the results back. Stop when all tests show PASS.
```

Prompt for A4 to A6:

```text
Do Tasks A4, A5 and A6 from PHASE_3_POS_CORE.md. Follow Section 0.1 (SQL files only, stop after
each one for me to run it in the SQL Editor). Follow the lock order in decision 11,
the FEFO query in 5.D, and the error codes listed. Rx and controlled products must raise
rx_not_enabled with a TODO(phase4) comment. After the checkout and void tests run
check_stock_integrity(); it must return no rows. Stop when all tests show PASS and report.
```

**Part B: application**

- [ ] B1 Registers and POS settings pages, Set PIN screen, `permissions.ts` and nav updates, product form field for `senior_pwd_eligible`.
- [ ] B2 `(pos)` guard, open and close shift screens, Z-report view, cash movements.
- [ ] B3 Terminal shell, Dexie catalog, MiniSearch, `useScanner`, `useHotkeys`, cart store, `pricing.ts` with its Vitest golden tests.
- [ ] B4 Payment dialog, discount and PIN dialogs, `checkoutSale` action, success screen.
- [ ] B5 Held carts, recent sales drawer, void and refund dialogs.
- [ ] B6 Receipt page, ESC/POS printing, browser print fallback, test print.
- [ ] B7 `/sales` history and detail, shifts list, CSV export.

Prompt for B2 and B3:

```text
Do Tasks B2 and B3 from PHASE_3_POS_CORE.md (Sections 6.1 to 6.5). Build pricing.ts first and
make the Section 7 golden cases pass in Vitest before building the UI. Use existing shadcn
components, Kbd, Money and PermissionGate. No new dependencies. Terminal must work in light
and dark mode at 1024px landscape. Stop when done and report.
```

Prompt for B4 to B7:

```text
Do Tasks B4, B5, B6 and B7 from PHASE_3_POS_CORE.md. checkoutSale must reuse one idempotency
key per attempt and never double submit. Map every database error code in lib/db-errors.ts.
Do not implement customers, prescriptions, or offline queueing. Stop when done and report.
```

**Part C: finish**

- [ ] C1 Larger seed (about 5,000 products) in `supabase/seed/dev_seed_large.sql` for load checks (dev project only).
- [ ] C2 `scripts/concurrency-checkout.ts` and `npm run test:concurrency`.
- [ ] C3 Playwright flows (Section 8.4).
- [ ] C4 README updates: printer setup (Web Serial, test print), PIN setup, shift procedure, accountant-review note for receipts and Senior/PWD, the Supabase website workflow (SQL Editor, `APPLIED.md`, types). Tag `phase-3-done`.

## 10. Acceptance criteria (all must be true)

1. A complete sale (scan, add, pay cash, receipt) takes under 45 seconds by keyboard and scanner only when timed by a person on the dev data.
2. All nine golden cases return identical numbers in the SQL test script and Vitest.
3. Two terminals selling the last unit: exactly one succeeds. Five parallel calls with one idempotency key create exactly one sale.
4. `check_stock_integrity()` is empty after the full test suite, after void and refund flows, and after the concurrency scripts.
5. A void or full refund returns stock to the original batches exactly once; refunds respect restock rules.
6. Prescription and controlled products cannot be sold (clear message in the UI and `rx_not_enabled` from the database).
7. Manual discounts above a role cap and all voids and refunds by non-managers require a valid manager PIN; five wrong PINs lock further attempts for the configured time.
8. Closing a shift produces a Z-report whose expected cash equals the manually computed value in the test; blind count hides expected cash until submission.
9. The receipt prints through ESC/POS (Web Serial) or browser print on the chosen printer, with correct VAT breakdown, discounts, payments and change; reprint and void markers work.
10. A cashier cannot read other cashiers' sales, cannot write to any sales table directly, and cannot reach `/settings/registers`; branch A users never see branch B data.
11. Add to cart under 50 ms and local search under 50 ms on 5,000 products; the `checkout_sale` call completes in under 500 ms on the dev project (record the measured numbers in the README).
12. `typecheck`, `lint`, Vitest, Playwright and `next build` pass, and every SQL test script shows `PASS` in the SQL Editor; every screen works in light and dark mode at 1024px and 1440px.

## 11. Pitfalls (read before coding)

- Do not compute final totals in the browser; always send the payload and display the server's totals.
- Take stock locks in a fixed order and the receipt counter lock last, or concurrent sales will deadlock or serialize badly.
- A replayed idempotency key must not create stock movements or consume a receipt number.
- Do not trust `tendered` for non-cash methods; only cash can produce change.
- `SECURITY DEFINER` functions need `set search_path = ''`, schema-qualified names, explicit role and branch checks, and `revoke execute ... from public, anon` before granting to `authenticated`.
- Views and functions that read sales tables must respect RLS (`security_invoker` or explicit checks).
- Web Serial needs a user gesture the first time and only works in Chromium-based browsers over HTTPS; keep the browser print fallback working.
- Scanner bursts must not type into focused inputs or trigger hotkeys; test with the PIN dialog open.
- The JWT only refreshes after sign-in; after changing a user's role or PIN in tests, sign in again.
- Do not store or log PINs, ID numbers beyond the `sale_discounts.id_no` field, or full request payloads in audit logs.
- Never edit a migration that is already applied; add a new file. Seed and concurrency scripts run only on the dev project.
- With `search_path = ''`, extension functions must be schema-qualified (`extensions.crypt`, `extensions.gen_salt`, `extensions.similarity`); an unqualified call fails inside `SECURITY DEFINER` functions.
- The SQL Editor shows only the last result and runs what you paste as written: keep each file self-contained, wrapped in `begin; ... commit;`, and never paste seed or test scripts into the production project.
