# Phase 2: Catalog, Inventory and Purchasing (hosted Supabase)

> Companion to `PHARMACY_POS_PLAN.md` (Sections 7, 8, 12, 20). Phases 0 and 1 are done. Do **only** Phase 2. Do not start Phase 3 (POS terminal, `checkout_sale`, shifts, receipts).

## 0. Read this first

1. Open and read the existing Phase 0 and Phase 1 migrations in `supabase/migrations/` **before writing anything**. Reuse what exists (`jwt_role()`, `jwt_branch()`, the audit trigger function, the `updated_at` trigger function, the `settings` table shape, `PermissionGate`, `DataTable`, `config/nav.ts`, `lib/permissions.ts`). Do not recreate them under new names. If a name in this file differs from the repo, the repo wins; note the difference in your report.
2. Follow every rule in `AGENTS.md`. The most important for this phase: stock and money tables are written **only** through RPC functions; every new table has RLS (default deny) and a pgTAP test; all DDL lives in migrations; no new dependencies except those approved in Section 4.
3. This project uses a **hosted** Supabase project, not a local stack. Section 3 replaces the local commands used elsewhere in the plan.

## 1. Scope

**In scope**

- Part A, catalog: categories, manufacturers, active ingredients, products, barcodes, units, ingredients, relations (substitutes, complementary, upsell), product images, CSV import, `/products` screens.
- Part B, inventory: batches, stock levels, stock movements (append-only ledger), stock adjustments and write-offs, stock counts, stock transfers (simple, immediate), expiry board, low-stock list, `/inventory` screens.
- Part C, purchasing: suppliers, purchase orders, goods receipts (creates batches and stock), supplier invoices (created by receiving), `/purchasing` screens.
- Seed data for development, pgTAP tests, a concurrency test script.

**Out of scope (later phases)**

Selling, carts, `checkout_sale`, `price_line`, shifts, receipts printing, prescriptions, customers, promotions, reports, offline mode, Realtime. Do not add stubs for them beyond what a table in this file requires.

## 2. Prerequisites (verify before starting)

- [ ] `npx supabase login` done and project linked: `npx supabase link --project-ref <ref>`.
- [ ] `supabase/migrations/` contains the Phase 0 and Phase 1 migrations and they are already applied to the linked project (`npx supabase migration list` shows them as applied remotely).
- [ ] Custom Access Token hook is enabled on the project and JWTs contain `app_role` and `branch_id`.
- [ ] At least one user per role exists: cashier, inventory_clerk (create one if missing), manager, owner.
- [ ] A **development project** exists, separate from production (Supabase free plan allows two projects). All seeding and destructive testing happens there. If you only have one project, treat it as dev and do not enter real pharmacy data until Phase 8.
- [ ] `git tag phase-1-done` created.

## 3. Hosted-Supabase workflow (use these commands, not the local ones)

| Task                                        | Command                                                                                                   |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Create a migration file                     | `npx supabase migration new <name>`                                                                       |
| Preview what will be applied                | `npx supabase db push --dry-run`                                                                          |
| Apply migrations to the linked project      | `npx supabase db push`                                                                                    |
| Regenerate types                            | `npx supabase gen types typescript --linked > src/types/database.types.ts` (update the `db:types` script) |
| Run pgTAP tests against the linked project  | `npx supabase test db --linked`                                                                           |
| Pull dashboard-made changes into migrations | `npx supabase db pull` (avoid; never edit schema in the dashboard)                                        |

Rules:

- **Never run `supabase db reset --linked`**, `drop schema`, or `truncate` on the linked project. There is no local database to reset.
- **Every migration must be safe to apply once and never edited afterwards.** If a migration was already pushed and is wrong, add a new migration that fixes it.
- Run `db push --dry-run` first and read the output before every push.
- pgTAP tests must run inside `begin; ... rollback;` so they leave no data behind. Tests create their own users, branches and products inside the transaction.
- Do the concurrency test (Section 13.3) only on the development project.
- Seed data (Section 12) is applied manually to the dev project, never through migrations.

## 4. Decisions locked for Phase 2

