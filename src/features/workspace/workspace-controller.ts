import type { JSONContent } from "@/components/md-editor";
import { DocumentSaveCoordinator } from "@/features/workspace/save-coordinator";
import { reconcileExternalFsChange } from "@/features/workspace/workspace-fs-sync";
import {
  buildRemappedTabState,
  formatUnsavedQuitMessage,
  reparseSourceTab,
} from "@/features/workspace/workspace-path-remap";
import { WorkspaceTabCollaborator } from "@/features/workspace/workspace-tab-ops";
import { WorkspaceTreeCollaborator } from "@/features/workspace/workspace-tree-ops";
import {
  buildTabState,
  type OpenTabState,
  type StartupMetrics,
  type VaultGateway,
  type ViewMode,
  type WorkspaceState,
} from "@/features/workspace/workspace-types";
import { WorkspaceVaultCollaborator } from "@/features/workspace/workspace-vault-ops";
import { i18n } from "@/i18n";
import { serializeMarkdownDocument } from "@/lib/markdown";
import { resolvePlatformKind } from "@/lib/platform";
import { ExternalStore } from "@/lib/store";
import {
  filterPersistedTabPaths,
  isDraftTabId,
  resolveTabOrderOnOpen,
} from "@/lib/tabs";
import {
  findTreeFilePathCaseInsensitive,
  noteDisplayName,
  treeContainsFile,
} from "@/lib/tree-utils";
import type { InstallSafetyGate } from "@/lib/workspace-safety";
import {
  vaultApi,
  type DocPayload,
  type FsChangedEvent,
  type TreeNode,
} from "@/lib/vault";

export interface WorkspaceControllerDeps {
  vault?: VaultGateway;
  confirm?: (message: string) => boolean | Promise<boolean>;
  pickFolderDialog?: () => Promise<string | null>;
  getPreserveUntouchedBlocks?: () => boolean;
  onExitZenMode?: () => void;
  onBeforeSwitchVault?: (previousVaultPath: string) => Promise<void>;
  onToast?: (message: string) => void;
  writeClipboardText?: (text: string) => Promise<void>;
  saveDebounceMs?: number;
  nowMs?: () => number;
}

const INITIAL_WORKSPACE_STATE: WorkspaceState = {
  bootstrapping: true,
  vaultInfo: null,
  recentVaults: [],
  tree: [],
  tabs: {},
  tabOrder: [],
  activeTabPath: null,
  pendingOpenPath: null,
  pendingSearchHighlight: null,
  missingLinkTarget: null,
  viewMode: "edit",
  noteLocked: false,
  activeHeadingIdx: 0,
  pendingDelete: null,
  deletingEntry: false,
  error: null,
};

export class WorkspaceController extends ExternalStore<WorkspaceState> {
  readonly #vault: VaultGateway;
  readonly #confirm: (message: string) => boolean | Promise<boolean>;
  readonly #getPreserveUntouchedBlocks: () => boolean;
  readonly #onToast?: (message: string) => void;
  readonly #nowMs: () => number;
  readonly #saves: DocumentSaveCoordinator;
  readonly #vaultOps: WorkspaceVaultCollaborator;
  readonly #tabOps: WorkspaceTabCollaborator;
  readonly #treeOps: WorkspaceTreeCollaborator;

