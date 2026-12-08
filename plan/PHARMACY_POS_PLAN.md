# Pharmacy POS: Implementation Plan (Next.js + Supabase + shadcn/ui)

> Hand this file to Codex as the single source of truth. Companion file: `tailadmin-tokens.css` (design tokens, copy into `src/app/tailadmin-tokens.css`).

## 0. Instructions for Codex (read first)

Copy this section into `AGENTS.md` at the repo root.

1. Work **one phase at a time** (Section 20). Finish a phase's acceptance criteria before starting the next. Commit after each task with a clear message.
2. **Money and stock rules live only in Postgres functions.** The TypeScript cart math is a display preview. The server never trusts client totals.
3. **Never write directly** to `sales`, `sale_items`, `payments`, `stock_movements`, `stock_levels`, `batches` quantities, or `controlled_drug_register` from the app. Use the RPC functions in Section 7.5.
4. **Row Level Security is on for every table, default deny.** Every new table gets RLS and a pgTAP test in the same migration PR.
5. Server Components by default. Add `"use client"` only for the POS terminal and interactive widgets.
6. Every mutation is a Server Action: validate with Zod, check permission, call an RPC, return a typed result. No business logic in components.
7. The Supabase **service role key** is server-only. Never prefix it with `NEXT_PUBLIC_`. Server modules that use it import `server-only`.
8. All DDL goes in `supabase/migrations/*.sql` (create with `supabase migration new <name>`). After every migration run `npm run db:types`.
9. Use TailAdmin tokens (Section 5). No hard-coded hex colors, no inline `style`. Every styled element has a `dark:` variant. Use logical utilities (`ms-*`, `me-*`, `start-*`, `text-start`).
10. Do not add dependencies outside the list in Section 2 without asking.
11. If a requirement here is ambiguous or conflicts with local law, **stop and ask**; do not guess on tax, discount or controlled-drug rules.
12. Definition of done for any task: types pass (`tsc`), lint passes, tests for the change exist and pass, no console errors, works in light and dark mode at 1024px and 1440px widths.

## 1. Product Summary

A fast, compliant, multi-branch point-of-sale and inventory system for pharmacies.

**"High-converting" means** turning every customer at the counter into a completed, accurate, ideally larger sale with the fewest seconds and clicks.

| Goal | How it is delivered | Target |
|---|---|---|
| Faster checkout | Barcode-first UI, hotkeys, local search, instant cart | Average transaction under 45 s |
| Fewer lost sales | Held carts, stock substitutes, out-of-stock capture | Void rate under 2% |
| Higher basket | Generic substitutes, complementary prompts, quantity breaks | +8 to 12% average basket |
| Repeat customers | Profiles, refill reminders, loyalty | Higher 30-day return rate |
| Zero compliance errors | Rx enforcement, FEFO batches, expiry blocking, audit trail | 0 expired items sold |
| Reliability | Offline-tolerant PWA with idempotent sync | Sales never blocked by network |

Primary users: cashier, pharmacist, inventory clerk, manager, owner.

Default locale assumptions (make configurable in `settings`): currency PHP, timezone Asia/Manila, English UI.

## 2. Locked Tech Stack

| Concern | Choice |
|---|---|
| Framework | Next.js (current stable, App Router), React, TypeScript `strict` |
| Styling | Tailwind CSS v4 (tokens in CSS, **no** `tailwind.config.js`) |
| UI kit | shadcn/ui (Radix), restyled with TailAdmin tokens |
| Fonts | Work Sans (headings, numbers, buttons) and Open Sans (body), via `next/font/google` |
| Backend | Supabase: Postgres, Auth, Row Level Security, Storage, Realtime, Edge Functions, `pg_cron` |
| Data access | `@supabase/supabase-js`, `@supabase/ssr`; generated types via Supabase CLI |
| Validation | Zod (schemas shared by client and server) |
| Forms | React Hook Form + `@hookform/resolvers` |
| Client state | Zustand (cart, terminal), TanStack Query (server state) |
| Tables | TanStack Table (+ TanStack Virtual for long lists) |
| Charts | Recharts via shadcn chart, or `react-apexcharts` (loaded with `dynamic`, `ssr: false`) |
| Local search | MiniSearch (client catalog search) |
| Offline | Serwist (service worker) + Dexie (IndexedDB) |
| Toasts / theme | `sonner`, `next-themes` (class strategy) |
| Rate limiting | Upstash Ratelimit (optional) |
| Tests | Vitest, Testing Library, Playwright, pgTAP (`supabase test db`) |
| Quality | ESLint, Prettier, `tsc --noEmit`, Husky + lint-staged |
| Monitoring | Sentry |
| Hosting | Vercel or Docker (`output: 'standalone'`); Supabase region Singapore (ap-southeast-1) |

## 3. Repository Layout

