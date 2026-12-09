export type AppRole = "cashier" | "pharmacist" | "inventory_clerk" | "manager" | "owner";

export type Permission =
  | "pos.sell"
  | "pos.hold"
  | "shift.open"
  | "shift.close"
  | "cash.move"
  | "discount.manual"
  | "customer.read"
  | "customer.create"
  | "customer.manage"
  | "rx.capture"
  | "rx.read"
  | "discount.manual.low"
  | "discount.manual.high"
  | "rx.verify"
  | "controlled.dispense"
  | "controlled.register.read"
  | "prescriber.manage"
  | "pharmacist.license.manage"
  | "audit.read"
  | "counseling.log"
  | "product.read"
  | "product.manage"
  | "stock.read"
  | "stock.receive"
  | "stock.adjust"
  | "stock.count"
  | "stock.transfer"
  | "po.manage"
  | "supplier.manage"
  | "sale.void"
  | "sale.refund"
  | "sale.read"
  | "register.manage"
  | "settings.pos"
  | "price.override"
  | "writeoff.approve"
  | "report.view"
  | "report.financial"
  | "user.manage"
  | "branch.manage"
  | "settings.manage"
  | "audit.view";

const cashierPermissions: Permission[] = [
  "pos.sell",
  "pos.hold",
  "shift.open",
  "shift.close",
  "cash.move",
  "discount.manual",
  "sale.read",
  "sale.void",
  "sale.refund",
  "customer.read",
  "customer.create",
  "rx.capture",
  "product.read",
  "stock.read",
  "discount.manual.low",
];

const pharmacistPermissions: Permission[] = [
  ...cashierPermissions,
  "rx.verify",
  "rx.read",
  "controlled.dispense",
  "controlled.register.read",
  "prescriber.manage",
  "counseling.log",
  "customer.manage",
];

const inventoryPermissions: Permission[] = [
  "product.read",
  "stock.read",
  "stock.receive",
  "stock.adjust",
  "stock.count",
  "stock.transfer",
  "po.manage",
  "supplier.manage",
];

const managerPermissions: Permission[] = [
  ...new Set([
    ...cashierPermissions,
    ...pharmacistPermissions,
    ...inventoryPermissions,
    "register.manage",
    "pharmacist.license.manage",
    "audit.read",
    "settings.pos",
    "price.override",
    "discount.manual.high",
    "report.view",
    "product.manage",
    "writeoff.approve",
  ] as Permission[]),
];

const allPermissions: Permission[] = [
  ...new Set([
    ...managerPermissions,
    "report.financial",
    "user.manage",
    "branch.manage",
    "settings.manage",
    "audit.view",
  ] as Permission[]),
];

export const rolePermissions: Record<AppRole, readonly Permission[]> = {
  cashier: cashierPermissions,
  pharmacist: pharmacistPermissions,
  inventory_clerk: inventoryPermissions,
  manager: managerPermissions,
  owner: allPermissions,
};

export function hasPermission(role: AppRole, permission: Permission) {
  return rolePermissions[role].includes(permission);
}

export function isAppRole(role: string): role is AppRole {
  return ["cashier", "pharmacist", "inventory_clerk", "manager", "owner"].includes(role);
}
