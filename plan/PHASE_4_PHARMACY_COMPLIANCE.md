# Phase 4: Pharmacy Compliance (customers, prescriptions, controlled drugs, allergy and expiry safeguards, audit viewer)

> Companion to `PHARMACY_POS_PLAN.md`, `PHASE_2_CATALOG_INVENTORY.md` and `PHASE_3_POS_CORE.md`. Phases 0 to 3 are done. Do **only** Phase 4. **Supabase is used through the website (hosted dashboard), not a local installation.** Do not run any `supabase` CLI command and do not start Docker.

## 0. Read this first

1. Read every existing migration and the Phase 3 code before writing anything. Reuse `jwt_role()`, `jwt_branch()`, `get_setting()`, `next_document_no()`, the audit and `updated_at` triggers, `apply_stock_movement()`, `check_stock_integrity()`, `_price_cart`, `checkout_sale`, `void_sale`, `refund_sale`, `verify_manager_pin`, `list_approvers`, `lib/permissions.ts`, `lib/db-errors.ts`, `PermissionGate`, `DataTable`, `ManagerPinDialog`. If a name here differs from the repo, the repo wins; list differences in your report.
2. Follow `AGENTS.md`. Compliance rules are enforced **in Postgres functions**, never only in the UI. The UI explains and collects; the database decides.
3. **Legal note (put it in the README):** this phase implements configurable fields and checks for prescriptions and controlled drugs. It is not legal advice. The register fields, prescription validity periods, counseling rules and Senior/PWD handling must be confirmed with the pharmacist-in-charge and the regulator (in the Philippines, the FDA and the Dangerous Drugs Board) before real use. Defaults in this file are **placeholders**.
4. No new npm dependencies. Everything needed is already approved (Zod, React Hook Form, TanStack, shadcn, Dexie, Vitest, Playwright).

### 0.1 Working with the Supabase website (same rules as Phase 3)

Codex writes SQL files; the human runs them in the **SQL Editor of the development project** and reports back. Loop per migration: Codex writes `supabase/migrations/<timestamp>_<name>.sql` and `supabase/tests/<name>.test.sql`, then **stops** → human pastes and runs the migration → human pastes the result back → Codex records it in `supabase/APPLIED.md` → human runs the test file → human regenerates types (dashboard "Generate types", or `npx supabase gen types typescript --project-id <ref> > src/types/database.types.ts`) → Codex continues only after the test shows `PASS`.

- Migrations: wrap in `begin; ... commit;`, make them re-runnable (`create or replace`, `if not exists`, `drop trigger if exists` first, `on conflict do nothing`), no `create index concurrently`, one concern per file under about 600 lines, never edit an applied file.
- Tests: one `do $$ ... $$` block with plpgsql `assert`s, fixtures created inside, user impersonation via `set_config('request.jwt.claims', ..., true)` plus `set local role authenticated`, finish with `raise exception 'PASS: % checks', v_checks;` so the single visible result shows PASS and everything rolls back.
- Storage buckets and policies are created by SQL (`insert into storage.buckets ...`, `create policy ... on storage.objects`), not by clicking in the dashboard.
- With `search_path = ''`, qualify extension functions (`extensions.crypt`, `extensions.pgp_sym_encrypt`).
- Concurrency and Playwright scripts run on the human's computer against the dev project using `.env.local`. Never against production.

## 1. Scope

**In scope**

- Basic customers (pulled forward from Phase 5) with structured allergies, quick-create from the terminal, protected sensitive fields.
- Licensed-pharmacist flag on staff profiles.
- Prescribers and prescriptions (image upload to a private bucket), verification, partial dispensing and refills.
- Rx and pharmacist-only dispensing in `checkout_sale` (replacing the Phase 3 `rx_not_enabled` block), counseling confirmation, `dispensing_logs`.
- Controlled-drug register: append-only, running balance, automatic entries for receiving, adjustments and write-offs.
- Allergy warnings with acknowledgment; near-expiry acknowledgment at the point of sale.
- Terminal changes: customer picker (F4), Rx dialog, pharmacist PIN, badges, receipts.
- Back office: `/prescriptions`, controlled register with export, basic `/customers`, prescribers, audit log viewer.

**Out of scope (later)**

Loyalty points, promotions, coupons, refill reminders by SMS or email, customer history analytics (Phase 5); dashboards and Realtime (Phase 6); offline Rx sales and PWA (Phase 7); drug interaction and duplicate-therapy database (future integration); e-prescriptions; HMO billing.

## 2. Prerequisites (verify, then stop and report if any fails)