```text
pharmacy-pos/
├── AGENTS.md                         # copy of Section 0
├── src/
│   ├── app/
│   │   ├── (auth)/login/page.tsx
│   │   ├── (app)/                    # back-office shell: sidebar + header
│   │   │   ├── layout.tsx
│   │   │   ├── dashboard/  products/  inventory/  purchasing/
│   │   │   ├── prescriptions/  customers/  reports/  settings/
│   │   ├── (pos)/pos/                # full-screen terminal
│   │   │   ├── layout.tsx            # auth + open-shift guard, no sidebar
│   │   │   └── page.tsx
│   │   ├── receipts/[saleId]/page.tsx   # thermal print view
│   │   ├── api/sync/offline-sales/route.ts
│   │   ├── manifest.ts
│   │   ├── sw.ts                     # Serwist service worker
│   │   ├── globals.css
│   │   └── tailadmin-tokens.css
│   ├── features/                     # one folder per module
│   │   ├── pos/
│   │   │   ├── components/  (Terminal, ProductSearch, Cart, CartLine, PaymentDialog,
│   │   │   │                 CustomerPicker, RxDialog, ManagerPinDialog, HeldCarts, ShiftBar)
│   │   │   ├── store.ts      (Zustand cart)
│   │   │   ├── actions.ts    (Server Actions)
│   │   │   ├── schema.ts     (Zod)
│   │   │   ├── hooks/        (useScanner, useHotkeys, useOnline)
│   │   │   └── offline/      (db.ts Dexie, outbox.ts, sync.ts, catalog.ts)
│   │   └── products/ inventory/ purchasing/ prescriptions/ customers/ reports/ shifts/ admin/
│   │       # each: components/, queries.ts, actions.ts, schema.ts
│   ├── components/
│   │   ├── ui/                       # shadcn primitives
│   │   ├── layout/                   # Sidebar, Header, PosShell
│   │   ├── data-table/               # TanStack-based table
│   │   └── charts/
│   ├── lib/
│   │   ├── supabase/                 # client.ts, server.ts, middleware.ts, admin.ts (server-only)
│   │   ├── money.ts                  # integer-centavo helpers
│   │   ├── permissions.ts            # role -> permission map
│   │   ├── search.ts
│   │   └── print/                    # escpos.ts, receipt.ts
│   ├── config/nav.ts                 # typed sidebar menu with required permission
│   ├── types/database.types.ts       # generated
│   └── middleware.ts                 # session refresh + route guards (proxy.ts in Next.js 16)
├── supabase/
│   ├── config.toml
│   ├── migrations/
│   ├── functions/                    # Edge Functions: sms, email, refill-reminders
│   ├── tests/                        # pgTAP
│   └── seed.sql
├── tests/e2e/                        # Playwright
└── public/icons/
```

## 4. Environment and Setup

`.env.local` (and the same names in Vercel/Docker):

```text
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SERVICE_ROLE_KEY=          # server only
UPSTASH_REDIS_REST_URL=             # optional
UPSTASH_REDIS_REST_TOKEN=           # optional
SENTRY_DSN=
```

Bootstrap commands:

```bash
npx create-next-app@latest pharmacy-pos --typescript --tailwind --eslint --app --src-dir --import-alias "@/*"
cd pharmacy-pos
npx shadcn@latest init
npx shadcn@latest add button input label select combobox command dialog sheet dropdown-menu \
  popover tabs table badge card avatar checkbox switch radio-group textarea separator skeleton \
  tooltip sonner form calendar scroll-area pagination chart
npm i @supabase/supabase-js @supabase/ssr zod react-hook-form @hookform/resolvers zustand \
  @tanstack/react-query @tanstack/react-table @tanstack/react-virtual minisearch dexie next-themes \
  server-only @serwist/next serwist
npm i -D supabase vitest @testing-library/react @testing-library/jest-dom playwright prettier \
  husky lint-staged
npx supabase init
npx supabase start
```

`package.json` scripts to add:

```json
{
  "db:types": "supabase gen types typescript --local > src/types/database.types.ts",
  "db:reset": "supabase db reset",
  "db:test": "supabase test db",
  "typecheck": "tsc --noEmit",
  "test": "vitest run",
  "e2e": "playwright test"
}
```

## 5. Design System

### 5.1 Fonts

