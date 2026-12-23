import type { DocumentSaveCoordinator } from "@/features/workspace/save-coordinator";
import { buildPendingDeleteTarget } from "@/features/workspace/workspace-path-remap";
import type {
  VaultGateway,
  WorkspaceState,
} from "@/features/workspace/workspace-types";
import { i18n } from "@/i18n";
import { joinVaultDiskPath } from "@/lib/markdown";
import { isDraftTabId } from "@/lib/tabs";
import {
  findTreeFilePathCaseInsensitive,
  isImagePath,
  isMarkdownPath,
  resolveRenamedFileName,
} from "@/lib/tree-utils";
import type { TreeNode } from "@/lib/vault";

export interface WorkspaceTreeOpsHost {
  vault: VaultGateway;
  saves: DocumentSaveCoordinator;
  isDisposed: () => boolean;
  getState: () => WorkspaceState;
  setState: (patch: Partial<WorkspaceState>) => void;
  setTabOrderAndPersist: (
    nextOrder: string[],
    extraPatch?: Partial<WorkspaceState>,
  ) => void;
  remapOpenTabsPath: (
    oldPath: string,
    newPath: string,
    isFolder: boolean,
  ) => void;
  refreshTree: (vaultPath?: string) => Promise<TreeNode[]>;
  openDocument: (
    relPath: string,
    options?: { newTab?: boolean; highlightTerm?: string },
  ) => Promise<void>;
  flushAllPendingSaves: () => Promise<void>;
  bumpOpenDocGen: () => void;
  onExitZenMode?: () => void;
  onToast?: (message: string) => void;
  writeClipboardText?: (text: string) => Promise<void>;
}

export class WorkspaceTreeCollaborator {
  readonly #host: WorkspaceTreeOpsHost;
  readonly #activeRenames = new Set<{ path: string; isFolder: boolean }>();

  constructor(host: WorkspaceTreeOpsHost) {
    this.#host = host;
  }