- [ ] `git tag phase-3-done` exists and every Phase 3 test script shows `PASS` in the dev project's SQL Editor.
- [ ] `check_stock_integrity()` returns no rows on the dev project.
- [ ] Test users exist in the dev branch: cashier, pharmacist, manager, owner, each with a PIN. Mark the pharmacist and the owner as licensed pharmacists after migration A1 (see 5.A).
- [ ] The dev seed contains at least 3 `rx` products, 3 `controlled` products (with batches and stock) and active ingredients linked through `product_ingredients` (add a small dev seed `supabase/seed/dev_seed_phase4.sql` if missing).

## 3. Decisions locked for Phase 4

1. **Licensed pharmacist rule.** Verifying prescriptions and dispensing Rx or controlled drugs requires a user with `profiles.is_licensed_pharmacist = true` and a `prc_license_no`, whatever their role (pharmacist, manager or owner). Role alone is not enough.
2. **Customers move earlier.** Prescriptions need a patient, so Phase 4 creates a basic `customers` table and adds the foreign key on `sales.customer_id` that Phase 3 left open. Phase 5 extends it (loyalty, history, reminders). Customers are organization-wide.
3. **Allergies are structured:** rows linking a customer to an `active_ingredients` row, so the database can match them against `product_ingredients`. Allergy details are readable only by pharmacist, manager and owner. A cashier sees only the **warning** returned by `preview_cart`, not the stored details.
4. **Sensitive text is encrypted.** Senior and PWD ID numbers and free-text medical notes are stored encrypted with `extensions.pgp_sym_encrypt`, using a key held in Supabase Vault (secret name `phi_key`, created by the human in the dashboard under Vault or via SQL). Only `SECURITY DEFINER` functions decrypt. Audit triggers on `customers` must **redact** sensitive columns.
5. **Prescription model.** `total_authorized = prescribed_qty * (1 + refills_allowed)` in base units. Remaining = `total_authorized − dispensed_qty`. Partial dispensing allowed. A prescription is dispensable only if `status in ('verified','partially_dispensed')` and not past its validity date.
6. **Validity and counseling are settings** (placeholders, confirm locally): `rx_validity_days` `{"rx":90,"controlled":30}`, `require_counseling` `{"rx":true,"controlled":true,"pharmacist_only_otc":false}`, `allow_rx_refund` `false`, `controlled_id_types` `["Passport","Driver's license","UMID","PhilID","Other government ID"]`.
7. **Generic substitution:** the dispensed product must equal the prescribed product, or be linked as a `substitute` in `product_relations` and a licensed pharmacist confirms with a substitution note (stored in `dispensing_logs`).
8. **Pharmacist-only products** (`requires_pharmacist = true`, `rx_class = 'otc'`) need a licensed pharmacist PIN at checkout and (if configured) counseling, but no prescription.
9. **Refunds:** Rx and controlled sales cannot be refunded (`rx_refund_not_allowed`) unless `allow_rx_refund` is true. A **void** in the same open shift is allowed with manager approval and reverses stock, prescription quantities and register entries.
10. **Acknowledgments are server-checked.** Near-expiry lines and allergy conflicts need explicit acknowledgment fields in the payload or `checkout_sale` raises `near_expiry_unacknowledged` or `allergy_unacknowledged`.
11. **Lock order** in `checkout_sale` (extends Phase 3): `prescription_items` by id, then stock rows `order by product_id, expiry_date, batch_id`, then `controlled_balances` by product_id, receipt-number counter last.
12. Staff-visible errors use stable codes (see 6.3) mapped in `lib/db-errors.ts`.

## 4. Permissions (extend `lib/permissions.ts` and SQL checks together)

| Permission                                               | cashier     | pharmacist      | inventory_clerk | manager         | owner           |
| -------------------------------------------------------- | ----------- | --------------- | --------------- | --------------- | --------------- |
| `customer.read` / `customer.create`                      | yes         | yes             | no              | yes             | yes             |
| `customer.manage` (edit, allergies)                      | no          | yes             | no              | yes             | yes             |
| `rx.capture` (create pending prescription, upload image) | yes         | yes             | no              | yes             | yes             |
| `rx.read`                                                | status only | yes             | no              | yes             | yes             |
| `rx.verify` / `controlled.dispense`                      | no          | yes if licensed | no              | yes if licensed | yes if licensed |
| `controlled.register.read`                               | no          | yes             | no              | yes             | yes             |
| `prescriber.manage`                                      | no          | yes             | no              | yes             | yes             |
| `audit.read`                                             | no          | no              | no              | yes             | yes             |
| `user.manage` (set pharmacist flag)                      | no          | no              | no              | yes             | yes             |

Nav: **Prescriptions**, **Customers**, **Controlled register** (under Prescriptions), **Audit log** (under Settings).

## 5. Database specification

One concern per migration, applied and tested in order. UUID keys, `created_at`, `updated_at`, audit triggers (with redaction where noted).

### 5.A Customers, allergies, staff license

