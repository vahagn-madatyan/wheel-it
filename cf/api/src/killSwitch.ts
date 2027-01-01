export class KillSwitchTripped extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KillSwitchTripped";
  }
}

export class KillSwitchRegistry {
  globalTripped = false;
  globalReason = "";
  private readonly accounts = new Map<string, string>();

  tripGlobal(reason = "global kill switch"): void {
    this.globalTripped = true;
    this.globalReason = reason;
  }

  clearGlobal(): void {
    this.globalTripped = false;
    this.globalReason = "";
  }

  tripAccount(accountId: string, reason = "account kill switch"): void {
    this.accounts.set(accountId, reason);
  }

  clearAccount(accountId: string): void {
    this.accounts.delete(accountId);
  }

  accountTripped(accountId: string): boolean {
    return this.accounts.has(accountId);
  }

  accountReason(accountId: string): string | undefined {
    return this.accounts.get(accountId);
  }

  assertClear(accountId: string): void {
    if (this.globalTripped) {
      throw new KillSwitchTripped(
        `Global kill switch is tripped: ${this.globalReason || "no reason given"}`,
      );
    }
    const reason = this.accounts.get(accountId);
    if (reason != null) {
      throw new KillSwitchTripped(
        `Account kill switch is tripped for ${accountId}: ${reason}`,
      );
    }
  }
}
