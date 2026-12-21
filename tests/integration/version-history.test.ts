import { describe, expect, it, vi } from "vitest";
import {
  HistoryController,
  type DeletedDocHistoryEntry,
  type HistoryDeps,
  type SnapshotEntry,
} from "@/features/history/history-controller";
import { LayoutController } from "@/features/workspace/layout-controller";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { VaultGateway } from "@/features/workspace/workspace-types";

function createFakeHistoryDeps() {
  const snapshots: SnapshotEntry[] = [
    {
      id: "snap-tip",
      contentHash: "hash-current",
      createdAtMs: 1_766_000_020_000,
      byteSize: 42,
      source: "external",
    },
    {
      id: "snap-pre-ai",
      contentHash: "hash-pre-ai",
      createdAtMs: 1_766_000_010_000,
      byteSize: 38,
      source: "before_external",
    },
  ];

  const deletedDocs: DeletedDocHistoryEntry[] = [
    {
      path: "archive/removed.md",
      displayName: "removed",
      lastUpdatedAtMs: 1_766_000_005_000,
      snapshotCount: 3,
      latestSnapshotId: "snap-del-3",
      preview: "Recovered note body",
    },
  ];

  const listSnapshots = vi.fn<HistoryDeps["listSnapshots"]>(async () => [
    ...snapshots,
  ]);
  const readSnapshot = vi.fn<HistoryDeps["readSnapshot"]>(
    async (_vault, _path, snapshotId) => `# Content for ${snapshotId}\n`,
  );
  const createSnapshot = vi.fn<HistoryDeps["createSnapshot"]>(
    async (_vault, _path, label) => {
      const manual: SnapshotEntry = {
        id: "snap-manual",
        contentHash: "hash-current",
        createdAtMs: 1_766_000_030_000,
        byteSize: 42,
        source: "manual",
        label: label ?? undefined,
      };
      snapshots.unshift(manual);
      return manual;
    },
  );
  const diffSnapshot = vi.fn<HistoryDeps["diffSnapshot"]>(
    async (_vault, _path, snapshotId, currentContent) => {
      const identical =
        snapshotId === "snap-tip" && currentContent === "# Current AI text\n";
      return {
        addedLines: identical ? 0 : 2,
        removedLines: identical ? 0 : 1,
        identical,
        lineEndingChanged: false,
        hunks: identical
          ? []
          : [
              {
                oldStart: 1,
                oldLines: 1,
                newStart: 1,
                newLines: 2,
                lines: [
                  {
                    kind: "delete",
                    oldLineNo: 1,
                    newLineNo: null,
                    segments: [{ text: "Old paragraph", emphasized: true }],
                  },
                  {
                    kind: "insert",
                    oldLineNo: null,
                    newLineNo: 1,
                    segments: [
                      {
                        text: currentContent?.trim() || "AI paragraph",
                        emphasized: true,
                      },
                    ],
                  },
                ],
              },
            ],
      };
    },
  );
  const restoreSnapshot = vi.fn<HistoryDeps["restoreSnapshot"]>(
    async (_vault, path, snapshotId) => ({
      path,
      content: `# Restored from ${snapshotId}\n`,
      mtimeMs: 1_766_000_040_000,
      contentHash: `hash-restored-${snapshotId}`,
    }),
  );
  const listDeletedDocs = vi.fn<HistoryDeps["listDeletedDocs"]>(
    async (_vault, query) => {
      const q = (query ?? "").trim().toLowerCase();
      return q
        ? deletedDocs.filter(
            (d) =>
              d.path.toLowerCase().includes(q) ||
              d.preview.toLowerCase().includes(q),
          )
        : [...deletedDocs];
    },
  );
  const getStorageStats = vi.fn<HistoryDeps["getStorageStats"]>(async () => ({
    vaultSnapshotCount: 5,
    vaultStreamCount: 2,
    vaultSizeBytes: 8192,
    totalSizeBytes: 8192,
  }));
  const clearVaultHistory = vi.fn<HistoryDeps["clearVaultHistory"]>(
    async () => ({
      vaultSnapshotCount: 0,
      vaultStreamCount: 0,
      vaultSizeBytes: 0,
      totalSizeBytes: 0,
    }),
  );

  return {
    deps: {
      isTauriRuntime: () => true,
      listSnapshots,
      readSnapshot,
      createSnapshot,
      diffSnapshot,
      restoreSnapshot,
      listDeletedDocs,
      getStorageStats,
      clearVaultHistory,
    } satisfies HistoryDeps,
    listSnapshots,
    readSnapshot,
    createSnapshot,
    diffSnapshot,
    restoreSnapshot,
    listDeletedDocs,
  };
}

