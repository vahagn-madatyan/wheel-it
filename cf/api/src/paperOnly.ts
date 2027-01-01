export class PaperOnlyBootError extends Error {
  constructor(
    message = "refusing to boot: PAPER_ONLY is false without live opt-in",
  ) {
    super(message);
    this.name = "PaperOnlyBootError";
  }
}

export function assertPaperOnlyBoot(env: {
  PAPER_ONLY?: string;
  LIVE_TRADING_OPT_IN?: string;
}): void {
  if (env.PAPER_ONLY === "false" && env.LIVE_TRADING_OPT_IN !== "1") {
    throw new PaperOnlyBootError();
  }
}
