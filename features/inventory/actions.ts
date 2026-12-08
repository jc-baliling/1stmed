"use server";

import { revalidatePath } from "next/cache";
import { adjustmentSchema } from "@/features/inventory/schema";
import { getUserAccess } from "@/lib/auth/access";
import { databaseErrorMessage } from "@/lib/db-errors";
import { hasPermission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

export type AdjustmentResult = { ok: true; movementId: string } | { ok: false; error: string };

export async function adjustStockAction(
  _previous: AdjustmentResult | null,
  form: FormData,
): Promise<AdjustmentResult> {
  const parsed = adjustmentSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the adjustment details." };

  const access = await getUserAccess();
  if (!access || !hasPermission(access.role, "stock.adjust"))
    return { ok: false, error: "You do not have permission to adjust stock." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("adjust_stock", {
    p_batch_id: parsed.data.batchId,
    p_delta: parsed.data.delta,
    p_type: parsed.data.type,
    p_reason: parsed.data.reason,
  });
  if (error) return { ok: false, error: databaseErrorMessage(error, "Could not adjust stock.") };
  if (typeof data !== "string") return { ok: false, error: "Could not confirm the adjustment." };

  revalidatePath("/inventory");
  revalidatePath("/products");
  return { ok: true, movementId: data };
}
