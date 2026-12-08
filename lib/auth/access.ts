import "server-only";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasPermission, isAppRole, type AppRole, type Permission } from "@/lib/permissions";

export type UserAccess = {
  userId: string;
  email: string;
  fullName: string;
  branchId: string;
  role: AppRole;
};

const rolePriority: AppRole[] = ["owner", "manager", "pharmacist", "inventory_clerk", "cashier"];

export async function getUserAccess(): Promise<UserAccess | null> {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) return null;

  const [{ data: profile }, { data: assignments }] = await Promise.all([
    supabase
      .from("profiles")
      .select("branch_id, full_name, is_active")
      .eq("id", user.id)
      .maybeSingle(),
    supabase.from("user_roles").select("role, branch_id").eq("user_id", user.id),
  ]);

  if (!profile?.is_active || !profile.branch_id || !assignments?.length) return null;

  const role = rolePriority.find((candidate) =>
    assignments.some((assignment) => assignment.role === candidate),
  );
  if (!role || !isAppRole(role)) return null;

  return {
    userId: user.id,
    email: user.email ?? "",
    fullName: profile.full_name ?? user.email ?? "Staff member",
    branchId: profile.branch_id,
    role,
  };
}

export async function requirePermission(permission: Permission) {
  const access = await getUserAccess();
  if (!access) redirect("/login");
  if (!hasPermission(access.role, permission)) redirect("/dashboard?denied=1");
  return access;
}
