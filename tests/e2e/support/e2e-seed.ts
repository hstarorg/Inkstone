import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const E2E_ROOT_DIR = path.join(os.tmpdir(), "inkstone-e2e-workspace");
export const E2E_CONFIG_DIR = path.join(E2E_ROOT_DIR, "app-config");
export const E2E_DATA_DIR = path.join(E2E_ROOT_DIR, "app-data");
export const E2E_VAULT_RAW_DIR = path.join(E2E_ROOT_DIR, "sample-vault");
export const E2E_SECONDARY_VAULT_RAW_DIR = path.join(
  E2E_ROOT_DIR,
  "secondary-vault",
);

export const getVaultDir = (): string =>
  process.env.INKSTONE_E2E_VAULT_DIR ?? fs.realpathSync(E2E_VAULT_RAW_DIR);

export const getSecondaryVaultDir = (): string =>
  process.env.INKSTONE_E2E_SECONDARY_VAULT_DIR ??
  fs.realpathSync(E2E_SECONDARY_VAULT_RAW_DIR);

export const getDataDir = (): string =>
  process.env.INKSTONE_E2E_DATA_DIR ?? fs.realpathSync(E2E_DATA_DIR);

function emptyDirectoryContents(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

export function writeVaultSeedFiles(): {
  canonicalVaultDir: string;
  canonicalSecondaryDir: string;
} {
  emptyDirectoryContents(E2E_VAULT_RAW_DIR);
  emptyDirectoryContents(E2E_SECONDARY_VAULT_RAW_DIR);
  fs.mkdirSync(path.join(E2E_VAULT_RAW_DIR, "projects"), { recursive: true });
  fs.mkdirSync(path.join(E2E_VAULT_RAW_DIR, ".git"), { recursive: true });

  const keepNames = new Set([
    "app-config",
    "app-data",
    "sample-vault",
    "secondary-vault",
  ]);
  for (const entry of fs.readdirSync(E2E_ROOT_DIR)) {
    if (!keepNames.has(entry)) {
      fs.rmSync(path.join(E2E_ROOT_DIR, entry), {
        recursive: true,
        force: true,
      });
    }
  }
  emptyDirectoryContents(path.join(E2E_DATA_DIR, "backups"));
  emptyDirectoryContents(path.join(E2E_DATA_DIR, "history"));

  // Resolve symlinks (e.g. /var -> /private/var on macOS) so paths match Rust canonicalize_clean.
  const canonicalVaultDir = fs.realpathSync(E2E_VAULT_RAW_DIR);
  const canonicalSecondaryDir = fs.realpathSync(E2E_SECONDARY_VAULT_RAW_DIR);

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

  return { canonicalVaultDir, canonicalSecondaryDir };
}

export function seedInitialE2eRoot(): string {
  fs.rmSync(E2E_ROOT_DIR, { recursive: true, force: true });
  fs.mkdirSync(E2E_CONFIG_DIR, { recursive: true });
  fs.mkdirSync(E2E_DATA_DIR, { recursive: true });

  const { canonicalVaultDir, canonicalSecondaryDir } = writeVaultSeedFiles();

  fs.writeFileSync(
    path.join(E2E_CONFIG_DIR, "config.json"),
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
