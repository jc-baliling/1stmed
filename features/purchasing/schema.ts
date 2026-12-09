import { z } from "zod";

const cost = z.number().min(0).max(9999999999.99).multipleOf(0.01);
const quantity = z.number().int().positive().max(2147483647);
const notes = z.string().trim().max(2000);
const optionalDate = z.union([z.iso.date(), z.literal("")]);
const header = z.object({
  branch_id: z.uuid(),
  supplier_id: z.uuid(),
  notes,
});

export const orderSchema = header.extend({
  id: z.uuid().nullable(),
  expected_date: optionalDate,
  items: z
    .array(z.object({ product_id: z.uuid(), ordered_qty: quantity, unit_cost: cost }))
    .min(1)
    .max(100),
});

export const receiptSchema = header.extend({
  purchase_order_id: z.uuid().nullable(),
  supplier_invoice_no: z.string().trim().max(120),
  invoice_due_date: optionalDate,
  override_shelf_life: z.boolean(),
  override_reason: notes,
  items: z
    .array(
      z.object({
        product_id: z.uuid(),
        qty: quantity,
        unit_cost: cost,
        batch_no: z.string().trim().min(1).max(120),
        expiry_date: z.iso.date(),
      }),
    )
    .min(1)
    .max(100),
});

export const supplierSchema = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(1).max(160),
  contact_name: z.string().trim().max(160),
  phone: z.string().trim().max(60),
  email: z.union([z.email().max(200), z.literal("")]),
  address: notes,
  terms: notes,
  license_no: z.string().trim().max(120),
  is_active: z.boolean(),
});

export const statuses = ["draft", "sent", "partial", "received", "cancelled"] as const;
export const purchasingField =
  "h-9 min-w-0 rounded-lg border border-border bg-background px-3 text-sm";
export const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

export type SupplierChoice = { id: string; name: string };
export type Supplier = SupplierChoice & Omit<z.infer<typeof supplierSchema>, "id" | "name">;
export type ProductChoice = { id: string; sku: string; brand_name: string; generic_name: string };
export type OrderStatus = (typeof statuses)[number];
export type PurchasingResult = { ok: true; id: string } | { ok: false; error: string };
