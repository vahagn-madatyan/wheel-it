#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = join(root, "api");
const webDir = join(root, "web");
const varsExample = join(apiDir, ".dev.vars.example");
const varsFile = join(apiDir, ".dev.vars");

if (!existsSync(varsFile) && existsSync(varsExample)) {
  copyFileSync(varsExample, varsFile);
}

if (process.env.WHEEL_RESET_LOCAL === "1") {
  const { rmSync } = await import("node:fs");
  rmSync(join(apiDir, ".wrangler"), { recursive: true, force: true });
}

mkdirSync(join(apiDir, ".wrangler"), { recursive: true });

function run(command, args, cwd, extraEnv = {}) {
  return spawn(command, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
}

function wait(child) {
  return new Promise((resolve, reject) => {
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${child.spawnargs.join(" ")} exited ${code}`));
    });
  });
}

const fakePaper = createServer((req, res) => {
  if (req.url === "/v2/account") {
    const key = req.headers["apca-api-key-id"];
    const secret = req.headers["apca-api-secret-key"];
    if (!key || !secret) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "unauthorized" }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ACTIVE", account_blocked: false }));
    return;
  }
  res.writeHead(404);
  res.end();
});
fakePaper.listen(8789, "127.0.0.1");

const migrate = run(
  "pnpm",
  ["exec", "wrangler", "d1", "migrations", "apply", "wheel-it", "--local"],
  apiDir,
);
await wait(migrate);

const api = run(
  "pnpm",
  [
    "exec",
    "wrangler",
    "dev",
    "--local",
    "--port",
    "8788",
    "--ip",
    "127.0.0.1",
    "--var",
    "ENVIRONMENT:local",
    "--var",
    "WHEEL_DEV_AUTH:1",
    "--var",
    "PAPER_ONLY:true",
    "--var",
    "WHEEL_PUBLIC_ORIGIN:http://127.0.0.1:3000",
    "--var",
    "WHEEL_ALPACA_OAUTH_ENABLED:0",
  ],
  apiDir,
);

const web = run("pnpm", ["dev"], webDir, {
  WHEEL_API_ORIGIN: "http://127.0.0.1:8788",
});

function shutdown() {
  api.kill("SIGTERM");
  web.kill("SIGTERM");
  fakePaper.close();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

api.on("exit", (code) => {
  web.kill("SIGTERM");
  process.exit(code ?? 1);
});
web.on("exit", (code) => {
  api.kill("SIGTERM");
  process.exit(code ?? 1);
});