- Quantities are **integers in the product's base unit** (for example tablet). `product_units.conversion_factor` is an integer number of base units (box = 100). Anything bought or counted in a larger unit is converted to base units before writing movements.
- `stock_levels` changes **only** through the trigger on `stock_movements`. `stock_movements` is **append-only**: block UPDATE and DELETE with a trigger. Corrections are new reversing movements.
- Catalog and supplier tables (non-money, non-stock) may be written directly from Server Actions under RLS write policies. Everything that creates stock, batches, receipts or changes cost goes through RPC.
- `products.cost_price` is changed **only** by `receive_goods` (weighted average). Enforce with column privileges (see 6.A) and test it.
- Product `selling_price` changes are audit-logged.
- Branch scope: staff users have a `branch_id` in the JWT. Owners have `branch_id = null` and must pass an explicit `p_branch_id` to branch-scoped RPCs; non-owners' `p_branch_id` is ignored and replaced by `jwt_branch()`.
- New dependency approved for this phase: `papaparse` and `@types/papaparse` (CSV import). Nothing else.
- Currency amounts are `numeric(12,2)`; do arithmetic in TypeScript with integer centavos via `lib/money.ts`.

### 4.1 New settings (insert as global defaults, `branch_id` null, in a migration)

| key                           | default value   | meaning                                                               |
| ----------------------------- | --------------- | --------------------------------------------------------------------- |
| `min_shelf_life_days`         | `90`            | Receiving rejects batches expiring sooner than today + this many days |
| `near_expiry_days`            | `90`            | Threshold for the amber "near expiry" flag                            |
| `writeoff_approval_threshold` | `1000`          | Adjustments/write-offs above this cost value need a manager or owner  |
| `expiry_alert_days`           | `[180, 90, 30]` | Used by the expiry board buckets                                      |

Add a SQL helper `public.get_setting(p_key text, p_branch uuid, p_default jsonb) returns jsonb` (branch value first, then global, then default) if Phase 1 did not already create one.

## 5. Permissions (extend `lib/permissions.ts` and the SQL checks together)

| Permission        | cashier | pharmacist | inventory_clerk       | manager | owner |
| ----------------- | ------- | ---------- | --------------------- | ------- | ----- |
| `product.read`    | yes     | yes        | yes                   | yes     | yes   |
| `product.manage`  | no      | no         | no                    | yes     | yes   |
| `stock.read`      | yes     | yes        | yes                   | yes     | yes   |
| `stock.receive`   | no      | no         | yes                   | yes     | yes   |
| `stock.adjust`    | no      | no         | yes (below threshold) | yes     | yes   |
| `stock.count`     | no      | no         | yes                   | yes     | yes   |
| `stock.transfer`  | no      | no         | yes                   | yes     | yes   |
| `po.manage`       | no      | no         | yes                   | yes     | yes   |
| `supplier.manage` | no      | no         | yes                   | yes     | yes   |

Add matching entries to `config/nav.ts`: **Products** (`product.read`), **Inventory** (`stock.read`), **Purchasing** (`po.manage`). Cashiers see Products and Inventory read-only (no create/edit buttons; use `PermissionGate`).

## 6. Database specification

Create **separate migrations** in this order, one concern each, so each can be pushed and tested on its own. Use UUID primary keys, `created_at`, `updated_at` (with the existing trigger), and the audit trigger where noted.

### 6.A Catalog migrations

1. `*_catalog_lookups.sql`: `categories` (id, parent_id, name, slug unique), `manufacturers` (id, name unique), `active_ingredients` (id, name unique).
2. `*_products.sql`: `products` with the columns from Plan Section 7.2, plus:
   - `sku text not null unique`, `barcode text` (primary barcode, optional), `rx_class` check in (`otc`,`rx`,`controlled`), `vat_type` check in (`vatable`,`exempt`,`zero`), `base_unit_id` replaced by `base_unit text not null default 'pc'` (free text such as tablet, ml; keep simple), prices `>= 0`, `reorder_level`/`reorder_qty` integer `>= 0`, `deleted_at`.
   - Enable `pg_trgm`. GIN index: `create index products_search_trgm on public.products using gin ((brand_name || ' ' || generic_name) gin_trgm_ops);` Also index `sku`, `category_id`, `rx_class`.
   - `product_ingredients` (product_id, active_ingredient_id, amount text), `product_barcodes` (id, product_id, barcode **unique**), `product_units` (id, product_id, unit_name, conversion_factor integer > 0, price numeric, unique (product_id, unit_name)), `product_relations` (product_id, related_id, type in `substitute|complementary|upsell`, primary key (product_id, related_id, type), check product_id <> related_id).
   - **Column privileges for cost price:** `revoke update on public.products from authenticated; grant update (<every column except cost_price, id, created_at>) on public.products to authenticated;` Then `receive_goods` (SECURITY DEFINER) is the only writer of `cost_price`. Add a pgTAP test that a manager's direct update of `cost_price` fails.
   - Attach the audit trigger to `products`.
