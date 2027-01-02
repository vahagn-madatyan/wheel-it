/** Display formatting. Missing or invalid numbers render as an em dash, never as zero. */

export const MISSING = "—";
const MINUS = "\u2212";

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** `$1,234.50`, or `−$45.00` for negatives. */
export function money(value: number | null | undefined): string {
  if (!finite(value)) return MISSING;
  const text = usd.format(Math.abs(value));
  return value < 0 && text !== "$0.00" ? `${MINUS}${text}` : text;
}

/** `+$124.00` / `−$124.00` / `$0.00`. */
export function signedMoney(value: number | null | undefined): string {
  if (!finite(value)) return MISSING;
  const text = money(value);
  return value > 0 && text !== "$0.00" ? `+${text}` : text;
}

/** Axis ticks: `$950`, `−$1.2K`. */
export function compactMoney(value: number): string {
  if (!finite(value)) return MISSING;
  const abs = Math.abs(value);
  const text =
    abs >= 10_000
      ? `$${(abs / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}K`
      : `$${abs.toLocaleString("en-US", { maximumFractionDigits: abs < 10 ? 2 : 0 })}`;
  return value < 0 ? `${MINUS}${text}` : text;
}

export function quantity(value: number | null | undefined): string {
  if (!finite(value)) return MISSING;
  const text = Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 4 });
  return value < 0 ? `${MINUS}${text}` : text;
}

export function decimal(value: number | null | undefined, digits = 2): string {
  if (!finite(value)) return MISSING;
  const text = Math.abs(value).toFixed(digits);
  return value < 0 && Number(text) !== 0 ? `${MINUS}${text}` : text;
}

export function percent(value: number | null | undefined, digits = 1): string {
  if (!finite(value)) return MISSING;
  const text = Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
  return `${value < 0 ? MINUS : ""}${text}%`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${quantity(count)} ${count === 1 ? one : many}`;
}

function validDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `Jun 12, 2:41 PM EDT`; adds the year when it is not the current one. */
export function dateTime(iso: string | null | undefined, now = new Date()): string {
  const date = validDate(iso);
  if (!date) return MISSING;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/** `2:41 PM`. */
export function timeOfDay(iso: string | null | undefined): string {
  const date = validDate(iso);
  if (!date) return MISSING;
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** `2:41 PM` today, otherwise `Jun 11` (with the year when it is not the current one). */
export function shortWhen(iso: string | null | undefined, now = new Date()): string {
  const date = validDate(iso);
  if (!date) return MISSING;
  if (localDayKey(date) === localDayKey(now)) return timeOfDay(iso);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

export function localDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
}

/** `Today`, `Yesterday`, `Fri, Jun 12`, or `Fri, Jun 12, 2026`. */
export function dayHeading(iso: string | null | undefined, now = new Date()): string {
  const date = validDate(iso);
  if (!date) return "Date unavailable";
  const key = localDayKey(date);
  if (key === localDayKey(now)) return "Today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (key === localDayKey(yesterday)) return "Yesterday";
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** The viewer's zone, e.g. `EDT` or `GMT+2`. */
export function timeZoneLabel(now = new Date()): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" })
    .formatToParts(now)
    .find((item) => item.type === "timeZoneName");
  return part?.value ?? "local time";
}

/** `14:59`, clamped at `0:00`. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** `15 minutes`, `90 seconds`. */
export function duration(seconds: number | null | undefined): string {
  if (!finite(seconds)) return MISSING;
  if (seconds >= 60 && seconds % 60 === 0) return plural(seconds / 60, "minute");
  return plural(seconds, "second");
}
