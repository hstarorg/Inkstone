import type { DocumentSaveCoordinator } from "@/features/workspace/save-coordinator";
import {
  buildTabState,
  type VaultGateway,
  type WorkspaceState,
} from "@/features/workspace/workspace-types";
import { i18n } from "@/i18n";
import {
  collectOtherTabPaths,
  collectTabsToRightPaths,
  createDraftTabId,
  isDraftTabId,
  reorderTabOrder,
  resolveTabOrderOnNewDraftTab,
  resolveTabOrderOnOpen,
} from "@/lib/tabs";
import { isMarkdownPath, noteDisplayName } from "@/lib/tree-utils";

export interface WorkspaceTabOpsHost {
  vault: VaultGateway;
  saves: DocumentSaveCoordinator;
  confirm: (message: string) => boolean | Promise<boolean>;
  onExitZenMode?: () => void;
  isDisposed: () => boolean;
  getState: () => WorkspaceState;
  setState: (patch: Partial<WorkspaceState>) => void;
  setTabOrderAndPersist: (
    nextOrder: string[],
    extraPatch?: Partial<WorkspaceState>,
  ) => void;
  syncSourceTabBeforeLeaving: (path: string | null) => void;
  flushTabSave: (path: string, forceOverwrite?: boolean) => Promise<void>;
}

export class WorkspaceTabCollaborator {
  readonly #host: WorkspaceTabOpsHost;
  #openDocGen = 0;
  #draftTabSeq = 0;
  #searchHighlightSeq = 0;

  constructor(host: WorkspaceTabOpsHost) {
    this.#host = host;
  }

  bumpOpenDocGen = (): void => {
    this.#openDocGen += 1;
  };

  #isActiveSession(vaultPath: string, docGen?: number): boolean {
    return (
      !this.#host.isDisposed() &&
      this.#host.getState().vaultInfo?.path === vaultPath &&
      (docGen === undefined || docGen === this.#openDocGen)
    );
  }

  clearPendingSearchHighlight = (seq?: number): void => {
    const current = this.#host.getState().pendingSearchHighlight;
    if (!current) return;
    if (seq !== undefined && current.seq !== seq) return;
    this.#host.setState({ pendingSearchHighlight: null });
  };

  openNewBlankTab = async (): Promise<void> => {
    const vaultPath = this.#host.getState().vaultInfo?.path;
    if (!vaultPath) return;
    const docGen = ++this.#openDocGen;
    this.#host.setState({ pendingOpenPath: null, missingLinkTarget: null });
    const currentActive = this.#host.getState().activeTabPath;
    if (currentActive && !isDraftTabId(currentActive)) {
      await this.#host.flushTabSave(currentActive);
      if (!this.#isActiveSession(vaultPath, docGen)) return;
      if (this.#host.getState().activeTabPath === currentActive) {
        this.#host.syncSourceTabBeforeLeaving(currentActive);
      }
    }
    this.#host.onExitZenMode?.();

    const draftId = createDraftTabId(++this.#draftTabSeq);
    const { nextOrder, nextActive } = resolveTabOrderOnNewDraftTab(
      this.#host.getState().tabOrder,
      draftId,
    );
    this.#host.setTabOrderAndPersist(nextOrder, {
      activeTabPath: nextActive,
      activeHeadingIdx: 0,
    });
  };