`*_customers_allergies.sql`

- `alter table profiles add column is_licensed_pharmacist boolean not null default false, add column prc_license_no text;` Add a check: licensed requires a non-empty `prc_license_no`. Only manager and owner can change these (RLS or RPC `set_pharmacist_license(p_user_id, p_licensed, p_prc_no)`).
- `customers` (id, name, phone, email, birthdate, sex, address, consent_at, consent_text_version, senior_id_enc bytea, pwd_id_enc bytea, medical_notes_enc bytea, is_active, deleted_at). Index on `lower(name)` with `pg_trgm` and on `phone`. Audit trigger **redacts** the three `_enc` columns.
- `customer_allergies` (id, customer_id, active_ingredient_id, reaction text, severity check in (`mild`,`moderate`,`severe`), noted_by, created_at, unique (customer_id, active_ingredient_id)).
- `alter table sales add constraint sales_customer_fk foreign key (customer_id) references public.customers(id);`
- RLS: `customers` SELECT and INSERT for all `pos.sell` roles and managers; UPDATE for pharmacist, manager, owner; no DELETE (soft delete via `deleted_at`). The `_enc` columns are not selectable by `authenticated` (revoke column privileges); read and write them only through RPCs `get_customer_sensitive(p_customer_id)` and `set_customer_sensitive(p_customer_id, p_senior_id, p_pwd_id, p_notes)` (pharmacist, manager, owner), which also write an access log row. `customer_allergies`: SELECT and write for pharmacist, manager, owner only.
- `search_customers(q text, lim integer default 20)`: name trigram and phone match; returns id, name, phone, birthdate, `has_allergies boolean` (no details).
- Vault: the human creates secret `phi_key` once (document the exact SQL or dashboard path in the README). The RPCs read it from `vault.decrypted_secrets`.
- `phi_access_logs` (id, user_id, branch_id, subject_type, subject_id, action, created_at): append-only; written by the sensitive RPCs and by the signed-URL action for prescription images.

### 5.B Prescribers and prescriptions

`*_prescriptions.sql`

- `prescribers` (id, name, prc_license_no unique, s2_license_no, ptr_no, clinic, phone, is_active). RLS: SELECT for `pos.sell` roles; write for pharmacist, manager, owner.
- `prescriptions` (id, branch_id, rx_no (from `next_document_no(branch,'RX','RX')`), customer_id not null, prescriber_id not null, rx_date date not null, rx_type check in (`regular`,`controlled`), status check in (`pending`,`verified`,`partially_dispensed`,`dispensed`,`expired`,`cancelled`,`rejected`), image_paths text[] default '{}', notes, valid_until date, verified_by, verified_at, reject_reason, created_by, created_at). Unique `(branch_id, rx_no)`.
- `prescription_items` (id, prescription_id, product_id, prescribed_qty integer > 0 (base units), directions text, refills_allowed integer default 0 check >= 0, dispensed_qty integer default 0 check (dispensed_qty >= 0)).
- `dispensing_logs` (id, sale_item_id, prescription_item_id nullable, pharmacist_id, counseling_done boolean, allergy_ack_reason text, substitution_note text, created_at). Append-only.
- `alter table sale_items add column prescription_item_id uuid references public.prescription_items(id);`
- RLS: SELECT by branch for pharmacist, manager, owner (full row); cashier sees `rx_no`, `status`, `valid_until` and item names only through `get_rx_availability` (below), not the table. **No direct writes** to `prescriptions`, `prescription_items`, `dispensing_logs`; RPC only.
- Storage bucket `rx-scans`: private, max 5 MB, jpg, png, webp, pdf. Path `<branch_id>/<yyyy>/<uuid>.<ext>`. Policies: INSERT for `rx.capture` roles in the same branch; SELECT only through signed URLs created by a Server Action after a permission check (no public or broad `select` policy for cashiers).
- RPCs (`SECURITY DEFINER`, `search_path = ''`, role and branch checks first):
  - `create_prescription(p_payload jsonb) returns uuid`: `{ customer_id, prescriber_id, rx_date, rx_type, image_paths[], notes, items:[{product_id, prescribed_qty, directions, refills_allowed}] }`. Cashiers may create (status `pending`). Reject `rx_date` in the future. Compute `valid_until = rx_date + rx_validity_days[rx_type]`. A controlled item forces `rx_type = 'controlled'`.
  - `verify_prescription(p_prescription_id uuid, p_checklist jsonb) returns uuid`: caller must be a licensed pharmacist. Checklist booleans, all required true: `patient_identified`, `prescriber_license_checked`, `dates_valid`, `dose_and_quantity_reasonable`, `no_alterations`. For `controlled` also require the prescriber's `s2_license_no` and `controlled_form_checked`. Sets `verified`, `verified_by`, `verified_at`. Reject if expired.
  - `reject_prescription(p_id, p_reason)` and `cancel_prescription(p_id, p_reason)` (reason required; cancel only if nothing dispensed).
  - `get_rx_availability(p_customer_id uuid) returns jsonb`: for the caller's branch, dispensable prescriptions of that customer with items, `remaining_qty`, `valid_until`, status; no clinical notes.
  - `expire_prescriptions()`: marks past `valid_until` as `expired` (called daily later by a job; also called inside `get_rx_availability`).

