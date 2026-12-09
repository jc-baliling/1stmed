import { z } from "zod";

export const inventoryTabs = ["overview", "batches", "expiry", "low-stock", "movements"] as const;
export const movementTypes = [
  "purchase",
  "sale",
  "return",
  "adjustment",
  "transfer_in",
  "transfer_out",
  "expiry_writeoff",
  "damage",
] as const;

export const inventoryFilters = z.object({
  tab: z.enum(inventoryTabs).catch("overview"),
  branch: z.uuid().optional().catch(undefined),
  batch: z.uuid().optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).catch(1),
  product: z.string().trim().max(100).catch(""),
  type: z.enum(movementTypes).optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  user: z.uuid().optional().catch(undefined),
});

export type InventoryFilters = z.infer<typeof inventoryFilters>;

export const adjustmentSchema = z
  .object({
    batchId: z.uuid(),
    type: z.enum(["adjustment", "damage", "expiry_writeoff"]),
    delta: z.coerce.number().int().min(-2147483648).max(2147483647),
    reason: z.string().trim().min(3).max(500),
  })
  .refine(({ type, delta }) => delta !== 0 && (type === "adjustment" || delta < 0), {
    path: ["delta"],
    message: "Enter a nonzero quantity. Damage and write-offs must remove stock.",
  });
