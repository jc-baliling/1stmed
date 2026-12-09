import { z } from "zod";

export const denominations = [1000, 500, 200, 100, 50, 20, 10, 5, 1, 0.25] as const;

export const cashAmount = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/u)
  .transform(Number);
export const denominationCounts = z.record(z.string(), z.number().int().min(0).max(2147483647));

export function denominationTotal(counts: Record<string, number>) {
  return denominations.reduce(
    (total, amount) => total + amount * 100 * (counts[String(amount)] ?? 0),
    0,
  );
}

export const shiftReportSchema = z.object({
  shift: z.object({ id: z.uuid(), opening_cash: z.number(), status: z.enum(["open", "closed"]) }),
  sale_count: z.number(),
  subtotal: z.number(),
  vat_exemption_amount: z.number(),
  discount_total: z.number(),
  grand_total: z.number(),
  vatable_sales: z.number(),
  vat_exempt_sales: z.number(),
  zero_rated_sales: z.number(),
  vat_amount: z.number(),
  expected_cash: z.number().nullable(),
  counted_cash: z.number().nullable(),
  variance: z.number().nullable(),
  payments: z.record(z.string(), z.number()),
  voids: z.object({ count: z.number(), amount: z.number() }),
  refunds: z.object({ count: z.number(), amount: z.number() }),
  cash_movements: z.object({ pay_in: z.number(), pay_out: z.number(), drop: z.number() }),
});

export type ShiftReport = z.infer<typeof shiftReportSchema>;
