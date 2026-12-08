import type { ReactNode } from "react";
import { getUserAccess } from "@/lib/auth/access";
import { hasPermission, type Permission } from "@/lib/permissions";

export async function PermissionGate({
  permission,
  children,
  fallback = null,
}: {
  permission: Permission;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const access = await getUserAccess();
  return access && hasPermission(access.role, permission) ? children : fallback;
}
