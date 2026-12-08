import {
  Activity,
  Building2,
  LayoutDashboard,
  Settings2,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { hasPermission, type AppRole, type Permission } from "@/lib/permissions";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  permission?: Permission;
};

export const navItems: NavItem[] = [
  { label: "Overview", href: "/dashboard", icon: LayoutDashboard },
  { label: "Branches", href: "/branches", icon: Building2, permission: "branch.manage" },
  { label: "Team and access", href: "/users", icon: UsersRound, permission: "user.manage" },
  { label: "Settings", href: "/settings", icon: Settings2, permission: "settings.manage" },
];

export const comingSoonItems: NavItem[] = [
  { label: "Point of sale", href: "/pos", icon: Activity, permission: "pos.sell" },
];

export function visibleNavItems(role: AppRole) {
  return navItems.filter((item) => !item.permission || role === "owner");
}

export function visibleComingSoonItems(role: AppRole) {
  return comingSoonItems.filter((item) => !item.permission || hasPermission(role, item.permission));
}
