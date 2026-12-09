export function toCentavos(amount: number): number {
  if (!Number.isFinite(amount)) throw new RangeError("Invalid money amount");
  const { numerator, denominator } = nonnegativeDecimal(Math.abs(amount));
  return Math.sign(amount) * roundRatio(numerator * BigInt(100), denominator);
}

export function nonnegativeDecimal(value: number) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError("Invalid decimal");
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [integer, fraction = ""] = mantissa.split(".");
  const places = fraction.length - Number(exponent);
  const power = BigInt(10) ** BigInt(Math.abs(places));
  const digits = BigInt(integer + fraction);
  return {
    numerator: places < 0 ? digits * power : digits,
    denominator: places > 0 ? power : BigInt(1),
  };
}

export function roundRatio(numerator: bigint, denominator: bigint): number {
  if (numerator < BigInt(0) || denominator <= BigInt(0)) {
    throw new RangeError("Expected a nonnegative amount and a positive divisor");
  }
  const rounded = (numerator * BigInt(2) + denominator) / (denominator * BigInt(2));
  const amount = Number(rounded);
  if (!Number.isSafeInteger(amount))
    throw new RangeError("Money amount exceeds safe integer range");
  return amount;
}
