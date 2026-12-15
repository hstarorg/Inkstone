import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent } from "@tauri-apps/plugin-updater";

export const RELEASES_LATEST_URL =
  "https://github.com/hstarorg/Inkstone/releases/latest";

export type UpdateMode = "install" | "download";

export interface UpdateCapability {
  currentVersion: string;
  mode: UpdateMode;
  releaseUrl: string;
}

export interface AvailableUpdateInfo {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
  mode: UpdateMode;
  releaseUrl: string;
}

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | "downloading"
  | "installing"
  | "error";

export type UpdaterErrorKey =
  "checkFailed" | "conflictBeforeInstall" | "saveBeforeInstallFailed";

export interface UpdaterState {
  status: UpdaterStatus;
  currentVersion: string;
  mode: UpdateMode;
  releaseUrl: string;
  available: AvailableUpdateInfo | null;
  downloadedBytes: number;
  totalBytes: number | null;
  error: string | null;
  errorKey: UpdaterErrorKey | null;
  fallbackToDownload: boolean;
  dismissedVersion: string | null;
}

export interface UpdateHandle {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
  download: (onEvent?: (event: DownloadEvent) => void) => Promise<void>;
  install: () => Promise<void>;
  close: () => Promise<void>;
}

export interface UpdaterDeps {
  isTauriRuntime: () => boolean;
  getCapability: () => Promise<UpdateCapability>;
  checkUpdate: () => Promise<UpdateHandle | null>;
  relaunchApp: () => Promise<void>;
  openExternalUrl: (url: string) => Promise<void>;
}

export interface InstallSafetyGate {
  hasConflict: () => boolean;
  flushAllPendingSaves: () => Promise<void>;
  hasUnsavedChanges: () => boolean;
}

export const INITIAL_UPDATER_STATE: UpdaterState = {
  status: "idle",
  currentVersion: "",
  mode: "install",
  releaseUrl: RELEASES_LATEST_URL,
  available: null,
  downloadedBytes: 0,
  totalBytes: null,
  error: null,
  errorKey: null,
  fallbackToDownload: false,
  dismissedVersion: null,
};

const UPDATE_CHECK_TIMEOUT_MS = 15_000;

function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const defaultUpdaterDeps: UpdaterDeps = {
  isTauriRuntime: isTauriEnvironment,
  getCapability: () => invoke<UpdateCapability>("app_update_capability"),
  checkUpdate: () => check({ timeout: UPDATE_CHECK_TIMEOUT_MS }),
  relaunchApp: () => relaunch(),
  openExternalUrl: (url) => openUrl(url),
};

function formatError(err: unknown): {
  error: string;
  errorKey: UpdaterErrorKey | null;
} {
  if (err instanceof Error && err.message.trim().length > 0) {
    return { error: err.message, errorKey: null };
  }
  const text = String(err ?? "").trim();
  return text.length > 0
    ? { error: text, errorKey: null }
    : { error: "Failed to check for updates.", errorKey: "checkFailed" };
}

export class UpdaterController {
  private state: UpdaterState = { ...INITIAL_UPDATER_STATE };
  private listeners = new Set<(state: UpdaterState) => void>();
  private pendingHandle: UpdateHandle | null = null;
  private downloadedVersion: string | null = null;
  private checkInFlight: Promise<void> | null = null;
  private installInFlight = false;
  private readonly deps: UpdaterDeps;

  constructor(deps: UpdaterDeps = defaultUpdaterDeps) {
    this.deps = deps;
  }

  getState(): UpdaterState {
    return this.state;
  }

