import { describe, expect, it } from "vitest";
import { hasPermission, isAppRole } from "@/lib/permissions";

describe("role permissions", () => {
  it("keeps administration limited to owners", () => {
    expect(hasPermission("owner", "user.manage")).toBe(true);
    expect(hasPermission("manager", "user.manage")).toBe(false);
    expect(hasPermission("cashier", "branch.manage")).toBe(false);
  });

  it("grants inventory access to inventory clerks without POS sales", () => {
    expect(hasPermission("inventory_clerk", "stock.receive")).toBe(true);
    expect(hasPermission("inventory_clerk", "pos.sell")).toBe(false);
  });

  it("grants catalog and stock reads to every staff role", () => {
    for (const role of ["cashier", "pharmacist", "inventory_clerk", "manager", "owner"] as const) {
      expect(hasPermission(role, "product.read")).toBe(true);
      expect(hasPermission(role, "stock.read")).toBe(true);
    }
    expect(hasPermission("cashier", "product.manage")).toBe(false);
    expect(hasPermission("inventory_clerk", "supplier.manage")).toBe(true);
    expect(hasPermission("manager", "product.manage")).toBe(true);
  });

  it("recognizes only the defined roles", () => {
    expect(isAppRole("pharmacist")).toBe(true);
    expect(isAppRole("administrator")).toBe(false);
  });
});
