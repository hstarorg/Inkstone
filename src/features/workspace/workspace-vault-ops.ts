import type { DocumentSaveCoordinator } from "@/features/workspace/save-coordinator";
import {
  buildSnapshotWorkspacePatch,
  formatUnsavedSwitchVaultMessage,
} from "@/features/workspace/workspace-path-remap";
import type {
  StartupMetrics,
  VaultGateway,
  WorkspaceState,
} from "@/features/workspace/workspace-types";
import { i18n } from "@/i18n";
import { isSameVaultPath, trimTrailingPathSeparators } from "@/lib/tree-utils";
import type { TreeNode, VaultSessionSnapshot } from "@/lib/vault";

export interface WorkspaceVaultOpsHost {
  vault: VaultGateway;
  saves: DocumentSaveCoordinator;
  confirm: (message: string) => boolean | Promise<boolean>;
  pickFolderDialog?: () => Promise<string | null>;
  onExitZenMode?: () => void;
  onBeforeSwitchVault?: (previousVaultPath: string) => Promise<void>;
  nowMs: () => number;
  startupMetrics: StartupMetrics;
  isDisposed: () => boolean;
  getState: () => WorkspaceState;
  setState: (patch: Partial<WorkspaceState>) => void;
  syncSourceTabBeforeLeaving: (path: string | null) => void;
  flushAllPendingSaves: () => Promise<void>;
  bumpOpenDocGen: () => void;
  setVaultHydrating: (hydrating: boolean) => void;
  revealActiveVaultRoot: () => void;
}

export class WorkspaceVaultCollaborator {
  readonly #host: WorkspaceVaultOpsHost;
  #openVaultGen = 0;

  constructor(host: WorkspaceVaultOpsHost) {
    this.#host = host;
  }

