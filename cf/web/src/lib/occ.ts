/** Parses OCC option symbols for display only. The raw symbol stays the source of truth. */

export interface OptionContract {
  raw: string;
  underlying: string;
  right: "put" | "call";
  strike: number;
  /** `YYYY-MM-DD` */
  expiry: string;
}

const OCC = /^([A-Z][A-Z0-9]{0,5})\s*(\d{2})(\d{2})(\d{2})([PC])(\d{8})$/;
const EASTERN = "America/New_York";

export function parseOcc(symbol: string | null | undefined): OptionContract | null {
  if (!symbol) return null;
  const match = OCC.exec(symbol.trim().toUpperCase());
  if (!match) return null;
  const [, underlying, yy, mm, dd, right, strikeCode] = match;
  const expiry = `20${yy}-${mm}-${dd}`;
  const date = new Date(`${expiry}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== expiry) return null;
  const strike = Number(strikeCode) / 1000;
  if (!(strike > 0)) return null;
  return {
    raw: symbol,
    underlying: underlying!,
    right: right === "P" ? "put" : "call",
    strike,
    expiry,
  };
}

/** `$380`, `$12.50`, `$7.125`. */
export function formatStrike(strike: number): string {
  // In tenths of a cent, because 4.89 * 100 is not a whole number in floating point.
  const mils = Math.round(strike * 1000);
  const digits = mils % 1000 === 0 ? 0 : mils % 10 === 0 ? 2 : 3;
  return `$${strike.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

/** Calendar date in New York, where the option expires. */
export function easternDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: EASTERN,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** `Jul 17`, or `Jul 17, 2026` outside the current year. */
export function formatExpiry(expiry: string, now = new Date()): string {
  const date = new Date(`${expiry}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return expiry;
  return date.toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(expiry.slice(0, 4) === easternDate(now).slice(0, 4) ? {} : { year: "numeric" }),
  });
}

/** `MSFT $380 Put · Jul 17`. Anything that is not an OCC symbol is returned unchanged. */
export function optionLabel(symbol: string | null | undefined, now = new Date()): string {
  const contract = parseOcc(symbol);
  if (!contract) return symbol || "Unknown contract";
  const right = contract.right === "put" ? "Put" : "Call";
  return `${contract.underlying} ${formatStrike(contract.strike)} ${right} · ${formatExpiry(contract.expiry, now)}`;
}

/** Calendar days until expiration; negative once the date has passed. */
export function daysToExpiration(expiry: string, now = new Date()): number {
  const today = Date.parse(`${easternDate(now)}T00:00:00Z`);
  return Math.round((Date.parse(`${expiry}T00:00:00Z`) - today) / 86_400_000);
}

export function expirationText(expiry: string, now = new Date()): string {
  const days = daysToExpiration(expiry, now);
  if (!Number.isFinite(days)) return "Expiration unavailable";
  if (days < 0) return "Expired";
  if (days === 0) return "Expires today";
  return days === 1 ? "1 day left" : `${days} days left`;
}

/** The stock an order or position belongs to. */
export function underlyingOf(symbol: string | null | undefined): string {
  return parseOcc(symbol)?.underlying ?? symbol ?? "";
}