```tsx
// src/app/layout.tsx
import { Work_Sans, Open_Sans } from 'next/font/google';
import { ThemeProvider } from 'next-themes';

const workSans = Work_Sans({ subsets: ['latin'], variable: '--font-work-sans', display: 'swap' });
const openSans = Open_Sans({ subsets: ['latin'], variable: '--font-open-sans', display: 'swap' });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${workSans.variable} ${openSans.variable}`} suppressHydrationWarning>
      <body>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>{children}</ThemeProvider>
      </body>
    </html>
  );
}
```

- `font-heading` (Work Sans 600/700): page titles, totals, buttons, KPI numbers. Money uses `tabular-nums`.
- `font-body` (Open Sans): everything else. Default on `body`.
- `font-mono`: batch numbers and receipt previews.

### 5.2 Tokens and shadcn mapping

```css
/* src/app/globals.css */
@import 'tailwindcss';
@import './tailadmin-tokens.css';
```

`tailadmin-tokens.css` (provided) contains the TailAdmin `@theme` scales (`brand`, `gray`, `success`, `error`, `warning`, `blue-light`, `orange`), breakpoints, text sizes, shadows, z-index tokens, the Work Sans / Open Sans font tokens, and a mapping from shadcn's CSS variables (`--background`, `--primary`, `--border`, ...) to those tokens for light and dark mode. After `shadcn init`, delete the color variables shadcn generates in `globals.css` so the token file is the only source.

### 5.3 Meaning of color

| Token | Used for |
|---|---|
| `success` | In stock, paid, completed |
| `warning` | Low stock, near expiry (under 90 days), held |
| `error` | Expired, blocked, voided, validation errors |
| `blue-light` | Prescription (Rx) items |
| `orange` | Controlled drugs |
| `brand` | Primary actions, active navigation, focus |

### 5.4 UI rules

- Terminal designed for **1024px landscape tablets first**, then 1280px and wider.
- Touch targets at least 44px. Primary **Pay** button bottom-end of the cart panel.
- Sidebar widths (back office): 90px collapsed, 290px expanded (TailAdmin).
- Provide a large-text option and light/dark theme toggle.
- Build once, reuse: `DataTable`, `StatCard`, `Kbd`, `EmptyState`, `ConfirmDialog`, `Money` (formats centavos), `PermissionGate`.

## 6. Authentication, Roles and Permissions

- **Supabase Auth**, email + password, **invite-only** (disable public sign-ups). Admins create staff through a Server Action using the service role (`auth.admin.inviteUserByEmail`).
- `@supabase/ssr` stores the session in HttpOnly cookies. `middleware.ts` refreshes the session and redirects unauthenticated users to `/login`.
- A **Custom Access Token Hook** puts `branch_id` and `app_role` into the JWT (see Section 7.4). RLS and the app read these claims.
- Quick unlock and manager override use a **PIN** (`profiles.pin_hash`, bcrypt via `pgcrypto`), verified by the `verify_manager_pin` RPC. The cashier stays logged in.

Permission keys (defined once in `src/lib/permissions.ts`, mirrored in SQL checks):

| Role | Permissions |
|---|---|
| cashier | `pos.sell`, `pos.hold`, `shift.open`, `shift.close`, `customer.read`, `discount.manual.low` |
| pharmacist | cashier + `rx.verify`, `controlled.dispense`, `counseling.log`, `customer.manage` |
| inventory_clerk | `product.read`, `stock.receive`, `stock.adjust`, `stock.count`, `stock.transfer`, `po.manage` |
| manager | all of the above + `sale.void`, `sale.refund`, `price.override`, `discount.manual.high`, `report.view`, `product.manage`, `writeoff.approve` |
| owner | all + `report.financial`, `user.manage`, `branch.manage`, `settings.manage`, `audit.view`, multi-branch access |

Sensitive actions (void, refund, price override, stock adjust, write-off) require a reason text and are audit-logged by trigger.

## 7. Database (Supabase Postgres)

### 7.1 Conventions

- UUID primary keys (`default gen_random_uuid()`), `timestamptz`, `numeric(12,2)` for money (arithmetic in TypeScript uses integer centavos through `lib/money.ts`).
- `branch_id` on every operational table; index every foreign key and every `branch_id`.
- Soft delete (`deleted_at`) on `products`, `customers`, `suppliers`.
- `created_at`, `updated_at` (trigger) on all tables.
- Enable extensions: `pgcrypto`, `pg_trgm`, `pg_cron`.

### 7.2 Tables

**Organization and access**

- `branches`: id, name, code (unique), address, phone, license_no, pharmacist_in_charge, tax_id, timezone, is_active
- `profiles`: id (= `auth.users.id`), branch_id, full_name, pin_hash, is_active, last_login_at
- `user_roles`: user_id, role (`cashier | pharmacist | inventory_clerk | manager | owner`), branch_id (null for owner)
- `settings`: branch_id nullable, key, value jsonb (currency, tax rates, receipt footer, discount caps, minimum shelf life, near-expiry days)
- `audit_logs`: id, user_id, branch_id, action, table_name, row_id, old_values jsonb, new_values jsonb, ip, created_at. Written by triggers. **Revoke update and delete.**

**Catalog**

- `categories`: id, parent_id, name, slug
- `manufacturers`: id, name
- `active_ingredients`: id, name
- `products`: id, sku, barcode, brand_name, generic_name, strength, dosage_form, pack_size, base_unit_id, category_id, manufacturer_id, rx_class (`otc | rx | controlled`), requires_pharmacist (bool), is_cold_chain (bool), reorder_level, reorder_qty, cost_price, selling_price, vat_type (`vatable | exempt | zero`), image_path, is_active, deleted_at
- `product_ingredients`: product_id, active_ingredient_id, amount
- `product_barcodes`: id, product_id, barcode (unique, multiple per product)
- `product_units`: id, product_id, unit_name (box, strip, tablet), conversion_factor, price
- `product_relations`: product_id, related_id, type (`complementary | upsell | substitute`)

**Inventory**

- `batches`: id, product_id, branch_id, batch_no, expiry_date, cost_price, received_at, supplier_id, unique (branch_id, product_id, batch_no)
- `stock_levels`: id, branch_id, product_id, batch_id, quantity (unique on branch_id + batch_id; check `quantity >= 0`)
- `stock_movements`: id, branch_id, product_id, batch_id, type (`purchase | sale | return | adjustment | transfer_in | transfer_out | expiry_writeoff | damage`), quantity (signed), reference_type, reference_id, user_id, notes, created_at
- `stock_counts`, `stock_count_items`: cycle counts and variances
- `stock_transfers`, `stock_transfer_items`: inter-branch

Rule: `stock_levels` is maintained **only** by a trigger on `stock_movements`. Nothing edits quantity directly.

**Purchasing**

- `suppliers`: id, name, contact, terms, license_no, deleted_at
- `purchase_orders`, `purchase_order_items`
- `goods_receipts`, `goods_receipt_items`: batch_no, expiry_date, qty, cost
- `supplier_invoices`, `supplier_payments`

**Customers and growth**

- `customers`: id, name, phone, email, birthdate, address, allergies text (encrypted), chronic_conditions text (encrypted), loyalty_points, senior_id_no, pwd_id_no, consent_at, deleted_at
- `promotions`: id, name, type (`percent | fixed | bogo | bundle | qty_break`), rules jsonb, starts_at, ends_at, branch_ids uuid[]
- `coupons`, `loyalty_transactions`, `refill_reminders`

**Sales**

- `sales`: id, branch_id, shift_id, cashier_id, customer_id, receipt_no (unique per branch), status (`held | completed | voided | refunded`), subtotal, discount_total, vat_amount, vatable_sales, vat_exempt_sales, grand_total, amount_paid, change_due, notes, idempotency_key (unique), completed_at
- `sale_items`: id, sale_id, product_id, batch_id, unit_id, qty, unit_price, discount_amount, vat_amount, line_total, cost_snapshot
- `payments`: id, sale_id, method (`cash | card | gcash | maya | bank_transfer | hmo | credit`), amount, reference_no
- `sale_discounts`: id, sale_id, sale_item_id nullable, type (`senior | pwd | promo | manual | coupon`), rate, amount, id_no, approved_by
- `held_carts`: id, branch_id, cashier_id, payload jsonb, created_at
- `refunds`, `refund_items`: reason, approved_by, restock (bool)

**Prescriptions and compliance**

- `prescribers`: id, name, prc_license_no, s2_license_no, clinic, phone
- `prescriptions`: id, customer_id, prescriber_id, rx_date, image_path, notes, status
- `prescription_items`: prescription_id, product_id, prescribed_qty, dispensed_qty, refills_allowed, refills_used
- `dispensing_logs`: sale_item_id, prescription_id, pharmacist_id, counseling_done (bool), verified_at
- `controlled_drug_register`: sale_item_id, product_id, batch_id, qty, customer_name, id_presented, prescriber_id, rx_serial_no, pharmacist_id, created_at. **Append-only.**

**Cash**

- `registers`: id, branch_id, name
- `shifts`: id, register_id, cashier_id, opened_at, opening_cash, closed_at, expected_cash, counted_cash, variance
- `cash_movements`: shift_id, type (`pay_in | pay_out | drop`), amount, reason

### 7.3 Indexes

- `batches (expiry_date) where quantity > 0` (partial; maintain via `stock_levels` join or a quantity column)
- `sales (branch_id, completed_at desc)`
- GIN trigram on `products (brand_name || ' ' || generic_name)` using `gin_trgm_ops`
- Unique `product_barcodes (barcode)`, unique `sales (branch_id, receipt_no)`, unique `sales (idempotency_key)`

### 7.4 JWT claims and RLS

```sql
-- Custom Access Token Hook: enable under Auth > Hooks in Supabase
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb language plpgsql stable as $$
declare claims jsonb; r record;
begin
  select ur.role, coalesce(ur.branch_id, pr.branch_id) as branch_id
    into r
    from public.profiles pr
    join public.user_roles ur on ur.user_id = pr.id
   where pr.id = (event->>'user_id')::uuid and pr.is_active
   limit 1;
  claims := event->'claims';
  if r.role is not null then
    claims := jsonb_set(claims, '{app_role}', to_jsonb(r.role));
    claims := jsonb_set(claims, '{branch_id}', coalesce(to_jsonb(r.branch_id), 'null'::jsonb));
  end if;
  return jsonb_set(event, '{claims}', claims);
