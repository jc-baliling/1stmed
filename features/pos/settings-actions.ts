"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/features/admin/actions";
import { getUserAccess, requirePermission } from "@/lib/auth/access";
import { databaseErrorMessage } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import {
  posSettingKeys,
  posSettingSchemas,
  readPosSetting,
  registerConfigSchema,
} from "./settings-schema";

const optionalId = z.union([z.uuid(), z.literal("")]);
const pin = z.string().regex(/^[0-9]{4,8}$/u);
const result = (ok: boolean, message: string): ActionState => ({ ok, message });

export async function saveRegisterAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requirePermission("register.manage");
  const parsed = z
    .object({ id: optionalId, branch: z.uuid(), name: z.string().trim().min(1).max(120) })
    .safeParse(Object.fromEntries(form));
  const config = registerConfigSchema.safeParse({
    print_mode: form.get("print_mode"),
    paper_width: Number(form.get("paper_width")),
    auto_print: form.has("auto_print"),
    open_drawer_on_cash: form.has("open_drawer_on_cash"),
  });
  if (!parsed.success || !config.success)
    return result(false, "Check the register name and printer settings.");
  const client = await createClient();
  const { error } = await client.rpc("save_register", {
    p_register_id: parsed.data.id || null,
    p_branch_id: parsed.data.branch,
    p_name: parsed.data.name,
    p_is_active: form.has("active"),
    p_config: config.data,
  });
  if (error)
    return result(
      false,
      error.code === "23505"
        ? "A register already uses that name."
        : databaseErrorMessage(error, "Could not save the register."),
    );
  revalidatePath("/settings/registers");
  return result(true, "Register saved.");
}

export async function deleteRegisterAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requirePermission("register.manage");
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return result(false, "Choose a register.");
  const client = await createClient();
  const { error } = await client.rpc("delete_register", { p_register_id: id.data });
  if (error) return result(false, databaseErrorMessage(error, "Could not delete the register."));
  revalidatePath("/settings/registers");
  return result(true, "Register deleted.");
}

export async function savePosSettingAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requirePermission("settings.pos");
  const key = z.enum(posSettingKeys).safeParse(form.get("key"));
  const branch = optionalId.safeParse(form.get("branch"));
  if (!key.success || !branch.success) return result(false, "Choose a POS setting and scope.");
  const value = posSettingSchemas[key.data].safeParse(readPosSetting(key.data, form));
  if (!value.success) return result(false, "Enter a valid setting value.");
  const client = await createClient();
  const { error } = await client.rpc("save_pos_setting", {
    p_branch_id: branch.data || null,
    p_key: key.data,
    p_value: value.data,
  });
  if (error) return result(false, databaseErrorMessage(error, "Could not save the setting."));
  revalidatePath("/settings/pos");
  return result(true, "Setting saved.");
}

export async function setPinAction(_previous: ActionState, form: FormData): Promise<ActionState> {
  if (!(await getUserAccess())) redirect("/login");
  const parsed = z
    .object({ old: z.union([pin, z.literal("")]), next: pin, confirm: pin })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return result(false, "Use four to eight digits for each PIN.");
  if (parsed.data.next !== parsed.data.confirm) return result(false, "The new PINs do not match.");
  const client = await createClient();
  const { data, error } = await client.rpc("set_my_pin", {
    p_old_pin: parsed.data.old || null,
    p_new_pin: parsed.data.next,
  });
  if (error) return result(false, databaseErrorMessage(error, "Could not save your PIN."));
  return data === true
    ? result(true, "PIN saved.")
    : result(false, "The current PIN is incorrect.");
}

export async function saveEligibilityAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  await requirePermission("product.manage");
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return result(false, "Choose a product.");
  const client = await createClient();
  const { error } = await client.rpc("set_product_senior_pwd_eligible", {
    p_product_id: id.data,
    p_eligible: form.has("eligible"),
  });
  if (error)
    return result(false, databaseErrorMessage(error, "Could not save product eligibility."));
  revalidatePath("/products");
  return result(true, "Product eligibility saved.");
}
