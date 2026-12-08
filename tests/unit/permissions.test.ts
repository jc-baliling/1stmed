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

  it("recognizes only the defined roles", () => {
    expect(isAppRole("pharmacist")).toBe(true);
    expect(isAppRole("administrator")).toBe(false);
  });
});