  openDocument = async (
    relPath: string,
    options?: { newTab?: boolean; highlightTerm?: string },
  ): Promise<void> => {
    const vaultPath = this.#host.getState().vaultInfo?.path;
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

    const currentActive = this.#host.getState().activeTabPath;
    if (
      this.#host.getState().tabs[relPath] &&
      this.#host.getState().tabOrder.includes(relPath)
    ) {
      const docGen = ++this.#openDocGen;
      const nextHighlight = makeHighlight(relPath);
      if (currentActive === relPath) {
        this.#host.setState({
          pendingOpenPath: null,
          missingLinkTarget: null,
          ...(nextHighlight ? { pendingSearchHighlight: nextHighlight } : {}),
        });
        return;
      }
      this.#host.setState({ pendingOpenPath: null, missingLinkTarget: null });
      if (currentActive && !isDraftTabId(currentActive)) {
        await this.#host.flushTabSave(currentActive);
        if (!this.#isActiveSession(vaultPath, docGen)) return;
        if (this.#host.getState().activeTabPath === currentActive) {
          this.#host.syncSourceTabBeforeLeaving(currentActive);
        }
      }
      const { nextOrder } = resolveTabOrderOnOpen(
        this.#host.getState().tabOrder,
        this.#host.getState().activeTabPath,
        relPath,
        { newTab: options?.newTab },
      );
      this.#host.setTabOrderAndPersist(nextOrder, {
        activeTabPath: relPath,
        activeHeadingIdx: 0,
        pendingSearchHighlight: nextHighlight,
      });
      void this.#host.vault.setLastDoc(vaultPath, relPath);
      return;
    }

    const docGen = ++this.#openDocGen;
    this.#host.setState({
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
      this.#host.syncSourceTabBeforeLeaving(currentActive);
    }

    try {
      const [, payload] = await Promise.all([
        shouldFlushPrevious && currentActive
          ? this.#host.flushTabSave(currentActive)
          : Promise.resolve(),
        this.#host.vault.readDoc(vaultPath, relPath),
      ]);
      if (!this.#isActiveSession(vaultPath, docGen)) {
        return;
      }

      const tabState = buildTabState(
        payload.path,
        payload.content,
        payload.contentHash,
      );
      const latestActive = this.#host.getState().activeTabPath;
      const activeState =
        latestActive && !isDraftTabId(latestActive)
          ? this.#host.getState().tabs[latestActive]
          : undefined;
      const preserveActive = Boolean(
        activeState?.conflict || activeState?.dirty,
      );
      const { nextOrder, evictedPath } = resolveTabOrderOnOpen(
        this.#host.getState().tabOrder,
        latestActive,
        payload.path,
        {
          newTab: options?.newTab,
          preserveActive,
        },
      );

      const nextTabs = {
        ...this.#host.getState().tabs,
        [payload.path]: tabState,
      };
      if (evictedPath && evictedPath !== payload.path) {
        this.#host.saves.cancel(evictedPath);
        delete nextTabs[evictedPath];
      }

      this.#host.setTabOrderAndPersist(nextOrder, {
        tabs: nextTabs,
        activeTabPath: payload.path,
        pendingOpenPath: null,
        pendingSearchHighlight: makeHighlight(payload.path),
        activeHeadingIdx: 0,
      });
      void this.#host.vault.setLastDoc(vaultPath, payload.path);
    } catch (readError) {
      if (this.#isActiveSession(vaultPath, docGen)) {
        this.#host.setState({
          pendingOpenPath: null,
          error: String(readError),
        });
      }
    }
  };

  activateTab = async (path: string): Promise<void> => {
    const vault = this.#host.getState().vaultInfo?.path;
    if (!vault) return;
    const currentActive = this.#host.getState().activeTabPath;
    const docGen = ++this.#openDocGen;
    this.#host.setState({ pendingOpenPath: null, missingLinkTarget: null });

    if (isDraftTabId(path)) {
      if (currentActive === path) return;
      if (currentActive && !isDraftTabId(currentActive)) {
        await this.#host.flushTabSave(currentActive);
        if (!this.#isActiveSession(vault, docGen)) return;
        if (this.#host.getState().activeTabPath === currentActive) {
          this.#host.syncSourceTabBeforeLeaving(currentActive);
        }
      }
      this.#host.setState({ activeTabPath: path, activeHeadingIdx: 0 });
      return;
    }

    if (!this.#host.getState().tabs[path]) {
      await this.openDocument(path, { newTab: true });
      return;
    }

    if (currentActive === path) return;
    if (currentActive && !isDraftTabId(currentActive)) {
      await this.#host.flushTabSave(currentActive);
      if (!this.#isActiveSession(vault, docGen)) return;
      if (this.#host.getState().activeTabPath === currentActive) {
        this.#host.syncSourceTabBeforeLeaving(currentActive);
      }
    }
    this.#host.setState({ activeTabPath: path, activeHeadingIdx: 0 });
    void this.#host.vault.setLastDoc(vault, path);
  };

  closeTab = async (
    path: string,
    skipConflictPrompt = false,
  ): Promise<void> => {
    const vaultPath = this.#host.getState().vaultInfo?.path;
    if (!vaultPath) return;
    if (
      this.#host.getState().pendingOpenPath === path ||
      this.#host.getState().activeTabPath === path
    ) {
      this.#openDocGen += 1;
    }
    const closingDraft = isDraftTabId(path);
    if (!closingDraft) {
      await this.#host.flushTabSave(path);
      if (!this.#isActiveSession(vaultPath)) return;
      const tab = this.#host.getState().tabs[path];
      if (!skipConflictPrompt && (tab?.conflict || tab?.dirty)) {
        const message = tab.conflict
          ? i18n.t("app.confirmCloseTabConflict", {
              name: noteDisplayName(path),
            })
          : i18n.t("app.confirmCloseTabSaveFailed", {
              name: noteDisplayName(path),
            });
        const confirmed = await this.#host.confirm(message);
        if (!this.#isActiveSession(vaultPath)) return;
        if (!confirmed) {
          const prevActive = this.#host.getState().activeTabPath;
          if (prevActive && prevActive !== path && !isDraftTabId(prevActive)) {
            this.#host.syncSourceTabBeforeLeaving(prevActive);
          }
          this.#host.setState({ activeTabPath: path });
          return;
        }
        this.#host.saves.cancel(path);
      }
    }

    const order = this.#host.getState().tabOrder;
    const idx = order.indexOf(path);
    if (idx === -1) return;

    const nextOrder = order.filter((p) => p !== path);
    const nextTabs = { ...this.#host.getState().tabs };
    if (!closingDraft) {
      this.#host.saves.invalidate(path);
      delete nextTabs[path];
    }

    const wasActive = this.#host.getState().activeTabPath === path;
    if (!wasActive) {
      this.#host.setTabOrderAndPersist(nextOrder, { tabs: nextTabs });
      return;
    }

    const nextActive = nextOrder[Math.min(idx, nextOrder.length - 1)] ?? null;
    this.#host.setTabOrderAndPersist(nextOrder, {
      tabs: nextTabs,
      activeTabPath: nextActive,
      missingLinkTarget: null,
      activeHeadingIdx: 0,
    });

    const vault = this.#host.getState().vaultInfo?.path;
    if (vault) {
      if (nextActive && !isDraftTabId(nextActive)) {
        void this.#host.vault.setLastDoc(vault, nextActive);
        if (!this.#host.getState().tabs[nextActive]) {
          void this.openDocument(nextActive);
        }
      } else if (!nextActive) {
        void this.#host.vault.setLastDoc(vault, null);
      }
    }
    if (!nextActive || isDraftTabId(nextActive)) {
      this.#host.onExitZenMode?.();
    }
  };

  reorderTabs = (
    draggedPath: string,
    targetPath: string,
    placement: "before" | "after",
  ): void => {
    const currentOrder = this.#host.getState().tabOrder;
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
    this.#host.setTabOrderAndPersist(nextOrder);
  };

  closeOtherTabs = async (keepPath: string): Promise<void> => {
    const toClose = collectOtherTabPaths(
      this.#host.getState().tabOrder,
      keepPath,
    );
    if (toClose.length === 0) return;
    if (this.#host.getState().activeTabPath !== keepPath) {
      await this.activateTab(keepPath);
    }
    for (const path of toClose) {
      await this.closeTab(path);
      if (this.#host.getState().tabOrder.includes(path)) {
        break;
      }
    }
  };

  closeTabsToRight = async (anchorPath: string): Promise<void> => {
    const toClose = collectTabsToRightPaths(
      this.#host.getState().tabOrder,
      anchorPath,
    );
    if (toClose.length === 0) return;
    const currentActive = this.#host.getState().activeTabPath;
    if (currentActive && toClose.includes(currentActive)) {
      await this.activateTab(anchorPath);
    }
    for (const path of toClose) {
      await this.closeTab(path);
      if (this.#host.getState().tabOrder.includes(path)) {
        break;
      }
    }
  };
}
