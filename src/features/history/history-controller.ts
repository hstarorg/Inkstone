import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "@/lib/platform";
import { ExternalStore } from "@/lib/store";
import type { DocPayload } from "@/lib/vault";
import type { InstallSafetyGate } from "@/lib/workspace-safety";

export type SnapshotSource =
  | "baseline"
  | "auto_save"
  | "manual"
  | "before_external"
  | "external"
  | "before_restore"
  | "restored";

export interface SnapshotEntry {
  id: string;
  contentHash: string;
  createdAtMs: number;
  byteSize: number;
  source: SnapshotSource;
  label?: string;
}

export interface DeletedDocHistoryEntry {
  path: string;
  displayName: string;
  lastUpdatedAtMs: number;
  snapshotCount: number;
  latestSnapshotId: string;
  preview: string;
}

export interface HistoryStorageStats {
  vaultSnapshotCount: number;
  vaultStreamCount: number;
  vaultSizeBytes: number;
  totalSizeBytes: number;
}

export type DiffLineKind = "context" | "delete" | "insert";

export interface DiffInlineSegment {
  text: string;
  emphasized: boolean;
}

export interface DiffLine {
  kind: DiffLineKind;
  oldLineNo: number | null;
  newLineNo: number | null;
  segments: DiffInlineSegment[];
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface TextDiffResult {
  addedLines: number;
  removedLines: number;
  identical: boolean;
  lineEndingChanged: boolean;
  hunks: DiffHunk[];
}

export type HistoryModalTab = "document" | "deleted";
export type HistoryDetailMode = "diff" | "preview";

export type HistoryErrorKey =
  "conflictBeforeRestore" | "saveBeforeRestoreFailed";

export interface HistoryState {
  activeTab: HistoryModalTab;
  vaultPath: string | null;
  docPath: string | null;
  currentContent: string;
  currentContentHash: string | null;
  snapshots: SnapshotEntry[];
  loadingSnapshots: boolean;
  selectedSnapshotId: string | null;
  detailMode: HistoryDetailMode;
  selectedDiff: TextDiffResult | null;
  selectedPreview: string | null;
  loadingDetail: boolean;
  creatingSnapshot: boolean;
  restoring: boolean;
  deletedQuery: string;
  deletedDocs: DeletedDocHistoryEntry[];
  loadingDeleted: boolean;
  selectedDeletedDoc: DeletedDocHistoryEntry | null;
  selectedDeletedPreview: string | null;
  loadingDeletedPreview: boolean;
  error: string | null;
  errorKey: HistoryErrorKey | null;
}

export interface HistoryDeps {
  isTauriRuntime: () => boolean;
  listSnapshots: (vault: string, path: string) => Promise<SnapshotEntry[]>;
  readSnapshot: (
    vault: string,
    path: string,
    snapshotId: string,
  ) => Promise<string>;
  createSnapshot: (
    vault: string,
    path: string,
    label?: string | null,
  ) => Promise<SnapshotEntry>;
  diffSnapshot: (
    vault: string,
    path: string,
    snapshotId: string,
    currentContent?: string | null,
  ) => Promise<TextDiffResult>;
  restoreSnapshot: (
    vault: string,
    path: string,
    snapshotId: string,
  ) => Promise<DocPayload>;
  listDeletedDocs: (
    vault: string,
    query?: string | null,
  ) => Promise<DeletedDocHistoryEntry[]>;
  getStorageStats: (vault?: string | null) => Promise<HistoryStorageStats>;
  clearVaultHistory: (vault: string) => Promise<HistoryStorageStats>;
}

export const historyApi = {
  listSnapshots: (vault: string, path: string) =>
    invoke<SnapshotEntry[]>("history_list_snapshots", { vault, path }),
  readSnapshot: (vault: string, path: string, snapshotId: string) =>
    invoke<string>("history_read_snapshot", { vault, path, snapshotId }),
  createSnapshot: (vault: string, path: string, label?: string | null) =>
    invoke<SnapshotEntry>("history_create_snapshot", {
      vault,
      path,
      label: label ?? null,
    }),
  diffSnapshot: (
    vault: string,
    path: string,
    snapshotId: string,
    currentContent?: string | null,
  ) =>
    invoke<TextDiffResult>("history_diff_snapshot", {
      vault,
      path,
      snapshotId,
      currentContent: currentContent ?? null,
    }),
  restoreSnapshot: (vault: string, path: string, snapshotId: string) =>
    invoke<DocPayload>("history_restore_snapshot", {
      vault,
      path,
      snapshotId,
    }),
  listDeletedDocs: (vault: string, query?: string | null) =>
    invoke<DeletedDocHistoryEntry[]>("history_list_deleted_docs", {
      vault,
      query: query ?? null,
    }),
  getStorageStats: (vault?: string | null) =>
    invoke<HistoryStorageStats>("history_storage_stats", {
      vault: vault ?? null,
    }),
  clearVaultHistory: (vault: string) =>
    invoke<HistoryStorageStats>("history_clear_vault", { vault }),
};

export const defaultHistoryDeps: HistoryDeps = {
  isTauriRuntime: () => IS_TAURI,
  ...historyApi,
};

function createInitialHistoryState(): HistoryState {
  return {
    activeTab: "document",
    vaultPath: null,
    docPath: null,
    currentContent: "",
    currentContentHash: null,
    snapshots: [],
    loadingSnapshots: false,
    selectedSnapshotId: null,
    detailMode: "diff",
    selectedDiff: null,
    selectedPreview: null,
    loadingDetail: false,
    creatingSnapshot: false,
    restoring: false,
    deletedQuery: "",
    deletedDocs: [],
    loadingDeleted: false,
    selectedDeletedDoc: null,
    selectedDeletedPreview: null,
    loadingDeletedPreview: false,
    error: null,
    errorKey: null,
  };
}

function pickInitialSnapshotId(
  snapshots: readonly SnapshotEntry[],
  currentContentHash: string | null,
): string | null {
  if (snapshots.length === 0) return null;
  if (
    snapshots.length >= 2 &&
    currentContentHash &&
    snapshots[0].contentHash === currentContentHash
  ) {
    return snapshots[1].id;
  }
  return snapshots[0].id;
}

export class HistoryController extends ExternalStore<HistoryState> {
  readonly #deps: HistoryDeps;
  #contextGen = 0;
  #detailGen = 0;
  #deletedGen = 0;
  #deletedPreviewGen = 0;