3. `*_catalog_rls.sql`: enable RLS on all catalog tables.
   - SELECT: any authenticated user.
   - INSERT/UPDATE/DELETE: `jwt_role() in ('manager','owner')`.
   - Soft delete only for `products` (set `deleted_at`); no DELETE policy on `products`.
4. `*_catalog_rpcs.sql`:
   - `search_products(q text, lim integer default 30)`: exact match on `product_barcodes.barcode` or `products.barcode` or `sku` first, then trigram `similarity()` / `ILIKE` on brand and generic; excludes `deleted_at is not null` and inactive; returns product columns plus `on_hand` for `jwt_branch()` (sum of `stock_levels`) and `nearest_expiry`. `SECURITY INVOKER`.
   - `import_products(p_rows jsonb, p_mode text)`: see Section 11. `SECURITY DEFINER`, requires manager or owner.
5. Storage: create bucket `product-images` (public read). Policy: insert/update/delete only for manager and owner; path `<product_id>/<filename>`; max 2 MB, jpg/png/webp enforced in the Server Action.

### 6.B Inventory migrations

1. `*_inventory_tables.sql`
   - `batches` (id, product_id, branch_id, batch_no, expiry_date date not null, cost_price numeric(12,2) not null, received_at, supplier_id, unique (branch_id, product_id, batch_no)); indexes on (branch_id, product_id), (expiry_date).
   - `stock_levels` (id, branch_id, product_id, batch_id, quantity integer not null default 0 **check (quantity >= 0)**, updated_at, unique (branch_id, batch_id)); index on (branch_id, product_id).
   - `stock_movements` (id, branch_id, product_id, batch_id, type check in (`purchase`,`sale`,`return`,`adjustment`,`transfer_in`,`transfer_out`,`expiry_writeoff`,`damage`), quantity integer not null check (quantity <> 0), reference_type text, reference_id uuid, user_id uuid, notes text, created_at); indexes on (branch_id, product_id, created_at desc), (batch_id).
   - `document_counters` (branch_id, kind text, last_value bigint, primary key (branch_id, kind)) and `public.next_document_no(p_branch uuid, p_kind text, p_prefix text) returns text` which locks the counter row (`insert ... on conflict do update ... returning`) and formats `PREFIX-000123`. Used for PO and goods receipt numbers now, and receipt numbers in Phase 3.
   - `stock_counts` (id, branch_id, status check in (`draft`,`in_progress`,`review`,`approved`,`cancelled`), created_by, approved_by, notes, created_at), `stock_count_items` (id, stock_count_id, product_id, batch_id, system_qty integer, counted_qty integer, variance integer generated as counted_qty - system_qty stored).
   - `stock_transfers` (id, from_branch_id, to_branch_id, status check in (`completed`,`cancelled`), created_by, notes, created_at), `stock_transfer_items` (id, transfer_id, product_id, batch_id, quantity integer > 0).
2. `*_stock_triggers.sql` (this is the most important migration; write tests first)

```sql
create or replace function public.apply_stock_movement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- NOTE: do NOT use INSERT ... ON CONFLICT DO UPDATE here. Postgres evaluates the CHECK
  -- constraint (quantity >= 0) on the proposed row first, so a negative movement would
  -- fail even when a row exists. Use update-then-insert instead.
  update public.stock_levels
     set quantity = quantity + new.quantity, updated_at = now()
   where branch_id = new.branch_id and batch_id = new.batch_id;

  if not found then
    begin
      insert into public.stock_levels (branch_id, product_id, batch_id, quantity)
      values (new.branch_id, new.product_id, new.batch_id, new.quantity);
    exception when unique_violation then
      update public.stock_levels
         set quantity = quantity + new.quantity, updated_at = now()
       where branch_id = new.branch_id and batch_id = new.batch_id;
    end;
  end if;
  return new;
exception when check_violation then
  raise exception 'insufficient_stock' using errcode = 'P0001';
end $$;

create trigger trg_apply_stock_movement
after insert on public.stock_movements
for each row execute function public.apply_stock_movement();

create or replace function public.block_ledger_changes()
returns trigger language plpgsql as $$
begin raise exception 'ledger_is_append_only'; end $$;

create trigger trg_stock_movements_immutable
before update or delete on public.stock_movements
for each row execute function public.block_ledger_changes();
```

Attach the audit trigger to `batches`, `stock_counts`, `stock_transfers`. 3. `*_inventory_rls.sql`

