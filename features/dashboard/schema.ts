import { z } from "zod";
import { branchDateWithOffset, defaultBranchTimeZone } from "@/lib/time-zone";

export const ranges = ["today", "yesterday", "7d", "30d", "custom"] as const;
export const overviewFilters = z.object({
  range: z.enum(ranges).catch("today"),
  branch: z.union([z.uuid(), z.literal("all")]).catch("all"),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
});
export type OverviewFilters = z.infer<typeof overviewFilters>;

const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
export const overviewPayload = z.object({
  period: z.object({
    from: timestamp,
    to: timestamp,
    compare_from: timestamp,
    compare_to: timestamp,
  }),
  kpis: z.object({
    sales: z.number(),
    sales_prev: z.number(),
    transactions: count,
    transactions_prev: count,
    avg_basket: z.number(),
    avg_basket_prev: z.number(),
    gross_margin_pct: z.number().optional(),
    gross_margin_pct_prev: z.number().optional(),
  }),
  hourly: z.array(z.object({ hour: z.number().int().min(0).max(23), sales: z.number() })),
  payment_mix: z.array(
    z.object({
      method: z.enum(["cash", "card", "gcash", "maya", "bank_transfer"]),
      amount: z.number(),
      pct: z.number(),
    }),
  ),
  top_products: z.array(
    z.object({ product_id: z.uuid(), name: z.string(), units: count, revenue: z.number() }),
  ),
  attention: z.object({
    low_stock: count,
    expiring_90: z.object({ batches: count, cost_value: z.number().optional() }),
    rx_pending: z.object({ count, oldest_minutes: count }),
    open_shifts: count,
  }),
  recent_sales: z.array(
    z.object({
      id: z.uuid(),
      receipt_no: z.string(),
      completed_at: timestamp,
      cashier: z.string().nullable(),
      items: count,
      total: z.number(),
      status: z.enum(["completed", "partially_refunded"]),
    }),
  ),
});
export type Overview = z.infer<typeof overviewPayload>;

export function overviewPeriod(filters: OverviewFilters, now: Date) {
  const localDate = (offset: number) => branchDateWithOffset(now, defaultBranchTimeZone, offset);
  let from = localDate({ today: 0, yesterday: -1, "7d": -6, "30d": -29, custom: 0 }[filters.range]);
  let to = localDate(filters.range === "yesterday" ? -1 : 0);
  if (filters.range === "custom") {
    if (!filters.from || !filters.to || filters.from > filters.to) return null;
    from = filters.from;
    to = filters.to;
  }
  const start = new Date(`${from}T00:00:00+08:00`);
  const end = new Date(`${to}T00:00:00+08:00`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { from: start.toISOString(), to: end.toISOString() };
}
