import { z } from "zod";

const quantity = z.number().int().positive().max(2147483647);
const money = z.number().min(0).max(9999999999.99);
export const paymentMethods = ["cash", "card", "gcash", "maya", "bank_transfer"] as const;
export type PaymentMethod = (typeof paymentMethods)[number];
export const paymentLabels: Record<PaymentMethod, string> = {
  cash: "Cash",
  card: "Card",
  gcash: "GCash",
  maya: "Maya",
  bank_transfer: "Bank transfer",
};

export const salePayment = z
  .object({
    method: z.enum(paymentMethods),
    amount: money.positive(),
    tendered: money.nullable(),
    reference_no: z.string().trim().max(200).nullable(),
  })
  .refine((payment) =>
    payment.method === "cash"
      ? payment.tendered !== null && payment.tendered >= payment.amount
      : payment.tendered === null && !!payment.reference_no,
  );

export const cartPayload = z.object({
  branch_id: z.uuid(),
  customer_id: z.uuid().nullable().optional(),
  items: z
    .array(
      z.object({
        product_id: z.uuid(),
        unit_id: z.uuid().nullable(),
        qty: quantity,
        manual_discount: z.object({ type: z.enum(["percent", "amount"]), value: money }).optional(),
        prescription_item_id: z.uuid().optional(),
        substitution_note: z.string().trim().max(1000).optional(),
        near_expiry_ack: z.boolean().optional(),
        allergy_ack: z.object({ reason: z.string().trim().min(3).max(1000) }).optional(),
      }),
    )
    .min(1)
    .max(250),
  discounts: z
    .array(z.object({ type: z.enum(["senior", "pwd"]), id_no: z.string().trim().min(1).max(120) }))
    .max(1),
  notes: z.string().trim().max(2000),
});
export type CartPayload = z.infer<typeof cartPayload>;
export type SalePayment = z.infer<typeof salePayment>;
export const controlledIdentity = z.object({
  id_type: z.string().trim().min(1).max(80),
  id_no: z.string().trim().min(1).max(120),
  patient_address: z.string().trim().min(1).max(500),
  rx_serial_no: z.string().trim().min(1).max(120),
  special_form_no: z.string().trim().min(1).max(120),
});
export type ControlledIdentity = z.infer<typeof controlledIdentity>;
export const pharmacistCredential = z.object({
  user_id: z.uuid(),
  pin: z.string().regex(/^[0-9]{4,8}$/u),
});
export type PharmacistCredential = z.infer<typeof pharmacistCredential>;
export const checkoutPayload = cartPayload.extend({
  payments: z.array(salePayment).max(20),
  approver: z.object({ user_id: z.uuid(), pin: z.string().regex(/^[0-9]{4,8}$/u) }).optional(),
  pharmacist: pharmacistCredential.optional(),
  counseling_done: z.boolean().optional(),
  controlled: controlledIdentity.optional(),
});
export type CheckoutPayload = z.infer<typeof checkoutPayload>;

export const checkoutResult = z.object({
  sale_id: z.uuid(),
  receipt_no: z.string(),
  change_due: z.number(),
  totals: z.object({ grand_total: z.number() }),
});
export type CompletedSale = z.infer<typeof checkoutResult>;

export const previewResult = z.object({
  totals: z.object({ grand_total: z.number() }),
  warnings: z.array(
    z.object({
      item_index: z.number().int(),
      code: z.string(),
      ingredient_id: z.uuid().optional(),
      ingredient_name: z.string().optional(),
      severity: z.string().optional(),
      expiry_date: z.string().optional(),
    }),
  ),
});
export type CartWarning = z.infer<typeof previewResult>["warnings"][number];

export const heldPayload = cartPayload.pick({ items: true, notes: true }).extend({
  notes: z.string().default(""),
});
export type HeldPayload = z.infer<typeof heldPayload>;

export const reversalItem = z.object({ sale_item_id: z.uuid(), base_qty: quantity });
export type ReversalItem = z.infer<typeof reversalItem>;

export function saleActionForm(payload: unknown) {
  const form = new FormData();
  form.set("payload", JSON.stringify(payload));
  return form;
}
