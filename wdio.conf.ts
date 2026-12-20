import fs from "node:fs";
import path from "node:path";
import {
  E2E_CONFIG_DIR,
  E2E_DATA_DIR,
  E2E_ROOT_DIR,
  E2E_SECONDARY_VAULT_RAW_DIR,
  E2E_VAULT_RAW_DIR,
  seedInitialE2eRoot,
} from "./tests/e2e/support/e2e-seed";

const isWin = process.platform === "win32";
const binaryName = isWin ? "Inkstone.exe" : "Inkstone";
const profile = process.env.INKSTONE_E2E_PROFILE ?? "debug";
const appBinaryPath = path.resolve(
  process.cwd(),
  "src-tauri",
  "target",
  profile,
  binaryName,
);

export const config: WebdriverIO.Config = {
  runner: "local",
  specs: ["./tests/e2e/**/*.e2e.ts"],
  maxInstances: 1,
  capabilities: [
    {
      browserName: "tauri",
      "tauri:options": {
        application: appBinaryPath,
      },
    } as WebdriverIO.Capabilities,
  ],
  services: [
    [
      "@wdio/tauri-service",
      {
        appBinaryPath,
        driverProvider: "embedded",
        startTimeout: 60000,
        env: {
          INKSTONE_CONFIG_DIR: E2E_CONFIG_DIR,
          INKSTONE_DATA_DIR: E2E_DATA_DIR,
        },
      },
    ],
  ],
  logLevel: "warn",
  waitforTimeout: 15000,
  connectionRetryTimeout: 60000,
  connectionRetryCount: 2,
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: {
    ui: "bdd",
    timeout: 60000,
  },
  onPrepare: () => {
    seedInitialE2eRoot();
  },
  before: async (_capabilities, _specs, browser) => {
    process.env.INKSTONE_E2E_VAULT_DIR = fs.realpathSync(E2E_VAULT_RAW_DIR);
    process.env.INKSTONE_E2E_SECONDARY_VAULT_DIR = fs.realpathSync(
      E2E_SECONDARY_VAULT_RAW_DIR,
    );
    process.env.INKSTONE_E2E_DATA_DIR = fs.realpathSync(E2E_DATA_DIR);
    const port =
      (browser.options as { port?: number }).port ??
      (Number(process.env.TAURI_WEBDRIVER_PORT) || 4445);
    await fetch(`http://127.0.0.1:${port}/wdio/eval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        script: `var __cb = arguments[arguments.length - 1];
window.__wdio_original_core__ = {
  invoke: async (cmd) => (cmd === "plugin:wdio|get_window_states" ? [] : null),
};
__cb({ ok: true, value: true });`,
        timeout_ms: 2000,
      }),
    });
  },
  onComplete: () => {
    fs.rmSync(E2E_ROOT_DIR, { recursive: true, force: true });
  },
};