describe("HistoryController and WorkspaceController version restoration", () => {
  it("auto-selects the previous diffable snapshot, toggles preview/diff, saves manual snapshots, and guards restores", async () => {
    const harness = createFakeHistoryDeps();
    const controller = new HistoryController(harness.deps);

    await controller.openForContext({
      vaultPath: "/vault",
      docPath: "notes/idea.md",
      currentContent: "# Current AI text\n",
      currentContentHash: "hash-current",
    });

    // Because snapshots[0] matches currentContentHash, auto-selects snapshots[1] (`snap-pre-ai`) for instant diffing.
    expect(controller.getState().selectedSnapshotId).toBe("snap-pre-ai");
    expect(controller.getState().selectedDiff?.addedLines).toBe(2);
    expect(controller.getState().selectedDiff?.removedLines).toBe(1);

    // Switch to raw snapshot text preview mode.
    await controller.setDetailMode("preview");
    expect(controller.getState().selectedPreview).toBe(
      "# Content for snap-pre-ai\n",
    );

    // Save a manual snapshot after flushing editor saves.
    const flushForManual = vi.fn(async () => ({
      content: "# Current AI text\n",
      contentHash: "hash-current",
    }));
    const created = await controller.createManualSnapshot(
      flushForManual,
      "Checkpoint",
    );
    expect(flushForManual).toHaveBeenCalledTimes(1);
    expect(created?.id).toBe("snap-manual");
    expect(controller.getState().selectedSnapshotId).toBe("snap-manual");

    // Re-select `snap-pre-ai` and verify conflict gate blocks restore until resolved.
    await controller.selectSnapshot("snap-pre-ai");
    const blocked = await controller.restoreSelectedSnapshot(
      {
        hasConflict: () => true,
        flushAllPendingSaves: async () => {},
        hasUnsavedChanges: () => false,
      },
      async () => {},
    );
    expect(blocked).toBe(false);
    expect(controller.getState().errorKey).toBe("conflictBeforeRestore");
    expect(harness.restoreSnapshot).not.toHaveBeenCalled();

    // Clean gate flushes pending saves and applies restored document payload.
    const appliedPayloads: string[] = [];
    const ok = await controller.restoreSelectedSnapshot(
      {
        hasConflict: () => false,
        flushAllPendingSaves: async () => {},
        hasUnsavedChanges: () => false,
      },
      async (payload) => {
        appliedPayloads.push(payload.content);
      },
    );
    expect(ok).toBe(true);
    expect(harness.restoreSnapshot).toHaveBeenCalledWith(
      "/vault",
      "notes/idea.md",
      "snap-pre-ai",
    );
    expect(appliedPayloads).toEqual(["# Restored from snap-pre-ai\n"]);

    controller.dispose();
  });

  it("searches deleted notes in history and hot-restores both existing tabs and deleted files into WorkspaceController", async () => {
    const harness = createFakeHistoryDeps();
    const history = new HistoryController(harness.deps);
    const layout = new LayoutController();

    layout.openHistory("deleted");
    expect(layout.getState().historyOpen).toBe(true);
    expect(layout.getState().historyInitialTab).toBe("deleted");

    const filesOnDisk = new Map<string, string>([
      ["notes/idea.md", "# Old version\n"],
    ]);
    const toasts: string[] = [];

    const fakeVault: VaultGateway = {
      bootstrap: async () => ({
        recentVaults: ["/vault"],
        vault: { path: "/vault", name: "vault" },
        tree: [
          {
            kind: "file",
            name: "idea.md",
            displayName: "idea",
            path: "notes/idea.md",
            mtimeMs: 1000,
          },
        ],
        openTabs: ["notes/idea.md"],
        activeDoc: {
          path: "notes/idea.md",
          content: "# Old version\n",
          mtimeMs: 1000,
          contentHash: "h1",
        },
        rustElapsedMs: 1,
      }),
      open: async (path) => ({
        recentVaults: [path],
        vault: { path, name: "vault" },
        tree: [],
        openTabs: [],
        activeDoc: null,
        rustElapsedMs: 1,
      }),
      recent: async () => ["/vault"],
      getLastDoc: async () => "notes/idea.md",
      setLastDoc: async () => {},
      getOpenTabs: async () => ["notes/idea.md"],
      setOpenTabs: async () => {},
      listTree: async () =>
        Array.from(filesOnDisk.keys()).map((p) => ({
          kind: "file" as const,
          name: p.split("/").pop()!,
          displayName: p.split("/").pop()!.replace(/\.md$/, ""),
          path: p,
          mtimeMs: 1000,
        })),
      readDoc: async (_v, path) => ({
        path,
        content: filesOnDisk.get(path) ?? "",
        mtimeMs: 1000,
        contentHash: `hash:${path}`,
      }),
      writeDoc: async (_v, path, content) => {
        filesOnDisk.set(path, content);
        return { path, mtimeMs: 2000, contentHash: `hash:${content.length}` };
      },
      createDoc: async (_v, path, initial) => ({
        path,
        content: initial ?? "",
        mtimeMs: 2000,
        contentHash: "h-new",
      }),
      createFolder: async (_v, path) => path,
      renameEntry: async (_v, _o, n) => n,
      deleteEntry: async () => {},
      revealEntry: async () => {},
      saveAsset: async () => "assets/a.png",
      onFsChanged: async () => () => {},
    };

    const workspace = new WorkspaceController({
      vault: fakeVault,
      onToast: (msg) => toasts.push(msg),
    });
    await workspace.bootstrap();

    // 1. Hot-restore an already-open tab: increments externalRevision and resets dirty/conflict.
    workspace.handleSourceChange("# Unsaved draft\n");
    expect(workspace.getActiveDoc()?.dirty).toBe(true);
    const revBefore = workspace.getActiveDoc()!.externalRevision;

    await workspace.applyRestoredDocument({
      path: "notes/idea.md",
      content: "# Restored idea\n",
      mtimeMs: 3000,
      contentHash: "h-restored",
    });
    expect(workspace.getActiveDoc()?.rawMarkdown).toBe("# Restored idea\n");
    expect(workspace.getActiveDoc()?.dirty).toBe(false);
    expect(workspace.getActiveDoc()?.externalRevision).toBe(revBefore + 1);

    // 2. Search and restore a deleted note back into the workspace.
    await history.openForContext({
      vaultPath: "/vault",
      docPath: "notes/idea.md",
      currentContent: "# Restored idea\n",
      currentContentHash: "h-restored",
      initialTab: "deleted",
    });
    expect(history.getState().deletedDocs).toHaveLength(1);
    expect(history.getState().selectedDeletedPreview).toBe(
      "# Content for snap-del-3\n",
    );

    await history.setDeletedQuery("nonexistent");
    expect(history.getState().deletedDocs).toHaveLength(0);

    await history.setDeletedQuery("Recovered");
    expect(history.getState().deletedDocs).toHaveLength(1);

    const targetDeleted = history.getState().deletedDocs[0];
    const blockedDeleted = await history.restoreDeletedDoc(
      targetDeleted,
      {
        hasConflict: () => true,
        flushAllPendingSaves: async () => {},
        hasUnsavedChanges: () => false,
      },
      async () => {},
    );
    expect(blockedDeleted).toBe(false);
    expect(history.getState().errorKey).toBe("conflictBeforeRestore");

    const blockedUnsaved = await history.restoreDeletedDoc(
      targetDeleted,
      {
        hasConflict: () => false,
        flushAllPendingSaves: async () => {},
        hasUnsavedChanges: () => true,
      },
      async () => {},
    );
    expect(blockedUnsaved).toBe(false);
    expect(history.getState().errorKey).toBe("saveBeforeRestoreFailed");

    const flushPending = vi.fn(async () => {});
    const restoredOk = await history.restoreDeletedDoc(
      targetDeleted,
      {
        hasConflict: () => false,
        flushAllPendingSaves: flushPending,
        hasUnsavedChanges: () => false,
      },
      async (payload) => {
        filesOnDisk.set(payload.path, payload.content);
        await workspace.applyRestoredDocument(payload);
      },
    );
    expect(flushPending).toHaveBeenCalledTimes(1);
    expect(restoredOk).toBe(true);
    expect(workspace.getState().activeTabPath).toBe("archive/removed.md");
    expect(workspace.getActiveDoc()?.rawMarkdown).toBe(
      "# Restored from snap-del-3\n",
    );
    expect(toasts.length).toBeGreaterThanOrEqual(2);

    layout.closeHistory();
    expect(layout.getState().historyOpen).toBe(false);

    history.dispose();
    workspace.dispose();
    layout.dispose();
  });

  it("handles dirty unsaved buffer hashes and live background save sync without resetting modal state", async () => {
    const harness = createFakeHistoryDeps();
    const controller = new HistoryController(harness.deps);

    // Dirty editor passes `currentContentHash: null`, so `snapshots[0]` (`snap-tip`) is selected and diffed against live buffer.
    await controller.openForContext({
      vaultPath: "/vault",
      docPath: "notes/idea.md",
      currentContent: "# Unsaved dirty draft\n",
      currentContentHash: null,
    });

    expect(controller.getState().selectedSnapshotId).toBe("snap-tip");
    expect(controller.getState().selectedDiff?.identical).toBe(false);

    // User switches to `snap-pre-ai`; then 500ms background save finishes or live text updates.
    await controller.selectSnapshot("snap-pre-ai");
    const callsBeforeSync = harness.diffSnapshot.mock.calls.length;

    await controller.syncLiveDocument(
      "# Unsaved dirty draft\n",
      "hash-after-debounced-save",
    );
    // Hash-only update after save finishes must preserve selection and skip redundant diff reload.
    expect(controller.getState().selectedSnapshotId).toBe("snap-pre-ai");
    expect(controller.getState().currentContentHash).toBe(
      "hash-after-debounced-save",
    );
    expect(harness.diffSnapshot.mock.calls.length).toBe(callsBeforeSync);

    // Live content change refreshes diff in-place while preserving activeTab and selectedSnapshotId.
    await controller.syncLiveDocument(
      "# Updated live text\n",
      "hash-updated-live",
    );
    expect(controller.getState().activeTab).toBe("document");
    expect(controller.getState().selectedSnapshotId).toBe("snap-pre-ai");
    expect(harness.diffSnapshot).toHaveBeenLastCalledWith(
      "/vault",
      "notes/idea.md",
      "snap-pre-ai",
      "# Updated live text\n",
    );

    // While viewing the `deleted` tab with a search query, background save sync must never reset tab or query.
    await controller.setActiveTab("deleted");
    await controller.setDeletedQuery("Recovered");
    await controller.syncLiveDocument("# Background edit\n", "hash-bg");
    expect(controller.getState().activeTab).toBe("deleted");
    expect(controller.getState().deletedQuery).toBe("Recovered");

    controller.dispose();
  });

  it("trims optional manual snapshot labels and steps selection cleanly with up/down keyboard navigation", async () => {
    const harness = createFakeHistoryDeps();
    const controller = new HistoryController(harness.deps);

    await controller.openForContext({
      vaultPath: "/vault",
      docPath: "notes/idea.md",
      currentContent: "# Current AI text\n",
      currentContentHash: "hash-current",
    });

    // Initial selection is index 1 (`snap-pre-ai`); stepping up (-1) moves to index 0 (`snap-tip`) and clamps at top.
    expect(controller.getState().selectedSnapshotId).toBe("snap-pre-ai");
    await controller.stepSelection(-1);
    expect(controller.getState().selectedSnapshotId).toBe("snap-tip");
    await controller.stepSelection(-1);
    expect(controller.getState().selectedSnapshotId).toBe("snap-tip");

    // Stepping down (+1) moves back to index 1 (`snap-pre-ai`) and clamps at bottom.
    await controller.stepSelection(1);
    expect(controller.getState().selectedSnapshotId).toBe("snap-pre-ai");
    await controller.stepSelection(1);
    expect(controller.getState().selectedSnapshotId).toBe("snap-pre-ai");

    // Saving manual snapshot trims whitespace around label and omits blank-only strings.
    const flushSaves = async () => ({
      content: "# Current AI text\n",
      contentHash: "hash-current",
    });
    const createdLabeled = await controller.createManualSnapshot(
      flushSaves,
      "  Before AI polish  ",
    );
    expect(harness.createSnapshot).toHaveBeenLastCalledWith(
      "/vault",
      "notes/idea.md",
      "Before AI polish",
    );
    expect(createdLabeled?.label).toBe("Before AI polish");

    await controller.createManualSnapshot(flushSaves, "   ");
    expect(harness.createSnapshot).toHaveBeenLastCalledWith(
      "/vault",
      "notes/idea.md",
      undefined,
    );

    // Switching context while `restoreSelectedSnapshot` is awaiting ignores late errors/results from the old context.
    let rejectStaleRestore!: (err: Error) => void;
    harness.restoreSnapshot.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectStaleRestore = reject;
        }),
    );
    const onApplied = vi.fn(async () => {});
    const staleRestore = controller.restoreSelectedSnapshot(
      {
        hasConflict: () => false,
        flushAllPendingSaves: async () => {},
        hasUnsavedChanges: () => false,
      },
      onApplied,
    );
    await Promise.resolve();
    await controller.openForContext({
      vaultPath: "/vault-next",
      docPath: "notes/other.md",
      currentContent: "# Other\n",
      currentContentHash: "hash-other",
    });
    rejectStaleRestore(new Error("Stale restore failure"));
    expect(await staleRestore).toBe(false);
    expect(onApplied).not.toHaveBeenCalled();
    expect(controller.getState().vaultPath).toBe("/vault-next");
    expect(controller.getState().error).toBeNull();

    controller.dispose();
  });
});
