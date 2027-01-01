import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  AlpacaMarketCalendar,
  installMarketCalendar,
} from "../src/calendar/market";

const bindings = env as unknown as Env;
await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS ?? []);
installMarketCalendar(
  AlpacaMarketCalendar.fromDays([
    { date: "2026-06-12", open: "09:30", close: "16:00" },
    { date: "2026-06-15", open: "09:30", close: "16:00" },
    { date: "2026-06-16", open: "09:30", close: "16:00" },
  ]),
);
