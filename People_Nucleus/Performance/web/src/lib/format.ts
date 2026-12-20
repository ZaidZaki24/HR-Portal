/**
 * Display formats. Times are stored in UTC and shown in Pakistan time
 * (NFR-12 *). Formatting only: nothing here calculates with a value.
 */

const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "7 Oct 2026, 14:05" in Pakistan time. */
export function formatDateTime(iso: string): string {
  return DATE_TIME.format(new Date(iso));
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "31 Mar 2027" for the date "2027-03-31" (a calendar date, not a moment). */
export function formatDay(date: string): string {
  return DAY.format(new Date(`${date}T00:00:00Z`));
}

const DAY_IN_PAKISTAN = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** The day of a moment the API sent, in Pakistan time: "6 Nov 2026". */
export function formatDayOf(iso: string): string {
  return DAY_IN_PAKISTAN.format(new Date(iso));
}

const GROUPED = new Intl.NumberFormat("en-GB");

/**
 * "PKR 3,000,000" for 300000000 minor units (paisa, cents), as money arrives
 * from the API (CLAUDE.md section 3). Display only: the digits are split as
 * text, so no amount is ever rounded or worked out here.
 */
export function formatMoney(minorUnits: number, currency: string): string {
  const digits = String(Math.abs(minorUnits)).padStart(3, "0");
  const whole = GROUPED.format(BigInt(digits.slice(0, -2)));
  const cents = digits.slice(-2);
  const sign = minorUnits < 0 ? "-" : "";
  return `${currency} ${sign}${whole}${cents === "00" ? "" : `.${cents}`}`;
}

/** "25" -> "25%"; empty for none. The value is the backend's, as sent: this
 * only appends the sign, it never rounds or calculates. */
export function formatPercent(
  value: string | number | null | undefined,
): string {
  return value === null || value === undefined || value === ""
    ? ""
    : `${value}%`;
}
