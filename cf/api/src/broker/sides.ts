import type { BrokerAdapter } from "./types";

export class SideRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SideRejected";
  }
}

export function assertOpeningSide(side: string): void {
  if (side.toLowerCase() !== "sell") {
    throw new SideRejected("opening orders must be sell_to_open");
  }
}

export async function assertBuyToClose(
  adapter: BrokerAdapter,
  symbol: string,
  side: string,
): Promise<void> {
  if (side.toLowerCase() !== "buy") {
    throw new SideRejected("closes must be buy_to_close");
  }
  const positions = await adapter.getPositions();
  const held = positions.find((pos) => pos.symbol === symbol && Number(pos.qty) < 0);
  if (!held) {
    throw new SideRejected("buy_to_close requires a held short");
  }
}
