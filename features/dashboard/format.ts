import { toCentavos } from "@/lib/money";

export const countFormat = new Intl.NumberFormat("en-PH");
const pesoFormat = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const oneDecimal = new Intl.NumberFormat("en-PH", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function peso(amount: number) {
  return pesoFormat.format(toCentavos(amount) / 100);
}

export function percent(value: number) {
  return `${oneDecimal.format(value)}%`;
}

export function formatHour(hour: number) {
  return `${hour % 12 || 12}${hour < 12 ? "a" : "p"}`;
}

export function formatDelta(current: number, previous: number, points = false) {
  if (!points && previous === 0 && current !== 0)
    return { delta: "No prior activity", deltaTone: "neutral" } as const;
  const change = points
    ? current - previous
    : previous === 0
      ? 0
      : (100 * (current - previous)) / Math.abs(previous);
  const rounded = Math.round(Math.abs(change) * 10) / 10;
  const sign = rounded === 0 ? "" : change > 0 ? "+" : "−";
  return {
    delta: `${sign}${oneDecimal.format(rounded)}${points ? " pp" : "%"}`,
    deltaTone: rounded === 0 ? "neutral" : change > 0 ? "up" : "down",
  } as const;
}
