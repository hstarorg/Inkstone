import type { JSONContent } from "@/components/md-editor";
import { DocumentSaveCoordinator } from "@/features/workspace/save-coordinator";
import {
  buildTabState,
  type OpenTabState,
  type StartupMetrics,
  type VaultGateway,
  type ViewMode,
  type WorkspaceState,
} from "@/features/workspace/workspace-types";
import { i18n } from "@/i18n";
import {
  parseMarkdownDocument,
  serializeMarkdownDocument,
} from "@/lib/markdown";
import { ExternalStore } from "@/lib/store";
import {
  collectOtherTabPaths,
  collectTabsToRightPaths,
  createDraftTabId,
  filterPersistedTabPaths,
  isDraftTabId,
  reorderTabOrder,
  resolveTabOrderOnNewDraftTab,
  resolveTabOrderOnOpen,
} from "@/lib/tabs";
import {
  countFolderDescendants,
  findFirstFile,
  findTreeFilePathCaseInsensitive,
  isImagePath,
  isMarkdownPath,
  isSameVaultPath,
  noteDisplayName,
  resolveRenamedFileName,
  treeContainsFile,
  trimTrailingPathSeparators,
} from "@/lib/tree-utils";
import type { InstallSafetyGate } from "@/lib/updater";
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
  readonly #pickFolderDialog?: () => Promise<string | null>;
  readonly #getPreserveUntouchedBlocks: () => boolean;
  readonly #onExitZenMode?: () => void;
  readonly #onBeforeSwitchVault?: (previousVaultPath: string) => Promise<void>;
  readonly #onToast?: (message: string) => void;
  readonly #nowMs: () => number;
  readonly #saves: DocumentSaveCoordinator;

  readonly #startupMetrics: StartupMetrics = {
    rustBootstrapMs: null,
    bootstrapResolvedMs: null,
    firstPaintMs: null,
  };

  #openVaultGen = 0;
  #openDocGen = 0;
  #draftTabSeq = 0;
  #searchHighlightSeq = 0;
  #vaultHydrating = false;
  #bootstrappedOnce = false;
  #activeSessionGen = 0;
  #disposed = false;
  #unlistenFsChanged: (() => void) | null = null;

  constructor(deps: WorkspaceControllerDeps = {}) {
    super(INITIAL_WORKSPACE_STATE);
    this.#vault = deps.vault ?? vaultApi;
    this.#confirm =
      deps.confirm ??
      ((message: string) =>
        typeof window !== "undefined"
          ? Promise.resolve(window.confirm(message))
          : true);
    this.#pickFolderDialog = deps.pickFolderDialog;
    this.#getPreserveUntouchedBlocks =
      deps.getPreserveUntouchedBlocks ?? (() => true);
    this.#onExitZenMode = deps.onExitZenMode;
    this.#onBeforeSwitchVault = deps.onBeforeSwitchVault;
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
        getCurrentViewMode: () => this.getState().viewMode,
        getTab: (path) => this.getState().tabs[path],
        getAllTabs: () => this.getState().tabs,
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
    return {
      content: active?.rawMarkdown ?? "",
      contentHash: active?.contentHash ?? null,
    };
  };

  applyRestoredDocument = async (payload: DocPayload): Promise<void> => {
    const vaultPath = this.getState().vaultInfo?.path;
    if (!vaultPath) return;

    this.#saves.cancel(payload.path);
    await this.refreshTree(vaultPath);

    const currentTabs = this.getState().tabs;
    const existing = currentTabs[payload.path];
    const nextRevision = existing ? existing.externalRevision + 1 : 0;
    const rebuiltTab = buildTabState(
      payload.path,
      payload.content,
      payload.contentHash,
      nextRevision,
    );

    if (existing && this.getState().tabOrder.includes(payload.path)) {
      this.setState({
        tabs: {
          ...this.getState().tabs,
          [payload.path]: rebuiltTab,
        },
        activeTabPath: payload.path,
        activeHeadingIdx: 0,
      });
    } else {
      const currentActive = this.getState().activeTabPath;
      if (currentActive && !isDraftTabId(currentActive)) {
        this.#syncSourceTabBeforeLeaving(currentActive);
        await this.flushTabSave(currentActive);
      }
      const { nextOrder, evictedPath } = resolveTabOrderOnOpen(
        this.getState().tabOrder,
        this.getState().activeTabPath,
        payload.path,
        { newTab: false, preserveActive: false },
      );
      const nextTabs = {
        ...this.getState().tabs,
        [payload.path]: rebuiltTab,
      };
      if (evictedPath && evictedPath !== payload.path) {
        this.#saves.cancel(evictedPath);
        delete nextTabs[evictedPath];
      }
      this.#setTabOrderAndPersist(nextOrder, {
        tabs: nextTabs,
        activeTabPath: payload.path,
        pendingOpenPath: null,
        pendingSearchHighlight: null,
        activeHeadingIdx: 0,
      });
    }

    void this.#vault.setLastDoc(vaultPath, payload.path);
    this.#onToast?.(
      i18n.t("history.restoredToast", { name: noteDisplayName(payload.path) }),
    );
  };

  confirmCanCloseWindow = async (): Promise<boolean> => {
    await this.flushAllPendingSaves();
    const unsaved = Object.values(this.getState().tabs).filter(
      (tab) => tab.conflict || tab.dirty,
    );
    if (unsaved.length === 0) return true;

    const names = unsaved
      .map((tab) => `"${noteDisplayName(tab.path)}"`)
      .join(", ");
    const hasConflict = unsaved.some((tab) => tab.conflict);
    const message = hasConflict
      ? unsaved.length === 1
        ? i18n.t("app.confirmQuitConflictOne", { names })
        : i18n.t("app.confirmQuitConflictMany", { names })
      : i18n.t("app.confirmQuitSaveFailed", { names });
    const confirmed = await this.#confirm(message);
    if (!confirmed) {
      this.setState({ activeTabPath: unsaved[0].path });
      return false;
    }
    return true;
  };

  bootstrap = async (): Promise<void> => {
    const gen = ++this.#openVaultGen;
    this.#vaultHydrating = true;
    try {
      const payload = await this.#vault.bootstrap();
      if (this.#disposed || gen !== this.#openVaultGen) return;

      this.#startupMetrics.rustBootstrapMs = payload.rustElapsedMs;
      this.#startupMetrics.bootstrapResolvedMs = Math.round(this.#nowMs());

      if (!payload.vault) {
        this.setState({ recentVaults: payload.recentVaults });
        return;
      }

      this.#saves.clearSeq();
      this.#onExitZenMode?.();

      const initialTabs: Record<string, OpenTabState> = {};
      if (payload.activeDoc) {
        initialTabs[payload.activeDoc.path] = buildTabState(
          payload.activeDoc.path,
          payload.activeDoc.content,
          payload.activeDoc.contentHash,
        );
      }

      this.setState({
        recentVaults: payload.recentVaults,
        vaultInfo: payload.vault,
        tree: payload.tree,
        pendingDelete: null,
        tabs: initialTabs,
        tabOrder: payload.openTabs,
        activeTabPath: payload.activeDoc?.path ?? null,
        activeHeadingIdx: 0,
      });
    } catch (bootstrapError) {
      if (!this.#disposed && gen === this.#openVaultGen) {
        this.setState({ error: String(bootstrapError) });
      }
    } finally {
      if (gen === this.#openVaultGen) {
        this.#vaultHydrating = false;
      }
      if (!this.#disposed) {
        this.setState({ bootstrapping: false });
      }
    }
  };

  pickDirectory = async (): Promise<string | null> => {
    if (!this.#pickFolderDialog) return null;
    this.setState({ error: null });
    try {
      const selected = await this.#pickFolderDialog();
      return typeof selected === "string" ? selected : null;
    } catch (pickError) {
      this.setState({ error: String(pickError) });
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

  async #prepareVaultTransition(
    gen: number,
    nextTargetPath: string | null,
  ): Promise<boolean> {
    await this.flushAllPendingSaves();
    if (this.#disposed || gen !== this.#openVaultGen) return false;

    const unsaved = Object.values(this.getState().tabs).filter(
      (tab) => tab.conflict || tab.dirty,
    );
    if (unsaved.length > 0) {
      const hasConflict = unsaved.some((tab) => tab.conflict);
      const message = hasConflict
        ? unsaved.length === 1
          ? i18n.t("app.confirmSwitchVaultConflictOne")
          : i18n.t("app.confirmSwitchVaultConflictMany", {
              count: unsaved.length,
            })
        : unsaved.length === 1
          ? i18n.t("app.confirmSwitchVaultSaveFailedOne")
          : i18n.t("app.confirmSwitchVaultSaveFailedMany", {
              count: unsaved.length,
            });
      const confirmed = await this.#confirm(message);
      if (this.#disposed || gen !== this.#openVaultGen) return false;
      if (!confirmed) {
        this.setState({ activeTabPath: unsaved[0].path });
        return false;
      }
      this.#saves.cancel();
    }

    const previousVaultPath = this.getState().vaultInfo?.path ?? null;
    if (
      previousVaultPath &&
      !isSameVaultPath(previousVaultPath, nextTargetPath) &&
      this.#onBeforeSwitchVault
    ) {
      await this.#onBeforeSwitchVault(previousVaultPath).catch(() => {});
      if (this.#disposed || gen !== this.#openVaultGen) return false;
    }

    return true;
  }

  async #activateOpenedVault(gen: number, path: string): Promise<boolean> {
    this.setState({ error: null });
    this.#vaultHydrating = true;
    try {
      const info = await this.#vault.open(path);
      if (this.#disposed || gen !== this.#openVaultGen) return false;

      const [nextTree, recent, savedTabs, lastDoc] = await Promise.all([
        this.#vault.listTree(info.path),
        this.#vault.recent(),
        this.#vault.getOpenTabs(info.path),
        this.#vault.getLastDoc(info.path),
      ]);
      if (this.#disposed || gen !== this.#openVaultGen) return false;

      const syncedRecent = recent.some((p) => isSameVaultPath(p, info.path))
        ? recent
        : [info.path, ...recent];

      this.#saves.clearSeq();
      this.#onExitZenMode?.();

      const validSavedTabs = Array.from(
        new Set(savedTabs.filter((p) => treeContainsFile(nextTree, p))),
      );
      if (
        lastDoc &&
        treeContainsFile(nextTree, lastDoc) &&
        !validSavedTabs.includes(lastDoc)
      ) {
        validSavedTabs.push(lastDoc);
      }

      if (validSavedTabs.length > 0) {
        const initialActive =
          lastDoc && validSavedTabs.includes(lastDoc)
            ? lastDoc
            : validSavedTabs[0];

        // Only read and parse the active document immediately; background tabs hydrate lazily on demand.
        let activeTabState: OpenTabState | null = null;
        try {
          const payload = await this.#vault.readDoc(info.path, initialActive);
          if (this.#disposed || gen !== this.#openVaultGen) return false;
          activeTabState = buildTabState(
            payload.path,
            payload.content,
            payload.contentHash,
          );
        } catch {
          if (this.#disposed || gen !== this.#openVaultGen) return false;
        }

        const restoredTabs: Record<string, OpenTabState> = activeTabState
          ? { [activeTabState.path]: activeTabState }
          : {};
        const resolvedActive = activeTabState?.path ?? null;

        this.setState({
          vaultInfo: info,
          tree: nextTree,
          recentVaults: syncedRecent,
          pendingDelete: null,
          missingLinkTarget: null,
          tabs: restoredTabs,
          tabOrder: validSavedTabs,
          activeTabPath: resolvedActive,
          activeHeadingIdx: 0,
        });
        void this.#vault.setOpenTabs(info.path, validSavedTabs);
        void this.#vault.setLastDoc(info.path, resolvedActive);
      } else {
        this.setState({
          vaultInfo: info,
          tree: nextTree,
          recentVaults: syncedRecent,
          pendingDelete: null,
          missingLinkTarget: null,
          tabs: {},
          tabOrder: [],
          activeTabPath: null,
          activeHeadingIdx: 0,
        });
        const first = findFirstFile(nextTree);
        if (first) {
          await this.openDocument(first);
        }
      }
      return true;
    } catch (openError) {
      if (!this.#disposed && gen === this.#openVaultGen) {
        this.setState({
          error: i18n.t("app.couldNotOpenFolder", {
            detail: String(openError),
          }),
        });
      }
      return false;
    } finally {
      if (gen === this.#openVaultGen) {
        this.#vaultHydrating = false;
        this.#persistTabOrderIfReady();
      }
    }
  }

  openVault = async (path: string): Promise<boolean> => {
    const gen = ++this.#openVaultGen;
    if (!(await this.#prepareVaultTransition(gen, path))) {
      return false;
    }
    return this.#activateOpenedVault(gen, path);
  };

  createVault = async (parentDir: string, name: string): Promise<boolean> => {
    if (!this.#vault.create) return false;
    const gen = ++this.#openVaultGen;
    if (!(await this.#prepareVaultTransition(gen, null))) {
      return false;
    }

    this.setState({ error: null });
    this.#vaultHydrating = true;
    try {
      const info = await this.#vault.create(parentDir, name);
      if (this.#disposed || gen !== this.#openVaultGen) return false;

      const [nextTree, recent] = await Promise.all([
        this.#vault.listTree(info.path),
        this.#vault.recent(),
      ]);
      if (this.#disposed || gen !== this.#openVaultGen) return false;

      const syncedRecent = recent.some((p) => isSameVaultPath(p, info.path))
        ? recent
        : [info.path, ...recent];

      this.#saves.clearSeq();
      this.#onExitZenMode?.();

      this.setState({
        vaultInfo: info,
        tree: nextTree,
        recentVaults: syncedRecent,
        pendingDelete: null,
        missingLinkTarget: null,
        tabs: {},
        tabOrder: [],
        activeTabPath: null,
        pendingOpenPath: null,
        pendingSearchHighlight: null,
        activeHeadingIdx: 0,
      });
      return true;
    } catch (createError) {
      if (!this.#disposed && gen === this.#openVaultGen) {
        this.setState({
          error: i18n.t("app.couldNotOpenFolder", {
            detail: String(createError),
          }),
        });
      }
      return false;
    } finally {
      if (gen === this.#openVaultGen) {
        this.#vaultHydrating = false;
      }
    }
  };

  closeVault = async (): Promise<boolean> => {
    if (!this.getState().vaultInfo) return true;
    const gen = ++this.#openVaultGen;
    if (!(await this.#prepareVaultTransition(gen, null))) {
      return false;
    }

    this.setState({ error: null });
    try {
      await this.#vault.close?.();
      const recent = await this.#vault.recent();
      if (this.#disposed || gen !== this.#openVaultGen) return false;

      this.#saves.clearSeq();
      this.#onExitZenMode?.();

      this.setState({
        vaultInfo: null,
        recentVaults: recent,
        tree: [],
        tabs: {},
        tabOrder: [],
        activeTabPath: null,
        pendingOpenPath: null,
        pendingSearchHighlight: null,
        missingLinkTarget: null,
        pendingDelete: null,
        activeHeadingIdx: 0,
      });
      return true;
    } catch (closeError) {
      if (!this.#disposed && gen === this.#openVaultGen) {
        this.setState({ error: String(closeError) });
      }
      return false;
    }
  };

  removeRecentVault = async (targetPath: string): Promise<boolean> => {
    const normalizedTarget = trimTrailingPathSeparators(targetPath);
    const activePath = this.getState().vaultInfo?.path ?? null;
    const isRemovingActive = isSameVaultPath(activePath, normalizedTarget);

    if (!isRemovingActive) {
      try {
        const rawNext = this.#vault.removeRecent
          ? await this.#vault.removeRecent(normalizedTarget)
          : this.getState().recentVaults;
        const nextRecent = rawNext.filter(
          (p) => !isSameVaultPath(p, normalizedTarget),
        );
        this.setState({ recentVaults: nextRecent });
        return true;
      } catch (removeError) {
        this.setState({ error: String(removeError) });
        return false;
      }
    }

    const fallbackNext =
      this.getState().recentVaults.find(
        (p) => !isSameVaultPath(p, normalizedTarget),
      ) ?? null;
    const gen = ++this.#openVaultGen;
    if (!(await this.#prepareVaultTransition(gen, fallbackNext))) {
      return false;
    }

    this.setState({ error: null });
    try {
      const rawNext = this.#vault.removeRecent
        ? await this.#vault.removeRecent(normalizedTarget)
        : this.getState().recentVaults;
      const nextRecent = rawNext.filter(
        (p) => !isSameVaultPath(p, normalizedTarget),
      );
      if (this.#disposed || gen !== this.#openVaultGen) return false;

      const nextVaultPath = nextRecent[0] ?? null;
      if (nextVaultPath) {
        const switched = await this.#activateOpenedVault(gen, nextVaultPath);
        if (switched) {
          return true;
        }
        if (this.#disposed || gen !== this.#openVaultGen) return false;
      }

      await this.#vault.close?.();
      if (this.#disposed || gen !== this.#openVaultGen) return false;

      this.#saves.clearSeq();
      this.#onExitZenMode?.();

      this.setState({
        vaultInfo: null,
        recentVaults: nextRecent,
        tree: [],
        tabs: {},
        tabOrder: [],
        activeTabPath: null,
        pendingOpenPath: null,
        pendingSearchHighlight: null,
        missingLinkTarget: null,
        pendingDelete: null,
        activeHeadingIdx: 0,
      });
      return true;
    } catch (removeError) {
      if (!this.#disposed && gen === this.#openVaultGen) {
        this.setState({ error: String(removeError) });
      }
      return false;
    }
  };

  revealVaultInFileManager = (targetPath: string): void => {
    if (this.#vault.revealVault) {
      void this.#vault
        .revealVault(targetPath)
        .catch((err) => this.setState({ error: String(err) }));
      return;
    }
    if (isSameVaultPath(this.getState().vaultInfo?.path, targetPath)) {
      this.revealEntry();
    }
  };

  refreshTree = async (vaultPath?: string): Promise<TreeNode[]> => {
    const targetVault = vaultPath ?? this.getState().vaultInfo?.path;
    if (!targetVault) return [];
    try {
      const nextTree = await this.#vault.listTree(targetVault);
      if (this.getState().vaultInfo?.path === targetVault) {
        this.setState({ tree: nextTree });
      }
      return nextTree;
    } catch (listError) {
      this.setState({ error: String(listError) });
      return [];
    }
  };

  openNewBlankTab = async (): Promise<void> => {
    if (!this.getState().vaultInfo) return;
    this.setState({ pendingOpenPath: null });
    const currentActive = this.getState().activeTabPath;
    if (currentActive && !isDraftTabId(currentActive)) {
      this.#syncSourceTabBeforeLeaving(currentActive);
      await this.flushTabSave(currentActive);
    }
    this.#onExitZenMode?.();

    const draftId = createDraftTabId(++this.#draftTabSeq);
    const { nextOrder, nextActive } = resolveTabOrderOnNewDraftTab(
      this.getState().tabOrder,
      draftId,
    );
    this.#setTabOrderAndPersist(nextOrder, {
      activeTabPath: nextActive,
      activeHeadingIdx: 0,
    });
  };

  clearPendingSearchHighlight = (seq?: number): void => {
    const current = this.getState().pendingSearchHighlight;
    if (!current) return;
    if (seq !== undefined && current.seq !== seq) return;
    this.setState({ pendingSearchHighlight: null });
  };

  clearMissingLinkTarget = (): void => {
    if (this.getState().missingLinkTarget) {
      this.setState({ missingLinkTarget: null });
    }
  };

  createMissingLinkedNote = async (): Promise<boolean> => {
    const target = this.getState().missingLinkTarget;
    if (!target) return false;
    this.setState({ missingLinkTarget: null });
    const slashIdx = target.path.lastIndexOf("/");
    const parentDir = slashIdx === -1 ? "" : target.path.slice(0, slashIdx);
    const fileName =
      slashIdx === -1 ? target.path : target.path.slice(slashIdx + 1);
    return this.createEntry(parentDir, "file", fileName);
  };

  openLinkedDocument = async (relPath: string): Promise<string | null> => {
    const vaultPath = this.getState().vaultInfo?.path;
    if (!vaultPath) return null;

    if (this.getState().tabs[relPath]) {
      this.clearMissingLinkTarget();
      await this.openDocument(relPath);
      return this.getState().activeTabPath === relPath ? relPath : null;
    }

    const matchedInTree = findTreeFilePathCaseInsensitive(
      this.getState().tree,
      relPath,
    );
    if (matchedInTree) {
      this.clearMissingLinkTarget();
      await this.openDocument(matchedInTree);
      return this.getState().activeTabPath === matchedInTree
        ? matchedInTree
        : null;
    }

    // Re-check disk tree once in case an external tool just created the linked file before watcher debounce fired.
    const refreshedTree = await this.refreshTree(vaultPath);
    const matchedAfterRefresh = findTreeFilePathCaseInsensitive(
      refreshedTree,
      relPath,
    );
    if (matchedAfterRefresh) {
      this.clearMissingLinkTarget();
      await this.openDocument(matchedAfterRefresh);
      return this.getState().activeTabPath === matchedAfterRefresh
        ? matchedAfterRefresh
        : null;
    }

    this.setState({
      missingLinkTarget: { path: relPath },
      error: null,
    });
    return null;
  };

  openDocument = async (
    relPath: string,
    options?: { newTab?: boolean; highlightTerm?: string },
  ): Promise<void> => {
    const vaultPath = this.getState().vaultInfo?.path;
    if (!vaultPath || !isMarkdownPath(relPath)) return;

    const trimmedTerm = options?.highlightTerm?.trim() ?? "";
    const makeHighlight = (targetPath: string) =>
      trimmedTerm
        ? {
            path: targetPath,
            term: trimmedTerm,
            seq: ++this.#searchHighlightSeq,
          }
        : null;

    const currentActive = this.getState().activeTabPath;
    if (
      this.getState().tabs[relPath] &&
      this.getState().tabOrder.includes(relPath)
    ) {
      const nextHighlight = makeHighlight(relPath);
      if (currentActive === relPath) {
        this.setState({
          pendingOpenPath: null,
          ...(nextHighlight ? { pendingSearchHighlight: nextHighlight } : {}),
        });
        return;
      }
      this.setState({ pendingOpenPath: null });
      if (currentActive && !isDraftTabId(currentActive)) {
        this.#syncSourceTabBeforeLeaving(currentActive);
        await this.flushTabSave(currentActive);
      }
      const { nextOrder } = resolveTabOrderOnOpen(
        this.getState().tabOrder,
        this.getState().activeTabPath,
        relPath,
        { newTab: options?.newTab },
      );
      this.#setTabOrderAndPersist(nextOrder, {
        activeTabPath: relPath,
        activeHeadingIdx: 0,
        pendingSearchHighlight: nextHighlight,
      });
      void this.#vault.setLastDoc(vaultPath, relPath);
      return;
    }

    const docGen = ++this.#openDocGen;
    this.setState({
      pendingOpenPath: relPath,
      missingLinkTarget: null,
      error: null,
    });
    const shouldFlushPrevious = Boolean(
      currentActive &&
      currentActive !== relPath &&
      !isDraftTabId(currentActive),
    );
    if (shouldFlushPrevious && currentActive) {
      this.#syncSourceTabBeforeLeaving(currentActive);
    }

    try {
      const [, payload] = await Promise.all([
        shouldFlushPrevious && currentActive
          ? this.flushTabSave(currentActive)
          : Promise.resolve(),
        this.#vault.readDoc(vaultPath, relPath),
      ]);
      if (
        this.#disposed ||
        this.getState().vaultInfo?.path !== vaultPath ||
        docGen !== this.#openDocGen
      ) {
        return;
      }

      const tabState = buildTabState(
        payload.path,
        payload.content,
        payload.contentHash,
      );
      const latestActive = this.getState().activeTabPath;
      const activeState =
        latestActive && !isDraftTabId(latestActive)
          ? this.getState().tabs[latestActive]
          : undefined;
      const preserveActive = Boolean(
        activeState?.conflict || activeState?.dirty,
      );
      const { nextOrder, evictedPath } = resolveTabOrderOnOpen(
        this.getState().tabOrder,
        latestActive,
        payload.path,
        {
          newTab: options?.newTab,
          preserveActive,
        },
      );

      const nextTabs = { ...this.getState().tabs, [payload.path]: tabState };
      if (evictedPath && evictedPath !== payload.path) {
        this.#saves.cancel(evictedPath);
        delete nextTabs[evictedPath];
      }

      this.#setTabOrderAndPersist(nextOrder, {
        tabs: nextTabs,
        activeTabPath: payload.path,
        pendingOpenPath: null,
        pendingSearchHighlight: makeHighlight(payload.path),
        activeHeadingIdx: 0,
      });
      void this.#vault.setLastDoc(vaultPath, payload.path);
    } catch (readError) {
      if (
        !this.#disposed &&
        this.getState().vaultInfo?.path === vaultPath &&
        docGen === this.#openDocGen
      ) {
        this.setState({
          pendingOpenPath: null,
          error: String(readError),
        });
      }
    }
  };

  activateTab = async (path: string): Promise<void> => {
    const vault = this.getState().vaultInfo?.path;
    const currentActive = this.getState().activeTabPath;
    this.setState({ pendingOpenPath: null });

    if (isDraftTabId(path)) {
      if (currentActive === path) return;
      if (currentActive && !isDraftTabId(currentActive)) {
        this.#syncSourceTabBeforeLeaving(currentActive);
        await this.flushTabSave(currentActive);
      }
      this.setState({ activeTabPath: path, activeHeadingIdx: 0 });
      return;
    }

    if (!this.getState().tabs[path]) {
      if (vault) {
        await this.openDocument(path);
      }
      return;
    }

    if (currentActive === path) return;
    if (currentActive && !isDraftTabId(currentActive)) {
      this.#syncSourceTabBeforeLeaving(currentActive);
      await this.flushTabSave(currentActive);
    }
    this.setState({ activeTabPath: path, activeHeadingIdx: 0 });
    if (vault) {
      void this.#vault.setLastDoc(vault, path);
    }
  };

  closeTab = async (
    path: string,
    skipConflictPrompt = false,
  ): Promise<void> => {
    const closingDraft = isDraftTabId(path);
    if (!closingDraft) {
      await this.flushTabSave(path);
      const tab = this.getState().tabs[path];
      if (!skipConflictPrompt && (tab?.conflict || tab?.dirty)) {
        const message = tab.conflict
          ? i18n.t("app.confirmCloseTabConflict", {
              name: noteDisplayName(path),
            })
          : i18n.t("app.confirmCloseTabSaveFailed", {
              name: noteDisplayName(path),
            });
        const confirmed = await this.#confirm(message);
        if (!confirmed) {
          this.setState({ activeTabPath: path });
          return;
        }
        this.#saves.cancel(path);
      }
    }

    const order = this.getState().tabOrder;
    const idx = order.indexOf(path);
    if (idx === -1) return;

    const nextOrder = order.filter((p) => p !== path);
    const nextTabs = { ...this.getState().tabs };
    if (!closingDraft) {
      delete nextTabs[path];
    }

    const wasActive = this.getState().activeTabPath === path;
    if (!wasActive) {
      this.#setTabOrderAndPersist(nextOrder, { tabs: nextTabs });
      return;
    }

    const nextActive = nextOrder[Math.min(idx, nextOrder.length - 1)] ?? null;
    this.#setTabOrderAndPersist(nextOrder, {
      tabs: nextTabs,
      activeTabPath: nextActive,
      activeHeadingIdx: 0,
    });

    const vault = this.getState().vaultInfo?.path;
    if (vault) {
      if (nextActive && !isDraftTabId(nextActive)) {
        void this.#vault.setLastDoc(vault, nextActive);
        if (!this.getState().tabs[nextActive]) {
          void this.openDocument(nextActive);
        }
      } else if (!nextActive) {
        void this.#vault.setLastDoc(vault, null);
      }
    }
    if (!nextActive || isDraftTabId(nextActive)) {
      this.#onExitZenMode?.();
    }
  };

  reorderTabs = (
    draggedPath: string,
    targetPath: string,
    placement: "before" | "after",
  ): void => {
    const currentOrder = this.getState().tabOrder;
    const nextOrder = reorderTabOrder(
      currentOrder,
      draggedPath,
      targetPath,
      placement,
    );
    if (
      nextOrder.length === currentOrder.length &&
      nextOrder.every((id, idx) => id === currentOrder[idx])
    ) {
      return;
    }
    this.#setTabOrderAndPersist(nextOrder);
  };

  closeOtherTabs = async (keepPath: string): Promise<void> => {
    const toClose = collectOtherTabPaths(this.getState().tabOrder, keepPath);
    if (toClose.length === 0) return;
    if (this.getState().activeTabPath !== keepPath) {
      await this.activateTab(keepPath);
    }
    for (const path of toClose) {
      const beforeLen = this.getState().tabOrder.length;
      await this.closeTab(path);
      if (this.getState().tabOrder.length === beforeLen) {
        break;
      }
    }
  };

  closeTabsToRight = async (anchorPath: string): Promise<void> => {
    const toClose = collectTabsToRightPaths(
      this.getState().tabOrder,
      anchorPath,
    );
    if (toClose.length === 0) return;
    const currentActive = this.getState().activeTabPath;
    if (currentActive && toClose.includes(currentActive)) {
      await this.activateTab(anchorPath);
    }
    for (const path of toClose) {
      const beforeLen = this.getState().tabOrder.length;
      await this.closeTab(path);
      if (this.getState().tabOrder.length === beforeLen) {
        break;
      }
    }
  };

  switchViewMode = (nextMode: ViewMode): void => {
    const prevMode = this.getState().viewMode;
    if (nextMode === prevMode) return;

    const activePath = this.getState().activeTabPath;
    const current = activePath ? this.getState().tabs[activePath] : null;
    let nextTabs = this.getState().tabs;

    if (current && prevMode === "source" && nextMode !== "source") {
      const parsed = parseMarkdownDocument(current.rawMarkdown);
      nextTabs = {
        ...nextTabs,
        [current.path]: {
          ...current,
          rawFrontmatter: parsed.rawFrontmatter,
          frontmatterData: parsed.frontmatterData,
          frontmatterError: parsed.frontmatterError,
          lineEnding: parsed.lineEnding,
          blockMap: parsed.blockMap,
          doc: parsed.doc,
          externalRevision: current.externalRevision + 1,
        },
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
    });
  };

  reloadActiveFromDisk = async (): Promise<void> => {
    const vault = this.getState().vaultInfo?.path;
    const path = this.getState().activeTabPath;
    const current = path ? this.getState().tabs[path] : null;
    if (!vault || !current) return;

    this.#saves.cancel(current.path);
    try {
      const diskDoc = await this.#vault.readDoc(vault, current.path);
      if (this.getState().vaultInfo?.path !== vault) return;
      const reloaded = buildTabState(
        diskDoc.path,
        diskDoc.content,
        diskDoc.contentHash,
        current.externalRevision + 1,
      );
      this.setState({
        tabs: {
          ...this.getState().tabs,
          [diskDoc.path]: reloaded,
        },
      });
    } catch (readError) {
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
    });
    await this.flushTabSave(current.path, true);
  };

  createEntry = async (
    parentDir: string,
    kind: "file" | "folder",
    name: string,
  ): Promise<boolean> => {
    const vault = this.getState().vaultInfo?.path;
    if (!vault) return false;
    this.setState({ error: null });

    const rel = parentDir ? `${parentDir}/${name}` : name;
    try {
      if (kind === "folder") {
        await this.#vault.createFolder(vault, rel);
        await this.refreshTree(vault);
        return false;
      }
      const stem = name.replace(/\.(md|markdown)$/i, "");
      const created = await this.#vault.createDoc(vault, rel, `# ${stem}\n\n`);
      await this.refreshTree(vault);
      await this.openDocument(created.path);
      this.setState({ viewMode: "edit", noteLocked: false });
      return true;
    } catch (createError) {
      this.setState({ error: String(createError) });
      return false;
    }
  };

  renameEntry = async (
    oldPath: string,
    newName: string,
    isFolder: boolean,
  ): Promise<void> => {
    const vault = this.getState().vaultInfo?.path;
    if (!vault) return;
    this.setState({ error: null });

    const slash = oldPath.lastIndexOf("/");
    const parent = slash === -1 ? "" : oldPath.slice(0, slash);
    const finalName = resolveRenamedFileName(oldPath, newName, isFolder);
    const newPath = parent ? `${parent}/${finalName}` : finalName;
    if (newPath === oldPath) return;

    await this.flushAllPendingSaves();
    try {
      const renamed = await this.#vault.renameEntry(vault, oldPath, newPath);
      this.#remapOpenTabsPath(oldPath, renamed, isFolder);
      await this.refreshTree(vault);
    } catch (renameError) {
      this.setState({ error: String(renameError) });
    }
  };

  moveEntry = async (oldPath: string, targetFolder: string): Promise<void> => {
    const vault = this.getState().vaultInfo?.path;
    if (!vault) return;
    this.setState({ error: null });

    const name = oldPath.split("/").pop() ?? oldPath;
    const newPath = targetFolder ? `${targetFolder}/${name}` : name;
    if (newPath === oldPath) return;

    await this.flushAllPendingSaves();
    try {
      const moved = await this.#vault.renameEntry(vault, oldPath, newPath);
      const isFolder = !isMarkdownPath(oldPath) && !isImagePath(oldPath);
      this.#remapOpenTabsPath(oldPath, moved, isFolder);
      await this.refreshTree(vault);
    } catch (moveError) {
      this.setState({ error: String(moveError) });
    }
  };

  requestDeleteEntry = (
    path: string,
    displayName: string,
    isFolder: boolean,
  ): void => {
    const { vaultInfo, tree, tabOrder, tabs } = this.getState();
    if (!vaultInfo) return;
    const counts = isFolder
      ? countFolderDescendants(tree, path)
      : { notes: 0, images: 0, folders: 0 };
    const hasUnsavedChanges = tabOrder.some(
      (p) =>
        (p === path || (isFolder && p.startsWith(`${path}/`))) &&
        Boolean(tabs[p]?.dirty),
    );
    this.setState({
      pendingDelete: {
        path,
        displayName,
        isFolder,
        isImage: !isFolder && isImagePath(path),
        nestedNoteCount: counts.notes,
        nestedImageCount: counts.images,
        nestedFolderCount: counts.folders,
        hasUnsavedChanges,
      },
    });
  };

  cancelDeleteEntry = (): void => {
    if (!this.getState().deletingEntry) {
      this.setState({ pendingDelete: null });
    }
  };

  confirmDeleteEntry = async (): Promise<void> => {
    const vault = this.getState().vaultInfo?.path;
    const target = this.getState().pendingDelete;
    if (!vault || !target || this.getState().deletingEntry) return;

    const { path, displayName, isFolder } = target;
    const affected = this.getState().tabOrder.filter(
      (p) => p === path || (isFolder && p.startsWith(`${path}/`)),
    );
    for (const p of affected) {
      this.#saves.cancel(p);
    }

    this.setState({ deletingEntry: true, error: null });
    try {
      await this.#vault.deleteEntry(vault, path);
      this.setState({ pendingDelete: null });
      await this.refreshTree(vault);

      if (affected.length > 0) {
        const affectedSet = new Set(affected);
        const remaining = this.getState().tabOrder.filter(
          (p) => !affectedSet.has(p),
        );
        const nextTabs = { ...this.getState().tabs };
        for (const p of affected) delete nextTabs[p];

        const activeWasAffected = Boolean(
          this.getState().activeTabPath &&
          affectedSet.has(this.getState().activeTabPath!),
        );
        if (activeWasAffected) {
          const nextActive = remaining[0] ?? null;
          this.#setTabOrderAndPersist(remaining, {
            tabs: nextTabs,
            activeTabPath: nextActive,
          });
          if (nextActive && !isDraftTabId(nextActive)) {
            void this.#vault.setLastDoc(vault, nextActive);
            if (!this.getState().tabs[nextActive]) {
              void this.openDocument(nextActive);
            }
          } else if (!nextActive) {
            void this.#vault.setLastDoc(vault, null);
          }
        } else {
          this.#setTabOrderAndPersist(remaining, { tabs: nextTabs });
        }
      }

      this.#onToast?.(i18n.t("app.movedToTrashToast", { name: displayName }));
    } catch (deleteError) {
      this.setState({
        pendingDelete: null,
        error: String(deleteError),
      });
    } finally {
      this.setState({ deletingEntry: false });
    }
  };

  revealEntry = (path?: string): void => {
    const vault = this.getState().vaultInfo?.path;
    if (!vault) return;
    void this.#vault
      .revealEntry(vault, path)
      .catch((err) => this.setState({ error: String(err) }));
  };

  saveImageAsset = async (base64Data: string, ext: string): Promise<string> => {
    const vault = this.getState().vaultInfo?.path;
    const docPath = this.getState().activeTabPath;
    if (!vault || !docPath || isDraftTabId(docPath)) {
      const msg = i18n.t("app.noActiveDocument");
      this.setState({ error: msg });
      throw new Error(msg);
    }
    try {
      const markdownRel = await this.#vault.saveAsset(
        vault,
        docPath,
        base64Data,
        ext,
      );
      void this.refreshTree(vault);
      return markdownRel;
    } catch (err) {
      this.setState({ error: String(err) });
      throw err;
    }
  };

  pasteNativeClipboardImages = async (): Promise<string[]> => {
    if (!this.#vault.pasteClipboardAssets) return [];
    const vault = this.getState().vaultInfo?.path;
    const docPath = this.getState().activeTabPath;
    if (!vault || !docPath || isDraftTabId(docPath)) {
      return [];
    }
    try {
      const saved = await this.#vault.pasteClipboardAssets(vault, docPath);
      if (saved.length > 0) {
        void this.refreshTree(vault);
      }
      return saved;
    } catch (err) {
      this.setState({ error: String(err) });
      throw err;
    }
  };

  importImageAssets = async (
    filePaths: string[],
    expectedDocPath?: string,
  ): Promise<string[]> => {
    if (!this.#vault.importAssetFiles || filePaths.length === 0) return [];
    const vault = this.getState().vaultInfo?.path;
    const docPath = expectedDocPath ?? this.getState().activeTabPath;
    if (
      !vault ||
      !docPath ||
      isDraftTabId(docPath) ||
      (expectedDocPath && this.getState().activeTabPath !== expectedDocPath)
    ) {
      return [];
    }
    try {
      const saved = await this.#vault.importAssetFiles(
        vault,
        docPath,
        filePaths,
      );
      if (saved.length > 0) {
        void this.refreshTree(vault);
      }
      return saved;
    } catch (err) {
      this.setState({ error: String(err) });
      throw err;
    }
  };

  handleFsChanged = (event: FsChangedEvent): void => {
    const vaultPath = this.getState().vaultInfo?.path;
    if (!vaultPath) return;

    if (event.structural) {
      void this.refreshTree(vaultPath);
    }

    const openMap = this.getState().tabs;
    for (const changedPath of event.changedPaths) {
      const tab = openMap[changedPath];
      if (!tab) continue;

      void this.#vault
        .readDoc(vaultPath, changedPath)
        .then((diskDoc) => {
          if (this.#disposed || this.getState().vaultInfo?.path !== vaultPath) {
            return;
          }
          const latestTab = this.getState().tabs[changedPath];
          if (!latestTab || diskDoc.contentHash === latestTab.contentHash) {
            return;
          }

          if (!latestTab.dirty) {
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
          } else {
            this.setState({
              tabs: {
                ...this.getState().tabs,
                [diskDoc.path]: {
                  ...latestTab,
                  conflict: true,
                },
              },
            });
          }
        })
        .catch(() => {
          if (this.#disposed || this.getState().vaultInfo?.path !== vaultPath) {
            return;
          }
          const latestTab = this.getState().tabs[changedPath];
          if (!latestTab) return;
          if (!latestTab.dirty) {
            void this.closeTab(changedPath, true);
          } else {
            this.setState({
              tabs: {
                ...this.getState().tabs,
                [changedPath]: {
                  ...latestTab,
                  conflict: true,
                },
              },
            });
          }
        });
    }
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
    const parsed = parseMarkdownDocument(current.rawMarkdown);
    this.setState({
      tabs: {
        ...this.getState().tabs,
        [path]: {
          ...current,
          rawFrontmatter: parsed.rawFrontmatter,
          frontmatterData: parsed.frontmatterData,
          frontmatterError: parsed.frontmatterError,
          lineEnding: parsed.lineEnding,
          blockMap: parsed.blockMap,
          doc: parsed.doc,
          externalRevision: current.externalRevision + 1,
        },
      },
    });
  }

  #remapOpenTabsPath(
    oldPath: string,
    newPath: string,
    isFolder: boolean,
  ): void {
    const vault = this.getState().vaultInfo?.path;
    const matches = (p: string) =>
      p === oldPath || (isFolder && p.startsWith(`${oldPath}/`));
    const rewrite = (p: string) =>
      p === oldPath ? newPath : `${newPath}${p.slice(oldPath.length)}`;

    this.#saves.remapPath(matches, rewrite);

    const nextTabs: Record<string, OpenTabState> = {};
    for (const [key, tab] of Object.entries(this.getState().tabs)) {
      if (matches(key)) {
        const updated = rewrite(key);
        nextTabs[updated] = { ...tab, path: updated };
      } else {
        nextTabs[key] = tab;
      }
    }
    const nextOrder = this.getState().tabOrder.map((p) =>
      matches(p) ? rewrite(p) : p,
    );
    const currentActive = this.getState().activeTabPath;
    const nextActive =
      currentActive && matches(currentActive)
        ? rewrite(currentActive)
        : currentActive;

    this.#setTabOrderAndPersist(nextOrder, {
      tabs: nextTabs,
      activeTabPath: nextActive,
    });
    if (vault && currentActive && matches(currentActive)) {
      void this.#vault.setLastDoc(vault, nextActive);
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