  constructor(deps: Partial<HistoryDeps> = {}) {
    super(createInitialHistoryState());
    this.#deps = { ...defaultHistoryDeps, ...deps };
  }

  cancelPendingRequests = (): void => {
    this.#contextGen += 1;
    this.#detailGen += 1;
    this.#deletedGen += 1;
    this.#deletedPreviewGen += 1;
  };

  dispose = (): void => {
    this.cancelPendingRequests();
    this.clearListeners();
  };

  openForContext = async ({
    vaultPath,
    docPath,
    currentContent,
    currentContentHash,
    initialTab,
  }: {
    vaultPath: string;
    docPath: string | null;
    currentContent: string;
    currentContentHash: string | null;
    initialTab?: HistoryModalTab;
  }): Promise<void> => {
    this.#contextGen += 1;
    this.#detailGen += 1;
    this.#deletedGen += 1;
    this.#deletedPreviewGen += 1;

    const resolvedTab: HistoryModalTab =
      initialTab ?? (docPath ? "document" : "deleted");

    this.setState({
      ...createInitialHistoryState(),
      activeTab: resolvedTab,
      vaultPath,
      docPath,
      currentContent,
      currentContentHash,
    });

    if (resolvedTab === "document" && docPath) {
      await this.reloadSnapshots();
    } else {
      await this.reloadDeletedDocs("");
    }
  };