### 5.C Controlled-drug register

`*_controlled_register.sql`

- `controlled_balances` (branch_id, product_id, balance integer not null default 0 check (balance >= 0), last_seq bigint not null default 0, primary key (branch_id, product_id)).
- `controlled_drug_register` (id, branch_id, product_id, batch_id, seq bigint, entry_type check in (`opening_balance`,`receipt`,`dispense`,`dispense_reversal`,`adjustment`,`writeoff`,`transfer_in`,`transfer_out`), quantity integer (signed), balance_after integer, sale_item_id nullable, stock_movement_id nullable, patient_name, patient_address, id_type, id_no, prescriber_id, prescriber_name_snapshot, prescriber_prc_snapshot, prescriber_s2_snapshot, rx_no, rx_serial_no, special_form_no, pharmacist_id, pharmacist_name_snapshot, pharmacist_prc_snapshot, notes, created_at). Unique `(branch_id, product_id, seq)`.
- **Append-only:** a trigger raises on UPDATE and DELETE; `revoke update, delete, truncate` from `authenticated`, `anon`. Corrections are new rows (`dispense_reversal` or `adjustment`).
- Internal function `public._register_controlled(...)` locks `controlled_balances` for the key (`for update`, insert if missing), increments `last_seq`, updates `balance`, writes the register row with `balance_after`. Used by the trigger below and by `checkout_sale` and `void_sale`.
- **Trigger on `stock_movements` AFTER INSERT** for products with `rx_class = 'controlled'`, writing automatic register rows for: `purchase` (receipt), `adjustment`, `damage` and `expiry_writeoff` (writeoff), `transfer_in`, `transfer_out`. It **skips** `sale`, and `return` rows whose `reference_type` is `void` or `refund`; those are written explicitly by the RPCs with patient and prescription context.
- **Opening balances:** the migration inserts one `opening_balance` row per branch and controlled product that already has stock (balance = sum of `stock_levels`), and creates the matching `controlled_balances` row.
- Adjustments and write-offs of controlled products require manager or owner and a reason (extend `adjust_stock`: raise `controlled_requires_manager`).
- `check_controlled_integrity() returns table(branch_id uuid, product_id uuid, register_balance integer, stock_qty integer)`: rows where the latest register balance differs from the sum of `stock_levels`. An empty result means healthy.
- View `v_controlled_register` (`security_invoker = true`) joining product names, for the register screen and export.
- RLS: SELECT for pharmacist, manager, owner (branch scope; owner all); no direct writes.

### 5.D Checkout, void and refund changes

`*_checkout_compliance.sql`: **replace** `_price_cart`, `preview_cart`, `checkout_sale`, `void_sale`, `refund_sale` with `create or replace` (keep signatures backward compatible by adding optional keys to the JSON payload).

New payload keys (all optional unless the cart needs them):

```jsonc
{
  "customer_id": "uuid | null",
  "items": [
    {
      "product_id": "uuid",
      "qty": 2,
      "unit_id": null,
      "prescription_item_id": "uuid | null",
      "substitution_note": "string | null",
      "near_expiry_ack": false,
      "allergy_ack": { "reason": "string" },
    },
  ],
  "pharmacist": { "user_id": "uuid", "pin": "string" }, // licensed pharmacist, when needed
  "counseling_done": true,
  "controlled": {
    "id_type": "Passport",
    "id_no": "string",
    "patient_address": "string",
    "rx_serial_no": "string",
    "special_form_no": "string",
  },
}
```

Rules, replacing the Phase 3 `rx_not_enabled` check (remove its `TODO(phase4)` comment):

