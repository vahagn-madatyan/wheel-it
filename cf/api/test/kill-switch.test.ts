import { describe, expect, it } from "vitest";
import { KillSwitchRegistry, KillSwitchTripped } from "../src/killSwitch";

describe("kill switch", () => {
  it("global trip blocks any account", () => {
    const kills = new KillSwitchRegistry();
    kills.tripGlobal("halt");
    expect(() => kills.assertClear("acct-a")).toThrow(KillSwitchTripped);
    expect(() => kills.assertClear("acct-a")).toThrow(/Global/);
  });

  it("account trip is isolated", () => {
    const kills = new KillSwitchRegistry();
    kills.tripAccount("acct-a", "manual");
    expect(() => kills.assertClear("acct-a")).toThrow(/acct-a/);
    expect(() => kills.assertClear("acct-b")).not.toThrow();
  });
});
