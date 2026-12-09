"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/access";
import { databaseErrorMessage } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import {
  orderSchema,
  receiptSchema,
  supplierSchema,
  type ProductChoice,
  type PurchasingResult,
} from "./schema";

export async function saveSupplier(input: unknown): Promise<PurchasingResult> {
  await requirePermission("supplier.manage");
  const parsed = supplierSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the supplier name and contact details." };
  const { id, ...fields } = parsed.data;
  const client = await createClient();
  const write = id
    ? client.from("suppliers").update(fields).eq("id", id).is("deleted_at", null)
    : client.from("suppliers").insert(fields);
  const { data, error } = await write.select("id").single();
  if (error || !data) return { ok: false, error: "Could not save the supplier." };
  revalidatePath("/purchasing");
  return { ok: true, id: data.id };
}

export async function searchPurchasingProducts(
  input: string,
): Promise<{ matches: ProductChoice[]; exact: string | null } | null> {
  await requirePermission("po.manage");
  const term = z.string().trim().min(1).max(100).safeParse(input);
  if (!term.success) return { matches: [], exact: null };
  const client = await createClient();
  const { data, error } = await client.rpc("search_products", {
    q: term.data,
    lim: 12,
    p_offset: 0,
    p_category: null,
    p_rx_class: null,
    p_status: "active",
  });
  if (error) return null;
  const matches = (data ?? []) as ProductChoice[];
  const sku = matches.find((product) => product.sku === term.data);
  if (sku || !matches.length) return { matches, exact: sku?.id ?? null };
  const ids = matches.map((product) => product.id);
  const [primary, alternate] = await Promise.all([
    client.from("products").select("id").eq("barcode", term.data).in("id", ids).maybeSingle(),
    client
      .from("product_barcodes")
      .select("product_id")
      .eq("barcode", term.data)
      .in("product_id", ids)
      .maybeSingle(),
  ]);
  return { matches, exact: primary.data?.id ?? alternate.data?.product_id ?? null };
}

export async function savePurchaseOrder(input: unknown): Promise<PurchasingResult> {
  await requirePermission("po.manage");
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: "Choose a supplier and check each line’s quantity and cost." };
  const { id, expected_date, ...fields } = parsed.data;
  const client = await createClient();
  const { data, error } = await client.rpc("save_purchase_order", {
    p_po_id: id,
    p_order: { ...fields, expected_date: expected_date || null },
  });
  if (error)
    return { ok: false, error: databaseErrorMessage(error, "Could not save the purchase order.") };
  revalidatePath("/purchasing");
  return { ok: true, id: data };
}

export async function changePurchaseOrder(
  id: string,
  command: "send" | "cancel",
): Promise<PurchasingResult> {
  await requirePermission("po.manage");
  if (!z.uuid().safeParse(id).success || !z.enum(["send", "cancel"]).safeParse(command).success) {
    return { ok: false, error: "Invalid purchase order action." };
  }
  const client = await createClient();
  const { error } = await client.rpc(
    command === "send" ? "send_purchase_order" : "cancel_purchase_order",
    { p_po_id: id },
  );
  if (error)
    return {
      ok: false,
      error: databaseErrorMessage(error, "Could not update the purchase order."),
    };
  revalidatePath("/purchasing");
  return { ok: true, id };
}

export async function receiveGoods(input: unknown): Promise<PurchasingResult> {
  await requirePermission("stock.receive");
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      error: "Check the supplier, batch numbers, expiry dates, quantities, and costs.",
    };
  const client = await createClient();
  const { invoice_due_date, ...fields } = parsed.data;
  const { data, error } = await client.rpc("receive_goods", {
    p_receipt: { ...fields, invoice_due_date: invoice_due_date || null },
  });
  if (error)
    return { ok: false, error: databaseErrorMessage(error, "Could not receive the stock.") };
  revalidatePath("/purchasing");
  revalidatePath("/inventory");
  return { ok: true, id: data };
}