1. **Who may dispense.** If any line is `rx`, `controlled` or `requires_pharmacist`, the caller must be a licensed pharmacist, **or** supply `pharmacist` whose PIN verifies for a licensed pharmacist in the branch (`verify_staff_pin(p_user_id, p_pin, array['pharmacist','manager','owner'])`, then check `is_licensed_pharmacist`). Otherwise raise `pharmacist_required`. Never store the PIN.
2. **Rx lines** need `prescription_item_id` (`rx_required`); the prescription must belong to the same `customer_id` as the sale (`rx_customer_mismatch`), be `verified` or `partially_dispensed` (`rx_not_verified`), not expired (`rx_expired`), and the product must match the item, or be a linked `substitute` with a `substitution_note` (`rx_product_mismatch`). Base quantity must not exceed remaining (`rx_exceeds_remaining`). Lock the item row first (decision 11).
3. **Controlled lines** additionally need `customer_id`, the `controlled` block with every field non-empty and `id_type` in `controlled_id_types` (`controlled_details_required`), the prescriber's `s2_license_no` (`prescriber_s2_missing`), and an `rx_type = 'controlled'` prescription.
4. **Counseling.** If `require_counseling` applies to the line's class, `counseling_done` must be true (`counseling_required`).
5. **Allergy check.** For the sale's customer, compare each line's product ingredients (`product_ingredients`) with `customer_allergies`. A conflict appears in `preview_cart` warnings (type `allergy`, product, ingredient, severity; **no reaction text for cashiers**). `checkout_sale` requires `allergy_ack.reason` (at least 3 characters) for that line and, for `rx` and `controlled` lines, that the dispenser is the licensed pharmacist; otherwise `allergy_unacknowledged`. Store the reason in `dispensing_logs.allergy_ack_reason`.
6. **Near expiry.** If an allocated batch expires within `near_expiry_days` and `near_expiry_ack` is not true for that line, raise `near_expiry_unacknowledged`.
7. **Writes after allocation:** `sale_items.prescription_item_id`; `prescription_items.dispensed_qty += base_qty`; prescription status to `partially_dispensed` or `dispensed` when remaining reaches zero; one `dispensing_logs` row per Rx or pharmacist-only line; for controlled lines one `controlled_drug_register` row per allocated batch (`entry_type = 'dispense'`, snapshots of patient, prescriber, pharmacist names and license numbers) through `_register_controlled`.
8. Return extra fields: `rx_nos`, `pharmacist_name`, and `warnings` including the allergy and near-expiry entries.
9. **`void_sale`** also: subtract the sale's quantities from `prescription_items.dispensed_qty` (and fix the prescription status), write `dispense_reversal` register rows for controlled lines, and keep `dispensing_logs` (append a note, never delete).
10. **`refund_sale`** raises `rx_refund_not_allowed` for any Rx or controlled line unless `allow_rx_refund` is true.
11. `get_receipt` adds, per Rx line: Rx number and "Dispensed by <pharmacist name>, PRC <no>" (no clinical detail beyond the product line).

### 5.E PIN helper and views

- `verify_staff_pin(p_user_id uuid, p_pin text, p_allowed_roles text[]) returns boolean`: same lockout and `pin_attempts` logic as `verify_manager_pin`; make `verify_manager_pin` a thin wrapper.
- `list_pharmacists() returns table(user_id uuid, full_name text, role text, prc_license_no text)`: active licensed pharmacists of the caller's branch (owner: any) for the terminal PIN dialog.
- `v_rx_queue` (`security_invoker = true`): pending prescriptions with customer name, prescriber, age in minutes, item count; used by the pharmacist's queue.

## 6. Application code

```text
src/features/customers/     components/, queries.ts, actions.ts, schema.ts
src/features/prescriptions/ components/ (RxForm, RxQueue, RxDetail, VerifyDialog, ImageViewer, PrescriberForm),
                            queries.ts, actions.ts, schema.ts
src/features/compliance/    components/ (ControlledRegisterTable, AuditLogTable), queries.ts, actions.ts
src/features/pos/components/ CustomerPicker, RxDialog, PharmacistPinDialog, AllergyBanner, ExpiryAckBadge
src/app/(app)/customers | prescriptions | prescriptions/register | prescriptions/prescribers | settings/audit
```

### 6.1 Customers

- `/customers`: list with search (name, phone), `has_allergies` badge, create and edit (name, phone, birthdate, address, consent checkbox with version text from settings). **Allergies tab** (pharmacist, manager, owner): add ingredient (combobox over `active_ingredients`), severity, reaction. **Sensitive tab**: senior ID, PWD ID, medical notes through `set_customer_sensitive` / `get_customer_sensitive` (each view creates a `phi_access_logs` row).
- Terminal **CustomerPicker** (F4 enabled again): search by name or phone, quick-create (name, phone, birthdate, address, consent), selected customer chip in the cart header. The customer id goes in the checkout payload. Phase 3's Senior/PWD discount may prefill the ID from the customer record when present.

### 6.2 Prescriptions (back office)

