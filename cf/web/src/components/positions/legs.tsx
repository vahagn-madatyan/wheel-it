import { CalendarX2, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { plural, quantity } from "@/lib/format";
import { daysToExpiration, expirationText, formatStrike } from "@/lib/occ";
import type { Leg, WheelRow } from "@/lib/wheel";

/** Shares first, then options, so a covered call reads as “these shares, this call”. */
export function legsOf(row: WheelRow): Leg[] {
  return row.shares ? [row.shares, ...row.options] : row.options;
}

/** `$200 Call`. The ticker is the row heading, so it is not repeated. */
export function contractName(leg: Leg): string {
  if (!leg.contract) return "Shares";
  return `${formatStrike(leg.contract.strike)} ${leg.contract.right === "put" ? "Put" : "Call"}`;
}

export function legQuantity(leg: Leg): string {
  const size = Math.abs(leg.qty);
  if (leg.contract) return `${quantity(size)} ${leg.qty < 0 ? "sold" : "bought"}`;
  return leg.qty < 0 ? `${plural(size, "share")} short` : plural(size, "share");
}

/** What the average entry price is a price of. Premiums are quoted per share, not per contract. */
export function priceUnit(leg: Leg): string {
  if (leg.avgEntryPrice == null) return "not available";
  return leg.contract ? "premium per share" : "per share";
}

export function isExpired(leg: Leg, now: number): boolean {
  return leg.contract !== null && daysToExpiration(leg.contract.expiry, new Date(now)) < 0;
}

/** `35 days left`, or a badge once the date has arrived or passed. */
export function TimeLeft({ expiry, now }: { expiry: string; now: number }) {
  const date = new Date(now);
  const days = daysToExpiration(expiry, date);
  const text = expirationText(expiry, date);
  if (days > 0) return text;
  return (
    <Badge tone="warning" icon={days < 0 ? CalendarX2 : Clock}>
      {text}
    </Badge>
  );
}
