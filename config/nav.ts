import {
  Activity,
  Building2,
  LayoutDashboard,
  PackageSearch,
  ShoppingCart,
  Settings2,
  UsersRound,
  Warehouse,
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
  { label: "Products", href: "/products", icon: PackageSearch, permission: "product.read" },
  { label: "Inventory", href: "/inventory", icon: Warehouse, permission: "stock.read" },
  { label: "Purchasing", href: "/purchasing", icon: ShoppingCart, permission: "po.manage" },
  { label: "Branches", href: "/branches", icon: Building2, permission: "branch.manage" },
  { label: "Team and access", href: "/users", icon: UsersRound, permission: "user.manage" },
  { label: "Settings", href: "/settings", icon: Settings2, permission: "settings.manage" },
  {
    label: "Registers",
    href: "/settings/registers",
    icon: ShoppingCart,
    permission: "register.manage",
  },
  { label: "POS and receipts", href: "/settings/pos", icon: Settings2, permission: "settings.pos" },
];

export const comingSoonItems: NavItem[] = [
  { label: "Point of sale", href: "/pos", icon: Activity, permission: "pos.sell" },
];

export function visibleNavItems(role: AppRole) {
  return navItems.filter((item) => !item.permission || hasPermission(role, item.permission));
}

export function visibleComingSoonItems(role: AppRole) {
  return comingSoonItems.filter((item) => !item.permission || hasPermission(role, item.permission));
}