  syncLiveDocument = async (
    currentContent: string,
    currentContentHash: string | null,
  ): Promise<void> => {
    const state = this.getState();
    if (!state.vaultPath) {
      return;
    }
    const contentChanged = state.currentContent !== currentContent;
    const hashChanged = state.currentContentHash !== currentContentHash;
    if (!contentChanged && !hashChanged) {
      return;
    }

    this.setState({ currentContent, currentContentHash });

    if (
      contentChanged &&
      state.activeTab === "document" &&
      state.detailMode === "diff" &&
      state.selectedSnapshotId &&
      state.docPath
    ) {
      await this.#loadSnapshotDetail(state.selectedSnapshotId, "diff");
    }
  };

  setActiveTab = async (tab: HistoryModalTab): Promise<void> => {
    if (this.getState().activeTab === tab) return;
    this.setState({ activeTab: tab, error: null, errorKey: null });
    if (tab === "document") {
      if (this.getState().docPath && this.getState().snapshots.length === 0) {
        await this.reloadSnapshots();
      }
    } else {
      await this.reloadDeletedDocs(this.getState().deletedQuery);
    }
  };

  setDetailMode = async (mode: HistoryDetailMode): Promise<void> => {
    if (this.getState().detailMode === mode) return;
    this.setState({ detailMode: mode });
    const selectedId = this.getState().selectedSnapshotId;
    if (selectedId) {
      await this.#loadSnapshotDetail(selectedId, mode);
    }
  };

