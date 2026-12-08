import { describe, expect, it } from "vitest";
import { csvCell, expiryBucket } from "@/features/inventory/format";
import { adjustmentSchema, inventoryFilters } from "@/features/inventory/schema";
import { databaseErrorMessage } from "@/lib/db-errors";

const adjustment = {
  batchId: "4588c4ea-5a66-4de0-98c8-561773d26df5",
  reason: "  Count correction  ",
};

describe("stock adjustment input", () => {
  it("accepts signed whole-unit adjustments and trims the reason", () => {
    expect(
      adjustmentSchema.parse({ ...adjustment, type: "adjustment", delta: "-2" }),
    ).toMatchObject({
      delta: -2,
      reason: "Count correction",
    });
  });

  it("rejects additions for damage and expiry, fractional and zero quantities", () => {
    for (const [type, delta] of [
      ["damage", 1],
      ["expiry_writeoff", 1],
      ["adjustment", 0],
      ["adjustment", 0.5],
    ]) {
      expect(adjustmentSchema.safeParse({ ...adjustment, type, delta }).success).toBe(false);
    }
  });

  it("requires a useful reason", () => {
    expect(
      adjustmentSchema.safeParse({ ...adjustment, type: "adjustment", delta: 1, reason: " a " })
        .success,
    ).toBe(false);
  });

  it("maps known errors and keeps unexpected database messages private", () => {
    expect(databaseErrorMessage({ message: "insufficient_stock" }, "Fallback")).toMatch(
      /available stock/i,
    );
    expect(databaseErrorMessage({ message: "SQL detail" }, "Fallback")).toBe("Fallback");
  });
});

describe("inventory display", () => {
  it("maps expiry days to the correct boundaries", () => {
    expect([-1, 0, 30, 31, 90, 91, 180, 181].map(expiryBucket)).toEqual([
      "expired",
      "d30",
      "d30",
      "d90",
      "d90",
      "d180",
      "d180",
      "ok",
    ]);
  });

  it("neutralizes CSV formulas and preserves numbers", () => {
    expect(csvCell('a "quoted" note')).toBe('"a ""quoted"" note"');
    expect(csvCell(" =1+2")).toBe('"\' =1+2"');
    expect(csvCell(-2)).toBe("-2");
  });

  it("falls back safely when query parameters are malformed", () => {
    expect(
      inventoryFilters.parse({ tab: "other", branch: "wrong", page: "-1", from: "wrong" }),
    ).toMatchObject({ tab: "overview", branch: undefined, page: 1, from: undefined });
  });
});