  #isActiveVault(vaultPath: string): boolean {
    return (
      !this.#host.isDisposed() &&
      this.#host.getState().vaultInfo?.path === vaultPath
    );
  }

  isRenameInFlight = (tabPath: string): boolean => {
    for (const entry of this.#activeRenames) {
      if (
        tabPath === entry.path ||
        (entry.isFolder && tabPath.startsWith(`${entry.path}/`))
      ) {
        return true;
      }
    }
    return false;
  };

  clearMissingLinkTarget = (): void => {
    if (this.#host.getState().missingLinkTarget) {
      this.#host.setState({ missingLinkTarget: null });
    }
  };

  createMissingLinkedNote = async (): Promise<boolean> => {
    const target = this.#host.getState().missingLinkTarget;
    if (!target) return false;
    this.#host.setState({ missingLinkTarget: null });
    const slashIdx = target.path.lastIndexOf("/");
    const parentDir = slashIdx === -1 ? "" : target.path.slice(0, slashIdx);
    const fileName =
      slashIdx === -1 ? target.path : target.path.slice(slashIdx + 1);
    return this.createEntry(parentDir, "file", fileName);
  };

  openLinkedDocument = async (relPath: string): Promise<string | null> => {
    const vaultPath = this.#host.getState().vaultInfo?.path;
    if (!vaultPath) return null;

    if (this.#host.getState().tabs[relPath]) {
      this.clearMissingLinkTarget();
      await this.#host.openDocument(relPath);
      return this.#host.getState().activeTabPath === relPath ? relPath : null;
    }

    const matchedInTree = findTreeFilePathCaseInsensitive(
      this.#host.getState().tree,
      relPath,
    );
    if (matchedInTree) {
      this.clearMissingLinkTarget();
      await this.#host.openDocument(matchedInTree);
      return this.#host.getState().activeTabPath === matchedInTree
        ? matchedInTree
        : null;
    }

    // Re-check disk tree once in case an external tool just created the linked file before watcher debounce fired.
    const refreshedTree = await this.#host.refreshTree(vaultPath);
    if (!this.#isActiveVault(vaultPath)) return null;
    const matchedAfterRefresh = findTreeFilePathCaseInsensitive(
      refreshedTree,
      relPath,
    );
    if (matchedAfterRefresh) {
      this.clearMissingLinkTarget();
      await this.#host.openDocument(matchedAfterRefresh);
      return this.#host.getState().activeTabPath === matchedAfterRefresh
        ? matchedAfterRefresh
        : null;
    }

    this.#host.setState({
      missingLinkTarget: { path: relPath },
      error: null,
    });
    return null;
  };

  createEntry = async (
    parentDir: string,
    kind: "file" | "folder",
    name: string,
  ): Promise<boolean> => {
    const vault = this.#host.getState().vaultInfo?.path;
    if (!vault) return false;
    this.#host.setState({ error: null });

    const rel = parentDir ? `${parentDir}/${name}` : name;
    try {
      if (kind === "folder") {
        await this.#host.vault.createFolder(vault, rel);
        if (!this.#isActiveVault(vault)) return false;
        await this.#host.refreshTree(vault);
        return false;
      }
      const stem = name.replace(/\.(md|markdown)$/i, "");
      const created = await this.#host.vault.createDoc(
        vault,
        rel,
        `# ${stem}\n\n`,
      );
      if (!this.#isActiveVault(vault)) return false;
      await this.#host.refreshTree(vault);
      if (!this.#isActiveVault(vault)) return false;
      await this.#host.openDocument(created.path);
      if (!this.#isActiveVault(vault)) return false;
      this.#host.setState({ viewMode: "edit", noteLocked: false });
      return true;
    } catch (createError) {
      if (this.#isActiveVault(vault)) {
        this.#host.setState({ error: String(createError) });
      }
      return false;
    }
  };

  renameEntry = async (
    oldPath: string,
    newName: string,
    isFolder: boolean,
  ): Promise<void> => {
    const vault = this.#host.getState().vaultInfo?.path;
    if (!vault) return;
    this.#host.setState({ error: null });

    const slash = oldPath.lastIndexOf("/");
    const parent = slash === -1 ? "" : oldPath.slice(0, slash);
    const finalName = resolveRenamedFileName(oldPath, newName, isFolder);
    const newPath = parent ? `${parent}/${finalName}` : finalName;
    if (newPath === oldPath) return;

    this.#host.bumpOpenDocGen();
    await this.#host.flushAllPendingSaves();
    if (!this.#isActiveVault(vault)) return;
    const token = { path: oldPath, isFolder };
    this.#activeRenames.add(token);
    try {
      const renamed = await this.#host.vault.renameEntry(
        vault,
        oldPath,
        newPath,
      );
      if (!this.#isActiveVault(vault)) return;
      this.#host.remapOpenTabsPath(oldPath, renamed, isFolder);
      this.#activeRenames.delete(token);
      await this.#host.refreshTree(vault);
    } catch (renameError) {
      if (this.#isActiveVault(vault)) {
        this.#host.setState({ error: String(renameError) });
      }
    } finally {
      this.#activeRenames.delete(token);
    }
  };

  moveEntry = async (oldPath: string, targetFolder: string): Promise<void> => {
    const vault = this.#host.getState().vaultInfo?.path;
    if (!vault) return;
    this.#host.setState({ error: null });

    const name = oldPath.split("/").pop() ?? oldPath;
    const newPath = targetFolder ? `${targetFolder}/${name}` : name;
    if (newPath === oldPath) return;

    const isFolder =
      (!isMarkdownPath(oldPath) && !isImagePath(oldPath)) ||
      this.#host.getState().tabOrder.some((p) => p.startsWith(`${oldPath}/`));

    this.#host.bumpOpenDocGen();
    await this.#host.flushAllPendingSaves();
    if (!this.#isActiveVault(vault)) return;
    const token = { path: oldPath, isFolder };
    this.#activeRenames.add(token);
    try {
      const moved = await this.#host.vault.renameEntry(vault, oldPath, newPath);
      if (!this.#isActiveVault(vault)) return;
      this.#host.remapOpenTabsPath(oldPath, moved, isFolder);
      this.#activeRenames.delete(token);
      await this.#host.refreshTree(vault);
    } catch (moveError) {
      if (this.#isActiveVault(vault)) {
        this.#host.setState({ error: String(moveError) });
      }
    } finally {
      this.#activeRenames.delete(token);
    }
  };

  requestDeleteEntry = (
    path: string,
    displayName: string,
    isFolder: boolean,
  ): void => {
    const state = this.#host.getState();
    if (!state.vaultInfo) return;
    this.#host.setState({
      pendingDelete: buildPendingDeleteTarget(
        state,
        path,
        displayName,
        isFolder,
      ),
    });
  };

  cancelDeleteEntry = (): void => {
    if (!this.#host.getState().deletingEntry) {
      this.#host.setState({ pendingDelete: null });
    }
  };

  confirmDeleteEntry = async (): Promise<void> => {
    const vault = this.#host.getState().vaultInfo?.path;
    const target = this.#host.getState().pendingDelete;
    if (!vault || !target || this.#host.getState().deletingEntry) return;

    const { path, displayName, isFolder } = target;
    const affected = this.#host
      .getState()
      .tabOrder.filter(
        (p) => p === path || (isFolder && p.startsWith(`${path}/`)),
      );
    this.#host.bumpOpenDocGen();
    this.#host.setState({ deletingEntry: true, error: null });
    try {
      await Promise.all(affected.map((p) => this.#host.saves.cancelAndWait(p)));
      if (!this.#isActiveVault(vault)) return;
      await this.#host.vault.deleteEntry(vault, path);
      if (!this.#isActiveVault(vault)) return;
      this.#host.setState({ pendingDelete: null });
      await this.#host.refreshTree(vault);
      if (!this.#isActiveVault(vault)) return;

      if (affected.length > 0) {
        const affectedSet = new Set(affected);
        const remaining = this.#host
          .getState()
          .tabOrder.filter((p) => !affectedSet.has(p));
        const nextTabs = { ...this.#host.getState().tabs };
        for (const p of affected) delete nextTabs[p];

        const activeTabPath = this.#host.getState().activeTabPath;
        const activeWasAffected = Boolean(
          activeTabPath && affectedSet.has(activeTabPath),
        );
        if (activeWasAffected) {
          const nextActive = remaining[0] ?? null;
          this.#host.setTabOrderAndPersist(remaining, {
            tabs: nextTabs,
            activeTabPath: nextActive,
            missingLinkTarget: null,
            activeHeadingIdx: 0,
          });
          if (nextActive && !isDraftTabId(nextActive)) {
            void this.#host.vault.setLastDoc(vault, nextActive);
            if (!this.#host.getState().tabs[nextActive]) {
              void this.#host.openDocument(nextActive, { newTab: true });
            }
          } else if (!nextActive) {
            void this.#host.vault.setLastDoc(vault, null);
          }
          if (!nextActive || isDraftTabId(nextActive)) {
            this.#host.onExitZenMode?.();
          }
        } else {
          this.#host.setTabOrderAndPersist(remaining, { tabs: nextTabs });
        }
      }

      this.#host.onToast?.(
        i18n.t("app.movedToTrashToast", { name: displayName }),
      );
    } catch (deleteError) {
      if (this.#isActiveVault(vault)) {
        this.#host.setState({
          pendingDelete: null,
          error: String(deleteError),
        });
      }
    } finally {
      if (!this.#host.isDisposed()) {
        this.#host.setState({ deletingEntry: false });
      }
    }
  };

  revealEntry = (path?: string): void => {
    const vault = this.#host.getState().vaultInfo?.path;
    if (!vault) return;
    void this.#host.vault
      .revealEntry(vault, path)
      .catch((err) => this.#host.setState({ error: String(err) }));
  };

  copyFullPath = async (path?: string): Promise<string | null> => {
    const vault = this.#host.getState().vaultInfo?.path;
    if (!vault) return null;
    try {
      const fullPath = this.#host.vault.resolveEntryPath
        ? await this.#host.vault.resolveEntryPath(vault, path ?? null)
        : path
          ? joinVaultDiskPath(vault, path)
          : vault;
      const writeText =
        this.#host.writeClipboardText ??
        ((text: string) => navigator.clipboard.writeText(text));
      await writeText(fullPath);
      return fullPath;
    } catch (err) {
      if (this.#isActiveVault(vault)) {
        this.#host.setState({ error: String(err) });
      }
      return null;
    }
  };

  saveImageAsset = async (
    base64Data: string,
    ext: string,
    expectedDocPath?: string,
    expectedVaultPath?: string,
  ): Promise<string> => {
    const vault = expectedVaultPath ?? this.#host.getState().vaultInfo?.path;
    const docPath = expectedDocPath ?? this.#host.getState().activeTabPath;
    if (!vault || !docPath || isDraftTabId(docPath)) {
      const msg = i18n.t("app.noActiveDocument");
      this.#host.setState({ error: msg });
      throw new Error(msg);
    }
    try {
      const markdownRel = await this.#host.vault.saveAsset(
        vault,
        docPath,
        base64Data,
        ext,
      );
      if (this.#host.getState().vaultInfo?.path === vault) {
        void this.#host.refreshTree(vault);
      }
      return markdownRel;
    } catch (err) {
      if (this.#host.getState().vaultInfo?.path === vault) {
        this.#host.setState({ error: String(err) });
      }
      throw err;
    }
  };

  pasteNativeClipboardImages = async (
    expectedDocPath?: string,
    expectedVaultPath?: string,
  ): Promise<string[]> => {
    if (!this.#host.vault.pasteClipboardAssets) return [];
    const vault = expectedVaultPath ?? this.#host.getState().vaultInfo?.path;
    const docPath = expectedDocPath ?? this.#host.getState().activeTabPath;
    if (
      !vault ||
      !docPath ||
      isDraftTabId(docPath) ||
      this.#host.getState().vaultInfo?.path !== vault ||
      (expectedDocPath &&
        this.#host.getState().activeTabPath !== expectedDocPath)
    ) {
      return [];
    }
    try {
      const saved = await this.#host.vault.pasteClipboardAssets(vault, docPath);
      if (saved.length > 0 && this.#host.getState().vaultInfo?.path === vault) {
        void this.#host.refreshTree(vault);
      }
      if (
        this.#host.getState().vaultInfo?.path !== vault ||
        (expectedDocPath &&
          this.#host.getState().activeTabPath !== expectedDocPath)
      ) {
        return [];
      }
      return saved;
    } catch (err) {
      if (this.#host.getState().vaultInfo?.path === vault) {
        this.#host.setState({ error: String(err) });
      }
      throw err;
    }
  };

  importImageAssets = async (
    filePaths: string[],
    expectedDocPath?: string,
    expectedVaultPath?: string,
  ): Promise<string[]> => {
    if (!this.#host.vault.importAssetFiles || filePaths.length === 0) return [];
    const vault = expectedVaultPath ?? this.#host.getState().vaultInfo?.path;
    const docPath = expectedDocPath ?? this.#host.getState().activeTabPath;
    if (
      !vault ||
      !docPath ||
      isDraftTabId(docPath) ||
      this.#host.getState().vaultInfo?.path !== vault ||
      (expectedDocPath &&
        this.#host.getState().activeTabPath !== expectedDocPath)
    ) {
      return [];
    }
    try {
      const saved = await this.#host.vault.importAssetFiles(
        vault,
        docPath,
        filePaths,
      );
      if (saved.length > 0 && this.#host.getState().vaultInfo?.path === vault) {
        void this.#host.refreshTree(vault);
      }
      if (
        this.#host.getState().vaultInfo?.path !== vault ||
        (expectedDocPath &&
          this.#host.getState().activeTabPath !== expectedDocPath)
      ) {
        return [];
      }
      return saved;
    } catch (err) {
      if (this.#host.getState().vaultInfo?.path === vault) {
        this.#host.setState({ error: String(err) });
      }
      throw err;
    }
  };
}
