interface Env {

  DB: D1Database;
  TRADING_ACCOUNT: DurableObjectNamespace<import("./src/durable/TradingAccount").TradingAccount>;
  ENVIRONMENT: string;
  PAPER_ONLY: string;
  WHEEL_DEV_AUTH: string;
  AUTO_APPROVE_WITHIN_LIMITS: string;
  SHARE_MARKET_DATA_WITH_OTHER_USERS: string;
  LIMIT_PRICE_BOUND_BPS: string;
  ALPACA_TRADING_BASE_URL: string;
  ALPACA_DATA_BASE_URL: string;
  ALPACA_OAUTH_AUTHORIZE_URL: string;
  ALPACA_OAUTH_TOKEN_URL: string;
  ALPACA_OAUTH_REDIRECT_URI: string;
  WHEEL_PUBLIC_ORIGIN?: string;
  WHEEL_ALPACA_OAUTH_ENABLED?: string;
  FINNHUB_API_KEY?: string;
  MASSIVE_API_KEY?: string;
  LIVE_TRADING_OPT_IN?: string;
  ALPACA_CALENDAR_KEY_ID?: string;
  ALPACA_CALENDAR_SECRET?: string;
  WHEEL_ACCESS_AUD: string;
  WHEEL_ACCESS_TEAM_DOMAIN: string;
  WHEEL_TOKEN_KEK?: string;
  ALPACA_OAUTH_CLIENT_ID?: string;
  ALPACA_OAUTH_CLIENT_SECRET?: string;
  TEST_MIGRATIONS?: Array<{ name: string; queries: string[] }>;
}

declare module "cloudflare:workers" {
  interface Env {
    DB: D1Database;
    TRADING_ACCOUNT: DurableObjectNamespace;
    ENVIRONMENT: string;
    PAPER_ONLY: string;
    WHEEL_DEV_AUTH: string;
    AUTO_APPROVE_WITHIN_LIMITS: string;
    SHARE_MARKET_DATA_WITH_OTHER_USERS: string;
    LIMIT_PRICE_BOUND_BPS: string;
    ALPACA_TRADING_BASE_URL: string;
    ALPACA_DATA_BASE_URL: string;
    ALPACA_OAUTH_AUTHORIZE_URL: string;
    ALPACA_OAUTH_TOKEN_URL: string;
    ALPACA_OAUTH_REDIRECT_URI: string;
  WHEEL_PUBLIC_ORIGIN?: string;
  WHEEL_ALPACA_OAUTH_ENABLED?: string;
  FINNHUB_API_KEY?: string;
  MASSIVE_API_KEY?: string;
  LIVE_TRADING_OPT_IN?: string;
  ALPACA_CALENDAR_KEY_ID?: string;
  ALPACA_CALENDAR_SECRET?: string;
    WHEEL_ACCESS_AUD: string;
    WHEEL_ACCESS_TEAM_DOMAIN: string;
    WHEEL_TOKEN_KEK?: string;
    ALPACA_OAUTH_CLIENT_ID?: string;
    ALPACA_OAUTH_CLIENT_SECRET?: string;
    TEST_MIGRATIONS?: Array<{ name: string; queries: string[] }>;
  }
}