  subscribe(listener: (state: UpdaterState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<UpdaterState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private async releasePendingHandle() {
    const handle = this.pendingHandle;
    this.pendingHandle = null;
    this.downloadedVersion = null;
    if (handle) {
      try {
        await handle.close();
      } catch {
        // Ignore cleanup errors for already-released updater resources.
      }
    }
  }

  async loadCapability(): Promise<UpdateCapability | null> {
    if (!this.deps.isTauriRuntime()) return null;
    try {
      const capability = await this.deps.getCapability();
      this.setState({
        currentVersion: capability.currentVersion,
        mode: capability.mode,
        releaseUrl: capability.releaseUrl,
      });
      return capability;
    } catch {
      return null;
    }
  }

  async checkForUpdates(options: { silent?: boolean } = {}): Promise<void> {
    const silent = options.silent ?? false;
    if (!this.deps.isTauriRuntime()) return;
    if (this.installInFlight) return;
    if (this.checkInFlight) return this.checkInFlight;

    const run = async () => {
      if (!silent) {
        this.setState({
          status: "checking",
          error: null,
          errorKey: null,
          fallbackToDownload: false,
          dismissedVersion: null,
        });
      }

      try {
        const capability =
          (await this.loadCapability()) ??
          ({
            currentVersion: this.state.currentVersion,
            mode: this.state.mode,
            releaseUrl: this.state.releaseUrl,
          } satisfies UpdateCapability);

        const update = await this.deps.checkUpdate();
        if (!update) {
          await this.releasePendingHandle();
          this.setState({
            status: silent ? "idle" : "up-to-date",
            available: null,
            downloadedBytes: 0,
            totalBytes: null,
            error: null,
            errorKey: null,
            fallbackToDownload: false,
          });
          return;
        }

        const nextInfo: AvailableUpdateInfo = {
          version: update.version,
          currentVersion: update.currentVersion || capability.currentVersion,
          date: update.date,
          body: update.body,
          mode: capability.mode,
          releaseUrl: capability.releaseUrl,
        };

        await this.releasePendingHandle();
        if (capability.mode === "install") {
          this.pendingHandle = update;
        } else {
          // Download-only platforms (unsigned macOS, .deb) open GitHub Releases instead of installing in place.
          try {
            await update.close();
          } catch {
            // Ignore cleanup errors.
          }
        }

        this.setState({
          status: "available",
          currentVersion: nextInfo.currentVersion,
          available: nextInfo,
          downloadedBytes: 0,
          totalBytes: null,
          error: null,
          errorKey: null,
          fallbackToDownload: false,
        });
      } catch (err) {
        if (silent) {
          return;
        }
        this.setState({
          status: "error",
          ...formatError(err),
        });
      }
    };

    this.checkInFlight = run().finally(() => {
      this.checkInFlight = null;
    });
    return this.checkInFlight;
  }

  async installAndRelaunch(gate: InstallSafetyGate): Promise<void> {
    const available = this.state.available;
    if (!available || this.installInFlight) return;

    if (available.mode !== "install" || !this.pendingHandle) {
      await this.openReleasePage();
      return;
    }

    if (gate.hasConflict()) {
      this.setState({
        status: "available",
        error:
          "Resolve external document conflicts before restarting to install the update.",
        errorKey: "conflictBeforeInstall",
        fallbackToDownload: false,
      });
      return;
    }

    const handle = this.pendingHandle;
    this.installInFlight = true;
    try {
      if (this.downloadedVersion !== available.version) {
        let downloaded = 0;
        let total: number | null = null;
        this.setState({
          status: "downloading",
          downloadedBytes: 0,
          totalBytes: null,
          error: null,
          errorKey: null,
          fallbackToDownload: false,
        });

        await handle.download((event) => {
          if (event.event === "Started") {
            total = event.data.contentLength ?? null;
            this.setState({ totalBytes: total });
          } else if (event.event === "Progress") {
            downloaded += event.data.chunkLength;
            this.setState({ downloadedBytes: downloaded });
          } else if (event.event === "Finished" && total !== null) {
            this.setState({ downloadedBytes: total });
          }
        });
        this.downloadedVersion = available.version;
      }

      // Guard before update.install() because on Windows NSIS exits the process during install().
      if (gate.hasConflict()) {
        this.setState({
          status: "available",
          error:
            "Resolve external document conflicts before restarting to install the update.",
          errorKey: "conflictBeforeInstall",
          fallbackToDownload: false,
        });
        return;
      }

      await gate.flushAllPendingSaves();

      if (gate.hasConflict() || gate.hasUnsavedChanges()) {
        this.setState({
          status: "available",
          error:
            "Could not save all open documents before updating. Please resolve any conflicts or save errors and try again.",
          errorKey: "saveBeforeInstallFailed",
          fallbackToDownload: false,
        });
        return;
      }

      this.setState({
        status: "installing",
        error: null,
        errorKey: null,
        fallbackToDownload: false,
      });
      await handle.install();
      await this.deps.relaunchApp();
    } catch (err) {
      this.setState({
        status: "available",
        ...formatError(err),
        fallbackToDownload: true,
      });
    } finally {
      this.installInFlight = false;
    }
  }

  async openReleasePage(): Promise<void> {
    const url = this.state.available?.releaseUrl ?? this.state.releaseUrl;
    try {
      await this.deps.openExternalUrl(url);
    } catch (err) {
      this.setState(formatError(err));
    }
  }

  dismissBanner() {
    if (this.state.available) {
      this.setState({
        dismissedVersion: this.state.available.version,
        error: null,
        errorKey: null,
      });
    }
  }

  dispose() {
    void this.releasePendingHandle();
    this.listeners.clear();
  }
}
