/** Screens, states, accessibility and order safety against fixtures. Broker and market data are made up. */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  APPROVALS,
  fail,
  mockApi,
  NOW,
  ORDERS,
  OVER_BUDGET,
  POSITIONS,
  prepare,
  PUT_RESULTS,
  STOPPED,
  type Mock,
  type Theme,
} from "./fixtures";

const artifacts = join(process.env.WHEEL_ARTIFACTS || "/tmp/wheel-artifacts", "design");
mkdirSync(artifacts, { recursive: true });

const PHONE = { width: 393, height: 852 };
const DESKTOP = { width: 1440, height: 900 };
const SIZES = [
  { name: "iphone", viewport: PHONE, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: DESKTOP, isMobile: false, hasTouch: false },
];

interface Scene {
  name: string;
  path: string;
  ready: string;
  api?: Record<string, Mock>;
  act?: (page: Page) => Promise<void>;
}

const SCREENS: Scene[] = [
  { name: "dashboard", path: "/", ready: "dashboard" },
  { name: "screener", path: "/screener", ready: "screener" },
  { name: "approvals", path: "/approvals", ready: "approvals" },
  { name: "positions", path: "/positions", ready: "positions" },
  { name: "ledger", path: "/ledger", ready: "ledger" },
  { name: "kill-switch", path: "/kill-switch", ready: "kill-switch" },
  { name: "settings", path: "/settings", ready: "settings" },
  { name: "connect-alpaca", path: "/connect/alpaca", ready: "connect-alpaca" },
];

const noKeys = fail(400, "broker keys not configured");
const expired = APPROVALS.slice(0, 1).map((row) => ({
  ...row,
  expires_at: new Date(NOW.getTime() - 20_000).toISOString(),
}));

async function screenPuts(page: Page) {
  await page.getByTestId("put-symbols").fill("F, INTC, KO, TSLA");
  await page.getByTestId("run-puts").click();
}

async function openKillDialog(page: Page) {
  await page.getByTestId("kill-trip").click();
  await expect(page.getByTestId("kill-dialog")).toBeVisible();
}

const STATES: Scene[] = [
  {
    name: "dashboard-over-budget",
    path: "/",
    ready: "exposure-warning",
    api: { "GET /api/account": OVER_BUDGET },
  },
  {
    name: "dashboard-setup",
    path: "/",
    ready: "setup-checklist",
    api: {
      "GET /api/account": noKeys,
      "GET /api/positions": noKeys,
      "GET /api/orders": { orders: [] },
      "GET /api/approvals": { approvals: [] },
      "GET /api/keys/status": { providers: [] },
      "GET /api/account/budget": { confirmed: false, suggested_budget: 10_000 },
    },
  },
  {
    name: "dashboard-trading-stopped",
    path: "/",
    ready: "trading-stopped",
    api: { "GET /api/kill-switch": STOPPED },
  },
  { name: "screener-results", path: "/screener", ready: "result-F", act: screenPuts },
  {
    name: "screener-breakdown",
    path: "/screener",
    ready: "result-F",
    act: async (page) => {
      await screenPuts(page);
      await page.getByTestId("result-F").getByRole("button", { name: /breakdown/i }).click();
    },
  },
  {
    name: "screener-blocked",
    path: "/screener",
    ready: "screen-error",
    api: {
      "POST /api/screen/puts": fail(409, "earnings missing for INTC; fail closed", [
        "earnings missing for INTC; fail closed",
      ]),
    },
    act: screenPuts,
  },
  {
    name: "screener-chain",
    path: "/screener",
    ready: "chain-modal",
    act: async (page) => {
      await screenPuts(page);
      await page.getByTestId("result-F").getByRole("button", { name: /chain/i }).click();
    },
  },
  {
    name: "approvals-expired",
    path: "/approvals",
    ready: "approvals",
    api: { "GET /api/approvals": { approvals: expired } },
  },
  {
    name: "approvals-empty",
    path: "/approvals",
    ready: "approvals",
    api: { "GET /api/approvals": { approvals: [] } },
  },
  {
    name: "positions-unavailable",
    path: "/positions",
    ready: "positions",
    api: { "GET /api/positions": fail(409, "account unavailable") },
  },
  {
    name: "ledger-empty",
    path: "/ledger",
    ready: "ledger",
    api: { "GET /api/orders": { orders: [] } },
  },
  { name: "kill-switch-dialog", path: "/kill-switch", ready: "kill-dialog", act: openKillDialog },
  {
    name: "kill-switch-unavailable",
    path: "/kill-switch",
    ready: "kill-state",
    api: { "GET /api/kill-switch": fail(500, "internal error") },
  },
];