  readonly #startupMetrics: StartupMetrics = {
    rustBootstrapMs: null,
    bootstrapResolvedMs: null,
    firstPaintMs: null,
  };

  #vaultHydrating = false;
  #bootstrappedOnce = false;
  #activeSessionGen = 0;
  #disposed = false;
  #unlistenFsChanged: (() => void) | null = null;

  readonly bootstrap: () => Promise<void>;
  readonly pickDirectory: () => Promise<string | null>;
  readonly pickAndOpenFolder: () => Promise<boolean>;
  readonly openVault: (path: string) => Promise<boolean>;
  readonly createVault: (parentDir: string, name: string) => Promise<boolean>;
  readonly removeRecentVault: (targetPath: string) => Promise<boolean>;
  readonly revealVaultInFileManager: (targetPath: string) => void;
  readonly refreshTree: (vaultPath?: string) => Promise<TreeNode[]>;

  readonly openNewBlankTab: () => Promise<void>;
  readonly clearPendingSearchHighlight: (seq?: number) => void;
  readonly openDocument: (
    relPath: string,
    options?: { newTab?: boolean; highlightTerm?: string },
  ) => Promise<void>;
  readonly activateTab: (path: string) => Promise<void>;
  readonly closeTab: (
    path: string,
    skipConflictPrompt?: boolean,
  ) => Promise<void>;
  readonly reorderTabs: (
    draggedPath: string,
    targetPath: string,
    placement: "before" | "after",
  ) => void;
  readonly closeOtherTabs: (keepPath: string) => Promise<void>;
  readonly closeTabsToRight: (anchorPath: string) => Promise<void>;

  readonly clearMissingLinkTarget: () => void;
  readonly createMissingLinkedNote: () => Promise<boolean>;
  readonly openLinkedDocument: (relPath: string) => Promise<string | null>;
  readonly createEntry: (
    parentDir: string,
    kind: "file" | "folder",
    name: string,
  ) => Promise<boolean>;
  readonly renameEntry: (
    oldPath: string,
    newName: string,
    isFolder: boolean,
  ) => Promise<void>;
  readonly moveEntry: (oldPath: string, targetFolder: string) => Promise<void>;
  readonly requestDeleteEntry: (
    path: string,
    displayName: string,
    isFolder: boolean,
  ) => void;
  readonly cancelDeleteEntry: () => void;
  readonly confirmDeleteEntry: () => Promise<void>;
  readonly revealEntry: (path?: string) => void;
  readonly copyFullPath: (path?: string) => Promise<string | null>;
  readonly saveImageAsset: (
    base64Data: string,
    ext: string,
    expectedDocPath?: string,
    expectedVaultPath?: string,
  ) => Promise<string>;
  readonly pasteNativeClipboardImages: (
    expectedDocPath?: string,
    expectedVaultPath?: string,
  ) => Promise<string[]>;
  readonly importImageAssets: (
    filePaths: string[],
    expectedDocPath?: string,
    expectedVaultPath?: string,
  ) => Promise<string[]>;

  constructor(deps: WorkspaceControllerDeps = {}) {
    super(INITIAL_WORKSPACE_STATE);
    this.#vault = deps.vault ?? vaultApi;
    this.#confirm = deps.confirm ?? (() => true);
    this.#getPreserveUntouchedBlocks =
      deps.getPreserveUntouchedBlocks ?? (() => true);
    this.#onToast = deps.onToast;
    this.#nowMs =
      deps.nowMs ??
      (() =>
        typeof performance !== "undefined" ? performance.now() : Date.now());

    this.#saves = new DocumentSaveCoordinator(
      {
        writeDoc: (vault, path, content, expectedHash) =>
          this.#vault.writeDoc(vault, path, content, expectedHash),
        getCurrentVaultPath: () => this.getState().vaultInfo?.path ?? null,
        getTab: (path) => this.getState().tabs[path],
        getAllTabs: () => this.getState().tabs,
        remapTabKey: (oldPath, newPath) => {
          this.#remapOpenTabsPath(oldPath, newPath, false);
        },
        updateTab: (path, updater) => {
          const current = this.getState().tabs[path];
          if (!current) return;
          this.setState({
            tabs: {
              ...this.getState().tabs,
              [path]: updater(current),
            },
          });
        },
        onWriteError: (message) => {
          this.setState({ error: message });
        },
      },
      deps.saveDebounceMs ?? 500,
    );

    this.#tabOps = new WorkspaceTabCollaborator({
      vault: this.#vault,
      saves: this.#saves,
      confirm: this.#confirm,
      onExitZenMode: deps.onExitZenMode,
      isDisposed: () => this.#disposed,
      getState: () => this.getState(),
      setState: (patch) => this.setState(patch),
      setTabOrderAndPersist: (nextOrder, extraPatch) =>
        this.#setTabOrderAndPersist(nextOrder, extraPatch),
      syncSourceTabBeforeLeaving: (path) =>
        this.#syncSourceTabBeforeLeaving(path),
      flushTabSave: (path, forceOverwrite) =>
        this.flushTabSave(path, forceOverwrite),
    });

    this.#vaultOps = new WorkspaceVaultCollaborator({
      vault: this.#vault,
      saves: this.#saves,
      confirm: this.#confirm,
      pickFolderDialog: deps.pickFolderDialog,
      onExitZenMode: deps.onExitZenMode,
      onBeforeSwitchVault: deps.onBeforeSwitchVault,
      nowMs: this.#nowMs,
      startupMetrics: this.#startupMetrics,
      isDisposed: () => this.#disposed,
      getState: () => this.getState(),
      setState: (patch) => this.setState(patch),
      syncSourceTabBeforeLeaving: (path) =>
        this.#syncSourceTabBeforeLeaving(path),
      flushAllPendingSaves: () => this.flushAllPendingSaves(),
      bumpOpenDocGen: () => this.#tabOps.bumpOpenDocGen(),
      setVaultHydrating: (hydrating) => {
        this.#vaultHydrating = hydrating;
      },
      revealActiveVaultRoot: () => this.#treeOps.revealEntry(),
    });

    this.#treeOps = new WorkspaceTreeCollaborator({
      vault: this.#vault,
      saves: this.#saves,
      isDisposed: () => this.#disposed,
      getState: () => this.getState(),
      setState: (patch) => this.setState(patch),
      setTabOrderAndPersist: (nextOrder, extraPatch) =>
        this.#setTabOrderAndPersist(nextOrder, extraPatch),
      remapOpenTabsPath: (oldPath, newPath, isFolder) =>
        this.#remapOpenTabsPath(oldPath, newPath, isFolder),
      refreshTree: (vaultPath) => this.#vaultOps.refreshTree(vaultPath),
      openDocument: (relPath, options) =>
        this.#tabOps.openDocument(relPath, options),
      flushAllPendingSaves: () => this.flushAllPendingSaves(),
      bumpOpenDocGen: () => this.#tabOps.bumpOpenDocGen(),
      onExitZenMode: deps.onExitZenMode,
      onToast: this.#onToast,
      writeClipboardText: deps.writeClipboardText,
    });

    this.bootstrap = this.#vaultOps.bootstrap;
    this.pickDirectory = this.#vaultOps.pickDirectory;
    this.pickAndOpenFolder = this.#vaultOps.pickAndOpenFolder;
    this.openVault = this.#vaultOps.openVault;
    this.createVault = this.#vaultOps.createVault;
    this.removeRecentVault = this.#vaultOps.removeRecentVault;
    this.revealVaultInFileManager = this.#vaultOps.revealVaultInFileManager;
    this.refreshTree = this.#vaultOps.refreshTree;

    this.openNewBlankTab = this.#tabOps.openNewBlankTab;
    this.clearPendingSearchHighlight = this.#tabOps.clearPendingSearchHighlight;
    this.openDocument = this.#tabOps.openDocument;
    this.activateTab = this.#tabOps.activateTab;
    this.closeTab = this.#tabOps.closeTab;
    this.reorderTabs = this.#tabOps.reorderTabs;
    this.closeOtherTabs = this.#tabOps.closeOtherTabs;
    this.closeTabsToRight = this.#tabOps.closeTabsToRight;

    this.clearMissingLinkTarget = this.#treeOps.clearMissingLinkTarget;
    this.createMissingLinkedNote = this.#treeOps.createMissingLinkedNote;
    this.openLinkedDocument = this.#treeOps.openLinkedDocument;
    this.createEntry = this.#treeOps.createEntry;
    this.renameEntry = this.#treeOps.renameEntry;
    this.moveEntry = this.#treeOps.moveEntry;
    this.requestDeleteEntry = this.#treeOps.requestDeleteEntry;
    this.cancelDeleteEntry = this.#treeOps.cancelDeleteEntry;
    this.confirmDeleteEntry = this.#treeOps.confirmDeleteEntry;
    this.revealEntry = this.#treeOps.revealEntry;
    this.copyFullPath = this.#treeOps.copyFullPath;
    this.saveImageAsset = this.#treeOps.saveImageAsset;
    this.pasteNativeClipboardImages = this.#treeOps.pasteNativeClipboardImages;
    this.importImageAssets = this.#treeOps.importImageAssets;
  }

  getStartupMetrics = (): StartupMetrics => ({ ...this.#startupMetrics });

  recordFirstPaint = (): StartupMetrics => {
    if (this.#startupMetrics.firstPaintMs === null) {
      this.#startupMetrics.firstPaintMs = Math.round(this.#nowMs());
    }
    return this.getStartupMetrics();
  };

  start = (): (() => void) => {
    this.#disposed = false;
    const sessionGen = ++this.#activeSessionGen;
    void this.#subscribeFsChanges(sessionGen);

    if (!this.#bootstrappedOnce || this.getState().bootstrapping) {
      this.#bootstrappedOnce = true;
      void this.bootstrap();
    }

    return () => {
      if (this.#activeSessionGen !== sessionGen) return;
      this.#activeSessionGen += 1;
      this.#unlistenFsChanged?.();
      this.#unlistenFsChanged = null;
    };
  };

  dispose = (): void => {
    this.#disposed = true;
    this.#activeSessionGen += 1;
    this.#saves.cancel();
    this.#unlistenFsChanged?.();
    this.#unlistenFsChanged = null;
    this.clearListeners();
  };

  setError = (error: string | null): void => {
    this.setState({ error });
  };

  setNoteLocked = (locked: boolean): void => {
    this.setState({ noteLocked: locked });
  };

  toggleNoteLocked = (): void => {
    this.setState({ noteLocked: !this.getState().noteLocked });
  };

  setActiveHeadingIdx = (idx: number): void => {
    this.setState({ activeHeadingIdx: idx });
  };

  getActiveDoc = (): OpenTabState | null => {
    const { activeTabPath, tabs } = this.getState();
    return activeTabPath ? (tabs[activeTabPath] ?? null) : null;
  };

  createInstallSafetyGate = (): InstallSafetyGate => ({
    hasConflict: () =>
      Object.values(this.getState().tabs).some((tab) => tab.conflict),
    flushAllPendingSaves: () => this.flushAllPendingSaves(),
    hasUnsavedChanges: () =>
      this.#saves.hasPendingOrInFlight() ||
      Object.values(this.getState().tabs).some((tab) => tab.dirty),
  });

  flushTabSave = async (
    path: string,
    forceOverwrite = false,
  ): Promise<void> => {
    await this.#saves.flush(path, forceOverwrite);
  };

  flushActiveTabSave = async (): Promise<void> => {
    const active = this.getState().activeTabPath;
    if (!active || isDraftTabId(active) || !this.getState().tabs[active]) {
      return;
    }
    await this.#saves.flush(active);
  };

  flushAllPendingSaves = async (): Promise<void> => {
    await this.#saves.flushAll();
  };

  flushActiveForManualSnapshot = async (): Promise<{
    content: string;
    contentHash: string | null;
  }> => {
    await this.flushActiveTabSave();
    const active = this.getActiveDoc();
    if (active && (active.conflict || active.dirty)) {
      throw new Error(
        active.conflict
          ? "CONFLICT: resolve external changes before saving a snapshot"
          : "SAVE_FAILED: failed to save current changes before creating snapshot",
      );
    }
    return {
      content: active?.rawMarkdown ?? "",
      contentHash: active?.contentHash ?? null,
    };
  };

  applyRestoredDocument = async (payload: DocPayload): Promise<void> => {
    const vaultPath = this.getState().vaultInfo?.path;
    if (!vaultPath) return;

    this.#tabOps.bumpOpenDocGen();
    await this.#saves.cancelAndWait(payload.path);
    if (this.#disposed || this.getState().vaultInfo?.path !== vaultPath) {
      return;
    }
    const nextTree = await this.refreshTree(vaultPath);
    if (this.#disposed || this.getState().vaultInfo?.path !== vaultPath) {
      return;
    }

    const staleCaseKey = Object.keys(this.getState().tabs).find(
      (p) =>
        p !== payload.path &&
        p.toLowerCase() === payload.path.toLowerCase() &&
        !treeContainsFile(nextTree, p),
    );
    if (staleCaseKey) {
      await this.#saves.cancelAndWait(staleCaseKey);
      if (this.#disposed || this.getState().vaultInfo?.path !== vaultPath) {
        return;
      }
    }

    const currentTabs = this.getState().tabs;
    const existing =
      currentTabs[payload.path] ??
      (staleCaseKey ? currentTabs[staleCaseKey] : undefined);
    const nextRevision = existing ? existing.externalRevision + 1 : 0;
    const rebuiltTab = buildTabState(
      payload.path,
      payload.content,
      payload.contentHash,
      nextRevision,
    );

    const currentOrder = this.getState().tabOrder;
    if (
      existing &&
      (currentOrder.includes(payload.path) ||
        (staleCaseKey !== undefined && currentOrder.includes(staleCaseKey)))
    ) {
      const nextTabs = {
        ...currentTabs,
        [payload.path]: rebuiltTab,
      };
      if (staleCaseKey) {
        delete nextTabs[staleCaseKey];
      }
      const nextOrder = staleCaseKey
        ? Array.from(
            new Set(
              currentOrder.map((p) => (p === staleCaseKey ? payload.path : p)),
            ),
          )
        : currentOrder;
      this.#setTabOrderAndPersist(nextOrder, {
        tabs: nextTabs,
        activeTabPath: payload.path,
        missingLinkTarget: null,
        activeHeadingIdx: 0,
      });
    } else {
      const currentActive = this.getState().activeTabPath;
      if (currentActive && !isDraftTabId(currentActive)) {
        this.#syncSourceTabBeforeLeaving(currentActive);
        await this.flushTabSave(currentActive);
        if (this.#disposed || this.getState().vaultInfo?.path !== vaultPath) {
          return;
        }
      }
      const activePath = this.getState().activeTabPath;
      const activeState = activePath ? this.getState().tabs[activePath] : null;
      const { nextOrder, evictedPath } = resolveTabOrderOnOpen(
        this.getState().tabOrder,
        activePath,
        payload.path,
        {
          newTab: false,
          preserveActive: Boolean(activeState?.conflict || activeState?.dirty),
        },
      );
      const nextTabs = {
        ...this.getState().tabs,
        [payload.path]: rebuiltTab,
      };
      if (staleCaseKey) {
        delete nextTabs[staleCaseKey];
      }
      if (evictedPath && evictedPath !== payload.path) {
        this.#saves.cancel(evictedPath);
        delete nextTabs[evictedPath];
      }
      this.#setTabOrderAndPersist(nextOrder, {
        tabs: nextTabs,
        activeTabPath: payload.path,
        pendingOpenPath: null,
        pendingSearchHighlight: null,
        missingLinkTarget: null,
        activeHeadingIdx: 0,
      });
    }

    void this.#vault.setLastDoc(vaultPath, payload.path);
    this.#onToast?.(
      i18n.t("history.restoredToast", { name: noteDisplayName(payload.path) }),
    );
  };

  confirmCanCloseWindow = async (options?: {
    alreadyFlushed?: boolean;
  }): Promise<boolean> => {
    if (!options?.alreadyFlushed) {
      await this.flushAllPendingSaves();
    }
    const unsaved = Object.values(this.getState().tabs).filter(
      (tab) => tab.conflict || tab.dirty,
    );
    if (unsaved.length === 0) return true;

    const confirmed = await this.#confirm(formatUnsavedQuitMessage(unsaved));
    if (!confirmed) {
      const prevActive = this.getState().activeTabPath;
      if (prevActive && prevActive !== unsaved[0].path) {
        this.#syncSourceTabBeforeLeaving(prevActive);
      }
      this.setState({ activeTabPath: unsaved[0].path });
      return false;
    }
    return true;
  };

  switchViewMode = (nextMode: ViewMode): void => {
    const prevMode = this.getState().viewMode;
    if (nextMode === prevMode) return;

    const activePath = this.getState().activeTabPath;
    const current = activePath ? this.getState().tabs[activePath] : null;
    let nextTabs = this.getState().tabs;

    if (current && prevMode === "source" && nextMode !== "source") {
      nextTabs = {
        ...nextTabs,
        [current.path]: reparseSourceTab(current),
      };
    } else if (current && prevMode !== "source" && nextMode === "source") {
      if (current.dirty) {
        const serialized = serializeMarkdownDocument({
          doc: current.doc,
          rawFrontmatter: current.rawFrontmatter,
          lineEnding: current.lineEnding,
          blockMap: this.#getPreserveUntouchedBlocks()
            ? current.blockMap
            : null,
        });
        nextTabs = {
          ...nextTabs,
          [current.path]: { ...current, rawMarkdown: serialized },
        };
      }
    }

    this.setState({
      tabs: nextTabs,
      viewMode: nextMode,
    });
  };

  handleEditorChange = (nextDoc: JSONContent): void => {
    const vault = this.getState().vaultInfo?.path;
    const path = this.getState().activeTabPath;
    const current = path ? this.getState().tabs[path] : null;
    if (!vault || !current) return;

    const serialized = serializeMarkdownDocument({
      doc: nextDoc,
      rawFrontmatter: current.rawFrontmatter,
      lineEnding: current.lineEnding,
      blockMap: this.#getPreserveUntouchedBlocks() ? current.blockMap : null,
    });

    const seq = this.#saves.bumpSeq(current.path);
    if (!current.conflict && serialized === current.savedMarkdown) {
      this.#saves.cancel(current.path);
      this.setState({
        tabs: {
          ...this.getState().tabs,
          [current.path]: {
            ...current,
            doc: nextDoc,
            rawMarkdown: serialized,
            dirty: false,
          },
        },
      });
      return;
    }

    this.setState({
      tabs: {
        ...this.getState().tabs,
        [current.path]: {
          ...current,
          doc: nextDoc,
          rawMarkdown: serialized,
          dirty: true,
        },
      },
    });

    this.#saves.schedule({
      vault,
      path: current.path,
      markdown: serialized,
      expectedHash: current.contentHash,
      seq,
    });
  };

  handleSourceChange = (nextRaw: string): void => {
    const vault = this.getState().vaultInfo?.path;
    const path = this.getState().activeTabPath;
    const current = path ? this.getState().tabs[path] : null;
    if (!vault || !current) return;

    const seq = this.#saves.bumpSeq(current.path);
    if (!current.conflict && nextRaw === current.savedMarkdown) {
      this.#saves.cancel(current.path);
      this.setState({
        tabs: {
          ...this.getState().tabs,
          [current.path]: {
            ...current,
            rawMarkdown: nextRaw,
            dirty: false,
          },
        },
      });
      return;
    }

    this.setState({
      tabs: {
        ...this.getState().tabs,
        [current.path]: {
          ...current,
          rawMarkdown: nextRaw,
          dirty: true,
        },
      },
    });

    this.#saves.schedule({
      vault,
      path: current.path,
      markdown: nextRaw,
      expectedHash: current.contentHash,
      seq,
      fromSource: true,
    });
  };

  reloadActiveFromDisk = async (): Promise<void> => {
    const vault = this.getState().vaultInfo?.path;
    const path = this.getState().activeTabPath;
    const current = path ? this.getState().tabs[path] : null;
    if (!vault || !current) return;

    await this.#saves.cancelAndWait(current.path);
    if (
      this.#disposed ||
      this.getState().vaultInfo?.path !== vault ||
      !this.getState().tabOrder.includes(current.path)
    ) {
      return;
    }
    try {
      const diskDoc = await this.#vault.readDoc(vault, current.path);
      if (
        this.#disposed ||
        this.getState().vaultInfo?.path !== vault ||
        !this.getState().tabOrder.includes(current.path)
      ) {
        return;
      }
      if (diskDoc.path !== current.path) {
        this.#remapOpenTabsPath(current.path, diskDoc.path, false);
      }
      const latestTab = this.getState().tabs[diskDoc.path] ?? current;
      const reloaded = buildTabState(
        diskDoc.path,
        diskDoc.content,
        diskDoc.contentHash,
        latestTab.externalRevision + 1,
      );
      this.setState({
        tabs: {
          ...this.getState().tabs,
          [diskDoc.path]: reloaded,
        },
      });
    } catch (readError) {
      if (this.getState().vaultInfo?.path === vault) {
        const nextTree = await this.refreshTree(vault);
        const stillInTree =
          resolvePlatformKind() === "other"
            ? treeContainsFile(nextTree, current.path)
            : Boolean(findTreeFilePathCaseInsensitive(nextTree, current.path));
        if (!stillInTree) {
          await this.closeTab(current.path, true);
          return;
        }
      }
      this.setState({ error: String(readError) });
    }
  };

  overwriteDiskWithLocal = async (): Promise<void> => {
    const vault = this.getState().vaultInfo?.path;
    const path = this.getState().activeTabPath;
    const current = path ? this.getState().tabs[path] : null;
    if (!vault || !current) return;

    const seq = this.#saves.bumpSeq(current.path);
    this.#saves.primeImmediate({
      vault,
      path: current.path,
      markdown: current.rawMarkdown,
      expectedHash: current.contentHash,
      seq,
      fromSource: this.getState().viewMode === "source",
    });
    await this.flushTabSave(current.path, true);
    const resolvedPath = this.getState().activeTabPath ?? current.path;
    if (
      this.getState().vaultInfo?.path === vault &&
      !this.getState().tabs[resolvedPath]?.conflict
    ) {
      await this.refreshTree(vault);
    }
  };

  handleFsChanged = (event: FsChangedEvent): void => {
    reconcileExternalFsChange(event, {
      vault: this.#vault,
      invalidatePendingSave: (path) => {
        this.#saves.invalidate(path);
      },
      remapTabPath: (oldPath, newPath) => {
        this.#remapOpenTabsPath(oldPath, newPath, false);
      },
      isInternalRenamePath: (path) => this.#treeOps.isRenameInFlight(path),
      isDisposed: () => this.#disposed,
      getState: () => this.getState(),
      setState: (patch) => this.setState(patch),
      refreshTree: (vaultPath) => this.refreshTree(vaultPath),
      closeTab: (path, skipConflictPrompt) =>
        this.closeTab(path, skipConflictPrompt),
    });
  };

  async #subscribeFsChanges(sessionGen: number): Promise<void> {
    this.#unlistenFsChanged?.();
    this.#unlistenFsChanged = null;
    try {
      const fn = await this.#vault.onFsChanged((event) =>
        this.handleFsChanged(event),
      );
      if (this.#disposed || this.#activeSessionGen !== sessionGen) {
        fn();
      } else {
        this.#unlistenFsChanged = fn;
      }
    } catch {
      // Non-Tauri or test environments without native event bus can safely ignore.
    }
  }

  #syncSourceTabBeforeLeaving(path: string | null): void {
    if (!path || this.getState().viewMode !== "source") return;
    const current = this.getState().tabs[path];
    if (!current) return;
    this.setState({
      tabs: {
        ...this.getState().tabs,
        [path]: reparseSourceTab(current),
      },
    });
  }

  #remapOpenTabsPath(
    oldPath: string,
    newPath: string,
    isFolder: boolean,
  ): void {
    const vault = this.getState().vaultInfo?.path;
    const remapped = buildRemappedTabState(
      this.getState(),
      oldPath,
      newPath,
      isFolder,
    );

    this.#saves.remapPath(remapped.matches, remapped.rewrite);

    this.#setTabOrderAndPersist(remapped.nextOrder, {
      tabs: remapped.nextTabs,
      activeTabPath: remapped.nextActive,
    });
    if (vault && remapped.activeWasRemapped) {
      void this.#vault.setLastDoc(vault, remapped.nextActive);
    }
  }

  #setTabOrderAndPersist(
    nextOrder: string[],
    extraPatch: Partial<WorkspaceState> = {},
  ): void {
    this.setState({
      ...extraPatch,
      tabOrder: nextOrder,
    });
    this.#persistTabOrderIfReady();
  }

  #persistTabOrderIfReady(): void {
    const vaultPath = this.getState().vaultInfo?.path;
    if (vaultPath && !this.#vaultHydrating) {
      void this.#vault.setOpenTabs(
        vaultPath,
        filterPersistedTabPaths(this.getState().tabOrder),
      );
    }
  }
}
