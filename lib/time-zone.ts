export const defaultBranchTimeZone = "Asia/Manila";

export function isNamedTimeZone(value: string): boolean {
  // Intl also accepts numeric offsets. The database expects a named zone.
  if (/^[+-]/u.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-PH", { timeZone: value });
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

export function branchDateWithOffset(now: Date, timeZone: string | undefined, days: number) {
  const zone = timeZone && isNamedTimeZone(timeZone) ? timeZone : defaultBranchTimeZone;
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(now);
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}
