import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { IS_TAURI } from "@/lib/platform";
import { ExternalStore } from "@/lib/store";
import { normalizeDialogDirectoryPath } from "@/lib/vault";
import {
  formatArchiveSize,
  type InstallSafetyGate,
} from "@/lib/workspace-safety";

export { formatArchiveSize };

export type BackupInterval = "off" | "hourly" | "every_6_hours" | "daily";

export type RetentionCount = 5 | 10 | 20 | 50;

export const BACKUP_INTERVAL_OPTIONS: readonly BackupInterval[] = [
  "off",
  "hourly",
  "every_6_hours",
  "daily",
];

export const RETENTION_COUNT_OPTIONS: readonly RetentionCount[] = [
  5, 10, 20, 50,
];

export const DEFAULT_EXCLUDE_PATTERNS: readonly string[] = [
  ".git",
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  ".Spotlight-V100",
  ".Trashes",
  ".idea",
  ".vscode",
  ".obsidian",
  "node_modules",
  "target",
  "dist",
  "build",
  ".next",
  "__pycache__",
  ".venv",
  "venv",
  "*.log",
];

export interface BackupSettings {
  interval: BackupInterval;
  retentionCount: RetentionCount;
  customDirectory: string | null;
  excludePatterns: string[];
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  interval: "daily",
  retentionCount: 10,
  customDirectory: null,
  excludePatterns: [...DEFAULT_EXCLUDE_PATTERNS],
};

export interface VaultBackupRecord {
  lastBackupAtMs: number;
  lastManifestHash: string;
  lastArchivePath: string;
  lastSizeBytes: number;
  lastFileCount: number;
}

export interface VaultBackupStatus {
  resolvedDirectory: string;
  isCustomDirectory: boolean;
  archiveCount: number;
  lastRecord: VaultBackupRecord | null;
}

export interface BackupRunResult {
  performed: boolean;
  skippedReason: string | null;
  record: VaultBackupRecord | null;
  prunedCount: number;
  resolvedDirectory: string;
}

export type BackupErrorKey =
  | "noActiveVault"
  | "conflictBeforeBackup"
  | "saveBeforeBackupFailed"
  | "directoryInsideVault";

export interface BackupState {
  settings: BackupSettings;
  activeVaultPath: string | null;
  vaultStatus: VaultBackupStatus | null;
  running: boolean;
  error: string | null;
  errorKey: BackupErrorKey | null;
}

export interface BackupDeps {
  isTauriRuntime: () => boolean;
  getSettings: () => Promise<BackupSettings>;
  setSettings: (settings: BackupSettings) => Promise<BackupSettings>;
  getVaultStatus: (vault: string) => Promise<VaultBackupStatus>;
  runBackup: (
    vault: string,
    trigger: "manual" | "scheduled" | "exit",
  ) => Promise<BackupRunResult>;
  revealBackupDir: (vault: string | null) => Promise<void>;
  pickFolderDialog: () => Promise<string | null>;
  nowMs?: () => number;
  openCatchUpDelayMs?: number | null;
  pollIntervalMs?: number | null;
}

export const defaultBackupDeps: BackupDeps = {
  isTauriRuntime: () => IS_TAURI,
  getSettings: () => invoke<BackupSettings>("backup_get_settings"),
  setSettings: (settings) =>
    invoke<BackupSettings>("backup_set_settings", { settings }),
  getVaultStatus: (vault) =>
    invoke<VaultBackupStatus>("backup_get_vault_status", { vault }),
  runBackup: (vault, trigger) =>
    invoke<BackupRunResult>("backup_run", { vault, trigger }),
  revealBackupDir: (vault) =>
    invoke<void>("backup_reveal_dir", { vault: vault ?? null }),
  pickFolderDialog: async () => {
    const selected = await openDialog({ directory: true });
    return normalizeDialogDirectoryPath(selected);
  },
};

