import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SRC = join(ROOT, "src");
const ALLOWED = new Set([
  "src/broker/alpaca.ts",
  "src/broker/fake.ts",
  "src/gateway/orderGateway.ts",
]);
const FORBIDDEN_CALLS = [
  "submitOrder",
  "closePosition",
  "closeAllPositions",
  "marketSell",
  "liquidateAllPositions",
];

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walk(path, files);
    } else if (path.endsWith(".ts")) {
      files.push(path);
    }
  }
  return files;
}

const offenders = [];
for (const file of walk(SRC)) {
  const rel = relative(ROOT, file).replaceAll("\\", "/");
  const source = readFileSync(file, "utf8");
  for (const attr of FORBIDDEN_CALLS) {
    const re = new RegExp(`\\.${attr}\\s*\\(`, "g");
    if (re.test(source) && !ALLOWED.has(rel)) {
      offenders.push(`${rel}: calls ${attr}`);
    }
  }
  if (rel !== "src/gateway/orderGateway.ts" && /\._submit\s*\(|\.submit\(/.test(source) && source.includes("OrderGateway")) {
    // ignore
  }
  if (rel !== "src/gateway/orderGateway.ts" && source.includes("adapter.submitOrder")) {
    offenders.push(`${rel}: adapter.submitOrder outside gateway`);
  }
}

const index = readFileSync(join(SRC, "index.ts"), "utf8");
for (const banned of [
  "AlwaysOpenMarketCalendar",
  "FakeEarningsProvider",
  "installMarketCalendar",
  "verify_api",
]) {
  if (index.includes(banned)) {
    offenders.push(`src/index.ts contains ${banned}`);
  }
}

if (offenders.length) {
  console.error("broker guard failed:\n" + offenders.join("\n"));
  process.exit(1);
}
console.log("broker guard passed");
