import type { MarketCalendar } from "./market";
import { installMarketCalendar, nyWallTimeToUtc, nyTradeDate } from "./market";

/** Local harness calendar: always open so paper flows can run after hours. */
export class AlwaysOpenCalendar implements MarketCalendar {
  isMarketOpen(): boolean {
    return true;
  }

  sessionOpenOn(moment: Date): Date {
    return nyWallTimeToUtc(nyTradeDate(moment), "00:00");
  }

  sessionCloseOn(moment: Date): Date {
    return new Date(moment.getTime() + 8 * 3600_000);
  }
}

export function installLocalCalendar(): void {
  installMarketCalendar(new AlwaysOpenCalendar());
}