export function parseExcludePatternsInput(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const cleaned = rawLine
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "");
    if (!cleaned || cleaned.startsWith("#")) {
      continue;
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

export function formatExcludePatternsInput(
  patterns: readonly string[],
): string {
  return patterns.join("\n");
}

export function areDefaultExcludePatterns(
  patterns: readonly string[],
): boolean {
  if (patterns.length !== DEFAULT_EXCLUDE_PATTERNS.length) {
    return false;
  }
  return patterns.every((val, idx) => val === DEFAULT_EXCLUDE_PATTERNS[idx]);
}

export function backupIntervalDurationMs(
  interval: BackupInterval,
): number | null {
  switch (interval) {
    case "off":
      return null;
    case "hourly":
      return 60 * 60 * 1_000;
    case "every_6_hours":
      return 6 * 60 * 60 * 1_000;
    case "daily":
      return 24 * 60 * 60 * 1_000;
  }
}

function classifyBackupError(err: unknown): {
  error: string;
  errorKey: BackupErrorKey | null;
} {
  const message =
    err instanceof Error && err.message.trim().length > 0
      ? err.message.trim()
      : String(err ?? "").trim();
  if (message.includes("cannot be inside the active vault")) {
    return {
      error: message,
      errorKey: "directoryInsideVault",
    };
  }
  return {
    error: message || "Backup failed.",
    errorKey: null,
  };
}

const DEFAULT_OPEN_CATCH_UP_DELAY_MS = 2_500;
const DEFAULT_POLL_INTERVAL_MS = 5 * 60 * 1_000;

export class BackupController extends ExternalStore<BackupState> {
  readonly #deps: BackupDeps;
  readonly #nowMs: () => number;
  readonly #openCatchUpDelayMs: number | null;
  readonly #pollIntervalMs: number | null;

  #active = false;
  #catchUpTimer: ReturnType<typeof setTimeout> | null = null;
  #pollTimer: ReturnType<typeof setInterval> | null = null;
  #scheduledInFlight: Promise<BackupRunResult | null> | null = null;
  #flushCleanSaves?: () => Promise<void>;
  #vaultGen = 0;

  constructor(deps: Partial<BackupDeps> = {}) {
    super({
      settings: {
        ...DEFAULT_BACKUP_SETTINGS,
        excludePatterns: [...DEFAULT_EXCLUDE_PATTERNS],
      },
      activeVaultPath: null,
      vaultStatus: null,
      running: false,
      error: null,
      errorKey: null,
    });
    this.#deps = { ...defaultBackupDeps, ...deps };
    this.#nowMs = deps.nowMs ?? (() => Date.now());
    this.#openCatchUpDelayMs =
      deps.openCatchUpDelayMs === undefined
        ? DEFAULT_OPEN_CATCH_UP_DELAY_MS
        : deps.openCatchUpDelayMs;
    this.#pollIntervalMs =
      deps.pollIntervalMs === undefined
        ? DEFAULT_POLL_INTERVAL_MS
        : deps.pollIntervalMs;
  }

  start = (): (() => void) => {
    if (this.#active) {
      return () => {};
    }
    this.#active = true;
    void this.loadSettings();
    this.#syncPollTimer();
    this.#scheduleCatchUpIfNeeded();

    return () => {
      if (!this.#active) return;
      this.#active = false;
      this.#clearTimers();
    };
  };

  dispose = (): void => {
    this.#active = false;
    this.#clearTimers();
    this.clearListeners();
  };

  loadSettings = async (): Promise<void> => {
    if (!this.#deps.isTauriRuntime()) return;
    try {
      const settings = await this.#deps.getSettings();
      this.setState({ settings });
      this.#syncPollTimer();
      const vault = this.getState().activeVaultPath;
      if (vault) {
        await this.refreshVaultStatus(vault);
      }
    } catch {
      // Fall back to in-memory defaults if config cannot be read.
    }
  };

  setActiveVault = (
    vaultPath: string | null,
    flushCleanSaves?: () => Promise<void>,
  ): void => {
    const prev = this.getState().activeVaultPath;
    if (prev === vaultPath) return;

    this.#vaultGen += 1;
    if (this.#catchUpTimer) {
      clearTimeout(this.#catchUpTimer);
      this.#catchUpTimer = null;
    }

    this.#flushCleanSaves = flushCleanSaves;
    this.setState({
      activeVaultPath: vaultPath,
      vaultStatus: null,
      error: null,
      errorKey: null,
    });

    if (vaultPath) {
      void this.refreshVaultStatus(vaultPath);
      this.#scheduleCatchUpIfNeeded();
    }
    this.#syncPollTimer();
  };

  refreshVaultStatus = async (vaultPath?: string): Promise<void> => {
    if (!this.#deps.isTauriRuntime()) return;
    const target = vaultPath ?? this.getState().activeVaultPath;
    if (!target) return;
    const gen = this.#vaultGen;
    try {
      const status = await this.#deps.getVaultStatus(target);
      if (
        gen === this.#vaultGen &&
        this.getState().activeVaultPath === target
      ) {
        this.setState({ vaultStatus: status });
      }
    } catch (err) {
      if (
        gen === this.#vaultGen &&
        this.getState().activeVaultPath === target
      ) {
        const classified = classifyBackupError(err);
        if (classified.errorKey === "directoryInsideVault") {
          this.setState({
            vaultStatus: null,
            error: classified.error,
            errorKey: classified.errorKey,
          });
        }
      }
    }
  };

  updateSettings = async (patch: Partial<BackupSettings>): Promise<boolean> => {
    const candidate: BackupSettings = {
      ...this.getState().settings,
      ...patch,
    };
    if (!this.#deps.isTauriRuntime()) {
      this.setState({ settings: candidate, error: null, errorKey: null });
      return true;
    }

    try {
      const saved = await this.#deps.setSettings(candidate);
      this.setState({ settings: saved, error: null, errorKey: null });
      this.#syncPollTimer();
      if (this.getState().activeVaultPath) {
        await this.refreshVaultStatus();
      }
      return true;
    } catch (err) {
      const { error, errorKey } = classifyBackupError(err);
      this.setState({ error, errorKey });
      return false;
    }
  };

  pickCustomDirectory = async (): Promise<void> => {
    if (!this.#deps.isTauriRuntime()) return;
    try {
      const selected = await this.#deps.pickFolderDialog();
      if (selected) {
        await this.updateSettings({ customDirectory: selected });
      }
    } catch (err) {
      const { error, errorKey } = classifyBackupError(err);
      this.setState({ error, errorKey });
    }
  };

  resetCustomDirectory = async (): Promise<void> => {
    await this.updateSettings({ customDirectory: null });
  };

  resetExcludePatterns = async (): Promise<void> => {
    await this.updateSettings({
      excludePatterns: [...DEFAULT_EXCLUDE_PATTERNS],
    });
  };

  revealBackupDirectory = async (): Promise<void> => {
    if (!this.#deps.isTauriRuntime()) return;
    try {
      await this.#deps.revealBackupDir(this.getState().activeVaultPath);
    } catch (err) {
      const { error, errorKey } = classifyBackupError(err);
      this.setState({ error, errorKey });
    }
  };

  runManualBackup = async (
    safetyGate: InstallSafetyGate,
    onSuccess?: (record: VaultBackupRecord) => void,
  ): Promise<BackupRunResult | null> => {
    if (!this.#deps.isTauriRuntime() || this.getState().running) {
      return null;
    }
    const targetVault = this.getState().activeVaultPath;
    if (!targetVault) {
      this.setState({
        error: "No active vault is open.",
        errorKey: "noActiveVault",
      });
      return null;
    }
    const gen = this.#vaultGen;
    const isSameVault = () =>
      gen === this.#vaultGen && this.getState().activeVaultPath === targetVault;

    this.setState({ running: true, error: null, errorKey: null });
    try {
      if (this.#scheduledInFlight) {
        await this.#scheduledInFlight;
      }
      if (!isSameVault()) return null;

      if (safetyGate.hasConflict()) {
        this.setState({
          error: "Resolve external document conflicts before backing up.",
          errorKey: "conflictBeforeBackup",
        });
        return null;
      }

      await safetyGate.flushAllPendingSaves();
      if (!isSameVault()) return null;
      if (safetyGate.hasConflict()) {
        this.setState({
          error: "Resolve external document conflicts before backing up.",
          errorKey: "conflictBeforeBackup",
        });
        return null;
      }
      if (safetyGate.hasUnsavedChanges()) {
        this.setState({
          error: "Could not save all open notes before backing up.",
          errorKey: "saveBeforeBackupFailed",
        });
        return null;
      }

      const result = await this.#deps.runBackup(targetVault, "manual");
      if (!isSameVault()) return null;
      await this.refreshVaultStatus(targetVault);
      if (isSameVault() && result.performed && result.record) {
        onSuccess?.(result.record);
      }
      return result;
    } catch (err) {
      if (isSameVault()) {
        const { error, errorKey } = classifyBackupError(err);
        this.setState({ error, errorKey });
      }
      return null;
    } finally {
      this.setState({ running: false });
    }
  };

  runScheduledCheck = async (
    flushCleanSaves?: () => Promise<void>,
  ): Promise<BackupRunResult | null> => {
    if (!this.#deps.isTauriRuntime() || this.getState().running) {
      return null;
    }
    if (this.#scheduledInFlight) {
      return this.#scheduledInFlight;
    }

    const task = (async (): Promise<BackupRunResult | null> => {
      const { activeVaultPath, settings } = this.getState();
      const intervalMs = backupIntervalDurationMs(settings.interval);
      if (!activeVaultPath || intervalMs === null) {
        return null;
      }

      if (!this.getState().vaultStatus) {
        await this.refreshVaultStatus(activeVaultPath);
      }
      if (this.getState().activeVaultPath !== activeVaultPath) {
        return null;
      }

      const lastRecord = this.getState().vaultStatus?.lastRecord ?? null;
      if (lastRecord) {
        const elapsed = Math.max(0, this.#nowMs() - lastRecord.lastBackupAtMs);
        if (elapsed < intervalMs) {
          return null;
        }
      }

      const flush = flushCleanSaves ?? this.#flushCleanSaves;
      try {
        if (flush) {
          await flush();
        }
        const result = await this.#deps.runBackup(activeVaultPath, "scheduled");
        if (result.performed) {
          await this.refreshVaultStatus(activeVaultPath);
        }
        return result;
      } catch {
        return null;
      }
    })();

    this.#scheduledInFlight = task;
    try {
      return await task;
    } finally {
      if (this.#scheduledInFlight === task) {
        this.#scheduledInFlight = null;
      }
    }
  };

  runExitOrSwitchBackup = async (
    vaultOverride?: string | null,
  ): Promise<void> => {
    if (!this.#deps.isTauriRuntime()) return;
    const { activeVaultPath, settings } = this.getState();
    const target = vaultOverride ?? activeVaultPath;
    if (!target || settings.interval === "off") {
      return;
    }
    try {
      await this.#deps.runBackup(target, "exit");
    } catch {
      // Never block window exit or vault switch on background archive errors.
    }
  };

  #scheduleCatchUpIfNeeded(): void {
    if (
      !this.#active ||
      !this.#deps.isTauriRuntime() ||
      this.#openCatchUpDelayMs === null ||
      !this.getState().activeVaultPath ||
      this.getState().settings.interval === "off"
    ) {
      return;
    }
    if (this.#catchUpTimer) {
      clearTimeout(this.#catchUpTimer);
    }
    this.#catchUpTimer = setTimeout(() => {
      this.#catchUpTimer = null;
      void this.runScheduledCheck();
    }, this.#openCatchUpDelayMs);
  }

  #syncPollTimer(): void {
    if (this.#pollTimer) {
      clearInterval(this.#pollTimer);
      this.#pollTimer = null;
    }
    if (
      !this.#active ||
      !this.#deps.isTauriRuntime() ||
      this.#pollIntervalMs === null ||
      !this.getState().activeVaultPath ||
      this.getState().settings.interval === "off"
    ) {
      return;
    }
    this.#pollTimer = setInterval(() => {
      void this.runScheduledCheck();
    }, this.#pollIntervalMs);
  }

  #clearTimers(): void {
    if (this.#catchUpTimer) {
      clearTimeout(this.#catchUpTimer);
      this.#catchUpTimer = null;
    }
    if (this.#pollTimer) {
      clearInterval(this.#pollTimer);
      this.#pollTimer = null;
    }
  }
}
