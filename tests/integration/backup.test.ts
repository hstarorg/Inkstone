import { describe, expect, it, vi } from "vitest";
import { SettingsController } from "@/features/settings/settings-controller";
import {
  areDefaultExcludePatterns,
  BackupController,
  DEFAULT_BACKUP_SETTINGS,
  DEFAULT_EXCLUDE_PATTERNS,
  formatArchiveSize,
  formatExcludePatternsInput,
  parseExcludePatternsInput,
  type BackupDeps,
  type BackupSettings,
  type VaultBackupRecord,
} from "@/lib/backup";

function createFakeBackupHarness(overrides: Partial<BackupDeps> = {}) {
  let storedSettings: BackupSettings = {
    ...DEFAULT_BACKUP_SETTINGS,
    excludePatterns: [...DEFAULT_EXCLUDE_PATTERNS],
  };
  let lastRecord: VaultBackupRecord | null = null;
  let archiveCount = 0;

  const getSettings = vi.fn(async () => storedSettings);
  const setSettings = vi.fn(async (next: BackupSettings) => {
    if (next.customDirectory?.startsWith("/vaults/notes")) {
      throw new Error(
        "backup directory cannot be inside the active vault folder",
      );
    }
    storedSettings = {
      ...next,
      excludePatterns: [...next.excludePatterns],
    };
    return storedSettings;
  });
  const getVaultStatus = vi.fn(async (vault: string) => ({
    resolvedDirectory: storedSettings.customDirectory
      ? `${storedSettings.customDirectory}/notes`
      : `/app-data/backups/notes-12345678`,
    isCustomDirectory: Boolean(storedSettings.customDirectory),
    archiveCount,
    lastRecord: vault ? lastRecord : null,
  }));
  const runBackup = vi.fn<BackupDeps["runBackup"]>(async () => {
    archiveCount += 1;
    lastRecord = {
      lastBackupAtMs: 1_765_980_000_000 + archiveCount * 1000,
      lastManifestHash: `hash-${archiveCount}`,
      lastArchivePath: `/app-data/backups/notes-12345678/notes-20261217-00000${archiveCount}.zip`,
      lastSizeBytes: 245_760,
      lastFileCount: 12,
    };
    return {
      performed: true,
      skippedReason: null,
      record: lastRecord,
      prunedCount: 0,
      resolvedDirectory: "/app-data/backups/notes-12345678",
    };
  });
  const revealBackupDir = vi.fn(async () => {});
  const pickFolderDialog = vi.fn(async () => "/external/Backups");

  const backup = new BackupController({
    isTauriRuntime: () => true,
    getSettings,
    setSettings,
    getVaultStatus,
    runBackup,
    revealBackupDir,
    pickFolderDialog,
    openCatchUpDelayMs: null,
    pollIntervalMs: null,
    ...overrides,
  });

  return {
    backup,
    getSettings,
    setSettings,
    getVaultStatus,
    runBackup,
    revealBackupDir,
    pickFolderDialog,
  };
}