end $$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.custom_access_token_hook to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook from authenticated, anon, public;
grant select on public.profiles, public.user_roles to supabase_auth_admin;
-- add RLS policies letting supabase_auth_admin select both tables

create function public.jwt_role() returns text language sql stable as
$$ select auth.jwt() ->> 'app_role' $$;
create function public.jwt_branch() returns uuid language sql stable as
$$ select nullif(auth.jwt() ->> 'branch_id', '')::uuid $$;
```

Policy pattern (apply to every operational table):

```sql
alter table public.sales enable row level security;

create policy sales_select on public.sales for select to authenticated
  using (branch_id = public.jwt_branch() or public.jwt_role() = 'owner');
-- No insert, update or delete policies: sales are written only by checkout_sale / refund_sale.
```

Storage buckets and policies: `rx-scans` (private), `product-images` (public read, manager write), `receipts` (private), `exports` (private). Path convention `<branch_id>/<yyyy>/<file>`; policies compare the first path segment to `jwt_branch()`.

### 7.5 RPC functions (all set `search_path = ''`, check `auth.uid()` and role, lock rows with `FOR UPDATE`)

| Function | Responsibility |
|---|---|
| `checkout_sale(p_payload jsonb, p_idempotency_key uuid) returns jsonb` | The only way to complete a sale (below) |
| `receive_goods(p_receipt jsonb)` | Create batches, `purchase` movements, update weighted-average cost, supplier payable |
| `refund_sale(p_sale_id uuid, p_items jsonb, p_reason text, p_restock bool)` | Refund, optional restock (sealed, non-cold-chain, non-controlled only), approval check |
| `void_sale(p_sale_id uuid, p_reason text)` | Manager only, reverses stock |
| `adjust_stock(p_batch_id uuid, p_delta numeric, p_type text, p_reason text)` | Adjustments, damage, expiry write-off (approval above threshold) |
| `transfer_stock(...)` | Two linked movements in one transaction |
| `verify_manager_pin(p_user_id uuid, p_pin text) returns boolean` | Rate-limited PIN check |
| `next_receipt_no(p_branch uuid) returns text` | Gapless numbering with an advisory lock |
| `open_shift(...)`, `close_shift(...)` | Cash accounting and Z-report data |
| `price_line(...)` | Price, discount and VAT resolution (promo, then tier, then unit, then base) |

`checkout_sale` payload shape and steps:

```jsonc
{
  "shift_id": "uuid",
  "customer_id": "uuid | null",
  "prescription_id": "uuid | null",
  "items": [{ "product_id": "uuid", "unit_id": "uuid", "qty": 2, "batch_id": "uuid | null", "manual_discount": 0 }],
  "discounts": [{ "type": "senior", "id_no": "..." }],
  "payments": [{ "method": "cash", "amount": 500.00, "reference_no": null }]
}
```

1. If a sale with this `idempotency_key` exists, return it (safe replay).
2. Verify role, open shift, branch match.
3. For each item: lock candidate batches `FOR UPDATE`, allocate **FEFO**, reject expired batches, reject insufficient stock, enforce `rx_class` (needs verified prescription and `rx.verify` or `controlled.dispense`), enforce customer allergy conflicts (warn flag returned).
4. Re-price every line with `price_line`; compute VAT split; apply discounts within the role's caps.
5. Validate payments cover `grand_total`; compute change.
6. Insert `sales`, `sale_items`, `payments`, `sale_discounts`, `dispensing_logs`, `controlled_drug_register` rows; insert `stock_movements` (type `sale`, negative); award loyalty points.
7. Return `{ sale_id, receipt_no, totals, warnings }`.

### 7.6 Triggers

- `stock_movements` AFTER INSERT: apply signed quantity to `stock_levels` (create row if missing, error if result is negative).
- Audit triggers on `products`, `batches`, `stock_movements`, `sales`, `refunds`, `customers`, `user_roles`, `settings`.
- `updated_at` maintenance on every table.
- Block UPDATE/DELETE on `audit_logs` and `controlled_drug_register`.

### 7.7 Scheduled jobs (`pg_cron` and Edge Functions)

- Daily: flag batches at 180, 90 and 30 days to expiry; create reorder suggestions from `reorder_level`.
- Hourly: refresh report materialized views.
- Nightly: integrity check, `stock_levels` must equal the sum of `stock_movements`; alert on mismatch.
- Daily: `refill_reminders` due today become SMS/email through Edge Functions.

### 7.8 Realtime

Publish `stock_levels` and `sales` to `supabase_realtime`. Clients subscribe per branch (filter `branch_id=eq.<id>`) and invalidate TanStack Query caches on events.

## 8. Application Code Conventions

```ts
// features/inventory/actions.ts
'use server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/permissions';

