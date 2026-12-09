import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatCard } from "@/src/components/stat-card";
import { formatDelta, formatHour } from "@/features/dashboard/format";
import { overviewFilters, overviewPayload, overviewPeriod } from "@/features/dashboard/schema";

describe("overview format and validation", () => {
  it("formats comparison deltas and hours", () => {
    expect(formatDelta(110, 100)).toEqual({ delta: "+10.0%", deltaTone: "up" });
    expect(formatDelta(29.1, 30, true)).toEqual({ delta: "−0.9 pp", deltaTone: "down" });
    expect(formatDelta(0, 0)).toEqual({ delta: "0.0%", deltaTone: "neutral" });
    expect(formatDelta(10, 0).delta).toBe("No prior activity");
    expect([0, 8, 12, 20].map(formatHour)).toEqual(["12a", "8a", "12p", "8p"]);
  });

  it("defaults URL filters and computes Manila date boundaries", () => {
    const defaults = overviewFilters.parse({ range: "invalid", branch: "invalid" });
    expect(defaults).toEqual({ range: "today", branch: "all" });
    const now = new Date("2026-12-08T16:30:00Z");
    expect(overviewPeriod(defaults, now)).toEqual({
      from: "2026-12-08T16:00:00.000Z",
      to: "2026-12-09T16:00:00.000Z",
    });
    expect(overviewPeriod(overviewFilters.parse({ range: "7d" }), now)?.from).toBe(
      "2026-12-02T16:00:00.000Z",
    );
    expect(
      overviewPeriod(
        overviewFilters.parse({ range: "custom", from: "2026-12-09", to: "2026-12-08" }),
        now,
      ),
    ).toBeNull();
  });

  it("validates aggregate values and permits a manager payload without financial fields", () => {
    const fixture = {
      period: {
        from: "2026-12-09T00:00:00+08:00",
        to: "2026-12-10T00:00:00+08:00",
        compare_from: "2026-12-08T00:00:00+08:00",
        compare_to: "2026-12-09T00:00:00+08:00",
      },
      kpis: {
        sales: 48230,
        sales_prev: 42910,
        transactions: 186,
        transactions_prev: 172,
        avg_basket: 259.3,
        avg_basket_prev: 249.48,
      },
      hourly: [{ hour: 8, sales: 1250 }],
      payment_mix: [{ method: "cash", amount: 27973.4, pct: 58 }],
      top_products: [],
      recent_sales: [],
      attention: {
        low_stock: 14,
        expiring_90: { batches: 23 },
        rx_pending: { count: 3, oldest_minutes: 12 },
        open_shifts: 2,
      },
    };
    expect(overviewPayload.safeParse(fixture).success).toBe(true);
    expect(
      overviewPayload.safeParse({ ...fixture, hourly: [{ hour: 24, sales: 1 }] }).success,
    ).toBe(false);
    expect(
      overviewPayload.safeParse({ ...fixture, kpis: { ...fixture.kpis, sales: "48230" } }).success,
    ).toBe(false);
  });

  it("renders a signed status badge and a loading state", () => {
    const down = renderToStaticMarkup(
      createElement(StatCard, { label: "Sales", value: "₱168", delta: "−5.0%", deltaTone: "down" }),
    );
    expect(down).toContain("text-error-700");
    expect(down).toContain("−5.0%");
    const skeleton = renderToStaticMarkup(
      createElement(StatCard, { label: "Sales", value: "₱168", loading: true }),
    );
    expect(skeleton).toContain('aria-busy="true"');
    expect(skeleton).not.toContain("₱168");
  });
});
