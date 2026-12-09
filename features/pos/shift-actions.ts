"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/features/admin/actions";
import { requirePermission } from "@/lib/auth/access";
import { databaseErrorMessage } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { cashAmount, denominationCounts, denominationTotal, denominations } from "./shift-schema";

export async function openShiftAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requirePermission("shift.open");
  const parsed = z
    .object({ register: z.uuid(), branch: z.uuid(), opening: cashAmount })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success)
    return { ok: false, message: "Choose a register and enter the opening cash." };
  const client = await createClient();
  const { error } = await client.rpc("open_shift", {
    p_register_id: parsed.data.register,
    p_opening_cash: parsed.data.opening,
    p_branch_id: parsed.data.branch,
  });
  if (error)
    return { ok: false, message: databaseErrorMessage(error, "Could not open the shift.") };
  revalidatePath("/pos");
  redirect("/pos");
}

export async function recordCashAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requirePermission("cash.move");
  const parsed = z
    .object({
      shift: z.uuid(),
      type: z.enum(["pay_in", "pay_out", "drop"]),
      amount: cashAmount.refine((value) => value > 0),
      reason: z.string().trim().min(1).max(1000),
    })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: "Enter a positive amount and a reason." };
  const client = await createClient();
  const { error } = await client.rpc("record_cash_movement", {
    p_shift_id: parsed.data.shift,
    p_type: parsed.data.type,
    p_amount: parsed.data.amount,
    p_reason: parsed.data.reason,
  });
  if (error)
    return {
      ok: false,
      message: databaseErrorMessage(error, "Could not record the cash movement."),
    };
  revalidatePath("/pos");
  return { ok: true, message: "Cash movement recorded." };
}

export async function closeShiftAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requirePermission("shift.close");
  const parsed = z
    .object({ shift: z.uuid(), notes: z.string().trim().max(2000) })
    .safeParse(Object.fromEntries(form));
  const counts = denominationCounts.safeParse(
    Object.fromEntries(
      denominations.map((amount) => [String(amount), Number(form.get(`count_${amount}`) || 0)]),
    ),
  );
  if (!parsed.success || !counts.success)
    return { ok: false, message: "Check the denomination counts and notes." };
  const amount = denominationTotal(counts.data) / 100;
  if (amount > 9999999999.99)
    return { ok: false, message: "The counted cash is above the supported amount." };
  const client = await createClient();
  const { error } = await client.rpc("close_shift", {
    p_shift_id: parsed.data.shift,
    p_counted_cash: amount,
    p_denominations: counts.data,
    p_notes: parsed.data.notes,
  });
  if (error)
    return { ok: false, message: databaseErrorMessage(error, "Could not close the shift.") };
  revalidatePath("/pos");
  redirect(`/pos/shift/close?report=${parsed.data.shift}`);
}

export async function discardHeldCartAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const access = await requirePermission("pos.hold");
  const id = z.uuid().safeParse(form.get("cart"));
  if (!id.success) return { ok: false, message: "Choose a held cart." };
  const client = await createClient();
  const { data, error } = await client
    .from("held_carts")
    .select("id")
    .eq("id", id.data)
    .eq("cashier_id", access.userId)
    .maybeSingle();
  if (error || !data) return { ok: false, message: "The held cart is unavailable." };
  const discarded = await client.rpc("resume_cart", { p_cart_id: id.data });
  if (discarded.error) return { ok: false, message: "Could not discard the held cart." };
  revalidatePath("/pos/shift/close");
  return { ok: true, message: "Held cart discarded." };
}