- `batches`, `stock_levels`, `stock_movements`, `stock_counts`, `stock_count_items`, `stock_transfers`, `stock_transfer_items`: SELECT where `branch_id = jwt_branch() or jwt_role() = 'owner'` (transfers: either branch matches). **No INSERT/UPDATE/DELETE policies** on `batches`, `stock_levels`, `stock_movements` (RPC only).
- `stock_counts` and items: created and edited through RPCs (`create_stock_count`, `save_count_items`, `approve_stock_count`) so they also have no direct write policies.

4. `*_inventory_views.sql` (all `with (security_invoker = true)` so RLS applies)
   - `v_stock_overview`: branch_id, product_id, sku, brand_name, generic_name, strength, dosage_form, category_id, on_hand (sum quantity), nearest_expiry (min expiry among batches with quantity > 0), stock_value_at_cost (sum quantity * batch cost), reorder_level, `is_low` (on_hand <= reorder_level).
   - `v_expiry_board`: branch_id, product, batch_id, batch_no, expiry_date, days_to_expiry, quantity, cost_value, bucket (`expired`, `d30`, `d90`, `d180`, `ok`), only rows with quantity > 0.
   - `v_low_stock`: from `v_stock_overview` where `is_low`, with suggested reorder = greatest(reorder_qty, reorder_level * 2 - on_hand).
5. `*_inventory_rpcs.sql` (all `SECURITY DEFINER`, `set search_path = ''`, first lines check `auth.uid()` and role, lock stock rows with `FOR UPDATE`, raise clear error codes such as `forbidden`, `insufficient_stock`, `batch_expired`, `reason_required`, `approval_required`)
   - `adjust_stock(p_batch_id uuid, p_delta integer, p_type text, p_reason text) returns uuid`
   - `transfer_stock(p_to_branch uuid, p_items jsonb, p_notes text) returns uuid`
   - `create_stock_count(p_branch uuid, p_scope jsonb) returns uuid` (snapshots `system_qty` from `stock_levels`)
   - `save_count_items(p_count_id uuid, p_items jsonb)`
   - `approve_stock_count(p_count_id uuid)` (manager/owner; one `adjustment` movement per non-zero variance; sets status approved; refuses if the system quantity changed since the snapshot unless `p_force` and a reason)
   - `check_stock_integrity() returns table(batch_id uuid, ledger_qty bigint, level_qty integer)` listing any batch where `stock_levels.quantity` differs from the sum of its movements (empty result = healthy)

`adjust_stock` rules (implement exactly):

1. Roles allowed: inventory_clerk, manager, owner. Types allowed: `adjustment`, `damage`, `expiry_writeoff`. `damage` and `expiry_writeoff` must be negative. Delta must not be 0. Reason at least 3 characters.
2. Lock the stock row (`select ... for update`), reject if result would be negative (`insufficient_stock`).
3. Reject a **positive** adjustment on an expired batch (`batch_expired`).
4. If `abs(p_delta) * batch.cost_price` exceeds `writeoff_approval_threshold` and the caller is not manager/owner, raise `approval_required`.
5. Insert one `stock_movements` row (`reference_type = 'adjustment'`, `user_id = auth.uid()`), return its id. The trigger updates `stock_levels`.

### 6.C Purchasing migrations

1. `*_purchasing_tables.sql`
   - `suppliers` (id, name, contact_name, phone, email, address, terms, license_no, is_active, deleted_at).
   - `purchase_orders` (id, branch_id, po_no unique per branch, supplier_id, status check in (`draft`,`sent`,`partial`,`received`,`cancelled`), expected_date, notes, subtotal, created_by, created_at) and `purchase_order_items` (id, po_id, product_id, ordered_qty integer > 0, received_qty integer default 0, unit_cost numeric(12,2)).
   - `goods_receipts` (id, branch_id, receipt_no unique per branch, supplier_id, purchase_order_id nullable, supplier_invoice_no, received_by, notes, total_cost, created_at) and `goods_receipt_items` (id, receipt_id, product_id, batch_id, batch_no, expiry_date, qty integer > 0, unit_cost).
   - `supplier_invoices` (id, branch_id, supplier_id, goods_receipt_id, invoice_no, amount, due_date, status check in (`unpaid`,`partial`,`paid`), created_at) and `supplier_payments` (id, invoice_id, amount, method, reference_no, paid_at, recorded_by). Recording payments is a stretch task (Section 14, Task C5).
2. `*_purchasing_rls.sql`
   - `suppliers`: SELECT any authenticated; write for inventory_clerk, manager, owner.
   - `purchase_orders` and items: SELECT by branch; INSERT/UPDATE by inventory_clerk, manager, owner within their branch while status is `draft` or `sent`; DELETE only `draft`. Status changes to `partial`/`received` happen only inside `receive_goods`.
   - `goods_receipts`, `goods_receipt_items`, `supplier_invoices`: SELECT by branch; **no direct writes** (RPC only). `supplier_payments`: manager and owner insert.
