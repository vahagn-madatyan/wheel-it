export const NY_TZ = "America/New_York";

export function nyTradeDate(moment: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: NY_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(moment);
}

export interface MarketCalendar {
  isMarketOpen(moment: Date): boolean;
  sessionCloseOn(moment: Date): Date;
  sessionOpenOn(moment: Date): Date;
}

export interface CalendarDay {
  date: string;
  open: string;
  close: string;
}

function nyParts(moment: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string;
  isoDate: string;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(moment).map((part) => [part.type, part.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  return {
    year,
    month,
    day,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: parts.weekday ?? "",
    isoDate: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

export function toNyIso(moment: Date): string {
  const p = nyParts(moment);
  const hh = String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  const ss = String(p.second).padStart(2, "0");
  return `${p.isoDate}T${hh}:${mm}:${ss}`;
}

export function nyWallTimeToUtc(isoDate: string, hhmm: string): Date {
  const [year, month, day] = isoDate.split("-").map(Number);
  const [hour, minute] = hhmm.split(":").map(Number);
  // Search the UTC instant whose New York wall time matches.
  const guess = Date.UTC(year!, month! - 1, day!, hour!, minute!, 0);
  for (let offsetHours = -6; offsetHours <= 6; offsetHours += 1) {
    const candidate = new Date(guess + offsetHours * 3_600_000);
    const p = nyParts(candidate);
    if (
      p.isoDate === isoDate &&
      p.hour === hour &&
      p.minute === minute &&
      p.second === 0
    ) {
      return candidate;
    }
  }
  // Fallback: interpret as EST (UTC-5) then correct by observed offset.
  const utcGuess = new Date(Date.UTC(year!, month! - 1, day!, hour! + 5, minute!, 0));
  const observed = nyParts(utcGuess);
  const observedMinutes = observed.hour * 60 + observed.minute;
  const targetMinutes = hour! * 60 + minute!;
  return new Date(utcGuess.getTime() + (targetMinutes - observedMinutes) * 60_000);
}

export class WeekdayMarketCalendar implements MarketCalendar {
  isMarketOpen(moment: Date): boolean {
    const p = nyParts(moment);
    if (p.weekday === "Sat" || p.weekday === "Sun") {
      return false;
    }
    const minutes = p.hour * 60 + p.minute;
    return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
  }

  sessionOpenOn(moment: Date): Date {
    return nyWallTimeToUtc(nyParts(moment).isoDate, "09:30");
  }

  sessionCloseOn(moment: Date): Date {
    return nyWallTimeToUtc(nyParts(moment).isoDate, "16:00");
  }
}

export class AlpacaMarketCalendar implements MarketCalendar {
  constructor(private readonly days: Map<string, CalendarDay>) {}

  static fromDays(days: CalendarDay[]): AlpacaMarketCalendar {
    return new AlpacaMarketCalendar(new Map(days.map((day) => [day.date, day])));
  }

  isMarketOpen(moment: Date): boolean {
    const p = nyParts(moment);
    const day = this.days.get(p.isoDate);
    if (!day) {
      return false;
    }
    const open = nyWallTimeToUtc(day.date, day.open);
    const close = nyWallTimeToUtc(day.date, day.close);
    return moment.getTime() >= open.getTime() && moment.getTime() < close.getTime();
  }

  sessionOpenOn(moment: Date): Date {
    const p = nyParts(moment);
    const day = this.days.get(p.isoDate);
    if (!day) {
      return nyWallTimeToUtc(p.isoDate, "09:30");
    }
    return nyWallTimeToUtc(day.date, day.open);
  }

  sessionCloseOn(moment: Date): Date {
    const p = nyParts(moment);
    const day = this.days.get(p.isoDate);
    if (!day) {
      return nyWallTimeToUtc(p.isoDate, "16:00");
    }
    return nyWallTimeToUtc(day.date, day.close);
  }
}

export class MissingCalendar implements MarketCalendar {
  isMarketOpen(): boolean {
    return false;
  }
  sessionOpenOn(moment: Date): Date {
    return moment;
  }
  sessionCloseOn(moment: Date): Date {
    return moment;
  }
}

let productionCalendar: MarketCalendar = new MissingCalendar();
let activeCalendar: MarketCalendar = productionCalendar;
let calendarLoadedAt = 0;

export function getMarketCalendar(): MarketCalendar {
  return activeCalendar;
}

export function productionMarketCalendar(): MarketCalendar {
  return productionCalendar;
}

export function setProductionMarketCalendar(calendar: MarketCalendar): void {
  productionCalendar = calendar;
  activeCalendar = calendar;
}

/** Tests and the local harness only. Production config cannot call this. */
export function installMarketCalendar(calendar: MarketCalendar | null): void {
  activeCalendar = calendar ?? productionCalendar;
}

export function approvalExpiresAt(
  createdAt: Date,
  ttlMs: number,
  calendar: MarketCalendar = getMarketCalendar(),
): Date {
  if (!calendar.isMarketOpen(createdAt)) {
    return createdAt;
  }
  const ttlExpiry = new Date(createdAt.getTime() + ttlMs);
  const close = calendar.sessionCloseOn(createdAt);
  return ttlExpiry.getTime() <= close.getTime() ? ttlExpiry : close;
}

export async function loadAlpacaCalendar(input: {
  baseUrl: string;
  headers: Record<string, string>;
  now?: Date;
  maxAgeMs?: number;
}): Promise<MarketCalendar> {
  const now = input.now ?? new Date();
  if (
    !(productionCalendar instanceof MissingCalendar) &&
    now.getTime() - calendarLoadedAt < (input.maxAgeMs ?? 6 * 3600_000)
  ) {
    return productionCalendar;
  }
  if (!input.headers.Authorization && !input.headers["APCA-API-KEY-ID"]) {
    setProductionMarketCalendar(new MissingCalendar());
    return productionCalendar;
  }
  try {
    const start = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
    const end = new Date(now.getTime() + 14 * 86_400_000).toISOString().slice(0, 10);
    const days = await fetchAlpacaCalendar(input.baseUrl, start, end, input.headers);
    if (days.length === 0) {
      setProductionMarketCalendar(new MissingCalendar());
      return productionCalendar;
    }
    setProductionMarketCalendar(AlpacaMarketCalendar.fromDays(days));
    calendarLoadedAt = now.getTime();
    return productionCalendar;
  } catch {
    setProductionMarketCalendar(new MissingCalendar());
    return productionCalendar;
  }
}

export async function fetchAlpacaCalendar(
  baseUrl: string,
  start: string,
  end: string,
  headers: Record<string, string> = {},
): Promise<CalendarDay[]> {
  const url = `${baseUrl.replace(/\/$/, "")}/v2/calendar?start=${start}&end=${end}`;
  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error("market calendar unavailable; fail closed");
  }
  const body = (await response.json()) as Array<{
    date: string;
    open: string;
    close: string;
  }>;
  return body.map((row) => ({
    date: row.date,
    open: row.open.length === 5 ? row.open : row.open.slice(0, 5),
    close: row.close.length === 5 ? row.close : row.close.slice(0, 5),
  }));
}
