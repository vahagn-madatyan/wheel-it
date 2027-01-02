import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const artifacts = process.env.WHEEL_ARTIFACTS || "/tmp/wheel-artifacts";
mkdirSync(artifacts, { recursive: true });

const SCREENS = [
  { path: "/", name: "dashboard", testId: "dashboard" },
  { path: "/screener", name: "screener", testId: "screener" },
  { path: "/approvals", name: "approvals", testId: "approvals" },
  { path: "/positions", name: "positions", testId: "positions" },
  { path: "/ledger", name: "ledger", testId: "ledger" },
  { path: "/kill-switch", name: "kill-switch", testId: "kill-switch" },
  { path: "/settings", name: "settings", testId: "settings" },
  { path: "/connect/alpaca", name: "connect-alpaca", testId: "connect-alpaca" },
];

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((next) => {
    window.localStorage.setItem("wheel-theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
  }, theme);
}

async function confirmBudget(page: Page) {
  await expect.poll(async () => (await page.request.get("/api/health")).ok()).toBeTruthy();
  await page.goto("/settings");
  await page.getByTestId("budget-input").fill("10000");
  await page.getByTestId("budget-confirm").click();
  await expect(page.getByText("Budget confirmed")).toBeVisible();
}

test("two users confirm, screen, propose, approve, and isolate after kill switch", async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/");
  await expect(page.getByTestId("paper-banner")).toContainText("Paper trading only");

  await confirmBudget(page);

  await page.goto("/screener");
  await page.getByTestId("put-symbols").fill("F");
  await page.getByTestId("run-puts").click();
  await expect(page.getByTestId("result-F")).toBeVisible();
  await page.getByTestId("propose-put-F").click();
  await expect(page.getByText(/Proposal pending_approval|Proposal/)).toBeVisible();

  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/approvals");
  await expect(page.getByTestId("expiry-countdown")).toBeVisible();
  await page.screenshot({
    path: join(artifacts, "approvals-countdown-iphone.png"),
    fullPage: true,
  });
  const approve = page.locator("[data-testid^='approve-']").first();
  await approve.click();
  await expect(page.getByText("No pending proposals.")).toBeVisible();

  await page.goto("/ledger");
  await expect(page.getByTestId("ledger")).toContainText("F");

  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/kill-switch");
  await page.getByTestId("kill-trip").click();
  await expect(page.getByTestId("kill-dialog")).toBeVisible();
  await expect(page.getByTestId("kill-confirm")).toBeDisabled();
  await page.getByTestId("kill-reason").fill("   ");
  await expect(page.getByTestId("kill-confirm")).toBeDisabled();
  await page.getByTestId("kill-reason").fill("End-to-end check");
  await page.screenshot({
    path: join(artifacts, "kill-switch-dialog.png"),
    fullPage: true,
  });
  await page.getByTestId("kill-confirm").click();
  await expect(page.getByTestId("kill-state")).toHaveText("Trading stopped");
  await expect(page.getByTestId("kill-switch")).toContainText("End-to-end check");

  await page.goto("/screener");
  await page.getByTestId("put-symbols").fill("F");
  await page.getByTestId("run-puts").click();
  await page.getByTestId("propose-put-F").click();
  await expect(page.getByTestId("screen-error")).toContainText(/kill switch|refused|fail closed/i);

  await page.getByTestId("more-tab").click();
  const reloaded = page.waitForEvent("load");
  await page.getByTestId("user-switch").selectOption("bob");
  await reloaded;
  await page.waitForLoadState("networkidle");
  await confirmBudget(page);
  await page.goto("/approvals");
  await expect(page.getByText("No pending proposals.")).toBeVisible();
  await page.goto("/positions");
  await expect(page.getByTestId("positions")).toContainText("GOOG");
  await expect(page.getByTestId("positions")).not.toContainText("AAPL");
});

test("screenshots for every screen, viewport, and theme", async ({ page }) => {
  await expect.poll(async () => {
    const response = await page.request.get("/api/health");
    return response.ok();
  }).toBeTruthy();
  await confirmBudget(page);

  const viewports = [
    { name: "iphone15", width: 393, height: 852 },
    { name: "desktop", width: 1440, height: 900 },
  ];
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const theme of ["light", "dark"] as const) {
      for (const screen of SCREENS) {
        await page.goto(screen.path);
        await setTheme(page, theme);
        await expect(page.getByTestId("paper-banner")).toBeVisible();
        await expect(page.getByTestId(screen.testId)).toBeVisible();
        if (screen.name === "dashboard") {
          await expect(page.getByText("$22,400.00").first()).toBeVisible();
          await expect(page.getByTestId("exposure-warning")).toBeVisible();
        }
        if (screen.name === "settings") {
          await expect(page.getByTestId("budget-confirm")).toHaveText(/Update budget/);
          await expect(page.getByTestId("settings")).not.toContainText("null");
        }
        if (
          screen.name === "settings" &&
          viewport.name === "iphone15" &&
          theme === "light"
        ) {
          const finnhub = page.getByTestId("finnhub-card");
          await finnhub.evaluate((el) => el.scrollIntoView({ block: "end" }));
          const card = await finnhub.boundingBox();
          const tab = await page.getByTestId("mobile-tab-bar").boundingBox();
          expect(card).toBeTruthy();
          expect(tab).toBeTruthy();
          expect(card!.y + card!.height).toBeLessThanOrEqual(tab!.y + 1);
          await page.screenshot({
            path: join(artifacts, "settings-finnhub-iphone.png"),
          });
        }
        if (screen.name === "screener") {
          await expect(page.getByTestId("free-data-unavailable")).toContainText(
            "P/E — not available on free data",
          );
        }
        if (screen.name === "positions") {
          await expect(page.getByTestId("positions")).toContainText("AAPL");
        }
        const file = `${screen.name}-${viewport.name}-${theme}.png`;
        await page.screenshot({ path: join(artifacts, file), fullPage: true });
      }
    }
  }

  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/");
  await setTheme(page, "dark");
  await expect(page.getByTestId("paper-banner")).toBeVisible();
  await expect(page.getByTestId("dashboard")).toBeVisible();
  await expect(page.getByText("$22,400.00").first()).toBeVisible();
  await page.screenshot({
    path: join(artifacts, "dashboard-iphone-paper-banner.png"),
    fullPage: true,
  });
});
