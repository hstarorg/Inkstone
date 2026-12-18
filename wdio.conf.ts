import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

const e2eRootDir = path.join(os.tmpdir(), "inkstone-e2e-workspace");
const e2eConfigDir = path.join(e2eRootDir, "app-config");
const e2eDataDir = path.join(e2eRootDir, "app-data");
const e2eVaultRawDir = path.join(e2eRootDir, "sample-vault");
const e2eSecondaryVaultRawDir = path.join(e2eRootDir, "secondary-vault");

function seedSampleVault(): string {
  fs.rmSync(e2eRootDir, { recursive: true, force: true });
  fs.mkdirSync(e2eConfigDir, { recursive: true });
  fs.mkdirSync(e2eDataDir, { recursive: true });
  fs.mkdirSync(path.join(e2eVaultRawDir, "projects"), { recursive: true });
  fs.mkdirSync(path.join(e2eVaultRawDir, ".git"), { recursive: true });
  fs.mkdirSync(e2eSecondaryVaultRawDir, { recursive: true });

  // Resolve symlinks (e.g. /var -> /private/var on macOS) so paths match Rust canonicalize_clean.
  const canonicalVaultDir = fs.realpathSync(e2eVaultRawDir);
  const canonicalSecondaryDir = fs.realpathSync(e2eSecondaryVaultRawDir);

  fs.writeFileSync(
    path.join(canonicalSecondaryDir, "second-note.md"),
    [
      "# Secondary Vault Note",
      "",
      "Switched cleanly via VaultSwitcher.",
      "",
    ].join("\n"),
    "utf8",
  );

  fs.writeFileSync(
    path.join(canonicalVaultDir, ".git", "HEAD"),
    "ref: refs/heads/main\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(canonicalVaultDir, "README.md"),
    [
      "---",
      "title: Inkstone E2E Vault",
      "tags:",
      "  - desktop",
      "  - markdown",
      "---",
      "",
      "# Welcome to Inkstone",
      "",
      "Zero-intrusion local-first Markdown knowledge base.",
      "",
    ].join("\n"),
    "utf8",
  );
  fs.writeFileSync(
    path.join(canonicalVaultDir, "projects", "architecture.md"),
    [
      "# Storage Architecture",
      "",
      "Pure Markdown files on disk with Rust in-memory search needle砚台端到端.",
      "",
    ].join("\n"),
    "utf8",
  );

  fs.writeFileSync(
    path.join(e2eConfigDir, "config.json"),
    JSON.stringify(
      {
        recentVaults: [canonicalVaultDir, canonicalSecondaryDir],
        lastDocs: {
          [canonicalVaultDir]: "README.md",
        },
        openTabs: {
          [canonicalVaultDir]: ["README.md"],
        },
      },
      null,
      2,
    ),
    "utf8",
  );

  return canonicalVaultDir;
}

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
          INKSTONE_CONFIG_DIR: e2eConfigDir,
          INKSTONE_DATA_DIR: e2eDataDir,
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
    seedSampleVault();
  },
  before: async (_capabilities, _specs, browser) => {
    process.env.INKSTONE_E2E_VAULT_DIR = fs.realpathSync(e2eVaultRawDir);
    process.env.INKSTONE_E2E_SECONDARY_VAULT_DIR = fs.realpathSync(
      e2eSecondaryVaultRawDir,
    );
    process.env.INKSTONE_E2E_DATA_DIR = fs.realpathSync(e2eDataDir);
    // Provide a no-op window-state stub in the test WebView so @wdio/tauri-service
    // does not spin for 5s per command waiting for the optional `plugin:wdio` mock bridge.
    await browser.execute(() => {
      const w = window as unknown as {
        __wdio_original_core__?: { invoke: (cmd: string) => Promise<unknown> };
      };
      w.__wdio_original_core__ = {
        invoke: async (cmd: string) =>
          cmd === "plugin:wdio|get_window_states" ? [] : null,
      };
    });
  },
  onComplete: () => {
    fs.rmSync(e2eRootDir, { recursive: true, force: true });
  },
};