const MORE: Scene = {
  name: "more-sheet",
  path: "/",
  ready: "more-sheet",
  act: (page) => page.getByTestId("more-tab").click(),
};

/** Interactive elements smaller than 44×44px. Inside a dialog, only the dialog is checked. */
function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const scope = document.querySelector('[role="dialog"], [role="alertdialog"]') ?? document;
    const selector =
      'a[href]:not([href="#main"]), button, input, select, textarea, [role="tab"], [role="radio"], summary';
    return [...scope.querySelectorAll<HTMLElement>(selector)]
      .filter((element) => {
        if (element.closest("[aria-hidden='true']") || element.getClientRects().length === 0) return false;
        return getComputedStyle(element).visibility !== "hidden";
      })
      .filter((element) => {
        const { width, height } = element.getBoundingClientRect();
        return width < 43.5 || height < 43.5;
      })
      .map((element) => element.outerHTML.slice(0, 160));
  });
}

async function open(page: Page, scene: Scene, theme: Theme) {
  await prepare(page, theme);
  await mockApi(page, scene.api);
  await page.goto(scene.path);
  await scene.act?.(page);
  await expect(page.getByTestId(scene.ready)).toBeVisible();
  // Loading placeholders and lazy charts are gone, and sheets have stopped moving.
  await expect(page.locator(".skeleton")).toHaveCount(0);
  await page.evaluate(() => Promise.all(document.getAnimations().map((item) => item.finished)));
  await settled(page);
}

/** Resolves once smooth scrolling has stopped. */
function settled(page: Page) {
  return page.evaluate(async () => {
    for (let still = 0, last = -1; still < 10; last = window.scrollY) {
      await new Promise(requestAnimationFrame);
      still = window.scrollY === last ? still + 1 : 0;
    }
  });
}

async function audit(page: Page) {
  await expect(page.getByTestId("paper-banner")).toHaveText(
    "Paper trading only — live orders are disabled",
  );
  const banner = await page.evaluate(() => {
    const element = document.querySelector("[data-testid='paper-banner']")!;
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  });
  // Radix turns pointer events off behind a dialog, so hit testing only works without one.
  if ((await page.locator("[role='dialog'], [role='alertdialog']").count()) === 0) expect(banner).toBe(true);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, "horizontal scrolling").toBe(0);
  const wide = await page.evaluate(() =>
    [...document.querySelectorAll("table")]
      .filter((table) => table.scrollWidth > table.parentElement!.clientWidth)
      .map((table) => table.getAttribute("aria-label")),
  );
  expect(wide, "tables wider than their panel").toEqual([]);
  expect(await smallTargets(page), "targets under 44px").toEqual([]);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((item) => `${item.id}: ${item.nodes[0]?.target.join(" ")}`)).toEqual([]);
}

for (const { name: size, ...device } of SIZES) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`${size} ${theme}`, () => {
      test.use({
        ...device,
        deviceScaleFactor: 2,
        locale: "en-US",
        timezoneId: "America/New_York",
      });
      for (const scene of [...SCREENS, ...STATES, ...(size === "iphone" ? [MORE] : [])]) {
        test(scene.name, async ({ page }) => {
          await open(page, scene, theme);
          await page.screenshot({ path: join(artifacts, `${scene.name}-${size}-${theme}.png`) });
          await audit(page);
          if (size === "iphone" && SCREENS.includes(scene)) {
            await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            const last = await page.evaluate(
              () => document.querySelector("main")!.lastElementChild!.getBoundingClientRect().bottom,
            );
            const tabs = await page.getByTestId("mobile-tab-bar").boundingBox();
            expect(last, "last item clears the tab bar").toBeLessThanOrEqual(tabs!.y);
          }
        });
      }
    });
  }
}

