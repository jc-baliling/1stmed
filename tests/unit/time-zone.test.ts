import { describe, expect, it } from "vitest";
import { branchDateWithOffset, isNamedTimeZone } from "@/lib/time-zone";

describe("branch time zones", () => {
  it("rejects an address or a numeric UTC offset", () => {
    expect(isNamedTimeZone("Tabalong, Dauis")).toBe(false);
    expect(isNamedTimeZone("+08:00")).toBe(false);
    expect(isNamedTimeZone("Asia/Manila")).toBe(true);
  });

  it("uses the Manila calendar for an invalid saved time zone", () => {
    const now = new Date("2026-12-09T18:00:00Z");
    expect(branchDateWithOffset(now, "Tabalong, Dauis", 90)).toBe("2027-03-10");
    expect(branchDateWithOffset(now, "America/Los_Angeles", 90)).toBe("2027-03-09");
  });
});