const schema = z.object({ batchId: z.string().uuid(), delta: z.number().int(), reason: z.string().min(3) });

export async function adjustStock(input: unknown) {
  const data = schema.parse(input);
  await requirePermission('stock.adjust');
  const supabase = await createClient();
  const { data: result, error } = await supabase.rpc('adjust_stock', {
    p_batch_id: data.batchId, p_delta: data.delta, p_type: 'adjustment', p_reason: data.reason,
  });
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const, result };
}
```

- Server Actions return a discriminated result (`{ ok: true, ... } | { ok: false, error }`), never throw to the UI for expected errors.
- Queries live in `queries.ts` per feature, use the server Supabase client, and select only the columns needed (use embedded selects or views, no N+1).
- Reference data (categories, settings, tax rates) is cached with Next.js cache tags and revalidated on change.
- A new back-office screen = page under `(app)`, entry in `config/nav.ts` with its required permission, `generateMetadata`, `loading.tsx` skeleton.

## 9. POS Terminal Specification

Route: `/pos`. Layout `(pos)/layout.tsx`: requires auth and an **open shift** (otherwise redirect to the open-shift screen). Full screen, no sidebar.

### 9.1 Layout (landscape, 1024px and up)

- **Top bar:** branch, cashier avatar, shift status, connectivity indicator and queued-sale count, held-carts button with count badge, theme toggle, clock.
- **Left (60%):** global search/scan field (always focused), category chips, favorites grid, result list (brand, generic, strength, form, stock, price, badges).
- **Right (40%):** cart card with line items, quantity steppers, per-line discount, customer chip, totals, large green **Pay** button.
- **Bottom bar:** hotkey legend using `Kbd`.
- **Dialogs (shadcn Dialog):** payment, Rx verification, manager PIN, batch override, hold/resume, customer picker, shift close.

### 9.2 Hotkeys

| Key | Action |
|---|---|
| F2 | Focus search/scan |
| F4 | Customer picker |
| F6 | Discount dialog |
| F8 | Hold cart |
| F9 | Pay |
| Esc | Cancel dialog / clear search |
| `*` after a number | Quantity multiplier (`5*` then scan) |
| Delete | Remove selected line |
| Up / Down | Select cart line |

### 9.3 Speed behaviors

- `useScanner`: detect fast keystroke bursts (under about 30 ms between keys) ending in Enter, then call `addByBarcode()`. Never steal focus from open dialogs.
- Search: local MiniSearch over the IndexedDB catalog snapshot (100 ms debounce, target under 50 ms), fall back to server trigram search if the local catalog is empty or stale.
- Cart state in Zustand and persisted to IndexedDB so a refresh never loses a cart.
- Auto-suggest the FEFO batch for each line; the cashier only intervenes for an override.
- Smart tender buttons: exact amount, nearest bills, custom; split payments supported.
- Before taking payment, re-price on the server (`preview_cart` RPC or the same `price_line`) and show any difference.
- After checkout: success screen with **New Sale** focused; receipt prints automatically if enabled.

### 9.4 Conversion features

- **Substitution panel** when an item is low or out of stock: cheaper or available generics from `product_relations` (type `substitute`) with a one-tap swap.
- **Complementary strip** under the cart from `product_relations` and top co-purchased items.
- **Quantity-break prompt**: "Add 2 more strips to save 10%."
- **Loyalty nudge** at payment: points earned and points to next reward.
- **Refill capture** for chronic meds: one tap to set a reminder.
- **Out-of-stock capture**: "Notify customer" or "Create special order".
- **Senior/PWD one-tap discount** with ID capture.
- **Digital receipt** (SMS or email) beside print.

### 9.5 Safety interlocks (enforced in `checkout_sale`, mirrored in the UI)

- Rx item: blue badge, checkout blocked until a prescription is linked and verified by a user with `rx.verify`.
- Controlled drug: requires pharmacist PIN, prescriber license, ID capture, and an automatic `controlled_drug_register` row.
- Allergy check against `customers.allergies`; show a visible warning (not silent).
- Expired batch can never be allocated. Near-expiry (under the configured days) shows an amber flag and requires acknowledgment.
- Interaction and duplicate-therapy warnings: phase 2 via a drug database integration.

## 10. Core Workflows

**Checkout:** open shift → add items (FEFO suggested) → attach customer (required for Rx) → verify Rx if any → payments → `checkout_sale` → receipt → New Sale.

**Receiving stock:** PO (optional) → goods receipt screen (scan product, batch no, expiry, qty, cost) → reject expiry shorter than configured minimum shelf life → `receive_goods` (`purchase` movements, weighted-average cost update, supplier payable).

**Returns:** look up by receipt number → select items and reason → manager approval above threshold → restock only if sealed and not cold chain or controlled → refund to original method or store credit via `refund_sale`.

**Shift close:** count cash by denomination → system computes expected cash (opening + cash sales − refunds ± pay in/out) → variance recorded → Z-report generated and printed.

**Expiry management:** daily job flags batches; the expiry board offers return to supplier, discount promo, or write-off. Write-offs create movements and need manager approval.

**Stock count:** create count → scan and enter counted quantities → review variances → manager approves → `adjustment` movements.

## 11. Pricing, Tax and Discounts

- Price resolution order in `price_line`: promotion → customer tier → unit price → base price.
- VAT per product (`vatable | exempt | zero`). Store `vatable_sales`, `vat_exempt_sales` and VAT separately for receipts.
- Philippines context: Senior Citizen and PWD discounts (20% plus VAT exemption on qualifying items under current law) need ID details. **Verify current rules and BIR receipt requirements with an accountant before launch.** Keep rates and caps in `settings`, not in code.
- Promotions engine reads `rules jsonb`, so new promo types need no schema change.
- Manual discounts capped by role (for example cashier max 5%) from `settings`.

## 12. Back-Office Screens (routes under `(app)`)

| Route | Screen | Permission |
|---|---|---|
| `/dashboard` | Live KPIs: today's sales, transactions, average basket, hourly heatmap, low stock, near expiry, top sellers | `report.view` |
| `/products` | List, create/edit, barcodes, units, substitutes | `product.read` / `product.manage` |
| `/inventory` | Stock overview, batches, expiry board, adjustments, counts, transfers | `stock.*` |
| `/purchasing` | Suppliers, POs, goods receipts, supplier payables | `po.manage` |
| `/prescriptions` | Prescription list, verification, controlled drug register | `rx.verify` |
| `/customers` | List, profile, allergies, refill queue, loyalty | `customer.read` |
| `/reports` | Sales, inventory, financial, compliance, customer reports | `report.view` |
| `/settings` | Branches, users and roles, taxes, receipt template, hardware, promotions | `settings.manage` |
| `/pos` | Terminal (Section 9) | `pos.sell` |

## 13. Reports

- **Sales:** by day, cashier, category, payment method, branch.
- **Inventory:** stock valuation, slow movers, dead stock, reorder suggestions, ABC analysis, FEFO compliance.
- **Financial:** gross margin by product and category, VAT summary, cash variance, supplier payables.
- **Compliance:** controlled drug register, Rx dispensing log, audit trail export.
- **Customer:** refill due list, top customers, loyalty liability.
- Heavy reports use SQL views or materialized views, and exports go to the `exports` bucket with a signed URL (CSV/PDF).
- Dashboard charts read from views (`daily_sales`, `hourly_heatmap`) in Server Components; Realtime refreshes live tiles.

## 14. Hardware and Printing

- **Barcode scanner:** USB HID keyboard-wedge (no drivers); camera scanning on mobile via `BarcodeDetector` or ZXing.
- **Receipt printer:** ESC/POS 80mm. Primary path: Web Serial/WebUSB from `lib/print/escpos.ts`. Fallback: QZ Tray, then browser print of `/receipts/[saleId]` with a thermal stylesheet (`@page { size: 80mm auto; margin: 0 }`).
- **Cash drawer:** opened with the printer kick pulse.
- **Customer display (optional):** second window via `BroadcastChannel`.
- **Payments:** card terminal or QR wallets (GCash, Maya) through a gateway webhook at `app/api/webhooks/payments` with reconciliation.
- **Messaging:** SMS and email receipts and refill reminders through Edge Functions.
- Hardware settings (printer type, paper width, auto-print) live in `settings` per register.

## 15. Offline and Resilience

- PWA: `manifest.ts` and a Serwist service worker cache the app shell, fonts and icons.
- Catalog snapshot (products, barcodes, prices, stock levels) stored in IndexedDB via Dexie and refreshed every few minutes and on reconnect.
- When offline, the terminal queues each sale in a Dexie **outbox** with a client-generated UUID (the idempotency key) and an offline receipt number prefix (for example `OFF-<register>-<n>`).
- On reconnect, replay `checkout_sale` in order. The unique idempotency key makes retries safe. Sales that fail (for example stock sold elsewhere) go to a manager **review queue**.
- Rx and controlled drug sales are blocked offline unless an explicit manager setting allows them.
- Always show a connectivity indicator and the queued-sale count.

## 16. Security Checklist

- HTTPS only; security headers and a Content Security Policy in `next.config`.
- HttpOnly session cookies; Server Actions use Next.js origin checks.
- Rate-limit login and PIN endpoints (Supabase Auth limits plus Upstash Ratelimit on the PIN action).
- Encrypt sensitive customer fields (allergies, conditions, ID numbers) with `pgcrypto` or Supabase Vault; restrict column access by role.
- Private bucket plus short-lived signed URLs for prescription images; storage RLS by branch.
- Immutable audit logs and controlled drug register.
- Backups: Supabase daily backups plus point-in-time recovery on a paid plan; restore test each quarter.
- Privacy: consent capture, retention policy, export and delete flow aligned with applicable law (Philippine Data Privacy Act if operating there).
- Secrets in environment variables only; run `npm audit` and a dependency scan in CI.

## 17. Performance Budgets

| Metric | Target |
|---|---|
| Local product search | under 50 ms |
| Add to cart | under 50 ms |
| Checkout function commit | under 500 ms |
| INP on terminal | under 200 ms |
| Terminal JS bundle (gzipped) | under 250 KB |

Techniques: code-split the terminal, virtualize long lists (TanStack Virtual), memoize cart lines, cache reference data with tags, cursor pagination for big tables, review `pg_stat_statements`, run `EXPLAIN` on `checkout_sale` with realistic data.

## 18. Testing Strategy

- **Unit (Vitest):** `money.ts`, tax and discount helpers, FEFO preview, Zod schemas.
- **Database (pgTAP):** `checkout_sale` happy path, insufficient stock, expired batch, Rx block, idempotent replay, refunds, RLS isolation (cashier in branch A cannot read branch B), audit triggers, append-only tables.
- **Component (Testing Library):** cart, payment dialog, Rx dialog with Supabase mocked.
- **Concurrency:** two sessions sell the last unit; exactly one succeeds and the other gets a clean error.
- **E2E (Playwright):** scanner simulation (fast typing + Enter), hotkeys, full checkout, receipt print view, offline queue and replay.
- **Data integrity:** nightly job compares `stock_levels` to movement sums.
- **CI (GitHub Actions):** `tsc`, ESLint, Vitest, `supabase db lint`, `supabase test db`, Playwright, `next build`.

## 19. Deployment

- Environments: local (`supabase start` + `next dev`), staging (separate Supabase project + Vercel preview), production.
- Web: Vercel, or Docker with `output: 'standalone'` on a VPS, in the same region as Supabase (Singapore).
- CI runs `supabase db push` before deploying the app. Write migrations so the previous app version keeps working (add first, remove later).
- Monitoring: Sentry, Supabase logs and advisors, uptime checks, alerts on failed `pg_cron` and Edge Function runs, and on stock integrity failures.
- Rollback: redeploy the previous build; fix the database forward or recover with point-in-time recovery.

## 20. Phased Roadmap with Tasks and Acceptance Criteria

### Phase 0: Discovery and spike (1 week)

- [ ] Confirm country, tax and pharmacy regulations, number of branches and terminals, printer and scanner models.
- [ ] Create the Supabase project (Singapore) and local stack.
- [ ] Spike: access-token hook adds `app_role` and `branch_id`; one RLS policy works; a stub `checkout_sale` passes a two-session concurrency test.

**Accept:** the spike's pgTAP tests pass; claims appear in the JWT.

### Phase 1: Foundation (2 to 3 weeks)

- [ ] Next.js app, ESLint, Prettier, Husky, Vitest, Playwright, CI.
- [ ] `shadcn init`; add `tailadmin-tokens.css`; fonts via `next/font`; `next-themes`.
- [ ] Layouts: `(auth)`, `(app)` sidebar + header, `(pos)` shell. `config/nav.ts` with permissions.
- [ ] Supabase clients (`client`, `server`, `admin`), `middleware.ts`, login page.
- [ ] Migrations: organization and access tables, RLS baseline, hook, audit trigger, `updated_at` trigger.
- [ ] Reusable UI: `DataTable`, `StatCard`, `Kbd`, `ConfirmDialog`, `Money`, `PermissionGate`, toasts.
- [ ] Admin screens: branches, users and roles (invite flow), settings.

**Accept:** invite a user, log in, see menu items per role; RLS tests prove branch isolation; light/dark both correct at 1024 and 1440 px.

### Phase 2: Catalog and inventory (3 weeks)

- [ ] Migrations and screens: categories, manufacturers, products, barcodes, units, relations.
- [ ] Batches, stock levels, movement trigger, `receive_goods`, `adjust_stock`, counts, transfers.
- [ ] Suppliers, purchase orders, goods receipts.
- [ ] Expiry board and low-stock lists.
- [ ] Product import from CSV.

**Accept:** receiving creates batches and movements; stock equals movement sums; expired batches cannot be adjusted into sale; pgTAP covers all RPCs.

### Phase 3: POS core (3 weeks)

- [ ] Open/close shift screens and RPCs.
- [ ] Terminal UI (Section 9), Zustand cart, `useScanner`, `useHotkeys`, local catalog snapshot and search.
- [ ] `price_line`, `checkout_sale`, `next_receipt_no`, held carts.
- [ ] Payment dialog (cash, card, e-wallet, split), receipts (print view + ESC/POS), Z-report.
- [ ] Voids and refunds with manager PIN.

**Accept:** a full sale completes in under 45 s using keyboard and scanner only; two terminals cannot oversell; replaying the same idempotency key does not duplicate; receipt prints on the chosen printer.

### Phase 4: Pharmacy compliance (2 weeks)

- [ ] Prescribers, prescriptions (image upload to `rx-scans`), verification dialog.
- [ ] Dispensing log, counseling flag, controlled drug register (append-only), pharmacist PIN.
- [ ] Allergy warnings; near-expiry acknowledgment.
- [ ] Audit log viewer.

**Accept:** Rx and controlled items cannot be sold without the required data; register entries cannot be edited or deleted; audit entries exist for every sensitive action.

### Phase 5: Customers and growth (2 weeks)

- [ ] Customer profiles, allergies (encrypted), senior/PWD IDs.
- [ ] Loyalty points, promotions engine, coupons.
- [ ] Refill reminders (Edge Function + SMS/email).
- [ ] Substitution panel, complementary strip, quantity-break prompts, out-of-stock capture.

**Accept:** a substitute can be swapped in one tap; reminders send on the due date; promotions apply correctly in `price_line` tests.

### Phase 6: Reports and realtime (2 weeks)

- [ ] SQL views and materialized views; dashboard; all reports in Section 13; CSV/PDF exports.
- [ ] Realtime subscriptions for stock and sales.
- [ ] Reorder suggestions and expiry alerts jobs.

**Accept:** dashboard updates within 2 s of a sale at another terminal; exports download through signed URLs; nightly integrity check runs.

### Phase 7: Offline and hardening (2 weeks)

- [ ] Serwist PWA, Dexie outbox, sync and review queue, connectivity indicator.
- [ ] Load tests, security review, accessibility pass, UAT, staff training material.
- [ ] Performance budget checks in CI.

**Accept:** with the network disabled, 50 sales queue and replay cleanly; budgets in Section 17 are met.

### Phase 8: Launch (1 week)

- [ ] Data migration (products, stock, customers), pilot branch, go-live support, rollback runbook.

**MVP cut (about 10 weeks):** Phases 1 to 3 plus a lean Phase 4 (Rx flag and block, expiry blocking, audit log).

## 21. Success Metrics After Launch

Average transaction time and items per minute; basket size and attach rate on suggested items; substitution acceptance rate; void, refund and cash variance rates; expired or near-expired write-off value; stockout lost sales (from the notify/special order flow); refill reminder conversion; loyalty enrollment and return rate; uptime and sync failure count.

## 22. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| RLS misconfiguration exposes another branch's data | Default deny, a pgTAP test per policy, `supabase db lint` in CI |
| Money and stock rules drift between UI and database | Rules only in Postgres functions; client math is a preview |
| Service role key reaches the browser | Server-only env, `server-only` imports, never `NEXT_PUBLIC_`, rotate on suspicion |
| Overselling the same batch | `FOR UPDATE` row locks in `checkout_sale`, two-session test |
| Offline sales post twice or conflict | Client UUID idempotency key, unique constraint, review queue |
| Regulatory changes (VAT, discounts, controlled drugs) | Rules in `settings`, not code; compliance review before each release |
| Slow checkout from a heavy bundle | Local catalog, code-split terminal, bundle budget in CI |
| Realtime load or Supabase plan limits | Subscribe per branch and table, fall back to polling, monitor connections and egress |
| Staff resistance | Hotkey training, pilot branch, cashier-first UX review |
| Data loss | Point-in-time recovery, tested restores, append-only logs |

## 23. Open Questions (ask the owner before building the related feature)

1. Country and tax rules (VAT, senior/PWD handling, official receipt or invoice format).
2. Number of branches, registers per branch, and whether inter-branch transfers are needed in the MVP.
3. Receipt printer model and connection type; scanner type.
4. Payment gateways to integrate (GCash, Maya, card acquirer) and HMO billing needs.
5. SMS/email provider for receipts and refill reminders.
6. Whether controlled drugs are sold at all, and which register format the regulator requires.
7. Existing product and customer data to migrate (format and size).
