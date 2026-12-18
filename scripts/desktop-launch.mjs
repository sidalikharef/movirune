#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const allowlist = new Set([
  "MOVIRUNE_ACCOUNT_ORIGIN",
  "MOVIRUNE_ALPHA_ACCOUNT_ORIGIN",
  "VITE_MOVIRUNE_API",
  "MOVIRUNE_DISABLE_ACCOUNT",
]);

function usage() {
  console.error(
    "usage: desktop-launch.mjs <dev|run|build-alpha> [--x11] [--local-api] [--guest] [--env-file path] [--dry-run]",
  );
  process.exit(2);
}

function parseArgs(argv) {
  const options = {
    mode: "",
    x11: false,
    localApi: false,
    guest: false,
    dryRun: false,
    envFile: process.env.MOVIRUNE_DESKTOP_ENV_FILE
      ? resolve(process.env.MOVIRUNE_DESKTOP_ENV_FILE)
      : join(root, "apps/desktop/.env.local"),
  };
  const rest = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (!arg.startsWith("--") && !options.mode) options.mode = arg;
    else if (arg === "--x11") options.x11 = true;
    else if (arg === "--local-api") options.localApi = true;
    else if (arg === "--guest") options.guest = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--env-file") {
      const value = argv[++index];
      if (!value) usage();
      options.envFile = isAbsolute(value) ? value : resolve(process.cwd(), value);
    } else if (arg === "--help" || arg === "-h") usage();
    else rest.push(arg);
  }
  if (!["dev", "run", "build-alpha"].includes(options.mode) || rest.length) usage();
  if (options.localApi && options.guest) usage();
  return options;
}

function loadLocalEnv(file) {
  if (!existsSync(file)) return {};
  const values = {};
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  for (const [lineIndex, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match) throw new Error(`invalid environment line ${lineIndex + 1} in ${file}`);
    const [, key, rawValue] = match;
    if (!allowlist.has(key)) {
      throw new Error(`unsupported local environment key in ${file}: ${key}`);
    }
    if (values[key] !== undefined) {
      throw new Error(`duplicate local environment key in ${file}: ${key}`);
    }
    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (/[\r\n\0]/.test(value)) throw new Error(`invalid value for ${key} in ${file}`);
    values[key] = value;
  }
  return values;
}

function validateOrigin(raw, label) {
  if (!raw) return "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} must be a valid origin`);
  }
  if (
    url.origin !== raw ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "127.0.0.1")
    )
  ) {
    throw new Error(`${label} must be an HTTPS origin or a loopback HTTP origin`);
  }
  return raw;
}

const options = parseArgs(process.argv.slice(2));
const fileValues = loadLocalEnv(options.envFile);
const childEnv = { ...process.env };
for (const key of allowlist) delete childEnv[key];
for (const [key, value] of Object.entries(fileValues)) childEnv[key] = value;
for (const key of allowlist) {
  if (process.env[key] !== undefined) childEnv[key] = process.env[key];
}
if (options.guest) {
  childEnv.MOVIRUNE_DISABLE_ACCOUNT = "1";
} else {
  delete childEnv.MOVIRUNE_DISABLE_ACCOUNT;
}
let accountOrigin = "";
let command;
let args;
if (options.mode === "build-alpha") {
  const alphaOrigin = validateOrigin(
    childEnv.MOVIRUNE_ALPHA_ACCOUNT_ORIGIN || childEnv.MOVIRUNE_ACCOUNT_ORIGIN || "",
    "alpha account origin",
  );
  if (!alphaOrigin) {
    throw new Error(
      "set MOVIRUNE_ALPHA_ACCOUNT_ORIGIN (or MOVIRUNE_ACCOUNT_ORIGIN) in apps/desktop/.env.local, e.g. from apps/desktop/.env.example",
    );
  }
  childEnv.MOVIRUNE_ALPHA_ACCOUNT_ORIGIN = alphaOrigin;
  accountOrigin = alphaOrigin;
  command = "bash";
  args = [join(root, "scripts/rpm-alpha.sh")];
} else if (options.mode === "dev") {
  if (options.localApi) {
    accountOrigin = "http://127.0.0.1:18181";
    childEnv.MOVIRUNE_ACCOUNT_ORIGIN = accountOrigin;
    childEnv.VITE_MOVIRUNE_API = accountOrigin;
  } else if (!options.guest) {
    accountOrigin = validateOrigin(
      childEnv.MOVIRUNE_ACCOUNT_ORIGIN || "",
      "MOVIRUNE_ACCOUNT_ORIGIN (create apps/desktop/.env.local from .env.example)",
    );
    if (!accountOrigin) {
      throw new Error(
        "missing MOVIRUNE_ACCOUNT_ORIGIN; copy apps/desktop/.env.example to apps/desktop/.env.local or use --guest/--local-api",
      );
    }
    childEnv.MOVIRUNE_ACCOUNT_ORIGIN = accountOrigin;
  }
  command = "pnpm";
  args = ["--filter", "@movirune/desktop", "exec", "tauri", "dev"];
} else {
  if (options.localApi) {
    accountOrigin = "http://127.0.0.1:18181";
    childEnv.MOVIRUNE_ACCOUNT_ORIGIN = accountOrigin;
  } else if (!options.guest) {
    accountOrigin = validateOrigin(
      childEnv.MOVIRUNE_ACCOUNT_ORIGIN || "",
      "MOVIRUNE_ACCOUNT_ORIGIN (create apps/desktop/.env.local from .env.example)",
    );
    if (!accountOrigin) {
      throw new Error(
        "missing MOVIRUNE_ACCOUNT_ORIGIN; copy apps/desktop/.env.example to apps/desktop/.env.local or use --guest",
      );
    }
    childEnv.MOVIRUNE_ACCOUNT_ORIGIN = accountOrigin;
  }
  const binary = process.env.MOVIRUNE_DESKTOP_BIN
    ? resolve(process.env.MOVIRUNE_DESKTOP_BIN)
    : join(root, "target/release/movirune-desktop");
  if (!options.dryRun && !existsSync(binary)) {
    throw new Error(`desktop binary not found: ${binary}; run pnpm desktop:build:alpha first`);
  }
  command = binary;
  args = [];
}
if (options.x11) childEnv.GDK_BACKEND = "x11";
else if (options.mode === "dev" || options.mode === "run") delete childEnv.GDK_BACKEND;

const summary = {
  mode: options.mode,
  envFile: options.envFile,
  accountOrigin: options.guest ? "guest-only" : accountOrigin,
  display: options.x11 ? "x11 (GDK_BACKEND=x11)" : "default session",
  command,
  args,
};
if (options.dryRun) {
  console.log(JSON.stringify(summary));
  process.exit(0);
}
console.error(
  `Movirune desktop ${options.mode}: account=${summary.accountOrigin} display=${summary.display} env=${options.envFile}`,
);
const child = spawn(command, args, {
  cwd: root,
  env: childEnv,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}
child.on("error", (error) => {
  console.error(`desktop launch failed: ${error.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  if (signal) process.exit(128 + (signal === "SIGINT" ? 2 : 15));
  process.exit(code ?? 1);
});
