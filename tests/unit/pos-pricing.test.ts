import { expect, it } from "vitest";
import { priceCart, type PricingLine } from "@/features/pos/pricing";
import { roundRatio, toCentavos } from "@/lib/money";

const rules = { vatRate: 12, senior: { enabled: true, rate: 20, vatExempt: true } };
const vat: PricingLine = {
  unitPrice: 11200,
  quantity: 1,
  vatType: "vatable",
  seniorEligible: true,
};
const exempt: PricingLine = {
  unitPrice: 5000,
  quantity: 2,
  vatType: "exempt",
  seniorEligible: true,
};

const cases: [string, PricingLine[], number[], number[]][] = [
  ["VAT inclusive", [vat], [], [11200, 0, 0, 10000, 0, 0, 1200, 11200]],
  ["VAT exempt", [exempt], [], [10000, 0, 0, 0, 10000, 0, 0, 10000]],
  ["mixed", [vat, exempt], [], [21200, 0, 0, 10000, 10000, 0, 1200, 21200]],
  ["Senior VATable", [vat], [0], [11200, 1200, 2000, 0, 10000, 0, 0, 8000]],
  ["Senior exempt", [{ ...exempt, quantity: 1 }], [0], [5000, 0, 1000, 0, 5000, 0, 0, 4000]],
  [
    "manual",
    [{ ...vat, manual: { type: "percent", value: 10 } }],
    [],
    [11200, 0, 1120, 9000, 0, 0, 1080, 10080],
  ],
  [
    "rounding",
    [{ ...vat, unitPrice: 3333, quantity: 3 }],
    [],
    [9999, 0, 0, 8928, 0, 0, 1071, 9999],
  ],
  ["box price", [{ ...vat, unitPrice: 9500 }], [], [9500, 0, 0, 8482, 0, 0, 1018, 9500]],
  ["ineligible", [{ ...vat, seniorEligible: false }], [0], [11200, 0, 0, 10000, 0, 0, 1200, 11200]],
  [
    "Senior zero-rated",
    [{ ...exempt, quantity: 1, vatType: "zero" }],
    [0],
    [5000, 0, 1000, 0, 5000, 0, 0, 4000],
  ],
];

it.each(cases)("matches hosted pricing for %s", (_label, lines, indexes, expected) => {
  const priced = priceCart(lines, rules, new Set(indexes));
  const {
    subtotal,
    vatExemption,
    vatableSales,
    exemptSales,
    zeroRatedSales,
    vatAmount,
    grandTotal,
  } = priced.totals;
  expect([
    subtotal,
    vatExemption,
    priced.discountTotal,
    vatableSales,
    exemptSales,
    zeroRatedSales,
    vatAmount,
    grandTotal,
  ]).toEqual(expected);
  expect(grandTotal).toBe(priced.lines.reduce((sum, line) => sum + line.grandTotal, 0));
});

it("rounds half a centavo up", () => {
  expect(roundRatio(BigInt(1), BigInt(2))).toBe(1);
  expect(toCentavos(1.005)).toBe(101);
  expect(toCentavos(10.075)).toBe(1008);
});