3. `*_purchasing_rpcs.sql`: `receive_goods(p_receipt jsonb) returns uuid` (below), `cancel_purchase_order(p_po_id uuid)`.

`receive_goods` payload and steps:

```jsonc
{
  "branch_id": "uuid (owners only; others ignored)",
  "supplier_id": "uuid",
  "purchase_order_id": "uuid | null",
  "supplier_invoice_no": "string | null",
  "invoice_due_date": "date | null",
  "notes": "string | null",
  "override_shelf_life": false,
  "override_reason": "string | null",
  "items": [
    {
      "product_id": "uuid",
      "batch_no": "string",
      "expiry_date": "YYYY-MM-DD",
      "qty": 100,
      "unit_cost": 2.5,
    },
  ],
}
```

1. Check role (inventory_clerk, manager, owner) and resolve the branch.
2. For every item: `qty > 0`, `unit_cost >= 0`, batch_no non-empty. Reject `expiry_date < current_date + min_shelf_life_days` unless `override_shelf_life` is true **and** the caller is manager/owner **and** a reason is given (record it in the receipt notes and the audit log).
3. Upsert the batch on (branch, product, batch_no). If it already exists and the `expiry_date` differs, raise `batch_expiry_mismatch` (never silently change an expiry).
4. Insert `goods_receipts` (number from `next_document_no(branch,'GR','GR')`) and `goods_receipt_items`.
5. Insert one `purchase` movement per item (`reference_type = 'goods_receipt'`). The trigger raises `stock_levels`.
6. Update `products.cost_price` as the weighted average: `(on_hand_all_batches * old_cost + qty * unit_cost) / (on_hand_all_batches + qty)`, rounded to 2 decimals, where on-hand is summed across the branch before this receipt.
7. If `purchase_order_id` is set: add to `received_qty` on the matching PO lines (reject over-receipt by more than 10% unless manager), then set status `partial` or `received`.
8. If `supplier_invoice_no` is set: insert `supplier_invoices` with amount = receipt total.
9. Return the receipt id. Everything in one transaction.

## 7. Row Level Security summary

| Table group                                                        | SELECT                  | Direct write                                      |
| ------------------------------------------------------------------ | ----------------------- | ------------------------------------------------- |
| categories, manufacturers, active_ingredients, products, product_* | all authenticated       | manager, owner                                    |
| suppliers                                                          | all authenticated       | inventory_clerk, manager, owner                   |
| batches, stock_levels, stock_movements                             | own branch (owner: all) | **none (RPC only)**                               |
| stock_counts, stock_count_items, stock_transfers(+items)           | own branch              | **none (RPC only)**                               |
| purchase_orders(+items)                                            | own branch              | inventory_clerk, manager, owner (draft/sent only) |
| goods_receipts(+items), supplier_invoices                          | own branch              | **none (RPC only)**                               |
| supplier_payments                                                  | own branch              | manager, owner                                    |

## 8. Screens

Use the existing `DataTable`, `StatCard`, `ConfirmDialog`, `Kbd`, `Money`, `PermissionGate`, shadcn dialogs/tabs/sheets, React Hook Form + Zod, `sonner` toasts. All pages: server components for data, client components only for interactive parts. Every list needs server-side pagination, a loading skeleton, an empty state, and works in light and dark mode at 1024px and 1440px.

### 8.A `/products`

- **List:** columns SKU, brand name, generic name, strength, form, category, Rx badge (`rx` = blue-light, `controlled` = orange), selling price, on hand (current branch), status. Search box (uses `search_products`), filters: category, rx_class, active, low stock only. Row click opens the edit page. Actions (manager/owner only): New product, Import CSV, Export CSV.
- **`/products/new` and `/products/[id]/edit`:** tabs
  1. **Details:** sku, brand_name, generic_name, strength, dosage_form, pack_size, base_unit, category (combobox with inline "create new"), manufacturer (same), rx_class, requires_pharmacist, is_cold_chain, vat_type, selling_price, cost_price (read-only, shows "set by receiving"), reorder_level, reorder_qty, image upload, active toggle. Warn (not block) if selling_price < cost_price.
  2. **Barcodes:** list, add (scan-friendly input, Enter to add), remove. Duplicate barcode shows which product owns it.
  3. **Units and prices:** rows of unit_name, conversion_factor, price (for example strip = 10, box = 100).
  4. **Ingredients:** active ingredient combobox plus amount text.
  5. **Related:** three lists (substitutes, complementary, upsell) with product picker.
  6. **Stock:** read-only batches for the current branch with quantity and expiry.
  7. **History:** audit log entries for this product (read-only).