  reloadSnapshots = async (preferredSnapshotId?: string): Promise<void> => {
    if (!this.#deps.isTauriRuntime()) return;
    const { vaultPath, docPath, currentContentHash } = this.getState();
    if (!vaultPath || !docPath) return;

    const gen = ++this.#contextGen;
    this.setState({ loadingSnapshots: true, error: null, errorKey: null });
    try {
      const snapshots = await this.#deps.listSnapshots(vaultPath, docPath);
      if (gen !== this.#contextGen) return;

      const nextSelected =
        (preferredSnapshotId &&
        snapshots.some((s) => s.id === preferredSnapshotId)
          ? preferredSnapshotId
          : null) ?? pickInitialSnapshotId(snapshots, currentContentHash);

      this.setState({
        snapshots,
        loadingSnapshots: false,
        selectedSnapshotId: nextSelected,
        selectedDiff: null,
        selectedPreview: null,
      });

      if (nextSelected) {
        await this.#loadSnapshotDetail(
          nextSelected,
          this.getState().detailMode,
        );
      }
    } catch (err) {
      if (gen !== this.#contextGen) return;
      this.setState({
        loadingSnapshots: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  selectSnapshot = async (snapshotId: string): Promise<void> => {
    if (this.getState().selectedSnapshotId === snapshotId) return;
    this.setState({
      selectedSnapshotId: snapshotId,
      selectedDiff: null,
      selectedPreview: null,
      error: null,
      errorKey: null,
    });
    await this.#loadSnapshotDetail(snapshotId, this.getState().detailMode);
  };

  stepSelection = async (delta: -1 | 1): Promise<void> => {
    const state = this.getState();
    if (state.activeTab === "document") {
      const list = state.snapshots;
      if (list.length === 0) return;
      const curIdx = list.findIndex((s) => s.id === state.selectedSnapshotId);
      const nextIdx =
        curIdx === -1
          ? 0
          : Math.max(0, Math.min(list.length - 1, curIdx + delta));
      if (nextIdx !== curIdx) {
        await this.selectSnapshot(list[nextIdx].id);
      }
      return;
    }

    const list = state.deletedDocs;
    if (list.length === 0) return;
    const curIdx = list.findIndex(
      (d) => d.path === state.selectedDeletedDoc?.path,
    );
    const nextIdx =
      curIdx === -1
        ? 0
        : Math.max(0, Math.min(list.length - 1, curIdx + delta));
    if (nextIdx !== curIdx) {
      await this.selectDeletedDoc(list[nextIdx]);
    }
  };

  createManualSnapshot = async (
    flushSaves: () => Promise<{ content: string; contentHash: string | null }>,
    label?: string,
  ): Promise<SnapshotEntry | null> => {
    if (!this.#deps.isTauriRuntime() || this.getState().creatingSnapshot) {
      return null;
    }
    const { vaultPath, docPath } = this.getState();
    if (!vaultPath || !docPath) return null;

    const gen = this.#contextGen;
    const cleanLabel = label?.trim() || undefined;
    this.setState({ creatingSnapshot: true, error: null, errorKey: null });
    try {
      const flushed = await flushSaves();
      if (gen !== this.#contextGen) return null;
      this.setState({
        currentContent: flushed.content,
        currentContentHash: flushed.contentHash,
      });
      const created = await this.#deps.createSnapshot(
        vaultPath,
        docPath,
        cleanLabel,
      );
      if (gen !== this.#contextGen) return null;
      await this.reloadSnapshots(created.id);
      return created;
    } catch (err) {
      if (gen !== this.#contextGen) return null;
      const message = err instanceof Error ? err.message : String(err);
      this.setState({
        error: message,
        errorKey: message.startsWith("CONFLICT:")
          ? "conflictBeforeRestore"
          : message.startsWith("SAVE_FAILED:")
            ? "saveBeforeRestoreFailed"
            : null,
      });
      return null;
    } finally {
      if (this.getState().creatingSnapshot) {
        this.setState({ creatingSnapshot: false });
      }
    }
  };

  restoreSelectedSnapshot = async (
    safetyGate: InstallSafetyGate,
    onApplyRestored: (payload: DocPayload) => Promise<void>,
  ): Promise<boolean> => {
    if (!this.#deps.isTauriRuntime() || this.getState().restoring) {
      return false;
    }
    const { vaultPath, docPath, selectedSnapshotId } = this.getState();
    if (!vaultPath || !docPath || !selectedSnapshotId) {
      return false;
    }

    if (safetyGate.hasConflict()) {
      this.setState({
        error: "Resolve external document conflicts before restoring.",
        errorKey: "conflictBeforeRestore",
      });
      return false;
    }

    const gen = this.#contextGen;
    this.setState({ restoring: true, error: null, errorKey: null });
    try {
      await safetyGate.flushAllPendingSaves();
      if (gen !== this.#contextGen) return false;
      if (safetyGate.hasConflict()) {
        this.setState({
          error: "Resolve external document conflicts before restoring.",
          errorKey: "conflictBeforeRestore",
        });
        return false;
      }
      if (safetyGate.hasUnsavedChanges()) {
        this.setState({
          error: "Could not save all open notes before restoring.",
          errorKey: "saveBeforeRestoreFailed",
        });
        return false;
      }

      const payload = await this.#deps.restoreSnapshot(
        vaultPath,
        docPath,
        selectedSnapshotId,
      );
      if (gen !== this.#contextGen) return false;
      await onApplyRestored(payload);
      return true;
    } catch (err) {
      if (gen === this.#contextGen) {
        this.setState({
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    } finally {
      if (this.getState().restoring) {
        this.setState({ restoring: false });
      }
    }
  };

  setDeletedQuery = async (query: string): Promise<void> => {
    this.setState({ deletedQuery: query });
    await this.reloadDeletedDocs(query);
  };

  reloadDeletedDocs = async (query?: string): Promise<void> => {
    if (!this.#deps.isTauriRuntime()) return;
    const { vaultPath } = this.getState();
    if (!vaultPath) return;

    const effectiveQuery = query ?? this.getState().deletedQuery;
    const gen = ++this.#deletedGen;
    this.setState({ loadingDeleted: true, error: null, errorKey: null });
    try {
      const deletedDocs = await this.#deps.listDeletedDocs(
        vaultPath,
        effectiveQuery,
      );
      if (gen !== this.#deletedGen) return;

      const prevSelected = this.getState().selectedDeletedDoc;
      const nextSelected =
        (prevSelected &&
          deletedDocs.find((d) => d.path === prevSelected.path)) ??
        deletedDocs[0] ??
        null;

      this.setState({
        deletedDocs,
        loadingDeleted: false,
        selectedDeletedDoc: nextSelected,
        selectedDeletedPreview: null,
      });

      if (nextSelected) {
        await this.#loadDeletedPreview(nextSelected);
      }
    } catch (err) {
      if (gen !== this.#deletedGen) return;
      this.setState({
        loadingDeleted: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  selectDeletedDoc = async (entry: DeletedDocHistoryEntry): Promise<void> => {
    if (this.getState().selectedDeletedDoc?.path === entry.path) return;
    this.setState({
      selectedDeletedDoc: entry,
      selectedDeletedPreview: null,
      error: null,
      errorKey: null,
    });
    await this.#loadDeletedPreview(entry);
  };

  restoreDeletedDoc = async (
    entry: DeletedDocHistoryEntry,
    safetyGate: InstallSafetyGate,
    onApplyRestored: (payload: DocPayload) => Promise<void>,
  ): Promise<boolean> => {
    if (!this.#deps.isTauriRuntime() || this.getState().restoring) {
      return false;
    }
    const { vaultPath } = this.getState();
    if (!vaultPath) return false;

    if (safetyGate.hasConflict()) {
      this.setState({
        error: "Resolve external document conflicts before restoring.",
        errorKey: "conflictBeforeRestore",
      });
      return false;
    }

    const gen = this.#contextGen;
    this.setState({ restoring: true, error: null, errorKey: null });
    try {
      await safetyGate.flushAllPendingSaves();
      if (gen !== this.#contextGen) return false;
      if (safetyGate.hasConflict()) {
        this.setState({
          error: "Resolve external document conflicts before restoring.",
          errorKey: "conflictBeforeRestore",
        });
        return false;
      }
      if (safetyGate.hasUnsavedChanges()) {
        this.setState({
          error: "Could not save all open notes before restoring.",
          errorKey: "saveBeforeRestoreFailed",
        });
        return false;
      }

      const payload = await this.#deps.restoreSnapshot(
        vaultPath,
        entry.path,
        entry.latestSnapshotId,
      );
      if (gen !== this.#contextGen) return false;
      await onApplyRestored(payload);
      return true;
    } catch (err) {
      if (gen === this.#contextGen) {
        this.setState({
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    } finally {
      if (this.getState().restoring) {
        this.setState({ restoring: false });
      }
    }
  };

  async #loadSnapshotDetail(
    snapshotId: string,
    mode: HistoryDetailMode,
  ): Promise<void> {
    if (!this.#deps.isTauriRuntime()) return;
    const { vaultPath, docPath, currentContent } = this.getState();
    if (!vaultPath || !docPath) return;

    const gen = ++this.#detailGen;
    this.setState({ loadingDetail: true });
    try {
      if (mode === "diff") {
        const diff = await this.#deps.diffSnapshot(
          vaultPath,
          docPath,
          snapshotId,
          currentContent,
        );
        if (gen !== this.#detailGen) return;
        this.setState({ selectedDiff: diff, loadingDetail: false });
      } else {
        const preview = await this.#deps.readSnapshot(
          vaultPath,
          docPath,
          snapshotId,
        );
        if (gen !== this.#detailGen) return;
        this.setState({ selectedPreview: preview, loadingDetail: false });
      }
    } catch (err) {
      if (gen !== this.#detailGen) return;
      this.setState({
        loadingDetail: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async #loadDeletedPreview(entry: DeletedDocHistoryEntry): Promise<void> {
    if (!this.#deps.isTauriRuntime()) return;
    const { vaultPath } = this.getState();
    if (!vaultPath) return;

    const gen = ++this.#deletedPreviewGen;
    this.setState({ loadingDeletedPreview: true });
    try {
      const preview = await this.#deps.readSnapshot(
        vaultPath,
        entry.path,
        entry.latestSnapshotId,
      );
      if (gen !== this.#deletedPreviewGen) return;
      this.setState({
        selectedDeletedPreview: preview,
        loadingDeletedPreview: false,
      });
    } catch (err) {
      if (gen !== this.#deletedPreviewGen) return;
      this.setState({
        loadingDeletedPreview: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
