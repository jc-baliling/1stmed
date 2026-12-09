import { nonnegativeDecimal, roundRatio } from "@/lib/money";

export type PricingLine = {
  quantity: number;
  unitPrice: number;
  vatType: "vatable" | "exempt" | "zero";
  seniorEligible: boolean;
  manual?: { type: "percent" | "amount"; value: number };
};

export type PricingRules = {
  vatRate: number;
  senior: { enabled: boolean; rate: number; vatExempt: boolean };
};

export type LinePrice = {
  subtotal: number;
  vatExemption: number;
  manualDiscount: number;
  statutoryDiscount: number;
  vatableSales: number;
  exemptSales: number;
  zeroRatedSales: number;
  vatAmount: number;
  grandTotal: number;
};

function rate(value: number) {
  if (value > 100) throw new RangeError("Invalid rate");
  const { numerator, denominator } = nonnegativeDecimal(value);
  return { numerator, denominator: denominator * BigInt(100) };
}

function percentage(amount: number, value: number) {
  const { numerator, denominator } = rate(value);
  return roundRatio(BigInt(amount) * numerator, denominator);
}

export function priceLine(line: PricingLine, rules: PricingRules, statutory: boolean): LinePrice {
  if (
    !Number.isSafeInteger(line.quantity) ||
    line.quantity <= 0 ||
    !Number.isSafeInteger(line.unitPrice) ||
    line.unitPrice < 0
  )
    throw new RangeError("Invalid pricing line");
  const subtotal = roundRatio(BigInt(line.unitPrice) * BigInt(line.quantity), BigInt(1));
  const manualDiscount =
    line.manual?.type === "percent"
      ? percentage(subtotal, line.manual.value)
      : (line.manual?.value ?? 0);
  if (!Number.isSafeInteger(manualDiscount) || manualDiscount < 0 || manualDiscount > subtotal) {
    throw new RangeError("Invalid manual discount");
  }
  const afterManual = subtotal - manualDiscount;
  const statutoryApplies = statutory && rules.senior.enabled && line.seniorEligible;
  const exempt = statutoryApplies && rules.senior.vatExempt;
  const vat = rate(rules.vatRate);
  const net =
    exempt && line.vatType === "vatable"
      ? roundRatio(BigInt(afterManual) * vat.denominator, vat.denominator + vat.numerator)
      : afterManual;
  const vatExemption = afterManual - net;
  const statutoryDiscount = statutoryApplies ? percentage(net, rules.senior.rate) : 0;
  const grandTotal = net - statutoryDiscount;
  const vatAmount =
    !exempt && line.vatType === "vatable"
      ? roundRatio(BigInt(grandTotal) * vat.numerator, vat.denominator + vat.numerator)
      : 0;
  return {
    subtotal,
    vatExemption,
    manualDiscount,
    statutoryDiscount,
    vatAmount,
    grandTotal,
    vatableSales: !exempt && line.vatType === "vatable" ? grandTotal - vatAmount : 0,
    exemptSales: exempt ? net : line.vatType === "exempt" ? grandTotal : 0,
    zeroRatedSales: !exempt && line.vatType === "zero" ? grandTotal : 0,
  };
}

export function priceCart(
  lines: readonly PricingLine[],
  rules: PricingRules,
  statutoryIndexes: ReadonlySet<number> = new Set(),
) {
  const totals: LinePrice = {
    subtotal: 0,
    vatExemption: 0,
    manualDiscount: 0,
    statutoryDiscount: 0,
    vatableSales: 0,
    exemptSales: 0,
    zeroRatedSales: 0,
    vatAmount: 0,
    grandTotal: 0,
  };
  const priced = lines.map((line, index) => {
    const price = priceLine(line, rules, statutoryIndexes.has(index));
    for (const key of Object.keys(totals) as (keyof LinePrice)[]) totals[key] += price[key];
    return price;
  });
  return { lines: priced, totals, discountTotal: totals.manualDiscount + totals.statutoryDiscount };
}
