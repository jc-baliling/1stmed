"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { branchSchema, inviteUserSchema, settingSchema } from "@/features/admin/schema";
import { hasPermission } from "@/lib/permissions";
import { getUserAccess } from "@/lib/auth/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type ActionState = { ok: boolean; message: string };
const denied: ActionState = { ok: false, message: "You do not have permission to do that." };

async function hasOwnerPermission(permission: "branch.manage" | "user.manage" | "settings.manage") {
  const access = await getUserAccess();
  return access && hasPermission(access.role, permission) ? access : null;
}

export async function saveBranchAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!(await hasOwnerPermission("branch.manage"))) return denied;

  const parsed = branchSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    const invalidTimeZone = parsed.error.issues.some((issue) => issue.path[0] === "timezone");
    return {
      ok: false,
      message: invalidTimeZone
        ? "Enter a time zone such as Asia/Manila."
        : "Check the branch details and try again.",
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_branch", {
    p_id: parsed.data.id || null,
    p_name: parsed.data.name,
    p_code: parsed.data.code,
    p_address: parsed.data.address,
    p_phone: parsed.data.phone,
    p_license_no: parsed.data.license_no,
    p_pharmacist_in_charge: parsed.data.pharmacist_in_charge,
    p_tax_id: parsed.data.tax_id,
    p_timezone: parsed.data.timezone,
    p_is_active: parsed.data.is_active,
  });

  if (error) {
    const message =
      error.code === "23505"
        ? "That branch code is already in use."
        : "Could not save the branch. Check that the Phase 1 migration is applied.";
    return { ok: false, message };
  }

  revalidatePath("/branches");
  revalidatePath("/users");
  return { ok: true, message: `Branch ${data?.name ?? "details"} saved.` };
}

export async function inviteUserAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!(await hasOwnerPermission("user.manage"))) return denied;

  const parsed = inviteUserSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, message: "Check the invitation details and try again." };

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return {
      ok: false,
      message: "Add SUPABASE_SERVICE_ROLE_KEY to the server environment before inviting staff.",
    };
  }

  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL ?? (host ? `${protocol}://${host}` : "http://localhost:3000");
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(
    parsed.data.email,
    {
      data: { full_name: parsed.data.full_name },
      redirectTo: `${origin}/auth/callback?next=/dashboard`,
    },
  );

  if (inviteError || !invited.user) {
    return { ok: false, message: inviteError?.message ?? "Could not create the invitation." };
  }

  const supabase = await createClient();
  const { error: accessError } = await supabase.rpc("set_user_access", {
    p_user_id: invited.user.id,
    p_full_name: parsed.data.full_name,
    p_home_branch_id: parsed.data.home_branch_id,
    p_role: parsed.data.role,
  });

  if (accessError) {
    await admin.auth.admin.deleteUser(invited.user.id);
    return {
      ok: false,
      message:
        "The invite was rolled back because the user access RPC failed. Check the Phase 1 migration and owner role.",
    };
  }

  revalidatePath("/users");
  return { ok: true, message: `Invitation sent to ${parsed.data.email}.` };
}

export async function saveSettingAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!(await hasOwnerPermission("settings.manage"))) return denied;

  const parsed = settingSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, message: "Check the setting value and try again." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("save_setting", {
    p_branch_id: parsed.data.branch_id || null,
    p_key: parsed.data.key,
    p_value: parsed.data.value,
  });

  if (error)
    return {
      ok: false,
      message: "Could not save this setting. Check that the Phase 1 migration is applied.",
    };

  revalidatePath("/settings");
  return { ok: true, message: "Setting saved." };
}