- **`/products/categories` and `/products/manufacturers`:** simple CRUD tables (manager/owner).
- **Soft delete:** "Deactivate" sets `is_active = false`; "Delete" sets `deleted_at` only if the product has no stock movements, otherwise offer deactivate.

### 8.B `/inventory`

Tabs (URL-driven, `?tab=`):

1. **Overview:** `v_stock_overview` table with on hand, nearest expiry, stock value, low-stock badge; `StatCard` row (total SKUs, total stock value, low-stock count, expiring in 90 days).
2. **Batches:** all batches with quantity, expiry (colored by bucket: expired `error`, d30 `error`, d90 `warning`), cost; row action **Adjust** (dialog: type, delta, reason; shows computed value and "needs manager approval" when above threshold).
3. **Expiry board:** `v_expiry_board` grouped by bucket (`expired`, within 30, 90, 180 days). Row actions: write off (calls `adjust_stock` type `expiry_writeoff`), copy supplier return list (CSV export).
4. **Low stock:** `v_low_stock` with suggested reorder quantity and a **Create PO** button that pre-fills a draft PO grouped by last supplier.
5. **Movements:** read-only ledger with filters (product, type, date range, user), CSV export.
6. **Counts:** list of stock counts; create (scope: all, category, or selected products), count entry screen (scan barcode or search, enter counted quantity per batch), review screen showing variances in red/green, **Approve** (manager/owner).
7. **Transfers:** create transfer to another branch (product + batch + qty), history list. (Hide the tab when the organization has one branch.)

### 8.C `/purchasing`

- **Suppliers:** list and form (clerk, manager, owner).
- **Purchase orders:** list with status filter; **New PO** (supplier, expected date, lines with product picker, qty, unit cost; auto-total); detail page with status badge, **Send** (marks `sent`), **Receive** (opens receiving prefilled from the PO), **Cancel**. PO number from `next_document_no`.
- **Receive goods** (`/purchasing/receive`, optional `?po=<id>`): header (supplier, invoice no, due date, notes); a scan/search field that adds a line; each line has batch no, expiry date picker, qty, unit cost; inline validation: expiry shorter than the minimum shelf life shows an error, unless a manager ticks the override and gives a reason; running total; **Confirm receipt** calls `receive_goods`; on success show receipt number and link to the new batches.
- **Receipts:** list and detail of past goods receipts.
- Stretch: **Payables** list of supplier invoices with a record-payment dialog (manager/owner).

## 9. Server code layout

```text
src/features/products/    components/, queries.ts, actions.ts, schema.ts
src/features/inventory/   components/, queries.ts, actions.ts, schema.ts
src/features/purchasing/  components/, queries.ts, actions.ts, schema.ts
src/app/(app)/products | inventory | purchasing   page.tsx, loading.tsx, [id]/...
```

Server Actions follow the pattern in Plan Section 8: Zod parse, `requirePermission(...)`, call table write or RPC, return `{ ok: true, ... } | { ok: false, error }`. Map database error messages (`insufficient_stock`, `batch_expired`, `approval_required`, `reason_required`, `batch_expiry_mismatch`, `forbidden`) to friendly UI text in one shared helper `lib/db-errors.ts`.

## 10. Image upload

Server Action receives a file, checks type (jpg, png, webp) and size (2 MB), uploads to `product-images/<product_id>/<uuid>.<ext>` with the user's Supabase client (policies enforce role), stores the path in `products.image_path`, and the UI builds the public URL. Remove the old object when replaced.

## 11. CSV import specification

- Template file download with headers: `sku, barcode, brand_name, generic_name, strength, dosage_form, pack_size, base_unit, category, manufacturer, rx_class, requires_pharmacist, is_cold_chain, vat_type, selling_price, reorder_level, reorder_qty`.
- Flow on `/products/import`: choose file → parse in the browser with `papaparse` (header row, trim, max **5,000 rows**, max 2 MB) → validate each row with the same Zod schema as the product form → show a preview table with the first 50 rows and a list of row errors (row number, column, message) → choose mode `create_only` (skip rows whose sku exists, report them) or `upsert` (update by sku, never touches `cost_price`) → **Import** → send valid rows in chunks of 500 to `import_products` → show a summary (created, updated, skipped, failed) with a downloadable error CSV.
- `import_products(p_rows jsonb, p_mode text)` runs each chunk in one transaction, resolves `category` and `manufacturer` by name (case-insensitive, creating missing ones), and returns counts plus per-row errors. Reject unknown `rx_class` and `vat_type` values.

