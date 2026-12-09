"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/access";
import { databaseErrorMessage } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import {
  cartPayload,
  checkoutPayload,
  checkoutResult,
  heldPayload,
  paymentMethods,
  previewResult,
  reversalItem,
} from "./terminal-schema";

function failure(code: string, fallback: string) {
  return { ok: false as const, code, message: databaseErrorMessage({ message: code }, fallback) };
}

function readPayload(form: FormData): unknown {
  if (!(form instanceof FormData)) return undefined;
  const value = form.get("payload");
  if (typeof value !== "string") return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export async function previewCart(input: FormData) {
  await requirePermission("pos.sell");
  const parsed = cartPayload.safeParse(readPayload(input));
  if (!parsed.success) return failure("invalid_cart", "Check the items and discount details.");
  const client = await createClient();
  const { data, error } = await client.rpc("preview_cart", { p_payload: parsed.data });
  if (error) return failure(error.message, "Could not price the cart.");
  const result = previewResult.safeParse(data);
  return result.success
    ? { ok: true as const, ...result.data }
    : failure("invalid_preview", "Could not read the cart total.");
}

export async function listSaleApprovers() {
  await requirePermission("pos.sell");
  const client = await createClient();
  const { data } = await client.rpc("list_approvers");
  return z.array(z.object({ user_id: z.uuid(), full_name: z.string() })).safeParse(data).data ?? [];
}

export async function completeSale(input: FormData, attempt: string, register: string) {
  await requirePermission("pos.sell");
  const parsed = checkoutPayload.safeParse(readPayload(input));
  if (
    !parsed.success ||
    !z.uuid().safeParse(attempt).success ||
    !z.uuid().safeParse(register).success
  ) {
    return failure("invalid_checkout", "Check the cart and payment details.");
  }
  const client = await createClient();
  const { data, error } = await client.rpc("checkout_sale", {
    p_payload: parsed.data,
    p_idempotency_key: attempt,
    p_register_id: register,
    p_branch_id: parsed.data.branch_id,
  });
  if (error)
    return error.code
      ? failure(error.message, "Could not complete the sale.")
      : failure(
          "unknown_checkout_result",
          "The sale result could not be verified. Retry this checkout.",
        );
  if (data?.ok === false) return failure(data.error, "Approval was rejected.");
  const result = checkoutResult.safeParse(data);
  if (!result.success)
    return failure(
      "unknown_checkout_result",
      "The sale result could not be verified. Retry with this same checkout.",
    );
  revalidatePath("/inventory");
  revalidatePath("/sales");
  return { ok: true as const, sale: result.data };
}

export async function recoverSaleAttempt(attempt: string, register: string, branch: string) {
  const access = await requirePermission("pos.sell");
  if (![attempt, register, branch].every((value) => z.uuid().safeParse(value).success)) return null;
  const client = await createClient();
  const { data } = await client
    .from("sales")
    .select("id, receipt_no, change_due, grand_total")
    .eq("idempotency_key", attempt)
    .eq("cashier_id", access.userId)
    .eq("register_id", register)
    .eq("branch_id", branch)
    .maybeSingle();
  if (!data) return null;
  return (
    checkoutResult.safeParse({
      sale_id: data.id,
      receipt_no: data.receipt_no,
      change_due: data.change_due,
      totals: { grand_total: data.grand_total },
    }).data ?? null
  );
}

export async function listHeldCarts(branch: string) {
  const access = await requirePermission("pos.hold");
  if (!z.uuid().safeParse(branch).success) return [];
  const client = await createClient();
  const { data } = await client
    .from("held_carts")
    .select("id, label, cashier_id, created_at, payload")
    .eq("branch_id", branch)
    .order("created_at", { ascending: false });
  return (data ?? []).sort(
    (first, second) =>
      Number(second.cashier_id === access.userId) - Number(first.cashier_id === access.userId),
  );
}

export async function holdSaleCart(input: unknown, register: string, label: string) {
  await requirePermission("pos.hold");
  const parsed = heldPayload.safeParse(input);
  if (
    !parsed.success ||
    !z.uuid().safeParse(register).success ||
    !z.string().max(120).safeParse(label).success
  ) {
    return failure("invalid_cart", "Check the cart before holding it.");
  }
  const client = await createClient();
  const { error } = await client.rpc("hold_cart", {
    p_register_id: register,
    p_label: label,
    p_payload: parsed.data,
  });
  if (error) return failure(error.message, "Could not hold the cart.");
  return { ok: true as const };
}

export async function resumeSaleCart(id: string) {
  await requirePermission("pos.hold");
  if (!z.uuid().safeParse(id).success)
    return failure("held_cart_unavailable", "This cart is unavailable.");
  const client = await createClient();
  const { data, error } = await client.rpc("resume_cart", { p_cart_id: id });
  if (error) return failure(error.message, "This cart is unavailable.");
  const cart = heldPayload.safeParse(data);
  return cart.success
    ? { ok: true as const, cart: cart.data }
    : failure("invalid_cart", "The saved cart could not be read.");
}

export async function recentSales(shift: string) {
  await requirePermission("sale.read");
  if (!z.uuid().safeParse(shift).success) return [];
  const client = await createClient();
  const { data } = await client
    .from("sales")
    .select("id, receipt_no, completed_at, status, grand_total")
    .eq("shift_id", shift)
    .order("completed_at", { ascending: false })
    .limit(20);
  return (
    z
      .array(
        z.object({
          id: z.uuid(),
          receipt_no: z.string(),
          completed_at: z.string(),
          status: z.string(),
          grand_total: z.number(),
        }),
      )
      .safeParse(data).data ?? []
  );
}

export async function refundOptions(sale: string) {
  await requirePermission("sale.refund");
  if (!z.uuid().safeParse(sale).success) return [];
  const client = await createClient();
  const { data } = await client
    .from("sale_items")
    .select("id, product_name_snapshot, base_qty, refund_items(base_qty)")
    .eq("sale_id", sale);
  const items =
    z
      .array(
        z.object({
          id: z.uuid(),
          product_name_snapshot: z.string(),
          base_qty: z.number(),
          refund_items: z.array(z.object({ base_qty: z.number() })),
        }),
      )
      .safeParse(data).data ?? [];
  return items
    .map((item) => ({
      id: item.id,
      name: item.product_name_snapshot,
      remaining:
        item.base_qty - item.refund_items.reduce((sum, refund) => sum + refund.base_qty, 0),
    }))
    .filter((item) => item.remaining > 0);
}

export async function reverseSale(input: FormData) {
  const parsed = z
    .object({
      mode: z.enum(["void", "refund"]),
      sale: z.uuid(),
      reason: z.string().trim().min(1).max(1000),
      approver: z.object({ id: z.uuid(), pin: z.string().regex(/^[0-9]{4,8}$/u) }).optional(),
      method: z.enum(paymentMethods).optional(),
      items: z.array(reversalItem).max(250).optional(),
    })
    .safeParse(readPayload(input));
  if (!parsed.success)
    return failure("invalid_reversal", "Check the reason, quantities, and approval details.");
  const { mode, sale, reason, approver, method, items } = parsed.data;
  await requirePermission(mode === "void" ? "sale.void" : "sale.refund");
  if (mode === "refund" && (!method || !items?.length))
    return failure("invalid_refund", "Choose refund quantities and a payment method.");
  const client = await createClient();
  const args = {
    p_sale_id: sale,
    p_reason: reason,
    p_approver_id: approver?.id ?? null,
    p_approver_pin: approver?.pin ?? null,
  };
  const response =
    mode === "void"
      ? await client.rpc("void_sale", args)
      : await client.rpc("refund_sale", { ...args, p_items: items, p_method: method });
  if (response.error || response.data?.ok === false) {
    return failure(
      response.error?.message ?? response.data.error,
      "Could not complete the reversal.",
    );
  }
  revalidatePath("/sales");
  revalidatePath("/inventory");
  revalidatePath(`/receipts/${sale}`);
  return {
    ok: true as const,
    refundId: typeof response.data?.refund_id === "string" ? response.data.refund_id : undefined,
  };
}
