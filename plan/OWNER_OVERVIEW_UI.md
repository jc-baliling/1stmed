# Owner Workspace Overview (dashboard) with shadcn KPI cards

> Design: https://claude.ai/artifact/PBdpxxX4nMsqRbs8j3MCUU (1440 px, light mode). Implement it as drawn, then add dark mode with the same tokens.
> Follows `AGENTS.md` and the Phase 2 to 5 plan files. **Supabase is used through the website**: Codex writes SQL files only and stops for the human to run them in the SQL Editor of the dev project (same loop and test format as Phase 3, Section 0.1). No `supabase` CLI, no Docker. No new npm dependencies (shadcn, Recharts through the shadcn `chart` component, TanStack already installed).

## 1. What this is

The owner's home page at `/dashboard` (nav label **Overview**). It answers "how is the business doing today" at a glance, and where to act. Visible to owner (all branches or one) and, with the margin card hidden, to managers (their branch). Cashiers and others are redirected to `/pos` or their home.

## 2. Layout (matches the design)

| Zone                                   | Content                                                                                                        |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Sidebar (256 px, collapsible to 90 px) | Logo, branch switcher ("All branches" for owner), nav from `config/nav.ts` with **Overview** active, user card |
| Header (64 px)                         | Title, today's date, **date range** select, **branch** select, **Export** button                               |
| Row 1, four KPI cards                  | Sales, Transactions, Average basket, Gross margin                                                              |
| Row 2                                  | **Sales by hour** bar chart (2/3 width), **Payment methods** breakdown (1/3)                                   |
| Row 3                                  | **Needs attention** list (1/2), **Top sellers** table (1/2)                                                    |
| Row 4                                  | **Recent sales** table with link to `/sales`                                                                   |

Responsive: at `xl` (1280) as drawn; at `lg` (1024) KPI cards go 2 by 2 and rows 2 and 3 stack; below that stack everything and the sidebar becomes a sheet. Touch targets 44 px. Page content max width 1440.

## 3. shadcn components and tokens

- Use `Card`, `CardHeader`, `CardTitle`, `CardContent`, `Badge`, `Button`, `Select`, `Table`, `Skeleton`, `Separator`, `Tooltip`, and the shadcn `chart` (`ChartContainer`, `ChartTooltip`) for the bar chart. Add any missing component with `npx shadcn@latest add <name>`.
- Create **one reusable `StatCard`** in `src/components/stat-card.tsx` (props: `label`, `value`, `delta`, `deltaTone: 'up' | 'down' | 'neutral'`, `hint`, `loading`, `href?`, optional `icon`). Never hand-build KPI cards in the page.
- Colors only from the TailAdmin tokens in `tailadmin-tokens.css` (`brand`, `success`, `error`, `warning`, `blue-light`, `gray`). Delta badges: success tone green, error tone red, plus a sign and text (never color alone). Chart bars `brand-500` for the peak and `brand-200` for the rest; add `dark:` pairs. Fonts: Work Sans (`font-heading`) for titles and numbers with `tabular-nums`, Open Sans for the rest. No hard-coded hex or inline styles.
- Every element has a `dark:` variant; check both modes at 1024 and 1440 px.

## 4. KPI definitions (the database decides, the UI displays)

All figures use completed sales only (`status in ('completed','partially_refunded')`, voids excluded), in **Asia/Manila** time, for the selected branch scope and date range. Comparison period = the previous equal-length period (Today vs yesterday, 7 days vs the prior 7).

| Card                      | Formula                                                                                                          | Delta                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Sales                     | `Σ grand_total − Σ refunds.amount`                                                                               | percent change vs comparison |
| Transactions              | count of completed sales                                                                                         | percent change               |
| Average basket            | Sales / Transactions                                                                                             | percent change               |
| Gross margin (owner only) | `(Σ net sales ex-VAT − Σ cost_snapshot × base_qty) / Σ net sales ex-VAT`, net ex-VAT = `line_total − vat_amount` | percentage-point change      |

Payment mix = share of `payments.amount` by method for completed sales. Sales by hour = hourly totals from 8 AM to 8 PM (configurable from the earliest and latest sale hour, minimum 8 to 20). Top sellers = top 5 products by units, with revenue. **Needs attention**:

| Item                                | Source                                                                                                 | Link                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------- |
| Low stock items                     | `v_low_stock` count                                                                                    | `/inventory?tab=low-stock` |
| Expiring within 90 days             | `v_expiry_board` buckets `d30`, `d90`: batch count and cost value                                      | `/inventory?tab=expiry`    |
| Prescriptions awaiting verification | `v_rx_queue` count and oldest age                                                                      | `/prescriptions`           |
| Open shifts                         | `shifts` with `status = 'open'`                                                                        | `/shifts`                  |
| Optional if data exists             | Failed notifications (`notification_outbox`), refill reminders due this week, notify-me requests ready | respective screens         |

## 5. Data access: one RPC and one view

`*_owner_overview.sql` (one migration, one test script):

- `owner_overview(p_branch_id uuid default null, p_from timestamptz, p_to timestamptz) returns jsonb` (`SECURITY INVOKER` so RLS applies, with explicit role checks): owner may pass `null` for all branches; manager is forced to `jwt_branch()`; anyone else gets `forbidden`. Returns:

