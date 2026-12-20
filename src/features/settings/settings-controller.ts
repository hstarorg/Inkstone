import {
  historyApi,
  type HistoryStorageStats,
} from "@/features/history/history-controller";
import {
  BackupController,
  type BackupSettings,
  type BackupState,
  type VaultBackupRecord,
} from "@/features/settings/backup-controller";
import {
  UpdaterController,
  type UpdaterState,
} from "@/features/settings/updater-controller";
import { IS_TAURI } from "@/lib/platform";
import {
  applyTypographyPreferences,
  DEFAULT_PREFERENCES,
  loadPreferences,
  savePreferences,
  type EditorPreferences,
} from "@/lib/preferences";
import { ExternalStore } from "@/lib/store";
import {
  applyThemeToDocument,
  loadThemePreference,
  resolveTheme,
  saveThemePreference,
  selectTheme as applySelectTheme,
  setFollowSystem as applyFollowSystem,
  type ThemeId,
  type ThemePreference,
  type ThemePreset,
} from "@/lib/theme";
import { vaultApi } from "@/lib/vault";
import type { InstallSafetyGate } from "@/lib/workspace-safety";

export type SettingsSectionId =
  | "general"
  | "typography"
  | "writing"
  | "codeAndMarkdown"
  | "backup"
  | "updates";

export interface SettingsState {
  preferences: EditorPreferences;
  themePreference: ThemePreference;
  systemDark: boolean;
  activeTheme: ThemePreset;
  settingsOpen: boolean;
  settingsSection: SettingsSectionId;
  updater: UpdaterState;
  backup: BackupState;
  historyStats: HistoryStorageStats | null;
  clearingHistory: boolean;
}

export interface SettingsControllerDeps {
  storage?: Pick<Storage, "getItem" | "setItem">;
  getInitialSystemDark?: () => boolean;
  observeSystemDark?: (onChange: (systemDark: boolean) => void) => () => void;
  applyTypography?: (prefs: EditorPreferences) => void;
  applyTheme?: (preset: ThemePreset) => void;
  syncNativeWindowTheme?: (
    themeId: ThemeId,
    followSystem: boolean,
  ) => Promise<void>;
  updater?: UpdaterController;
  backup?: BackupController;
  startupCheckDelayMs?: number | null;
}

function defaultGetInitialSystemDark(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function defaultObserveSystemDark(
  onChange: (systemDark: boolean) => void,
): () => void {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return () => {};
  }
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const handler = (event: MediaQueryListEvent) => {
    onChange(event.matches);
  };
  media.addEventListener("change", handler);
  return () => {
    media.removeEventListener("change", handler);
  };
}

