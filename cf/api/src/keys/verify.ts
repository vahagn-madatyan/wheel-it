import { assertNotLiveUrl, hostOf } from "../broker/endpoints";

const PAPER_ACCOUNT_HOSTS = new Set([
  "paper-api.alpaca.markets",
  "127.0.0.1",
  "localhost",
]);

export class PaperVerifyError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.name = "PaperVerifyError";
    this.status = status;
  }
}

export function paperAccountUrl(tradingBaseUrl: string): string {
  assertNotLiveUrl(tradingBaseUrl);
  const host = hostOf(tradingBaseUrl);
  if (!PAPER_ACCOUNT_HOSTS.has(host)) {
    throw new PaperVerifyError("paper account verify host refused; fail closed");
  }
  return `${tradingBaseUrl.replace(/\/$/, "")}/v2/account`;
}

export async function verifyAlpacaPaperKeys(input: {
  apiKey: string;
  secretKey: string;
  tradingBaseUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<{ valid: boolean; status: number }> {
  if (!input.apiKey || !input.secretKey) {
    throw new PaperVerifyError("alpaca paper keys incomplete; fail closed", 422);
  }
  const url = paperAccountUrl(input.tradingBaseUrl);
  const fetchImpl = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: {
        "APCA-API-KEY-ID": input.apiKey,
        "APCA-API-SECRET-KEY": input.secretKey,
      },
    });
  } catch {
    throw new PaperVerifyError("paper account verify failed; fail closed");
  }
  if (!response.ok) {
    return { valid: false, status: response.status };
  }
  return { valid: true, status: response.status };
}