```jsonc
{
  "period": { "from": "...", "to": "...", "compare_from": "...", "compare_to": "..." },
  "kpis": {
    "sales": 48230.0,
    "sales_prev": 42910.0,
    "transactions": 186,
    "transactions_prev": 172,
    "avg_basket": 259.3,
    "avg_basket_prev": 251.5,
    "gross_margin_pct": 31.8,
    "gross_margin_pct_prev": 32.4,
  }, // margin keys only for owner
  "hourly": [{ "hour": 8, "sales": 1250.0 }],
  "payment_mix": [{ "method": "cash", "amount": 27973.4, "pct": 58 }],
  "top_products": [
    { "product_id": "uuid", "name": "Biogesic 500 mg", "units": 412, "revenue": 2678.0 },
  ],
  "attention": {
    "low_stock": 14,
    "expiring_90": { "batches": 23, "cost_value": 18450.0 },
    "rx_pending": { "count": 3, "oldest_minutes": 12 },
    "open_shifts": 2,
  },
  "recent_sales": [
    {
      "id": "uuid",
      "receipt_no": "R-000186",
      "completed_at": "...",
      "cashier": "Ana Reyes",
      "items": 3,
      "total": 138.5,
      "status": "completed",
    },
  ],
}
```

- Add indexes if the plan shows scans (`sales (branch_id, completed_at desc)` already exists; add `payments (sale_id)` and `sale_items (sale_id, product_id)` if missing). Do not build materialized views in this task.
- Margin and cost values are returned only when `jwt_role() = 'owner'`; for managers the keys are omitted and the UI hides the card (do not rely on hiding alone).
- Never include customer names, Rx details or other personal data in this payload.

## 6. Application code

```text
src/app/(app)/dashboard/page.tsx        Server Component: reads search params (range, branch), calls the RPC, renders
src/app/(app)/dashboard/loading.tsx     Skeleton layout (same grid)
src/app/(app)/dashboard/error.tsx       Retry card
src/features/dashboard/queries.ts       getOwnerOverview(range, branch)
src/features/dashboard/schema.ts        Zod for the RPC response and the search params
src/features/dashboard/components/      KpiRow, SalesByHourChart, PaymentMix, NeedsAttention, TopSellers, RecentSales, DashboardFilters
src/components/stat-card.tsx            reusable
```

- Range and branch live in the URL (`?range=today|yesterday|7d|30d|custom&from=&to=&branch=`) so views are shareable; default `today`, `all` for owner, own branch for manager. `DashboardFilters` is a small client component that updates the URL.
- Validate the RPC response with Zod; on a parse failure show the error card, never a half-rendered page.
- Format money with `lib/money.ts` / `Money` (PHP, two decimals); percentages with one decimal; hours as `8a`, `12p`.
- Charts are client components loaded with `dynamic(..., { ssr: false })`; tooltips show hour and amount; give the chart `role="img"` and an `aria-label` summary (peak hour and amount) and a visually hidden data table.
- Refresh: a client `useEffect` calls `router.refresh()` every 60 seconds and on window focus while the tab is visible (Realtime replaces this in Phase 6).
- Export: a Server Action that returns a CSV of the visible KPIs and tables for the selected range; owner and manager only; audit-logged.
- Empty state: no sales in range shows the cards with `₱0.00` and a friendly note, not errors. Loading: `Skeleton` per card. Permissions: gate the page with `report.view` and the margin card with `report.financial`.

## 7. Tests

- **SQL test script** (`supabase/tests/owner_overview.test.sql`, one `PASS` result, auto-rollback, format as in Phase 3 Section 0.1): fixtures with sales across two branches and days, including a void and a refund; assert sales, transactions, average basket and margin match hand-computed values; voids excluded; refunds subtracted; comparison period correct; timezone boundary (a sale at 23:30 Manila time counts for that day); manager sees only own branch and no margin keys; cashier gets `forbidden`; payload contains no customer or Rx data.
- **Vitest:** `StatCard` tones and loading state, delta formatting (sign, one decimal), Zod schema accepts the sample payload and rejects a malformed one, hour formatting, URL param parsing defaults.
- **Playwright (dev project):** owner sees four KPI cards, chart, attention list and tables; changing range and branch updates the URL and numbers; manager does not see Gross margin; cashier cannot open `/dashboard`; light and dark screenshots at 1024 and 1440 px have no overflow.

## 8. Tasks and Codex prompts

- [ ] T1 `owner_overview` migration (RPC, indexes) and its SQL test. Write the test first. Stop for the human to run both in the SQL Editor and paste the results.
- [ ] T2 `StatCard`, schema, queries, filters, and the page with skeleton, error and empty states.
- [ ] T3 Chart, payment mix, attention list, top sellers, recent sales, CSV export, 60-second refresh.
- [ ] T4 Vitest and Playwright tests, dark mode pass, README note.

```text
Read AGENTS.md and OWNER_OVERVIEW_UI.md. Implement tasks T1 to T4 in order. Supabase is used
through the website: write SQL files only, no supabase CLI, no Docker; after T1 stop and wait
while I run the migration and the test in the SQL Editor and paste the results. Use the
existing shadcn components and tokens, build one reusable StatCard, follow the design at the
link in the file, and match the KPI formulas in Section 4 exactly. No new dependencies.
Stop when done and report what you verified.
```

## 9. Acceptance criteria

1. Owner sees the page as designed with four KPI cards using the shared `StatCard`, the hourly chart, payment mix, needs-attention list, top sellers and recent sales.
2. Every number matches the SQL test fixtures; voids are excluded and refunds subtracted; the Manila day boundary is right.
3. Manager sees only their branch and no gross margin (not present in the payload); cashiers and others cannot open or call it.
4. Range and branch filters work through the URL; default views are correct per role.
5. Loading, empty and error states exist; the chart is accessible (label and hidden table); keyboard navigation reaches every link and filter.
6. Works in light and dark mode at 1024 and 1440 px with no overflow; no hard-coded colors; fonts are Work Sans and Open Sans.
7. `typecheck`, `lint`, Vitest, Playwright and `next build` pass and the SQL script shows `PASS`.