## 12. Development seed data (dev project only)

Create `supabase/seed/dev_seed.sql` (not a migration, not run by any tool automatically). Apply it by pasting it into the SQL editor of the **dev** project. It must be idempotent (guard with `where not exists`) and:

- insert 5 suppliers, 8 categories, 6 manufacturers;
- insert about **200 products** named from a list of ~40 common generic medicines crossed with strengths and forms (SKUs prefixed `SEED-`, barcodes `99900000xxxxx` unique), roughly 15% `rx`, 3 `controlled`, 5 cold-chain, mixed `vat_type`;
- for each product create 2 to 3 batches in the dev branch: one far-dated (about +400 days), one near-dated (about +45 days) and, for 10 products, one **expired** (-10 days) and for 10 products a batch expiring in about 20 days;
- create the stock by inserting `purchase` movements (as the `postgres` role, so RLS is bypassed and the trigger fills `stock_levels`); leave 15 products below their `reorder_level` and 5 at zero stock;
- insert 3 sample purchase orders in different statuses.

Provide `supabase/seed/README.md` explaining that the seed is for the dev project only and how to apply it.

## 13. Tests

### 13.1 pgTAP (`supabase/tests/`, run with `npx supabase test db --linked`)

Each file uses `begin; select plan(n); ... select * from finish(); rollback;` and creates its own fixtures.

- `catalog_rls.test.sql`: cashier can read products but not insert/update; manager can; product `cost_price` direct update by a manager fails; duplicate barcode rejected; deleting a product row directly is denied.
- `stock_trigger.test.sql`: purchase movement creates `stock_levels` row; sale-type negative movement reduces it; negative movement beyond quantity raises `insufficient_stock`; UPDATE and DELETE on `stock_movements` raise `ledger_is_append_only`; `check_stock_integrity()` returns no rows after a series of movements.
- `adjust_stock.test.sql`: reason required; damage must be negative; positive adjustment on expired batch rejected; above-threshold adjustment by inventory_clerk raises `approval_required`, by manager succeeds; branch isolation (clerk in branch A cannot adjust a branch B batch).
- `receive_goods.test.sql`: creates batch, receipt, items, movements and stock; expiry under minimum shelf life rejected; manager override with reason accepted; same batch_no with a different expiry rejected; weighted-average cost computed correctly (worked example with two receipts); PO `received_qty` and status update; invoice created when invoice no given; cashier cannot call it.
- `counts_transfers.test.sql`: count snapshot, variance, approval creates adjustment movements, stale snapshot refused; transfer moves stock between two branches atomically and rejects insufficient stock.
- `rls_isolation.test.sql`: user in branch A cannot see branch B batches, stock levels, movements, POs, receipts; owner sees both; views respect RLS (`security_invoker`).

### 13.2 App tests (Vitest)

Zod schemas (product, receiving line, adjustment), the CSV row validator, `lib/db-errors.ts` mapping, money helpers for weighted-average preview.

### 13.3 Concurrency script (dev project only)

`scripts/concurrency-adjust.ts`: sign in two inventory users (or one user in two clients), pick a batch with quantity 1, call `adjust_stock(batch, -1, 'adjustment', 'race test')` from both clients with `Promise.all`, and assert exactly one succeeds and the other returns `insufficient_stock`. Add `npm run test:concurrency`. Document in the README that it must never be pointed at production.

### 13.4 E2E (Playwright, dev project)

One happy path each: create a product with a barcode; import a 20-row CSV with 2 bad rows and see the error report; create a PO; receive it with a valid and an invalid expiry; adjust stock down and see the movement in the ledger; run a count to approval; confirm a cashier cannot see edit buttons.

## 14. Task list and Codex prompts

Work in this order. Commit after each task. After each migration: `db push --dry-run`, review, `db push`, `db:types`, tests.

**Part A: catalog**

- [ ] A1 Migrations 6.A.1 to 6.A.5 plus pgTAP `catalog_rls.test.sql`.
- [ ] A2 `/products` list, search, filters, permissions in nav.
- [ ] A3 Product form with all tabs, image upload, categories and manufacturers pages.
- [ ] A4 CSV import and export.

Prompt for A1:

```text
Read AGENTS.md, PHARMACY_POS_PLAN.md and PHASE_2_CATALOG_INVENTORY.md. Do Task A1 only.
First read existing migrations and reuse jwt_role(), jwt_branch(), the audit and updated_at
trigger functions. Create the catalog migrations in Section 6.A, the product-images bucket
policies, and supabase/tests/catalog_rls.test.sql. This project uses HOSTED Supabase:
use `supabase db push --dry-run` then `supabase db push`, regenerate types with
`supabase gen types typescript --linked`, run `supabase test db --linked`.
Never run db reset. Stop and report when tests pass.
```

Prompt for A2 to A4:

```text
Do Tasks A2, A3 and A4 from PHASE_2_CATALOG_INVENTORY.md (Sections 8.A, 10, 11).
Use existing DataTable, PermissionGate and shadcn components. Add papaparse only.
Write Vitest tests for the Zod schemas and the CSV validator. Stop when done and report.
```

**Part B: inventory**

- [ ] B1 Migrations 6.B.1 to 6.B.4 (tables, trigger, RLS, views) and pgTAP `stock_trigger.test.sql`, `rls_isolation.test.sql`.
- [ ] B2 RPCs 6.B.5 (`adjust_stock`, `transfer_stock`, counts, `check_stock_integrity`) and their pgTAP tests.
- [ ] B3 `/inventory` tabs: overview, batches (with adjust dialog), expiry board, low stock, movements.
- [ ] B4 Counts and transfers screens.

Prompt for B1 and B2:

```text
Do Tasks B1 and B2 from PHASE_2_CATALOG_INVENTORY.md. Write the pgTAP tests FIRST for the
stock trigger (Section 13.1), then the migrations. Use the update-then-insert pattern in the
trigger exactly as shown (do not use ON CONFLICT DO UPDATE with the CHECK constraint).
Views must use security_invoker = true. Hosted Supabase workflow only (Section 3).
Stop when all tests pass and report any deviation.
```

**Part C: purchasing**

- [ ] C1 Migrations 6.C.1 to 6.C.3 and `receive_goods.test.sql`.
- [ ] C2 Suppliers and purchase orders screens.
- [ ] C3 Receive goods screen and receipts list.
- [ ] C4 Settings keys from 4.1 (migration) and a settings form for them under `/settings`.
- [ ] C5 (stretch) Payables list and supplier payments.

**Finish**

- [ ] D1 `supabase/seed/dev_seed.sql` and README (Section 12), applied to the dev project.
- [ ] D2 `scripts/concurrency-adjust.ts` (Section 13.3).
- [ ] D3 Playwright flows (Section 13.4).
- [ ] D4 Update `README.md` with the hosted workflow and Phase 2 notes; tag `phase-2-done`.

## 15. Acceptance criteria (all must be true)

1. Receiving stock creates the batch, receipt, movements and stock level in one transaction; the weighted-average `cost_price` is correct in the worked-example test.
2. `check_stock_integrity()` returns no rows after the full test suite and after the seed data.
3. Two simultaneous removals of the last unit: exactly one succeeds (concurrency script on the dev project).
4. `stock_movements` cannot be updated or deleted by any role, including through the dashboard SQL editor as `authenticated`.
5. Expired batches cannot be increased by adjustment; receiving rejects short-dated stock unless a manager overrides with a reason.
6. A cashier can view products and stock but sees no create, edit, adjust or receive controls, and direct API writes are denied by RLS.
7. A user in branch A cannot read any branch B stock, batch, movement, PO or receipt (pgTAP and one Playwright check).
8. A manager cannot change `cost_price` through the products table directly.
9. CSV import of 5,000 rows completes, reports row errors, and never touches `cost_price`.
10. `npm run typecheck`, `npm run lint`, `npm test`, `npx supabase test db --linked` and `next build` all pass; every screen works in light and dark mode at 1024px and 1440px.

## 16. Common pitfalls (read before coding)

- `INSERT ... ON CONFLICT DO UPDATE` with a `CHECK (quantity >= 0)` fails for negative movements because the check runs on the proposed row; use the update-then-insert pattern.
- Views bypass RLS by default; always create them `with (security_invoker = true)`.
- `SECURITY DEFINER` functions must set `search_path = ''` and schema-qualify every object, and must validate the caller's role and branch themselves.
- The JWT only updates after sign-in or refresh; after changing a user's role in tests, sign in again.
- Owners have a null `branch_id` claim; branch-scoped RPCs need an explicit branch for them, and screens need a branch selector for owners.
- Do not edit a migration that has already been pushed; add a new one.
- Do not apply seed data to a project holding real data, and never point the concurrency script at production.