export class SettingsController extends ExternalStore<SettingsState> {
  readonly #storage?: Pick<Storage, "getItem" | "setItem">;
  readonly #observeSystemDark: (
    onChange: (systemDark: boolean) => void,
  ) => () => void;
  readonly #applyTypography: (prefs: EditorPreferences) => void;
  readonly #applyTheme: (preset: ThemePreset) => void;
  readonly #syncNativeWindowTheme: (
    themeId: ThemeId,
    followSystem: boolean,
  ) => Promise<void>;
  readonly #updater: UpdaterController;
  readonly #ownsUpdater: boolean;
  readonly #backup: BackupController;
  readonly #ownsBackup: boolean;
  readonly #startupCheckDelayMs: number | null;

  #unlistenSystemDark: (() => void) | null = null;
  #unlistenUpdater: (() => void) | null = null;
  #unlistenBackup: (() => void) | null = null;
  #stopBackup: (() => void) | null = null;
  #startupUpdateTimer: ReturnType<typeof setTimeout> | null = null;
  #active = false;
  #startupCheckedOnce = false;

  constructor(deps: SettingsControllerDeps = {}) {
    const storage = deps.storage;
    const preferences = storage
      ? loadPreferences(storage)
      : typeof window !== "undefined"
        ? loadPreferences()
        : DEFAULT_PREFERENCES;
    const themePreference = storage
      ? loadThemePreference(storage)
      : typeof window !== "undefined"
        ? loadThemePreference()
        : {
            followSystem: true,
            activeTheme: "xuan" as const,
            lightTheme: "xuan" as const,
            darkTheme: "slate" as const,
          };
    const systemDark = (
      deps.getInitialSystemDark ?? defaultGetInitialSystemDark
    )();
    const activeTheme = resolveTheme(themePreference, systemDark);
    const updater = deps.updater ?? new UpdaterController();
    const backup = deps.backup ?? new BackupController();

    super({
      preferences,
      themePreference,
      systemDark,
      activeTheme,
      settingsOpen: false,
      settingsSection: "general",
      updater: updater.getState(),
      backup: backup.getState(),
      historyStats: null,
      clearingHistory: false,
    });

    this.#storage = storage;
    this.#applyTypography =
      deps.applyTypography ??
      ((prefs) => {
        if (typeof document !== "undefined") {
          applyTypographyPreferences(prefs);
        }
      });
    this.#applyTheme =
      deps.applyTheme ??
      ((preset) => {
        if (typeof document !== "undefined") {
          applyThemeToDocument(preset);
        }
      });
    this.#syncNativeWindowTheme =
      deps.syncNativeWindowTheme ??
      (async (themeId, followSystem) => {
        if (IS_TAURI) {
          await vaultApi.setWindowTheme(themeId, followSystem).catch(() => {});
        }
      });
    this.#updater = updater;
    this.#ownsUpdater = !deps.updater;
    this.#backup = backup;
    this.#ownsBackup = !deps.backup;
    this.#startupCheckDelayMs =
      deps.startupCheckDelayMs === undefined ? 3000 : deps.startupCheckDelayMs;
    this.#observeSystemDark =
      deps.observeSystemDark ?? defaultObserveSystemDark;

    this.#attachSubscriptions();
  }

  #attachSubscriptions(): void {
    if (!this.#unlistenUpdater) {
      this.#unlistenUpdater = this.#updater.subscribe((updaterState) => {
        this.setState({ updater: updaterState });
      });
    }
    if (!this.#unlistenBackup) {
      this.#unlistenBackup = this.#backup.subscribe(() => {
        this.setState({ backup: this.#backup.getState() });
      });
    }
    if (!this.#unlistenSystemDark) {
      this.#unlistenSystemDark = this.#observeSystemDark((nextDark) => {
        this.setSystemDark(nextDark);
      });
    }
  }

  #detachSubscriptions(): void {
    if (this.#startupUpdateTimer) {
      clearTimeout(this.#startupUpdateTimer);
      this.#startupUpdateTimer = null;
    }
    this.#unlistenSystemDark?.();
    this.#unlistenSystemDark = null;
    this.#unlistenUpdater?.();
    this.#unlistenUpdater = null;
    this.#unlistenBackup?.();
    this.#unlistenBackup = null;
    this.#stopBackup?.();
    this.#stopBackup = null;
  }

  start = (): (() => void) => {
    if (this.#active) {
      return () => {};
    }
    this.#active = true;
    this.#attachSubscriptions();
    this.#stopBackup = this.#backup.start();

    const { preferences, activeTheme, themePreference } = this.getState();
    this.#applyTypography(preferences);
    this.#persistPreferences(preferences);
    this.#applyAndSyncTheme(activeTheme, themePreference);

    void this.#updater.loadCapability();
    if (!this.#startupCheckedOnce && this.#startupCheckDelayMs !== null) {
      this.#startupUpdateTimer = setTimeout(() => {
        this.#startupUpdateTimer = null;
        this.#startupCheckedOnce = true;
        void this.#updater.checkForUpdates({ silent: true });
      }, this.#startupCheckDelayMs);
    }

    return () => {
      if (!this.#active) return;
      this.#active = false;
      this.#detachSubscriptions();
    };
  };

  dispose = (): void => {
    this.#active = false;
    this.#detachSubscriptions();
    if (this.#ownsUpdater) {
      this.#updater.dispose();
    }
    if (this.#ownsBackup) {
      this.#backup.dispose();
    }
    this.clearListeners();
  };

  setSettingsOpen = (open: boolean, section?: SettingsSectionId): void => {
    if (open) {
      const targetSection = section ?? "general";
      this.setState({
        settingsOpen: true,
        settingsSection: targetSection,
      });
      if (targetSection === "backup") {
        void this.#backup.refreshVaultStatus();
        void this.refreshHistoryStats();
      }
    } else {
      this.setState({ settingsOpen: false });
    }
  };

  setSettingsSection = (section: SettingsSectionId): void => {
    this.setState({ settingsSection: section });
    if (section === "backup") {
      void this.#backup.refreshVaultStatus();
      void this.refreshHistoryStats();
    }
  };

  openSettings = (section: SettingsSectionId = "general"): void => {
    this.setState({ settingsOpen: true, settingsSection: section });
    if (section === "backup") {
      void this.#backup.refreshVaultStatus();
      void this.refreshHistoryStats();
    }
  };

  toggleSettingsOpen = (): void => {
    const currentlyOpen = this.getState().settingsOpen;
    this.setState({
      settingsOpen: !currentlyOpen,
      ...(!currentlyOpen ? { settingsSection: "general" as const } : {}),
    });
  };

  updatePreferences = (patch: Partial<EditorPreferences>): void => {
    const next = { ...this.getState().preferences, ...patch };
    this.setState({ preferences: next });
    this.#applyTypography(next);
    this.#persistPreferences(next);
  };

  resetPreferences = (): void => {
    this.setState({ preferences: DEFAULT_PREFERENCES });
    this.#applyTypography(DEFAULT_PREFERENCES);
    this.#persistPreferences(DEFAULT_PREFERENCES);
  };

  selectTheme = (themeId: ThemeId): void => {
    const { themePreference, systemDark } = this.getState();
    const nextPref = applySelectTheme(themePreference, themeId);
    const nextActive = resolveTheme(nextPref, systemDark);
    this.setState({
      themePreference: nextPref,
      activeTheme: nextActive,
    });
    this.#applyAndSyncTheme(nextActive, nextPref);
  };

  setFollowSystem = (followSystem: boolean): void => {
    const { themePreference, systemDark } = this.getState();
    const nextPref = applyFollowSystem(
      themePreference,
      followSystem,
      systemDark,
    );
    const nextActive = resolveTheme(nextPref, systemDark);
    this.setState({
      themePreference: nextPref,
      activeTheme: nextActive,
    });
    this.#applyAndSyncTheme(nextActive, nextPref);
  };

  setSystemDark = (systemDark: boolean): void => {
    const prev = this.getState();
    if (prev.systemDark === systemDark) return;
    const nextActive = resolveTheme(prev.themePreference, systemDark);
    const themeChanged = prev.activeTheme.id !== nextActive.id;
    this.setState({
      systemDark,
      activeTheme: nextActive,
    });
    if (themeChanged) {
      this.#applyAndSyncTheme(nextActive, prev.themePreference);
    }
  };

  checkForUpdates = (
    options: { silent?: boolean } = { silent: false },
  ): void => {
    void this.#updater.checkForUpdates(options);
  };

  openReleasePage = (): void => {
    void this.#updater.openReleasePage();
  };

  dismissUpdateBanner = (): void => {
    this.#updater.dismissBanner();
  };

  installUpdate = (gate: InstallSafetyGate): void => {
    void this.#updater.installAndRelaunch(gate);
  };

  setActiveVaultForBackup = (
    vaultPath: string | null,
    flushCleanSaves?: () => Promise<void>,
  ): void => {
    const prevVault = this.getState().backup.activeVaultPath;
    this.#backup.setActiveVault(vaultPath, flushCleanSaves);
    if (prevVault !== vaultPath) {
      this.setState({ historyStats: null });
      if (
        vaultPath &&
        this.getState().settingsOpen &&
        this.getState().settingsSection === "backup"
      ) {
        void this.refreshHistoryStats();
      }
    }
  };

  runExitOrSwitchBackup = async (vaultPath?: string | null): Promise<void> => {
    await this.#backup.runExitOrSwitchBackup(vaultPath);
  };

  runManualBackup = (
    gate: InstallSafetyGate,
    onSuccess?: (record: VaultBackupRecord) => void,
  ): void => {
    void this.#backup.runManualBackup(gate, onSuccess);
  };

  updateBackupSettings = (patch: Partial<BackupSettings>): Promise<boolean> =>
    this.#backup.updateSettings(patch);

  pickBackupDirectory = (): void => {
    void this.#backup.pickCustomDirectory();
  };

  resetBackupDirectory = (): void => {
    void this.#backup.resetCustomDirectory();
  };

  resetBackupExcludes = (): void => {
    void this.#backup.resetExcludePatterns();
  };

  revealBackupDirectory = (): void => {
    void this.#backup.revealBackupDirectory();
  };

  refreshHistoryStats = async (): Promise<void> => {
    if (!IS_TAURI) return;
    const vault = this.getState().backup.activeVaultPath;
    try {
      const stats = await historyApi.getStorageStats(vault);
      if (this.getState().backup.activeVaultPath === vault) {
        this.setState({ historyStats: stats });
      }
    } catch {
      // Ignore transient stats read errors.
    }
  };

  clearVaultHistory = async (onCleared?: () => void): Promise<void> => {
    if (!IS_TAURI || this.getState().clearingHistory) return;
    const vault = this.getState().backup.activeVaultPath;
    if (!vault) return;

    this.setState({ clearingHistory: true });
    try {
      const stats = await historyApi.clearVaultHistory(vault);
      if (this.getState().backup.activeVaultPath === vault) {
        this.setState({ historyStats: stats });
        onCleared?.();
      }
    } catch {
      // Ignore cleanup errors.
    } finally {
      this.setState({ clearingHistory: false });
    }
  };

  #persistPreferences(prefs: EditorPreferences): void {
    if (this.#storage) {
      savePreferences(prefs, this.#storage);
    } else if (typeof window !== "undefined") {
      savePreferences(prefs);
    }
  }

  #applyAndSyncTheme(preset: ThemePreset, pref: ThemePreference): void {
    this.#applyTheme(preset);
    if (this.#storage) {
      saveThemePreference(pref, this.#storage);
    } else if (typeof window !== "undefined") {
      saveThemePreference(pref);
    }
    void this.#syncNativeWindowTheme(preset.id, pref.followSystem);
  }
}