- `/prescriptions`: tabs **Queue** (`v_rx_queue`, pending first), **All**, filters by status, customer, prescriber, date.
- **New prescription** form: customer (picker, quick-create), prescriber (picker with quick-create), rx date, type, items (product combobox, quantity in base units shown with the unit, directions, refills), image upload (multiple; camera capture on tablets via `capture="environment"`, 5 MB limit, types jpg, png, webp, pdf; uploads through a Server Action to `rx-scans`).
- **Detail:** header, items with dispensed and remaining, dispensing history (from `dispensing_logs`), image viewer using **signed URLs of 60 seconds** created by a Server Action that checks `rx.read` and writes `phi_access_logs`. Actions: **Verify** (checklist dialog, licensed pharmacist only), **Reject**, **Cancel** (reasons required).
- `/prescriptions/prescribers`: CRUD with PRC and S2 license numbers.
- `/settings/users`: manager and owner can mark a staff member as licensed pharmacist with a PRC number.

### 6.3 Error codes to map in `lib/db-errors.ts`

`pharmacist_required`, `rx_required`, `rx_not_verified`, `rx_expired`, `rx_customer_mismatch`, `rx_product_mismatch`, `rx_exceeds_remaining`, `controlled_details_required`, `prescriber_s2_missing`, `counseling_required`, `allergy_unacknowledged`, `near_expiry_unacknowledged`, `rx_refund_not_allowed`, `controlled_requires_manager`, `pin_locked`, `forbidden`, plus the Phase 2 and 3 codes. Friendly messages, never raw SQL text.

### 6.4 Terminal changes