  #applyVaultSnapshot(snapshot: VaultSessionSnapshot): void {
    this.#host.bumpOpenDocGen();
    this.#host.saves.cancel();
    this.#host.saves.clearSeq();
    this.#host.onExitZenMode?.();
    this.#host.setState(buildSnapshotWorkspacePatch(snapshot));
  }

  #triggerSwitchBackupInBackground(
    previousVaultPath: string | null,
    nextVaultPath: string | null,
  ): void {
    if (
      previousVaultPath &&
      !isSameVaultPath(previousVaultPath, nextVaultPath) &&
      this.#host.onBeforeSwitchVault
    ) {
      void this.#host.onBeforeSwitchVault(previousVaultPath).catch(() => {});
    }
  }

  async #prepareVaultTransition(gen: number): Promise<boolean> {
    await this.#host.flushAllPendingSaves();
    if (this.#host.isDisposed() || gen !== this.#openVaultGen) return false;

    const unsaved = Object.values(this.#host.getState().tabs).filter(
      (tab) => tab.conflict || tab.dirty,
    );
    if (unsaved.length > 0) {
      const confirmed = await this.#host.confirm(
        formatUnsavedSwitchVaultMessage(unsaved),
      );
      if (this.#host.isDisposed() || gen !== this.#openVaultGen) return false;
      if (!confirmed) {
        const prevActive = this.#host.getState().activeTabPath;
        if (prevActive && prevActive !== unsaved[0].path) {
          this.#host.syncSourceTabBeforeLeaving(prevActive);
        }
        this.#host.setState({ activeTabPath: unsaved[0].path });
        return false;
      }
      this.#host.saves.cancel();
    }

    return true;
  }

  bootstrap = async (): Promise<void> => {
    const gen = ++this.#openVaultGen;
    this.#host.setVaultHydrating(true);
    try {
      const payload = await this.#host.vault.bootstrap();
      if (this.#host.isDisposed() || gen !== this.#openVaultGen) return;

      this.#host.startupMetrics.rustBootstrapMs = payload.rustElapsedMs;
      this.#host.startupMetrics.bootstrapResolvedMs = Math.round(
        this.#host.nowMs(),
      );
      this.#applyVaultSnapshot(payload);
    } catch (bootstrapError) {
      if (!this.#host.isDisposed() && gen === this.#openVaultGen) {
        this.#host.setState({ error: String(bootstrapError) });
      }
    } finally {
      if (gen === this.#openVaultGen) {
        this.#host.setVaultHydrating(false);
      }
      if (!this.#host.isDisposed()) {
        this.#host.setState({ bootstrapping: false });
      }
    }
  };

  pickDirectory = async (): Promise<string | null> => {
    if (!this.#host.pickFolderDialog) return null;
    this.#host.setState({ error: null });
    try {
      const selected = await this.#host.pickFolderDialog();
      return typeof selected === "string" ? selected : null;
    } catch (pickError) {
      this.#host.setState({ error: String(pickError) });
      return null;
    }
  };

  pickAndOpenFolder = async (): Promise<boolean> => {
    const selected = await this.pickDirectory();
    if (typeof selected === "string") {
      return this.openVault(selected);
    }
    return false;
  };

  openVault = async (path: string): Promise<boolean> => {
    const gen = ++this.#openVaultGen;
    const previousVaultPath = this.#host.getState().vaultInfo?.path ?? null;
    if (!(await this.#prepareVaultTransition(gen))) {
      return false;
    }

    this.#host.setState({ error: null });
    this.#host.setVaultHydrating(true);
    try {
      const snapshot = await this.#host.vault.open(path);
      if (this.#host.isDisposed() || gen !== this.#openVaultGen) return false;
      this.#applyVaultSnapshot(snapshot);
      this.#triggerSwitchBackupInBackground(
        previousVaultPath,
        snapshot.vault?.path ?? null,
      );
      return true;
    } catch (openError) {
      if (!this.#host.isDisposed() && gen === this.#openVaultGen) {
        this.#host.setState({
          error: i18n.t("app.couldNotOpenFolder", {
            detail: String(openError),
          }),
        });
      }
      return false;
    } finally {
      if (gen === this.#openVaultGen) {
        this.#host.setVaultHydrating(false);
      }
    }
  };

  createVault = async (parentDir: string, name: string): Promise<boolean> => {
    if (!this.#host.vault.create) return false;
    const gen = ++this.#openVaultGen;
    const previousVaultPath = this.#host.getState().vaultInfo?.path ?? null;
    if (!(await this.#prepareVaultTransition(gen))) {
      return false;
    }

    this.#host.setState({ error: null });
    this.#host.setVaultHydrating(true);
    try {
      const snapshot = await this.#host.vault.create(parentDir, name);
      if (this.#host.isDisposed() || gen !== this.#openVaultGen) return false;
      this.#applyVaultSnapshot(snapshot);
      this.#triggerSwitchBackupInBackground(
        previousVaultPath,
        snapshot.vault?.path ?? null,
      );
      return true;
    } catch (createError) {
      if (!this.#host.isDisposed() && gen === this.#openVaultGen) {
        this.#host.setState({
          error: i18n.t("app.couldNotOpenFolder", {
            detail: String(createError),
          }),
        });
      }
      return false;
    } finally {
      if (gen === this.#openVaultGen) {
        this.#host.setVaultHydrating(false);
      }
    }
  };

  closeVault = async (): Promise<boolean> => {
    const previousVaultPath = this.#host.getState().vaultInfo?.path ?? null;
    if (!previousVaultPath) return true;
    const gen = ++this.#openVaultGen;
    if (!(await this.#prepareVaultTransition(gen))) {
      return false;
    }

    this.#host.setState({ error: null });
    try {
      const snapshot: VaultSessionSnapshot = this.#host.vault.close
        ? await this.#host.vault.close()
        : {
            recentVaults: await this.#host.vault.recent(),
            vault: null,
            tree: [],
            openTabs: [],
            activeDoc: null,
            rustElapsedMs: 0,
          };
      if (this.#host.isDisposed() || gen !== this.#openVaultGen) return false;
      this.#applyVaultSnapshot(snapshot);
      this.#triggerSwitchBackupInBackground(previousVaultPath, null);
      return true;
    } catch (closeError) {
      if (!this.#host.isDisposed() && gen === this.#openVaultGen) {
        this.#host.setState({ error: String(closeError) });
      }
      return false;
    }
  };

  removeRecentVault = async (targetPath: string): Promise<boolean> => {
    if (!this.#host.vault.removeRecent) return false;
    const normalizedTarget = trimTrailingPathSeparators(targetPath);
    const activePath = this.#host.getState().vaultInfo?.path ?? null;
    const isRemovingActive = isSameVaultPath(activePath, normalizedTarget);

    if (!isRemovingActive) {
      try {
        const result = await this.#host.vault.removeRecent(normalizedTarget);
        if (result.sessionChanged && result.snapshot) {
          this.#applyVaultSnapshot(result.snapshot);
          this.#triggerSwitchBackupInBackground(
            activePath,
            result.snapshot.vault?.path ?? null,
          );
        } else {
          this.#host.setState({ recentVaults: result.recentVaults });
        }
        return true;
      } catch (removeError) {
        this.#host.setState({ error: String(removeError) });
        return false;
      }
    }

    const gen = ++this.#openVaultGen;
    if (!(await this.#prepareVaultTransition(gen))) {
      return false;
    }

    this.#host.setState({ error: null });
    this.#host.setVaultHydrating(true);
    try {
      const result = await this.#host.vault.removeRecent(normalizedTarget);
      if (this.#host.isDisposed() || gen !== this.#openVaultGen) return false;
      if (result.sessionChanged && result.snapshot) {
        this.#applyVaultSnapshot(result.snapshot);
        this.#triggerSwitchBackupInBackground(
          activePath,
          result.snapshot.vault?.path ?? null,
        );
      } else {
        this.#host.setState({ recentVaults: result.recentVaults });
      }
      return true;
    } catch (removeError) {
      if (!this.#host.isDisposed() && gen === this.#openVaultGen) {
        this.#host.setState({ error: String(removeError) });
      }
      return false;
    } finally {
      if (gen === this.#openVaultGen) {
        this.#host.setVaultHydrating(false);
      }
    }
  };

  revealVaultInFileManager = (targetPath: string): void => {
    if (this.#host.vault.revealVault) {
      void this.#host.vault
        .revealVault(targetPath)
        .catch((err) => this.#host.setState({ error: String(err) }));
      return;
    }
    if (isSameVaultPath(this.#host.getState().vaultInfo?.path, targetPath)) {
      this.#host.revealActiveVaultRoot();
    }
  };

  refreshTree = async (vaultPath?: string): Promise<TreeNode[]> => {
    const targetVault = vaultPath ?? this.#host.getState().vaultInfo?.path;
    if (!targetVault) return [];
    try {
      const nextTree = await this.#host.vault.listTree(targetVault);
      if (this.#host.getState().vaultInfo?.path === targetVault) {
        this.#host.setState({ tree: nextTree });
      }
      return nextTree;
    } catch (listError) {
      if (this.#host.getState().vaultInfo?.path === targetVault) {
        this.#host.setState({ error: String(listError) });
      }
      return [];
    }
  };
}
