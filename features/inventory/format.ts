export const movementLabels = {
  purchase: "Purchase",
  sale: "Sale",
  return: "Return",
  adjustment: "Adjustment",
  transfer_in: "Transfer in",
  transfer_out: "Transfer out",
  expiry_writeoff: "Expiry write-off",
  damage: "Damage",
} as const;

export const expiryLabels = {
  expired: "Expired",
  d30: "Within 30 days",
  d90: "Within 90 days",
  d180: "Within 180 days",
  ok: "Over 180 days",
} as const;

export function expiryBucket(days: number): keyof typeof expiryLabels {
  if (days < 0) return "expired";
  if (days <= 30) return "d30";
  if (days <= 90) return "d90";
  return days <= 180 ? "d180" : "ok";
}

export function stockDate(date: string) {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(date));
}

export function csvCell(value: string | number | null) {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const safeValue = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replaceAll('"', '""')}"`;
}