describe("Vault backup helpers and BackupController", () => {
  it("normalizes exclude patterns input, detects defaults, and formats archive sizes", () => {
    const raw = `
      # Comment line
      .git/
      \\node_modules\\
      *.log
      drafts/private/
      *.log
    `;
    expect(parseExcludePatternsInput(raw)).toEqual([
      ".git",
      "node_modules",
      "*.log",
      "drafts/private",
    ]);
    expect(areDefaultExcludePatterns(DEFAULT_EXCLUDE_PATTERNS)).toBe(true);
    expect(areDefaultExcludePatterns([".git"])).toBe(false);
    expect(
      parseExcludePatternsInput(
        formatExcludePatternsInput(DEFAULT_EXCLUDE_PATTERNS),
      ),
    ).toEqual([...DEFAULT_EXCLUDE_PATTERNS]);

    expect(formatArchiveSize(0)).toBe("0 B");
    expect(formatArchiveSize(512)).toBe("512 B");
    expect(formatArchiveSize(4_608)).toBe("4.5 KB");
    expect(formatArchiveSize(245_760)).toBe("240 KB");
    expect(formatArchiveSize(2_621_440)).toBe("2.5 MB");
  });

  it("enforces conflict & flush safety gates before manual backup and refreshes status", async () => {
    const { backup, runBackup, getVaultStatus } = createFakeBackupHarness();
    backup.start();
    backup.setActiveVault("/vaults/notes");

    // 1. Blocks when an external conflict banner is unresolved.
    const conflictRes = await backup.runManualBackup({
      hasConflict: () => true,
      flushAllPendingSaves: async () => {},
      hasUnsavedChanges: () => false,
    });
    expect(conflictRes).toBeNull();
    expect(backup.getState().errorKey).toBe("conflictBeforeBackup");
    expect(runBackup).not.toHaveBeenCalled();

    // 2. Blocks when flushing pending saves fails and leaves dirty tabs.
    const flushFailed = vi.fn(async () => {});
    const unsavedRes = await backup.runManualBackup({
      hasConflict: () => false,
      flushAllPendingSaves: flushFailed,
      hasUnsavedChanges: () => true,
    });
    expect(flushFailed).toHaveBeenCalledTimes(1);
    expect(unsavedRes).toBeNull();
    expect(backup.getState().errorKey).toBe("saveBeforeBackupFailed");
    expect(runBackup).not.toHaveBeenCalled();

    // 3. Clean flush runs manual backup, clears error, updates status, and fires success callback.
    const flushOk = vi.fn(async () => {});
    const onSuccess = vi.fn();
    const okRes = await backup.runManualBackup(
      {
        hasConflict: () => false,
        flushAllPendingSaves: flushOk,
        hasUnsavedChanges: () => false,
      },
      onSuccess,
    );
    expect(flushOk).toHaveBeenCalledTimes(1);
    expect(runBackup).toHaveBeenCalledWith("/vaults/notes", "manual");
    expect(okRes?.performed).toBe(true);
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ lastSizeBytes: 245_760 }),
    );
    expect(backup.getState().error).toBeNull();
    expect(backup.getState().errorKey).toBeNull();
    expect(backup.getState().vaultStatus?.archiveCount).toBe(1);
    expect(getVaultStatus).toHaveBeenCalled();

    backup.dispose();
  });

  it("rejects custom backup directories inside the active vault and supports resetting settings", async () => {
    const { backup, pickFolderDialog, revealBackupDir } =
      createFakeBackupHarness();
    backup.start();
    backup.setActiveVault("/vaults/notes");

    const rejected = await backup.updateSettings({
      customDirectory: "/vaults/notes/sub-backups",
    });
    expect(rejected).toBe(false);
    expect(backup.getState().errorKey).toBe("directoryInsideVault");
    expect(backup.getState().settings.customDirectory).toBeNull();

    await backup.pickCustomDirectory();
    expect(pickFolderDialog).toHaveBeenCalledTimes(1);
    expect(backup.getState().errorKey).toBeNull();
    expect(backup.getState().settings.customDirectory).toBe(
      "/external/Backups",
    );
    expect(backup.getState().vaultStatus?.isCustomDirectory).toBe(true);

    await backup.resetCustomDirectory();
    expect(backup.getState().settings.customDirectory).toBeNull();

    await backup.updateSettings({ excludePatterns: [".git", "*.mp4"] });
    expect(backup.getState().settings.excludePatterns).toEqual([
      ".git",
      "*.mp4",
    ]);

    await backup.resetExcludePatterns();
    expect(backup.getState().settings.excludePatterns).toEqual([
      ...DEFAULT_EXCLUDE_PATTERNS,
    ]);

    await backup.revealBackupDirectory();
    expect(revealBackupDir).toHaveBeenCalledWith("/vaults/notes");

    backup.dispose();
  });

  it("runs open catch-up, periodic runtime checks, and exit/switch backups via SettingsController", async () => {
    vi.useFakeTimers();
    try {
      const { backup, runBackup } = createFakeBackupHarness({
        openCatchUpDelayMs: 2500,
        pollIntervalMs: 60_000,
      });
      const settings = new SettingsController({
        getInitialSystemDark: () => false,
        observeSystemDark: () => () => {},
        applyTypography: () => {},
        applyTheme: () => {},
        syncNativeWindowTheme: async () => {},
        startupCheckDelayMs: null,
        backup,
      });

      const flushSaves = vi.fn(async () => {});
      settings.start();
      settings.setActiveVaultForBackup("/vaults/notes", flushSaves);

      // Catch-up check triggers after openCatchUpDelayMs without blocking startup.
      expect(runBackup).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2500);
      expect(flushSaves).toHaveBeenCalledTimes(1);
      expect(runBackup).toHaveBeenLastCalledWith("/vaults/notes", "scheduled");

      // Periodic runtime timer triggers on schedule.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(runBackup).toHaveBeenCalledTimes(2);

      // Exit / vault-switch backup runs when automatic backups are enabled.
      await settings.runExitOrSwitchBackup("/vaults/notes");
      expect(runBackup).toHaveBeenLastCalledWith("/vaults/notes", "exit");
      expect(runBackup).toHaveBeenCalledTimes(3);

      // Turning interval to "off" disables both periodic and exit backups.
      await settings.updateBackupSettings({ interval: "off" });
      await vi.advanceTimersByTimeAsync(120_000);
      await settings.runExitOrSwitchBackup("/vaults/notes");
      expect(runBackup).toHaveBeenCalledTimes(3);

      settings.openSettings("backup");
      expect(settings.getState().settingsSection).toBe("backup");

      settings.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