- **Badges and rules:** Rx items show the blue-light `Rx` badge, controlled items the orange `Controlled` badge. Remove the Phase 3 refusal to add them. A cart line for an Rx item shows state: **Needs prescription** (error) → **Rx linked, awaiting pharmacist** (warning) → **Rx verified** (success). **Pay** stays disabled until every Rx line is linked and a pharmacist has confirmed.
- **RxDialog** (opens when an Rx line is added, and from the line's "Rx" button), steps:
  1. Customer (required; picker or quick-create).
  2. Prescription: list from `get_rx_availability` with remaining quantities and validity, or **Capture new** (the same form as the back office, status `pending`; pharmacist verifies in the next step).
  3. Pharmacist verification: if the logged-in user is not a licensed pharmacist, show `PharmacistPinDialog` (choose from `list_pharmacists`, enter PIN). A licensed pharmacist logged in verifies directly. Show the checklist for new prescriptions.
  4. Counseling confirmation checkbox (when required) and substitution note (when a substitute is chosen).
  5. Controlled items only: ID type (from settings), ID number, patient address (prefilled), Rx serial number, special form number.
     The dialog links `prescription_item_id` to the cart line and keeps the pharmacist credentials only in memory until checkout.
- **AllergyBanner:** when the attached customer has a conflict, show a red banner on the line (ingredient and severity, no reaction text for cashiers), a required acknowledgment reason field, and for Rx lines the pharmacist acknowledgment.
- **Near expiry:** the line shows an amber `Expires in N days` badge and an acknowledgment checkbox ("Customer informed") that must be ticked.
- `previewCart` is called when Pay opens and whenever customer, Rx link or acknowledgments change; the UI uses the server's warnings and blocks Pay while any required acknowledgment is missing. The server still enforces everything.
- Receipt: Rx number and pharmacist name on Rx lines (from `get_receipt`); ESC/POS and print view updated.
- Follow the approved POS UI design for new dialogs (same tokens, 44px touch targets, light and dark).

### 6.5 Controlled register screen and export

`/prescriptions/register` (pharmacist, manager, owner): filters (product, date range, entry type, batch), table with seq, date, entry type, product, batch, quantity, balance after, patient, prescriber, Rx no, pharmacist; a **balance check** card per product (register balance vs stock on hand, red if different); **Export CSV** and a print-friendly layout (A4 landscape, header with branch, pharmacist-in-charge, date range, page numbers, signature line). Exporting is logged in `phi_access_logs`.

### 6.6 Audit log viewer

`/settings/audit` (`audit.read`): filters (table, user, date range, row id, action), diff view of old and new values (JSON), CSV export. Sensitive columns are already redacted at write time; never show `_enc` fields.

## 7. Tests

### 7.1 SQL test scripts (`supabase/tests/*.test.sql`, one `PASS` result each, auto-rollback)

- `customers_allergies.test.sql`: cashier can create and search customers but cannot read allergies or `_enc` columns; pharmacist can; `search_customers` returns `has_allergies` only; sensitive RPCs encrypt (stored bytes differ from plaintext) and write `phi_access_logs`; audit rows for customers contain no `_enc` values; FK on `sales.customer_id` works.
- `prescriptions.test.sql`: create (pending), verify by licensed pharmacist; unlicensed pharmacist and cashier rejected; checklist incomplete rejected; future-dated and expired rejected; controlled needs S2; reject and cancel rules; `get_rx_availability` hides clinical notes; no direct writes to Rx tables; branch isolation.
- `checkout_rx.test.sql`: Rx line without prescription fails; unverified, expired, wrong customer, wrong product, exceeding remaining each fail with the right code; valid Rx sale reduces stock, increments `dispensed_qty`, sets status (partial then dispensed); refills accounting (`prescribed_qty * (1 + refills)`); substitute needs note; cashier without pharmacist PIN gets `pharmacist_required`; wrong PIN fails and is recorded; unlicensed pharmacist PIN fails; counseling required; pharmacist-only OTC rules; idempotent replay of an Rx sale does not double-dispense.
- `controlled.test.sql`: controlled sale needs all details and S2; register row written with correct `balance_after` and snapshots; receiving, adjustment and write-off create automatic rows; sale movements are **not** duplicated by the trigger; register rows cannot be updated or deleted by any role; opening balance row exists for pre-existing stock; `adjust_stock` on controlled by a clerk raises `controlled_requires_manager`; `check_controlled_integrity()` empty after a mixed sequence; void writes `dispense_reversal` and restores `dispensed_qty`; refund of Rx and controlled raises `rx_refund_not_allowed`.
- `allergy_expiry.test.sql`: ingredient overlap produces a warning in `preview_cart`; missing `allergy_ack` raises `allergy_unacknowledged`; acknowledgment stored in `dispensing_logs`; cashier cannot read reaction text; near-expiry batch needs `near_expiry_ack`; no false warning when no overlap.
- `compliance_rls.test.sql`: cashier cannot read `prescriptions`, `controlled_drug_register`, `dispensing_logs`, `customer_allergies`, `phi_access_logs`; pharmacist, manager and owner can within scope; `audit_logs` readable only by manager and owner; branch A cannot see branch B.
- Re-run `check_stock_integrity()` and `check_controlled_integrity()` at the end of the checkout, void and controlled tests; both must return no rows.

### 7.2 Vitest

Zod schemas (prescription, controlled details, customer), error-code mapping, the RxDialog state machine (steps, back and forth, required fields), cart-line state computation (needs Rx, awaiting pharmacist, verified), CSV export formatting for the register.

### 7.3 Scripts on the human's computer (dev project only)

- `scripts/concurrency-rx.ts`: two cashiers on two registers each dispense the **last remaining quantity** of the same prescription item with a pharmacist PIN at the same time; exactly one succeeds, the other gets `rx_exceeds_remaining`; `check_controlled_integrity()` and `check_stock_integrity()` are clean. Add `npm run test:concurrency:rx`.
- `scripts/storage-policy-check.ts`: with a cashier session, try to read an `rx-scans` object directly and by listing; both must fail; the signed-URL Server Action works only for `rx.read` roles; a branch B user cannot read branch A paths.

### 7.4 Playwright

Cashier adds an Rx item → RxDialog → quick-creates a customer → captures a prescription with an image → pharmacist PIN verifies → completes the sale → receipt shows Rx number and pharmacist. Controlled item path with required ID fields. Allergy conflict banner and acknowledgment. Near-expiry acknowledgment. Register page shows the entry and the balance check is green; export downloads. A cashier cannot open `/prescriptions/register` or `/settings/audit`.

## 8. Task list and Codex prompts

Commit after every task. For every migration follow the loop in Section 0.1 and continue only after `PASS`.

**Part A: database (write the SQL test first)**

- [ ] A1 Staff license flag, customers, allergies, Vault note, access logs, `sales` FK, `customers_allergies.test.sql`.
- [ ] A2 Prescribers, prescriptions, items, dispensing logs, bucket and policies, RPCs, `prescriptions.test.sql`.
- [ ] A3 Controlled register, balances, trigger, opening balances, integrity function, `controlled.test.sql` (non-checkout parts).
- [ ] A4 PIN helper, `_price_cart` and `checkout_sale` changes, `void_sale` and `refund_sale` changes, `checkout_rx.test.sql`, `allergy_expiry.test.sql`, rest of `controlled.test.sql`, `compliance_rls.test.sql`.

Prompt for A1 to A3:

```text
Read AGENTS.md, PHARMACY_POS_PLAN.md, PHASE_3_POS_CORE.md and PHASE_4_PHARMACY_COMPLIANCE.md.
Do Tasks A1, A2 and A3 only. Supabase is used through the website: follow Section 0.1, write
SQL files only, do not run any supabase CLI command or Docker, and stop after each migration
and test file so I can run them in the SQL Editor and paste the results back. First read all
existing migrations and reuse their helpers. Write each SQL test script BEFORE its migration.
Sensitive columns must be encrypted and redacted from audit rows. Stop when all tests show PASS.
```

Prompt for A4:

```text
Do Task A4 from PHASE_4_PHARMACY_COMPLIANCE.md. Replace the Phase 3 rx_not_enabled block with
the rules in Section 5.D using create or replace, keeping existing payloads working. Follow the
lock order in decision 11. Follow Section 0.1 (SQL files only, stop for me to run each). Run
check_stock_integrity() and check_controlled_integrity() at the end of the tests. Stop when PASS.
```

**Part B: application**

- [ ] B1 Customers screens, allergies and sensitive tabs, terminal `CustomerPicker` (F4), users screen pharmacist flag.
- [ ] B2 Prescribers and prescriptions screens, image upload, signed URL action, verify and reject dialogs.
- [ ] B3 Terminal Rx flow: badges, `RxDialog`, `PharmacistPinDialog`, `AllergyBanner`, near-expiry acknowledgment, Pay gating, receipt additions.
- [ ] B4 Controlled register screen, balance check, CSV export and print layout.
- [ ] B5 Audit log viewer.

Prompt for B1 to B5:

```text
Do Tasks B1 to B5 from PHASE_4_PHARMACY_COMPLIANCE.md (Section 6). Reuse existing shadcn
components, DataTable, PermissionGate and ManagerPinDialog patterns. No new dependencies.
Map every new database error code in lib/db-errors.ts. Prescription images are viewed only
through 60-second signed URLs from a Server Action that checks permission and writes
phi_access_logs. Follow the POS UI design for terminal dialogs. Write Vitest tests for the
RxDialog state machine and schemas. Stop when done and report.
```

**Part C: finish**

- [ ] C1 `supabase/seed/dev_seed_phase4.sql` (customers with allergies, prescribers, prescriptions in several states, controlled stock) for the dev project.
- [ ] C2 `scripts/concurrency-rx.ts`, `scripts/storage-policy-check.ts`.
- [ ] C3 Playwright flows (Section 7.4).
- [ ] C4 README updates: legal note, Vault `phi_key` setup, licensed-pharmacist setup, register export procedure, the Supabase website workflow. Tag `phase-4-done`.

## 9. Acceptance criteria (all must be true)

1. Rx and controlled items cannot be sold without a verified, unexpired, matching prescription, a licensed pharmacist (logged in or by PIN), and counseling confirmation where required; each failure shows a clear message and the database returns the matching code.
2. Prescription quantities and refills are accounted exactly: partial dispensing works, over-dispensing fails, a void restores quantities, and concurrent sales of the last remaining quantity result in exactly one success.
3. Every controlled movement (receipt, dispense, reversal, adjustment, write-off, transfer) has an append-only register row with a correct running balance; `check_controlled_integrity()` and `check_stock_integrity()` are empty after all tests and scripts.
4. The register cannot be changed or deleted by any role, including through the dashboard as `authenticated`; corrections are reversal rows.
5. Allergy conflicts are detected from structured ingredient data and require acknowledgment; cashiers never see allergy reaction text or sensitive fields.
6. Near-expiry sales require acknowledgment enforced by the server.
7. Sensitive fields are stored encrypted; audit rows contain no sensitive values; every view of sensitive data or a prescription image is logged.
8. A cashier cannot read prescriptions, the register, allergies, access logs or audit logs, and cannot read `rx-scans` objects directly; branch A never sees branch B data.
9. Rx and controlled sales cannot be refunded (unless the setting allows it); same-shift voids reverse everything correctly.
10. Receipts show the Rx number and dispensing pharmacist on Rx lines.
11. `typecheck`, `lint`, Vitest, Playwright and `next build` pass, every SQL test script shows `PASS`, and every new screen works in light and dark mode at 1024px and 1440px.

## 10. Pitfalls (read before coding)

- Do not put compliance rules only in the UI. A direct RPC call must fail the same way.
- A licensed pharmacist is a **flag plus license number**, not just a role. Test the case of a manager who is not licensed.
- Never copy sensitive columns into `audit_logs`, logs, error messages or analytics. Redact in the trigger.
- Cashiers must not be able to infer allergy details: return only the conflict warning with ingredient and severity, never the reaction text or the full allergy list.
- Do not grant broad `select` on `storage.objects` for `rx-scans`; use signed URLs from a server action after a permission check.
- The trigger that writes automatic register rows must skip `sale` and void/refund `return` movements, or entries will be duplicated.
- `controlled_balances` rows serialize concurrent dispensing per product; keep the lock order from decision 11 to avoid deadlocks.
- Replacing `checkout_sale` with `create or replace` must keep the idempotency, FEFO, pricing and payment behavior from Phase 3 unchanged; re-run all Phase 3 tests after A4 and they must still show `PASS`.
- `pgp_sym_encrypt` and the Vault key must be schema-qualified inside `SECURITY DEFINER` functions; never expose the key to the client or log it.
- Defaults for validity days, counseling and ID types are placeholders; say so in the README and the settings screen.
- Never edit a migration that is already applied; add a new file. Seed data, concurrency and storage scripts run only on the dev project.