test.describe("behavior", () => {
  test.use({ viewport: PHONE, locale: "en-US", timezoneId: "America/New_York" });

  /** Every request that could change something, in order. */
  function recordWrites(page: Page) {
    const writes: Array<{ call: string; body: unknown }> = [];
    page.on("request", (request) => {
      if (request.method() === "GET") return;
      writes.push({
        call: `${request.method()} ${new URL(request.url()).pathname}`,
        body: request.postDataJSON(),
      });
    });
    return writes;
  }

  test("proposals carry only a stock and a choice", async ({ page }) => {
    const writes = recordWrites(page);
    await prepare(page, "dark");
    await mockApi(page);
    await page.goto("/screener");
    await screenPuts(page);
    await page.getByTestId("propose-put-F").click();
    await expect(page.getByTestId("proposal-result")).toBeVisible();
    await page.goto("/positions");
    await page.getByTestId("propose-close-F").click();
    await expect(page.getByTestId("positions").getByRole("link", { name: /approvals/i })).toBeVisible();
    expect(writes.filter((row) => row.call === "POST /api/proposals").map((row) => row.body)).toEqual([
      { underlying: "F", choice: "sell_put" },
      { underlying: "F", choice: "close_position" },
    ]);
  });

  test("approvals decide by id with no order data, once", async ({ page }) => {
    const writes = recordWrites(page);
    const first = APPROVALS[0]!.approval_id;
    await prepare(page, "dark");
    await mockApi(page, {
      [`POST /api/approvals/${first}/approve`]: fail(409, "submit refused", ["quote is stale; fail closed"]),
    });
    await page.goto("/approvals");
    await page.getByTestId(`approve-${first}`).click();
    await expect(page.getByTestId("approval-error")).toContainText("too old");
    expect(writes).toEqual([{ call: `POST /api/approvals/${first}/approve`, body: null }]);
  });

  test("an approval cannot be approved after it expires", async ({ page }) => {
    const first = APPROVALS[0]!.approval_id;
    await prepare(page, "dark");
    await mockApi(page);
    await page.goto("/approvals");
    await expect(page.getByTestId(`approve-${first}`)).toBeEnabled();
    await page.clock.setFixedTime(new Date(NOW.getTime() + 2 * 60_000));
    await expect(page.getByTestId(`approval-${first}`)).toContainText(/expired/i);
    await expect(page.getByTestId(`approve-${first}`)).toHaveCount(0);
  });

  test("an empty kill-switch reason cannot be confirmed", async ({ page }) => {
    const writes = recordWrites(page);
    await prepare(page, "dark");
    await mockApi(page);
    await page.goto("/kill-switch");
    await openKillDialog(page);
    const confirm = page.getByTestId("kill-confirm");
    await expect(confirm).toBeDisabled();
    await page.getByTestId("kill-reason").fill(" \n ");
    await expect(confirm).toBeDisabled();
    expect(writes).toEqual([]);
    await page.getByTestId("kill-reason").fill("  Something looks wrong ");
    await confirm.click();
    await expect(page.getByTestId("kill-dialog")).toHaveCount(0);
    expect(writes).toEqual([
      { call: "POST /api/kill-switch", body: { tripped: true, reason: "Something looks wrong" } },
    ]);
  });

  test("looking around never confirms a budget or changes anything", async ({ page }) => {
    const writes = recordWrites(page);
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/account/budget": { confirmed: false, suggested_budget: 10_000 },
    });
    for (const { path, ready } of SCREENS) {
      await page.goto(path);
      await expect(page.getByTestId(ready)).toBeVisible();
      await expect(page.locator(".skeleton")).toHaveCount(0);
    }
    expect(writes).toEqual([]);
  });

  test("an unreadable kill switch is never shown as enabled", async ({ page }) => {
    await prepare(page, "dark");
    await mockApi(page, { "GET /api/kill-switch": fail(500, "internal error") });
    await page.goto("/kill-switch");
    await expect(page.getByTestId("kill-state")).toHaveText("Status unavailable");
    await expect(page.getByText("Trading enabled")).toHaveCount(0);
  });

  /** Makes the shell read everything again, as it does when the tab comes back into view. */
  const readAgain = (page: Page) =>
    page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  test("a reply that was cut off is an error, never an empty answer", async ({ page }) => {
    const first = APPROVALS[0]!.approval_id;
    const crashes: Error[] = [];
    page.on("pageerror", (error) => crashes.push(error));
    let broken = false;
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/approvals": () => (broken ? "cut off" : { approvals: APPROVALS }),
      "GET /api/positions": "cut off",
      [`POST /api/approvals/${first}/approve`]: "cut off",
    });
    await page.goto("/positions");
    await expect(page.getByText("No open positions")).toHaveCount(0);
    await expect(page.getByTestId("positions").getByRole("alert")).toContainText("could not be read");
    await page.goto("/approvals");
    await page.getByTestId(`approve-${first}`).click();
    await expect(page.getByTestId("approval-error")).toContainText("could not be read");
    await expect(page.getByText("Paper order sent")).toHaveCount(0);
    broken = true;
    await readAgain(page);
    await expect(page.getByText("Approvals could not be refreshed")).toBeVisible();
    await expect(page.getByTestId("paper-banner")).toBeVisible();
    expect(crashes).toEqual([]);
  });

  test("one failed status read does not hide that trading is stopped", async ({ page }) => {
    let broken = false;
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/kill-switch": () => (broken ? fail(502, "fetch failed") : STOPPED),
    });
    await page.goto("/screener");
    const alert = page.getByTestId("trading-stopped");
    await expect(alert).toContainText("Trading stopped");
    await screenPuts(page);
    await expect(page.getByTestId("propose-put-F")).toBeEnabled();
    broken = true;
    await readAgain(page);
    await expect(alert).toContainText("Could not refresh this status");
    await expect(page.getByTestId("propose-put-F")).toBeDisabled();
  });

  test("a broker outage does not look like an account that was never set up", async ({ page }) => {
    const down = fail(502, "fetch failed");
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/account": down,
      "GET /api/positions": down,
      "GET /api/orders": down,
      "GET /api/approvals": down,
    });
    await page.goto("/");
    await expect(page.getByText("Account values are unavailable")).toBeVisible();
    await expect(page.getByRole("link", { name: "Check paper keys" })).toBeVisible();
    await expect(page.locator(".skeleton")).toHaveCount(0);
    await expect(page.getByTestId("setup-checklist")).toHaveCount(0);
  });

  test("a decision is not lost when the page is left before the answer", async ({ page }) => {
    const first = APPROVALS[0]!.approval_id;
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    await prepare(page, "dark");
    await mockApi(page, {
      [`POST /api/approvals/${first}/approve`]: async () => {
        await waiting;
        return fail(409, "submit refused", ["quote is stale; fail closed"]);
      },
    });
    const tabs = page.getByTestId("mobile-tab-bar");
    await page.goto("/approvals");
    await page.getByTestId(`approve-${first}`).click();
    await tabs.getByRole("link", { name: "Positions" }).click();
    await expect(page.getByTestId("positions")).toBeVisible();
    await tabs.getByRole("link", { name: /Approvals/ }).click();
    await expect(page.getByTestId(`approve-${first}`)).toBeDisabled();
    await expect(page.getByTestId(`reject-${first}`)).toBeDisabled();
    answer();
    await expect(page.getByTestId("approval-error")).toContainText("too old");
  });

  test("on a wide screen, an answer shows even when its order is not the open one", async ({ page }) => {
    const [first, second, third] = APPROVALS.map((row) => row.approval_id);
    let answer = () => {};
    await page.setViewportSize(DESKTOP);
    await prepare(page, "dark");
    await mockApi(page, {
      [`POST /api/approvals/${second}/approve`]: async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        return fail(409, "submit refused", ["quote is stale; fail closed"]);
      },
    });
    const queue = page.getByRole("region", { name: "orders to review" });
    const shown = page.getByTestId("approval-error").filter({ visible: true });
    await page.goto("/approvals");
    await queue.getByRole("button", { name: /INTC/ }).click();
    await page.getByTestId(`approve-${second}`).click();

    // Looking at another order says why it cannot be decided yet, then shows the answer by name.
    await queue.getByRole("button", { name: /KO/ }).click();
    await expect(page.getByTestId(`approve-${third}`)).toBeDisabled();
    await expect(
      page.getByText("Waiting for the answer about another order.").filter({ visible: true }),
    ).toHaveCount(1);
    answer();
    await expect(shown).toHaveCount(1);
    await expect(shown).toContainText("Not approved: INTC $29 Put");
    await expect(shown).toBeFocused();

    // Leaving while the server works and coming back opens the order that was decided.
    await queue.getByRole("button", { name: /INTC/ }).click();
    await page.getByTestId(`approve-${second}`).click();
    await page.getByRole("link", { name: "Positions" }).filter({ visible: true }).click();
    await expect(page.getByTestId("positions")).toBeVisible();
    await page.getByRole("link", { name: /Approvals/ }).filter({ visible: true }).click();
    await expect(page.getByTestId(`approve-${second}`)).toBeVisible();
    await expect(page.getByTestId(`approve-${first}`)).toBeHidden();
    answer();
    await expect(shown).toHaveCount(1);
    await expect(shown).toContainText("too old");
  });

  test("a sent order that Alpaca later rejects stops reading as sent", async ({ page }) => {
    const first = APPROVALS[0]!.approval_id;
    let status = "pending_approval";
    let broken = "";
    const unless = (path: string, body: unknown) =>
      broken === path ? fail(502, "fetch failed") : body;
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/approvals": () =>
        unless("approvals", {
          approvals: APPROVALS.map((row) =>
            row.approval_id === first && status !== "pending_approval" ? { ...row, status: "approved" } : row,
          ),
        }),
      "GET /api/orders": () =>
        unless("orders", {
          orders: ORDERS.map((row) => (row.approvalId === first ? { ...row, status } : row)),
        }),
      [`POST /api/approvals/${first}/approve`]: () => {
        status = "submitted";
        return { status };
      },
    });
    await page.goto("/approvals");
    await page.getByTestId(`approve-${first}`).click();
    const result = page.getByTestId("approval-result").filter({ visible: true });
    await expect(result).toContainText("Paper order sent");
    status = "rejected";
    await readAgain(page);
    await expect(result).toContainText("This order is no longer active");
    // A failed refresh must not bring the old answer back.
    for (const [path, title] of [
      ["orders", "Orders could not be read"],
      ["approvals", "Approvals could not be refreshed"],
    ] as const) {
      broken = path;
      await readAgain(page);
      await expect(page.getByText(title)).toBeVisible();
      await expect(result).toContainText("This order is no longer active");
      await expect(page.getByText("Paper order sent")).toHaveCount(0);
    }
  });

  test("a confirmed stop or resume holds even if the next read fails", async ({ page }) => {
    let broken = false;
    let tripped = false;
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/kill-switch": () =>
        broken ? fail(502, "fetch failed") : tripped ? STOPPED : { ...STOPPED, tripped, accounts: [] },
      "POST /api/kill-switch": () => {
        broken = true;
        tripped = !tripped;
        return { tripped, account_id: "paper" };
      },
    });
    const alert = page.getByTestId("trading-stopped");
    await page.goto("/kill-switch");
    await openKillDialog(page);
    await page.getByTestId("kill-reason").fill("Stepping away");
    await page.getByTestId("kill-confirm").click();
    await expect(page.getByTestId("kill-dialog")).toHaveCount(0);
    await expect(alert).toContainText("Trading stopped");

    broken = false;
    await readAgain(page);
    await page.getByTestId("kill-clear").click();
    await page.getByTestId("kill-reason").fill("Back");
    await page.getByTestId("kill-confirm").click();
    await expect(page.getByTestId("kill-dialog")).toHaveCount(0);
    await expect(alert).toHaveCount(0);
  });

  test("a lost reply to deleting keys never says they are still there", async ({ page }) => {
    let deleted = false;
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/keys/status": () => ({
        providers: deleted
          ? []
          : ["api_key", "secret_key"].map((key_name) => ({ provider: "alpaca", key_name, masked: "••••" })),
      }),
      "DELETE /api/keys/alpaca": () => {
        deleted = true;
        return "cut off";
      },
    });
    await page.goto("/settings");
    await page.getByTestId("alpaca-delete").click();
    await page.getByTestId("alpaca-delete-confirm").click();
    const section = page.getByTestId("alpaca-paper-keys");
    await expect(section).toContainText("may already be deleted");
    await expect(section).toContainText("Not set");
    await expect(page.getByText("Could not delete")).toHaveCount(0);
  });

  test("a proposal says why it is off, and when it has run out", async ({ page }) => {
    let broken = false;
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/approvals": {
        approvals: [{ ...APPROVALS[1]!, approval_id: "b001", symbol: "F260717P00012000" }],
      },
      "GET /api/kill-switch": () =>
        broken ? fail(502, "fetch failed") : { ...STOPPED, tripped: false, accounts: [] },
      "POST /api/proposals": () => (broken ? "cut off" : { status: "pending_approval", approval_id: "b001" }),
      "GET /api/screen/runs/puts": {
        status: "completed",
        results: { results: PUT_RESULTS.results.slice(0, 1) },
      },
    });
    await page.goto("/screener");
    await screenPuts(page);
    const card = page.getByTestId("result-F");
    await page.getByTestId("propose-put-F").click();
    await expect(card.getByTestId("proposal-result")).toContainText("Proposal ready for approval");
    await page.clock.setFixedTime(new Date(NOW.getTime() + 3_600_000));
    await expect(card.getByTestId("proposal-result")).toContainText("This proposal expired");

    broken = true;
    await page.getByTestId("propose-put-F").click();
    await expect(card.getByTestId("screen-error")).toContainText("No clear answer from the server");
    await expect(page.getByTestId("propose-put-F")).toBeDisabled();
    await expect(card).toContainText("Trading status is unavailable");
    await expect(card.getByRole("button", { name: "Check again" })).toBeVisible();
  });

  test("a failed refresh never makes an expired or decided proposal look ready", async ({ page }) => {
    let status = "pending";
    let broken = false;
    const symbols = { b001: "F260717P00012000", b002: "F260717P00012000" };
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/approvals": () =>
        broken
          ? fail(502, "fetch failed")
          : {
              approvals: Object.entries(symbols).map(([approval_id, symbol]) => ({
                ...APPROVALS[1]!,
                approval_id,
                symbol,
                status,
                intent_type: approval_id === "b002" ? "close_position" : "sell_put",
              })),
            },
      "POST /api/proposals": (route: Route) => ({
        status: "pending_approval",
        approval_id: route.request().postDataJSON().choice === "sell_put" ? "b001" : "b002",
      }),
    });
    const unsure = "Check the ledger before you propose it again.";

    await page.goto("/screener");
    await screenPuts(page);
    await page.getByTestId("propose-put-F").click();
    const result = page.getByTestId("result-F").getByTestId("proposal-result");
    await expect(result).toContainText("Proposal ready for approval");
    // The clock alone cannot say that nothing was sent: it may have been approved on another device.
    broken = true;
    await page.clock.setFixedTime(new Date(NOW.getTime() + 3_600_000));
    await readAgain(page);
    await expect(result).toContainText("This proposal expired");
    await expect(result).toContainText(unsure);
    for (const [next, text] of [
      ["expired", "Nothing was sent."],
      ["approved", "You already decided this proposal"],
    ] as const) {
      status = next;
      broken = false;
      await readAgain(page);
      await expect(result).toContainText(text);
      broken = true;
      const failed = page.waitForResponse((reply) => reply.url().endsWith("/api/approvals"));
      await readAgain(page);
      await failed;
      await expect(result).toContainText(text);
    }

    status = "expired";
    broken = false;
    await page.clock.setFixedTime(NOW);
    await page.goto("/positions");
    await page.getByTestId("propose-close-F").click();
    await expect(page.getByText("Close order expired")).toBeVisible();
    broken = true;
    const failed = page.waitForResponse((reply) => reply.url().endsWith("/api/approvals"));
    await readAgain(page);
    await failed;
    await expect(page.getByText("Close order expired")).toBeVisible();
    await expect(page.getByText("Close order proposed")).toHaveCount(0);
  });

  test("Enter does not confirm a budget nobody typed", async ({ page }) => {
    const writes = recordWrites(page);
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/account/budget": { confirmed: false, suggested_budget: 10_000 },
    });
    await page.goto("/settings");
    await expect(page.getByTestId("budget-input")).toHaveValue("10,000");
    await page.getByTestId("budget-input").press("Enter");
    await expect(page.getByTestId("budget-confirm")).toBeFocused();
    expect(writes).toEqual([]);
    await page.getByTestId("budget-input").fill("2,500");
    await page.getByTestId("budget-input").press("Enter");
    await expect(page.getByText("Budget confirmed")).toBeVisible();
    expect(writes).toEqual([
      { call: "POST /api/account/budget", body: { confirmed: true, budget: 2_500 } },
    ]);
  });

  test("contracts and amounts are never cut off", async ({ page }) => {
    const long = "AAPL270115P00192500";
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/account": { ...OVER_BUDGET, portfolio_value: 2_370_620.84, buying_power: 1_200_000.5 },
      "GET /api/approvals": { approvals: APPROVALS.map((row) => ({ ...row, symbol: long })) },
      "GET /api/orders": { orders: ORDERS.map((row) => ({ ...row, symbol: long })) },
      "GET /api/positions": {
        positions: [{ ...POSITIONS[2]!, symbol: long }],
        wheel_state: {},
      },
    });
    const cutOff = () =>
      page.evaluate(() => {
        const right = (element: Element) => element.getBoundingClientRect().right;
        const clipped = [...document.querySelectorAll<HTMLElement>("main *")].filter(
          (element) =>
            getComputedStyle(element).textOverflow === "ellipsis" &&
            element.scrollWidth > element.clientWidth,
        );
        const escaped = [...document.querySelectorAll("main .panel, main .hero-panel")].flatMap(
          (panel) =>
            [...panel.querySelectorAll(".num")].filter((item) => right(item) > right(panel) + 0.5),
        );
        return [...clipped, ...escaped].map((element) => element.textContent);
      });
    for (const path of ["/", "/approvals", "/positions", "/ledger"]) {
      await page.goto(path);
      await expect(page.locator(".skeleton")).toHaveCount(0);
      for (const width of [393, 768, 834, 1024, 1180, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        // Some screens swap a table for a list a moment after the window changes size.
        await expect.poll(cutOff, { message: `${path} at ${width}px` }).toEqual([]);
      }
    }
  });

  test("the Screener table fits while it works, and sorting leaves its heading whole", async ({ page }) => {
    const wide = { price: 192.5, earningsDate: "2027-01-21", earningsDays: 223 };
    const rows = PUT_RESULTS.results.map((row) => ({ ...row, ...wide }));
    await page.setViewportSize(DESKTOP);
    await prepare(page, "dark");
    await mockApi(page, {
      "GET /api/screen/runs/puts": { status: "completed", results: { results: rows } },
      "POST /api/proposals": "hang",
    });
    await page.goto("/screener");
    await screenPuts(page);
    const button = page.getByTestId("propose-put-INTC");
    const before = await button.boundingBox();
    await button.click();
    await expect(button).toHaveText("Proposing");
    expect(await button.boundingBox()).toEqual(before);
    const spare = await page.evaluate(() => {
      const table = document.querySelector("table")!;
      return table.parentElement!.clientWidth - table.scrollWidth;
    });
    expect(spare).toBeGreaterThanOrEqual(0);

    for (const width of [320, 360, 393, 1024]) {
      await page.setViewportSize({ width, height: 852 });
      await page.getByLabel("Sort").click();
      await page.getByRole("option", { name: "Est. premium" }).click();
      const heading = (await page.getByRole("heading", { name: "3 stocks match" }).boundingBox())!;
      expect(heading.height, `one line at ${width}px`).toBeLessThan(32);
    }
  });

  test("the premium chart keeps its dates on a narrow screen", async ({ page }) => {
    await prepare(page, "dark");
    await mockApi(page);
    await page.goto("/ledger");
    for (const width of [320, 321, 360, 393]) {
      await page.setViewportSize({ width, height: 852 });
      for (const range of ["30D", "All"]) {
        await page.getByRole("radio", { name: range }).click();
        const dates = page.locator("svg .recharts-xAxis .recharts-cartesian-axis-tick");
        await expect.poll(() => dates.count(), { message: `${range} at ${width}px` }).toBeGreaterThan(1);
      }
    }
  });

  test("the Ledger table fits a tablet in January", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await prepare(page, "dark");
    await mockApi(page);
    await page.clock.setFixedTime(new Date("2027-01-02T15:00:00Z"));
    await page.goto("/ledger");
    const table = page.getByRole("table").filter({ hasText: "To approve" });
    await expect(table).toBeVisible();
    for (const width of [768, 800, 834]) {
      await page.setViewportSize({ width, height: 1024 });
      const spare = await table.evaluate((node) => node.parentElement!.clientWidth - node.scrollWidth);
      expect(spare, `at ${width}px`).toBeGreaterThanOrEqual(0);
    }
  });

  test("dialogs stay above the on-screen keyboard", async ({ page }) => {
    await prepare(page, "dark");
    await mockApi(page);
    for (const { width, height, keyboard } of [
      { width: 393, height: 852, keyboard: 336 },
      { width: 852, height: 393, keyboard: 209 },
      { width: 834, height: 1194, keyboard: 398 },
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto("/kill-switch");
      await openKillDialog(page);
      await page.getByTestId("kill-reason").focus();
      // iOS shrinks only the visual viewport. Chromium cannot open a real keyboard here.
      await page.evaluate((visible) => {
        Object.defineProperty(window.visualViewport, "height", { value: visible, configurable: true });
        window.visualViewport!.dispatchEvent(new Event("resize"));
      }, height - keyboard);
      await expect
        .poll(async () => {
          const box = (await page.getByTestId("kill-confirm").boundingBox())!;
          return box.y + box.height;
        })
        .toBeLessThanOrEqual(height - keyboard);
      await expect(page.getByTestId("kill-reason")).toBeInViewport({ ratio: 0.5 });
      const top = (await page.getByTestId("kill-dialog").boundingBox())!.y;
      expect(top, "clears the paper banner").toBeGreaterThanOrEqual(32);
    }
  });

  test("dialogs trap focus, start on Cancel and give focus back", async ({ page }) => {
    await prepare(page, "dark");
    await mockApi(page);
    await page.goto("/kill-switch");
    await page.getByTestId("kill-trip").focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("kill-dialog");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("kill-trip")).toBeFocused();
  });

  test("every sheet gives focus back to what opened it", async ({ page }) => {
    await prepare(page, "dark");
    await mockApi(page);
    const sheet = page.locator("[role='dialog'], [role='alertdialog']");
    const returns = async (opener: Locator) => {
      await opener.focus();
      await page.keyboard.press("Enter");
      await expect(sheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(opener).toBeFocused();
    };
    await page.goto("/ledger");
    await returns(page.getByTestId("more-tab"));
    await returns(page.locator("[data-testid^='ledger-row-']").first());
    await page.goto("/screener");
    await screenPuts(page);
    await returns(page.getByTestId("result-F").getByRole("button", { name: /chain/i }));
    await page.goto("/settings");
    await returns(page.getByTestId("alpaca-delete"));
  });

  test("navigation marks the current page and More covers its child pages", async ({ page }) => {
    await prepare(page, "dark");
    await mockApi(page);
    const tabs = page.getByTestId("mobile-tab-bar");
    await page.goto("/approvals");
    await expect(tabs.getByRole("link", { name: /Approvals/ })).toHaveAttribute("aria-current", "page");
    await page.goto("/ledger");
    await expect(page.getByTestId("more-tab")).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  });

  test("the local user switcher needs its feature flag", async ({ page }) => {
    await prepare(page, "dark");
    await mockApi(page);
    await page.goto("/");
    await page.getByTestId("more-tab").click();
    await expect(page.getByTestId("more-sheet")).toContainText("you@example.com");
    await expect(page.getByTestId("user-switch")).toHaveCount(0);
  });
});
