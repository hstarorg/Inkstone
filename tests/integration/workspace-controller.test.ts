import { describe, expect, it, vi } from "vitest";
import { SettingsController } from "@/features/settings/settings-controller";
import { LayoutController } from "@/features/workspace/layout-controller";
import { dispatchWorkspaceMenuAction } from "@/features/workspace/use-workspace-shortcuts";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { VaultGateway } from "@/features/workspace/workspace-types";
import {
  attachTitlebarWindowGestures,
  handleAppQuitRequest,
  handleWindowCloseRequest,
  isTitlebarDragRegionTarget,
  TITLEBAR_DRAG_THRESHOLD_PX,
  type DragRegionElementLike,
  type TitlebarGestureHost,
  type TitlebarMouseEventLike,
  type WindowLifecycleDeps,
} from "@/hooks/use-platform-window";
import { parseMarkdownDocument } from "@/lib/markdown";
import {
  findFirstFile,
  isSameVaultPath,
  parentDirectoryOfVaultPath,
  treeContainsFile,
} from "@/lib/tree-utils";
import {
  normalizeDialogDirectoryPath,
  type DocPayload,
  type FsChangedEvent,
  type TreeNode,
  type VaultSessionSnapshot,
  type WriteResult,
} from "@/lib/vault";

function createFakeVault(initialFiles: Record<string, Record<string, string>>) {
  const vaults = new Map<
    string,
    Map<string, { content: string; rev: number }>
  >();
  const openTabsByVault = new Map<string, string[]>();
  const lastDocByVault = new Map<string, string | null>();
  const recentVaults: string[] = [];
  let fsListener: ((event: FsChangedEvent) => void) | null = null;
  let writeDelay: (() => Promise<void>) | null = null;

  for (const [vaultPath, files] of Object.entries(initialFiles)) {
    const fileMap = new Map<string, { content: string; rev: number }>();
    for (const [relPath, content] of Object.entries(files)) {
      fileMap.set(relPath, { content, rev: 1 });
    }
    vaults.set(vaultPath, fileMap);
    recentVaults.push(vaultPath);
  }

  const hashOf = (entry: { content: string; rev: number }) =>
    `hash:${entry.rev}:${entry.content.length}`;

  const buildTree = (vaultPath: string): TreeNode[] => {
    const fileMap = vaults.get(vaultPath) ?? new Map();
    interface DirBucket {
      folders: Map<string, DirBucket>;
      files: { name: string; displayName: string; path: string }[];
    }
    const root: DirBucket = { folders: new Map(), files: [] };

    for (const relPath of Array.from(fileMap.keys()).sort()) {
      const parts = relPath.split("/");
      let cursor = root;
      for (let i = 0; i < parts.length - 1; i += 1) {
        const seg = parts[i];
        let child = cursor.folders.get(seg);
        if (!child) {
          child = { folders: new Map(), files: [] };
          cursor.folders.set(seg, child);
        }
        cursor = child;
      }
      const fileName = parts[parts.length - 1];
      if (fileName === ".keep") continue;
      cursor.files.push({
        name: fileName,
        displayName: fileName.replace(/\.(md|markdown)$/i, ""),
        path: relPath,
      });
    }

    const toNodes = (bucket: DirBucket, prefix = ""): TreeNode[] => {
      const folderNodes: TreeNode[] = Array.from(bucket.folders.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, sub]) => {
          const path = prefix ? `${prefix}/${name}` : name;
          return {
            kind: "folder" as const,
            name,
            path,
            children: toNodes(sub, path),
          };
        });
      const fileNodes: TreeNode[] = bucket.files.map((f) => ({
        kind: "file" as const,
        name: f.name,
        displayName: f.displayName,
        path: f.path,
        mtimeMs: 1000,
      }));
      return [...folderNodes, ...fileNodes];
    };

    return toNodes(root);
  };

  const readDocSync = (vaultPath: string, relPath: string): DocPayload => {
    const entry = vaults.get(vaultPath)?.get(relPath);
    if (!entry) throw new Error(`ENOENT: ${relPath}`);
    return {
      path: relPath,
      content: entry.content,
      mtimeMs: 1000,
      contentHash: hashOf(entry),
    };
  };

  let activeVaultPath: string | null = recentVaults[0] ?? null;

  const buildSnapshot = (vaultPath: string | null): VaultSessionSnapshot => {
    if (!vaultPath) {
      return {
        recentVaults: [...recentVaults],
        vault: null,
        tree: [],
        openTabs: [],
        activeDoc: null,
        rustElapsedMs: 4,
      };
    }
    const tree = buildTree(vaultPath);
    const savedTabs = openTabsByVault.get(vaultPath) ?? [];
    const savedLast = lastDocByVault.get(vaultPath) ?? null;

    const openTabs: string[] = [];
    for (const tabPath of savedTabs) {
      if (treeContainsFile(tree, tabPath) && !openTabs.includes(tabPath)) {
        openTabs.push(tabPath);
      }
    }
    if (
      savedLast &&
      treeContainsFile(tree, savedLast) &&
      !openTabs.includes(savedLast)
    ) {
      openTabs.push(savedLast);
    }

    let activePath: string | null =
      savedLast && openTabs.includes(savedLast)
        ? savedLast
        : (openTabs[0] ?? null);
    if (!activePath) {
      const first =
        Array.from(vaults.get(vaultPath)?.keys() ?? [])
          .filter((k) => !k.endsWith("/.keep") && /\.(md|markdown)$/i.test(k))
          .sort()[0] ?? findFirstFile(tree);
      if (first) {
        openTabs.push(first);
        activePath = first;
      }
    }

    let activeDoc: DocPayload | null = null;
    if (activePath) {
      try {
        activeDoc = readDocSync(vaultPath, activePath);
      } catch {
        const badIdx = openTabs.indexOf(activePath);
        if (badIdx !== -1) openTabs.splice(badIdx, 1);
      }
    }

    openTabsByVault.set(vaultPath, [...openTabs]);
    lastDocByVault.set(vaultPath, activeDoc?.path ?? null);

    return {
      recentVaults: [...recentVaults],
      vault: {
        path: vaultPath,
        name: vaultPath.split("/").pop() ?? vaultPath,
      },
      tree,
      openTabs,
      activeDoc,
      rustElapsedMs: 4,
    };
  };

  const gateway: VaultGateway = {
    bootstrap: async (): Promise<VaultSessionSnapshot> =>
      buildSnapshot(activeVaultPath),
    open: async (path: string): Promise<VaultSessionSnapshot> => {
      if (!vaults.has(path)) throw new Error(`Missing vault ${path}`);
      const existingIdx = recentVaults.findIndex((p) =>
        isSameVaultPath(p, path),
      );
      if (existingIdx !== -1) recentVaults.splice(existingIdx, 1);
      recentVaults.unshift(path);
      activeVaultPath = path;
      return buildSnapshot(path);
    },
    create: async (
      parentDir: string,
      name: string,
    ): Promise<VaultSessionSnapshot> => {
      const trimmed = name.trim();
      if (!trimmed || /[\\/:*?"<>|]/.test(trimmed) || trimmed.startsWith(".")) {
        throw new Error(`Invalid vault name: ${name}`);
      }
      const fullPath = `${parentDir.replace(/\/+$/, "")}/${trimmed}`;
      if (vaults.has(fullPath)) {
        throw new Error(`folder already exists: ${trimmed}`);
      }
      vaults.set(fullPath, new Map());
      recentVaults.unshift(fullPath);
      activeVaultPath = fullPath;
      return buildSnapshot(fullPath);
    },
    close: async (): Promise<VaultSessionSnapshot> => {
      activeVaultPath = null;
      return buildSnapshot(null);
    },
    removeRecent: async (path: string) => {
      const wasActive = isSameVaultPath(activeVaultPath, path);
      for (let i = recentVaults.length - 1; i >= 0; i -= 1) {
        if (isSameVaultPath(recentVaults[i], path)) {
          const removedKey = recentVaults[i];
          recentVaults.splice(i, 1);
          openTabsByVault.delete(removedKey);
          lastDocByVault.delete(removedKey);
        }
      }
      if (!wasActive) {
        return {
          sessionChanged: false,
          recentVaults: [...recentVaults],
          snapshot: null,
        };
      }
      activeVaultPath = recentVaults[0] ?? null;
      const snapshot = buildSnapshot(activeVaultPath);
      return {
        sessionChanged: true,
        recentVaults: [...snapshot.recentVaults],
        snapshot,
      };
    },
    revealVault: async () => {},
    recent: async () => [...recentVaults],
    getLastDoc: async (vault) => lastDocByVault.get(vault) ?? null,
    setLastDoc: async (vault, path) => {
      lastDocByVault.set(vault, path);
    },
    getOpenTabs: async (vault) => openTabsByVault.get(vault) ?? [],
    setOpenTabs: async (vault, paths) => {
      openTabsByVault.set(vault, [...paths]);
    },
    listTree: async (vault) => buildTree(vault),
    readDoc: async (vault, path) => readDocSync(vault, path),
    writeDoc: async (
      vault,
      path,
      content,
      expectedHash,
    ): Promise<WriteResult> => {
      if (writeDelay) await writeDelay();
      const fileMap = vaults.get(vault);
      if (!fileMap) throw new Error("Unknown vault");
      const current = fileMap.get(path);
      if (expectedHash !== null && expectedHash !== undefined) {
        if (!current) {
          throw new Error(
            "CONFLICT: file was deleted or moved externally on disk",
          );
        }
        if (hashOf(current) !== expectedHash) {
          throw new Error("CONFLICT: file was modified externally on disk");
        }
      }
      const next = { content, rev: (current?.rev ?? 0) + 1 };
      fileMap.set(path, next);
      return {
        path,
        mtimeMs: 2000,
        contentHash: hashOf(next),
      };
    },
    createDoc: async (vault, path, initialContent) => {
      const finalPath = /\.(md|markdown)$/i.test(path) ? path : `${path}.md`;
      const fileMap = vaults.get(vault)!;
      const entry = { content: initialContent ?? "", rev: 1 };
      fileMap.set(finalPath, entry);
      return readDocSync(vault, finalPath);
    },
    createFolder: async (vault, path) => {
      vaults.get(vault)!.set(`${path}/.keep`, { content: "", rev: 1 });
      return path;
    },
    renameEntry: async (vault, oldPath, newPath) => {
      const fileMap = vaults.get(vault)!;
      const changedPaths: string[] = [];
      for (const [k, v] of Array.from(fileMap.entries())) {
        if (k === oldPath) {
          fileMap.delete(k);
          fileMap.set(newPath, v);
          changedPaths.push(k, newPath);
        } else if (k.startsWith(`${oldPath}/`)) {
          const nextChild = `${newPath}${k.slice(oldPath.length)}`;
          fileMap.delete(k);
          fileMap.set(nextChild, v);
          changedPaths.push(k, nextChild);
        }
      }
      // Simulate FSEvents delivering a nested child change notification while `listTree` is still in flight!
      queueMicrotask(() => {
        fsListener?.({ changedPaths, structural: true });
      });
      return newPath;
    },
    deleteEntry: async (vault, path) => {
      const fileMap = vaults.get(vault)!;
      for (const k of Array.from(fileMap.keys())) {
        if (k === path || k.startsWith(`${path}/`)) {
          fileMap.delete(k);
        }
      }
    },
    revealEntry: async () => {},
    saveAsset: async (_vault, _docPath, _data, ext) => `./assets/paste.${ext}`,
    onFsChanged: async (handler) => {
      fsListener = handler;
      return () => {
        if (fsListener === handler) {
          fsListener = null;
        }
      };
    },
  };

  return {
    gateway,
    setBootstrapVault: (v: string | null) => {
      activeVaultPath = v;
    },
    setOpenTabsSeed: (
      vault: string,
      tabs: string[],
      lastDoc: string | null,
    ) => {
      openTabsByVault.set(vault, tabs);
      lastDocByVault.set(vault, lastDoc);
    },
    setWriteDelay: (fn: (() => Promise<void>) | null) => {
      writeDelay = fn;
    },
    readDiskRaw: (vault: string, path: string) =>
      vaults.get(vault)?.get(path)?.content ?? null,
    externalWrite: (vault: string, path: string, content: string) => {
      const fileMap = vaults.get(vault)!;
      const cur = fileMap.get(path);
      fileMap.set(path, { content, rev: (cur?.rev ?? 0) + 1 });
      fsListener?.({ changedPaths: [path], structural: !cur });
    },
    externalDelete: (vault: string, path: string) => {
      const fileMap = vaults.get(vault)!;
      for (const k of Array.from(fileMap.keys())) {
        if (k === path || k.startsWith(`${path}/`)) {
          fileMap.delete(k);
        }
      }
      fsListener?.({ changedPaths: [path], structural: true });
    },
  };
}

describe("WorkspaceController & DocumentSaveCoordinator", () => {
  it("bootstraps with lazy background tab hydration, coalesces debounced saves, and protects newer edits during in-flight writes", async () => {
    vi.useFakeTimers();
    try {
      const fake = createFakeVault({
        "/vaults/main": {
          "README.md": "# Welcome\n\nInitial text.\n",
          "notes/todo.md": "# Todo\n\n- Ship refactor\n",
        },
      });
      fake.setOpenTabsSeed(
        "/vaults/main",
        ["README.md", "notes/todo.md"],
        "README.md",
      );

      const writeSpy = vi.spyOn(fake.gateway, "writeDoc");
      const ws = new WorkspaceController({
        vault: fake.gateway,
        saveDebounceMs: 300,
      });

      await ws.bootstrap();
      expect(ws.getState().bootstrapping).toBe(false);
      expect(ws.getState().activeTabPath).toBe("README.md");
      expect(ws.getState().tabOrder).toEqual(["README.md", "notes/todo.md"]);
      // Background tab stays unparsed until activated (lazy hydration).
      expect(Object.keys(ws.getState().tabs)).toEqual(["README.md"]);

      // Rapid ProseMirror edits coalesce into a single debounced write.
      ws.handleEditorChange(
        parseMarkdownDocument("# Welcome\n\nDraft 1\n").doc,
      );
      ws.handleEditorChange(
        parseMarkdownDocument("# Welcome\n\nDraft 2\n").doc,
      );
      expect(ws.getActiveDoc()?.dirty).toBe(true);
      expect(writeSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(300);
      expect(writeSpy).toHaveBeenCalledTimes(1);
      expect(fake.readDiskRaw("/vaults/main", "README.md")).toBe(
        "# Welcome\n\nDraft 2\n",
      );
      expect(ws.getActiveDoc()?.dirty).toBe(false);

      // Concurrent edit while save is in flight: tab must stay dirty until the newer seq flushes.
      let releaseWrite!: () => void;
      fake.setWriteDelay(
        () =>
          new Promise<void>((resolve) => {
            releaseWrite = resolve;
          }),
      );

      ws.handleSourceChange("# Welcome\n\nIn-flight v1\n");
      const flush1 = ws.flushActiveTabSave();
      // User types v2 before v1 finishes writing to disk.
      ws.handleSourceChange("# Welcome\n\nNewer v2\n");

      releaseWrite();
      await flush1;
      expect(ws.getActiveDoc()?.dirty).toBe(true);
      expect(ws.getActiveDoc()?.rawMarkdown).toBe("# Welcome\n\nNewer v2\n");

      fake.setWriteDelay(null);
      await vi.advanceTimersByTimeAsync(300);
      expect(ws.getActiveDoc()?.dirty).toBe(false);
      expect(fake.readDiskRaw("/vaults/main", "README.md")).toBe(
        "# Welcome\n\nNewer v2\n",
      );

      // Activating the unhydrated background tab loads it on demand.
      await ws.activateTab("notes/todo.md");
      expect(ws.getState().activeTabPath).toBe("notes/todo.md");
      expect(ws.getActiveDoc()?.rawMarkdown).toContain("Ship refactor");

      ws.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles external fs changes, optimistic-lock conflicts (reload vs force overwrite), and window-close safety prompts", async () => {
    const fake = createFakeVault({
      "/vaults/main": {
        "README.md": "# Base\n",
        "clean.md": "# Clean\n",
      },
    });
    const confirmSpy = vi.fn(() => false);
    const ws = new WorkspaceController({
      vault: fake.gateway,
      confirm: confirmSpy,
      saveDebounceMs: 10_000,
    });
    ws.start();
    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));

    await ws.openDocument("clean.md", { newTab: true });
    // External edit on a clean tab live-reloads seamlessly.
    fake.externalWrite("/vaults/main", "clean.md", "# Live Reloaded\n");
    await vi.waitFor(() =>
      expect(ws.getState().tabs["clean.md"]?.rawMarkdown).toBe(
        "# Live Reloaded\n",
      ),
    );

    // External deletion of a clean tab closes it automatically without prompts.
    fake.externalDelete("/vaults/main", "clean.md");
    await vi.waitFor(() =>
      expect(ws.getState().tabOrder).toEqual(["README.md"]),
    );
    expect(confirmSpy).not.toHaveBeenCalled();

    // Dirty edit + external disk modification raises conflict on save or fs event.
    ws.handleSourceChange("# Local Unsaved\n");
    fake.externalWrite("/vaults/main", "README.md", "# Disk Diverged\n");
    await ws.flushActiveTabSave();
    expect(ws.getActiveDoc()?.conflict).toBe(true);
    expect(fake.readDiskRaw("/vaults/main", "README.md")).toBe(
      "# Disk Diverged\n",
    );

    // Window close is blocked when user declines confirmation on conflicted tab.
    expect(await ws.confirmCanCloseWindow()).toBe(false);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    // Reload from disk clears conflict and adopts disk content.
    await ws.reloadActiveFromDisk();
    expect(ws.getActiveDoc()?.conflict).toBe(false);
    expect(ws.getActiveDoc()?.dirty).toBe(false);
    expect(ws.getActiveDoc()?.rawMarkdown).toBe("# Disk Diverged\n");

    // Trigger conflict again and resolve via "Keep my edits" (force overwrite).
    ws.handleSourceChange("# Local Winner\n");
    fake.externalWrite("/vaults/main", "README.md", "# Disk Loser\n");
    await ws.flushActiveTabSave();
    expect(ws.getActiveDoc()?.conflict).toBe(true);

    await ws.overwriteDiskWithLocal();
    expect(ws.getActiveDoc()?.conflict).toBe(false);
    expect(ws.getActiveDoc()?.dirty).toBe(false);
    expect(fake.readDiskRaw("/vaults/main", "README.md")).toBe(
      "# Local Winner\n",
    );
    expect(await ws.confirmCanCloseWindow()).toBe(true);

    ws.dispose();
  });

  it("synchronizes Source <-> Edit view modes, remaps open tabs across folder rename/move, and evicts tabs on folder delete", async () => {
    const fake = createFakeVault({
      "/vaults/main": {
        "README.md": "---\ntitle: Spec\n---\n\n# Intro\n",
        "projects/arch.md": "# Architecture\n",
      },
      "/vaults/second": {
        "hello.md": "# Second Vault\n",
      },
    });
    const toasts: string[] = [];
    const ws = new WorkspaceController({
      vault: fake.gateway,
      onToast: (msg) => toasts.push(msg),
      saveDebounceMs: 50,
    });

    await ws.bootstrap();

    // Edit -> Source serializes dirty ProseMirror doc while preserving YAML frontmatter verbatim.
    ws.handleEditorChange(parseMarkdownDocument("# Updated Intro\n").doc);
    ws.switchViewMode("source");
    expect(ws.getActiveDoc()?.rawMarkdown).toBe(
      "---\ntitle: Spec\n---\n\n# Updated Intro\n",
    );

    // Source -> Edit reparses raw Markdown edits into ProseMirror doc and bumps externalRevision.
    const revBefore = ws.getActiveDoc()!.externalRevision;
    ws.handleSourceChange(
      "---\ntitle: Spec\n---\n\n# From Source\n\n## Subheading\n",
    );
    ws.switchViewMode("edit");
    expect(ws.getActiveDoc()!.externalRevision).toBe(revBefore + 1);
    expect(ws.getActiveDoc()!.doc.content?.[0]?.content?.[0]?.text).toBe(
      "From Source",
    );

    // Open child note in a second tab, rename parent folder `projects` -> `specs`, and verify tab remap.
    await ws.openDocument("projects/arch.md", { newTab: true });
    expect(ws.getState().activeTabPath).toBe("projects/arch.md");

    await ws.renameEntry("projects", "specs", true);
    expect(ws.getState().activeTabPath).toBe("specs/arch.md");
    expect(ws.getState().tabOrder).toEqual(["README.md", "specs/arch.md"]);

    // Request & confirm folder deletion: evicts `specs/arch.md`, falls back to `README.md`, and emits toast.
    ws.requestDeleteEntry("specs", "specs", true);
    expect(ws.getState().pendingDelete?.nestedNoteCount).toBe(1);
    await ws.confirmDeleteEntry();
    expect(ws.getState().pendingDelete).toBeNull();
    expect(ws.getState().tabOrder).toEqual(["README.md"]);
    expect(ws.getState().activeTabPath).toBe("README.md");
    expect(toasts).toHaveLength(1);

    // Switch vaults cleanly and open first available note.
    await ws.openVault("/vaults/second");
    expect(ws.getState().vaultInfo?.path).toBe("/vaults/second");
    expect(ws.getState().activeTabPath).toBe("hello.md");

    ws.dispose();
  });

  it("survives React StrictMode mount -> cleanup -> remount cycles and keeps fs watcher active", async () => {
    const fake = createFakeVault({
      "/vaults/main": {
        "README.md": "# StrictMode Initial\n",
      },
    });
    const ws = new WorkspaceController({
      vault: fake.gateway,
    });

    // Simulate React 19 StrictMode: first effect mounts and immediately runs cleanup before remounting.
    const cleanupFirst = ws.start();
    cleanupFirst();
    const cleanupSecond = ws.start();

    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));
    expect(ws.getState().vaultInfo?.path).toBe("/vaults/main");
    expect(ws.getActiveDoc()?.rawMarkdown).toBe("# StrictMode Initial\n");

    // External fs change after StrictMode remount must still live-reload the open tab.
    fake.externalWrite("/vaults/main", "README.md", "# StrictMode Reloaded\n");
    await vi.waitFor(() =>
      expect(ws.getActiveDoc()?.rawMarkdown).toBe("# StrictMode Reloaded\n"),
    );

    cleanupSecond();
    ws.dispose();
  });
});

describe("LayoutController", () => {
  it("clamps & persists sidebar width and remembers panel visibility across Zen mode transitions", () => {
    const saved = new Map<string, string>();
    const layout = new LayoutController({
      storage: {
        getItem: (k) => saved.get(k) ?? null,
        setItem: (k, v) => {
          saved.set(k, v);
        },
      },
    });

    layout.setSidebarWidth(999);
    expect(layout.getState().sidebarWidth).toBe(440);
    expect(saved.get("inkstone:sidebar-width")).toBe("440");

    layout.setSidebarOpen(false);
    layout.setOutlineOpen(true);
    layout.toggleZenMode();
    expect(layout.getState().zenMode).toBe(true);

    layout.toggleZenMode();
    expect(layout.getState().zenMode).toBe(false);
    expect(layout.getState().sidebarOpen).toBe(false);
    expect(layout.getState().outlineOpen).toBe(true);

    layout.startCreateNoteFromShortcut("projects/2026");
    expect(layout.getState().sidebarOpen).toBe(true);
    expect(layout.getState().inlineCreate).toEqual({
      parentDir: "projects/2026",
      kind: "file",
    });

    expect(layout.getState().fileTreeSort).toBe("name");
    layout.toggleFileTreeSort();
    expect(layout.getState().fileTreeSort).toBe("modified");
    expect(saved.get("inkstone:file-tree-sort")).toBe("modified");

    layout.dispose();
  });
});

describe("Platform window close and application quit lifecycle", () => {
  function createLifecycleSpies(overrides: Partial<WindowLifecycleDeps> = {}) {
    const flushAllPendingSaves = vi.fn(async () => {});
    const hasUnsavedOrConflictTabs = vi.fn(() => false);
    const confirmCanCloseWindow = vi.fn(async () => true);
    const onBeforeExit = vi.fn(async () => {});
    const hideWindow = vi.fn(async () => {});
    const showAndFocusWindow = vi.fn(async () => {});
    const destroyWindow = vi.fn(async () => {});
    const confirmAppExit = vi.fn(async () => {});
    const cancelAppExit = vi.fn(async () => {});

    const deps: WindowLifecycleDeps = {
      isMac: true,
      flushAllPendingSaves,
      hasUnsavedOrConflictTabs,
      confirmCanCloseWindow,
      onBeforeExit,
      hideWindow,
      showAndFocusWindow,
      destroyWindow,
      confirmAppExit,
      cancelAppExit,
      ...overrides,
    };

    return {
      deps,
      flushAllPendingSaves,
      hasUnsavedOrConflictTabs,
      confirmCanCloseWindow,
      onBeforeExit,
      hideWindow,
      showAndFocusWindow,
      destroyWindow,
      confirmAppExit,
      cancelAppExit,
    };
  }

  it("hides the window to the Dock on macOS titlebar close after flushing saves without destroying the app", async () => {
    const spies = createLifecycleSpies({ isMac: true });
    await handleWindowCloseRequest(spies.deps);

    expect(spies.flushAllPendingSaves).toHaveBeenCalledTimes(1);
    expect(spies.hideWindow).toHaveBeenCalledTimes(1);
    expect(spies.destroyWindow).not.toHaveBeenCalled();
    expect(spies.onBeforeExit).not.toHaveBeenCalled();
    expect(spies.confirmCanCloseWindow).not.toHaveBeenCalled();
  });

  it("runs exit guards, finalizes backups, and destroys the window on Windows/Linux close", async () => {
    const blocked = createLifecycleSpies({
      isMac: false,
      confirmCanCloseWindow: vi.fn(async () => false),
    });
    await handleWindowCloseRequest(blocked.deps);
    expect(blocked.destroyWindow).not.toHaveBeenCalled();
    expect(blocked.onBeforeExit).not.toHaveBeenCalled();

    const allowed = createLifecycleSpies({ isMac: false });
    await handleWindowCloseRequest(allowed.deps);
    expect(allowed.confirmCanCloseWindow).toHaveBeenCalledTimes(1);
    expect(allowed.onBeforeExit).toHaveBeenCalledTimes(1);
    expect(allowed.destroyWindow).toHaveBeenCalledTimes(1);
    expect(allowed.hideWindow).not.toHaveBeenCalled();
  });

  it("reveals hidden window on macOS Cmd+Q when conflicts exist, cancels quit on user abort, and confirms exit when approved", async () => {
    const aborted = createLifecycleSpies({
      isMac: true,
      hasUnsavedOrConflictTabs: vi.fn(() => true),
      confirmCanCloseWindow: vi.fn(async () => false),
    });
    await handleAppQuitRequest(aborted.deps);
    expect(aborted.flushAllPendingSaves).toHaveBeenCalledTimes(1);
    expect(aborted.showAndFocusWindow).toHaveBeenCalledTimes(1);
    expect(aborted.cancelAppExit).toHaveBeenCalledTimes(1);
    expect(aborted.confirmAppExit).not.toHaveBeenCalled();
    expect(aborted.onBeforeExit).not.toHaveBeenCalled();

    const approved = createLifecycleSpies({ isMac: true });
    await handleAppQuitRequest(approved.deps);
    expect(approved.showAndFocusWindow).not.toHaveBeenCalled();
    expect(approved.confirmCanCloseWindow).toHaveBeenCalledTimes(1);
    expect(approved.onBeforeExit).toHaveBeenCalledTimes(1);
    expect(approved.confirmAppExit).toHaveBeenCalledTimes(1);
    expect(approved.cancelAppExit).not.toHaveBeenCalled();
  });

  it("matches titlebar drag regions while excluding tabs and controls, delays dragging until threshold, and toggles maximize on double-click", () => {
    const el = (
      tagName: string,
      attrs: Record<string, string> = {},
    ): DragRegionElementLike => ({
      tagName,
      getAttribute: (name) => (name in attrs ? attrs[name]! : null),
      hasAttribute: (name) => name in attrs,
    });

    const deepHeader = el("HEADER", { "data-tauri-drag-region": "deep" });
    const leftFlex = el("DIV");
    const tabBarWrapper = el("DIV");
    const tabList = el("DIV", { role: "tablist" });
    const tabItem = el("DIV", {
      role: "tab",
      "data-tauri-drag-region": "false",
      tabindex: "0",
    });
    const tabTitle = el("SPAN");
    const newTabButton = el("BUTTON", { type: "button" });
    const iconSvg = el("svg");
    const bareOverlayStrip = el("DIV", { "data-tauri-drag-region": "" });
    const bareStripChild = el("SPAN");

    expect(isTitlebarDragRegionTarget([leftFlex, deepHeader])).toBe(true);
    expect(
      isTitlebarDragRegionTarget([
        tabList,
        tabBarWrapper,
        leftFlex,
        deepHeader,
      ]),
    ).toBe(true);
    expect(isTitlebarDragRegionTarget([bareOverlayStrip])).toBe(true);
    expect(isTitlebarDragRegionTarget([bareStripChild, bareOverlayStrip])).toBe(
      false,
    );
    expect(
      isTitlebarDragRegionTarget([
        tabTitle,
        tabItem,
        tabList,
        tabBarWrapper,
        leftFlex,
        deepHeader,
      ]),
    ).toBe(false);
    expect(
      isTitlebarDragRegionTarget([iconSvg, newTabButton, leftFlex, deepHeader]),
    ).toBe(false);

    const docListeners = {
      mousedown: new Set<(e: TitlebarMouseEventLike) => void>(),
      mouseup: new Set<(e: TitlebarMouseEventLike) => void>(),
      dblclick: new Set<(e: TitlebarMouseEventLike) => void>(),
    };
    const winListeners = {
      mousemove: new Set<(e: TitlebarMouseEventLike) => void>(),
      mouseup: new Set<(e: TitlebarMouseEventLike) => void>(),
      blur: new Set<() => void>(),
    };

    const host: TitlebarGestureHost = {
      onDocMouse: (type, listener) => {
        docListeners[type].add(listener);
        return () => docListeners[type].delete(listener);
      },
      onWinMouse: (type, listener) => {
        winListeners[type].add(listener);
        return () => winListeners[type].delete(listener);
      },
      onWinBlur: (listener) => {
        winListeners.blur.add(listener);
        return () => winListeners.blur.delete(listener);
      },
    };

    const startDragging = vi.fn();
    const toggleMaximize = vi.fn();
    const detach = attachTitlebarWindowGestures(host, {
      startDragging,
      toggleMaximize,
    });

    const fireEvent = (
      targets: Set<(e: TitlebarMouseEventLike) => void>,
      init: {
        path: readonly unknown[];
        clientX: number;
        clientY: number;
        detail?: number;
        button?: number;
        buttons?: number;
      },
    ) => {
      let prevented = false;
      let stopped = false;
      const event: TitlebarMouseEventLike = {
        button: init.button ?? 0,
        buttons: init.buttons ?? 1,
        detail: init.detail ?? 1,
        clientX: init.clientX,
        clientY: init.clientY,
        composedPath: () => init.path,
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      };
      for (const listener of [...targets]) {
        listener(event);
      }
      return { prevented, stopped };
    };

    const blankHeaderPath = [leftFlex, deepHeader];

    // Double-click with slight trackpad jitter (< threshold) toggles maximize without starting a window drag.
    const down1 = fireEvent(docListeners.mousedown, {
      path: blankHeaderPath,
      clientX: 420,
      clientY: 18,
      detail: 1,
    });
    expect(down1.prevented).toBe(true);
    expect(down1.stopped).toBe(true);

    fireEvent(winListeners.mousemove, {
      path: blankHeaderPath,
      clientX: 421,
      clientY: 19,
      buttons: 1,
    });
    expect(startDragging).not.toHaveBeenCalled();

    const up1 = fireEvent(docListeners.mouseup, {
      path: blankHeaderPath,
      clientX: 421,
      clientY: 19,
      detail: 1,
      buttons: 0,
    });
    expect(up1.stopped).toBe(true);

    fireEvent(docListeners.mousedown, {
      path: blankHeaderPath,
      clientX: 421,
      clientY: 19,
      detail: 2,
    });
    fireEvent(docListeners.mouseup, {
      path: blankHeaderPath,
      clientX: 422,
      clientY: 19,
      detail: 2,
      buttons: 0,
    });
    const dbl = fireEvent(docListeners.dblclick, {
      path: blankHeaderPath,
      clientX: 422,
      clientY: 19,
      detail: 2,
      buttons: 0,
    });
    expect(dbl.prevented).toBe(true);
    expect(dbl.stopped).toBe(true);
    expect(startDragging).not.toHaveBeenCalled();
    expect(toggleMaximize).toHaveBeenCalledTimes(1);

    // Dragging beyond TITLEBAR_DRAG_THRESHOLD_PX initiates native window dragging exactly once.
    fireEvent(docListeners.mousedown, {
      path: blankHeaderPath,
      clientX: 300,
      clientY: 20,
      detail: 1,
    });
    fireEvent(winListeners.mousemove, {
      path: blankHeaderPath,
      clientX: 300 + TITLEBAR_DRAG_THRESHOLD_PX - 1,
      clientY: 20,
      buttons: 1,
    });
    expect(startDragging).not.toHaveBeenCalled();

    fireEvent(winListeners.mousemove, {
      path: blankHeaderPath,
      clientX: 300 + TITLEBAR_DRAG_THRESHOLD_PX,
      clientY: 20,
      buttons: 1,
    });
    fireEvent(winListeners.mousemove, {
      path: blankHeaderPath,
      clientX: 340,
      clientY: 25,
      buttons: 1,
    });
    expect(startDragging).toHaveBeenCalledTimes(1);

    // Interactive tab items and toolbar buttons are never intercepted.
    const tabPath = [tabTitle, tabItem, tabList, tabBarWrapper, deepHeader];
    const tabDown = fireEvent(docListeners.mousedown, {
      path: tabPath,
      clientX: 180,
      clientY: 18,
      detail: 1,
    });
    const tabDbl = fireEvent(docListeners.dblclick, {
      path: tabPath,
      clientX: 180,
      clientY: 18,
      detail: 2,
      buttons: 0,
    });
    expect(tabDown.prevented).toBe(false);
    expect(tabDown.stopped).toBe(false);
    expect(tabDbl.prevented).toBe(false);
    expect(tabDbl.stopped).toBe(false);
    expect(toggleMaximize).toHaveBeenCalledTimes(1);

    detach();
  });

  it("routes native macOS menu actions and makes Cmd+W close the active tab before hiding the window when empty", async () => {
    const fake = createFakeVault({
      "/vaults/main": {
        "README.md": "# Menu Test\n\n## Section\n",
      },
    });
    const workspace = new WorkspaceController({ vault: fake.gateway });
    const layout = new LayoutController({
      storage: { getItem: () => null, setItem: () => {} },
    });
    const settings = new SettingsController({
      storage: { getItem: () => null, setItem: () => {} },
      getInitialSystemDark: () => false,
      observeSystemDark: () => () => {},
      applyTypography: () => {},
      applyTheme: () => {},
      syncNativeWindowTheme: async () => {},
      startupCheckDelayMs: null,
    });

    await workspace.bootstrap();
    expect(workspace.getState().activeTabPath).toBe("README.md");

    const hideMainWindow = vi.fn(async () => {});
    const openFindInNote = vi.fn();
    const target = {
      workspace,
      layout,
      settings,
      isMac: true,
      hideMainWindow,
      openFindInNote,
    };

    // Preferences, View toggles, Search, and Find in Note route cleanly.
    await dispatchWorkspaceMenuAction("preferences", target);
    expect(settings.getState().settingsOpen).toBe(true);
    settings.setSettingsOpen(false);

    // Open a nested note (`docs/guide.md`) and verify `new_note` targets `docs` instead of always root.
    await workspace.createEntry("docs", "file", "guide.md");
    expect(workspace.getState().activeTabPath).toBe("docs/guide.md");
    await dispatchWorkspaceMenuAction("new_note", target);
    expect(layout.getState().inlineCreate).toEqual({
      parentDir: "docs",
      kind: "file",
    });
    layout.setInlineCreate(null);
    await workspace.openDocument("README.md");
    expect(workspace.getState().activeTabPath).toBe("README.md");

    await dispatchWorkspaceMenuAction("toggle_view_mode", target);
    expect(workspace.getState().viewMode).toBe("source");
    await dispatchWorkspaceMenuAction("toggle_view_mode", target);
    expect(workspace.getState().viewMode).toBe("edit");

    await dispatchWorkspaceMenuAction("toggle_lock", target);
    expect(workspace.getState().noteLocked).toBe(true);
    await dispatchWorkspaceMenuAction("toggle_lock", target);
    expect(workspace.getState().noteLocked).toBe(false);

    await dispatchWorkspaceMenuAction("toggle_outline", target);
    expect(layout.getState().outlineOpen).toBe(true);

    await dispatchWorkspaceMenuAction("find_in_note", target);
    expect(openFindInNote).toHaveBeenCalledTimes(1);

    await dispatchWorkspaceMenuAction("version_history", target);
    expect(layout.getState().historyOpen).toBe(true);
    expect(layout.getState().historyInitialTab).toBe("document");
    layout.closeHistory();

    // First `Cmd+W` (`close_tab_or_window`) closes the active tab WITHOUT hiding the window!
    await dispatchWorkspaceMenuAction("close_tab_or_window", target);
    expect(workspace.getState().activeTabPath).toBeNull();
    expect(hideMainWindow).not.toHaveBeenCalled();

    // When no tabs remain open, `Version History…` opens Deleted Notes recovery, and a second `Cmd+W` hides the window to the Dock.
    await dispatchWorkspaceMenuAction("version_history", target);
    expect(layout.getState().historyInitialTab).toBe("deleted");
    layout.closeHistory();

    await dispatchWorkspaceMenuAction("close_tab_or_window", target);
    expect(hideMainWindow).toHaveBeenCalledTimes(1);

    workspace.dispose();
    layout.dispose();
    settings.dispose();
  });

  it("handles relative Markdown link navigation cleanly, offering one-click creation for missing target notes without raw OS error dumps", async () => {
    const fake = createFakeVault({
      "/vaults/main": {
        "README.md": "# Welcome\n\nSee [Guide](./docs/Guide.md).\n",
        "docs/Guide.md": "# Guide\n",
      },
    });
    const ws = new WorkspaceController({ vault: fake.gateway });
    await ws.bootstrap();
    expect(ws.getState().activeTabPath).toBe("README.md");

    // 1. Existing target (including case-insensitive path reference `./docs/guide.md`) opens cleanly with no error or missing-link banner.
    const openedExisting = await ws.openLinkedDocument("docs/guide.md");
    expect(openedExisting).toBe("docs/Guide.md");
    expect(ws.getState().activeTabPath).toBe("docs/Guide.md");
    expect(ws.getState().missingLinkTarget).toBeNull();
    expect(ws.getState().error).toBeNull();

    // 2. Clicking a link to a not-yet-created note (`docs/roadmap/next.md`) surfaces `missingLinkTarget` instead of a raw OS `No such file` error.
    const openedMissing = await ws.openLinkedDocument("docs/roadmap/next.md");
    expect(openedMissing).toBeNull();
    expect(ws.getState().error).toBeNull();
    expect(ws.getState().missingLinkTarget).toEqual({
      path: "docs/roadmap/next.md",
    });

    // 3. Confirming `createMissingLinkedNote` creates the note on disk, clears the banner, and opens it in editable mode.
    ws.setNoteLocked(true);
    ws.switchViewMode("source");
    const created = await ws.createMissingLinkedNote();
    expect(created).toBe(true);
    expect(ws.getState().missingLinkTarget).toBeNull();
    expect(ws.getState().activeTabPath).toBe("docs/roadmap/next.md");
    expect(ws.getState().viewMode).toBe("edit");
    expect(ws.getState().noteLocked).toBe(false);
    expect(ws.getActiveDoc()?.rawMarkdown).toBe("# next\n\n");

    ws.dispose();
  });

  it("supports tab drag reordering, Close Tabs to the Right, and Close Others while respecting conflict cancellations", async () => {
    const confirmCalls: string[] = [];
    const fake = createFakeVault({
      "/vaults/main": {
        "a.md": "# A\n",
        "b.md": "# B\n",
        "c.md": "# C\n",
        "d.md": "# D\n",
      },
    });
    let allowConfirm = false;
    const ws = new WorkspaceController({
      vault: fake.gateway,
      confirm: (msg) => {
        confirmCalls.push(msg);
        return allowConfirm;
      },
    });

    await ws.bootstrap();
    await ws.openDocument("b.md", { newTab: true });
    await ws.openDocument("c.md", { newTab: true });
    await ws.openDocument("d.md", { newTab: true });
    expect(ws.getState().tabOrder).toEqual(["a.md", "b.md", "c.md", "d.md"]);

    // 1. Reorder `d.md` before `b.md` -> ["a.md", "d.md", "b.md", "c.md"] and persists to config.
    ws.reorderTabs("d.md", "b.md", "before");
    expect(ws.getState().tabOrder).toEqual(["a.md", "d.md", "b.md", "c.md"]);
    expect(await fake.gateway.getOpenTabs("/vaults/main")).toEqual([
      "a.md",
      "d.md",
      "b.md",
      "c.md",
    ]);

    // 2. Close tabs to the right of `d.md` while active tab (`c.md`) is to the right -> activates `d.md` and closes `b.md`, `c.md`.
    await ws.activateTab("c.md");
    await ws.closeTabsToRight("d.md");
    expect(ws.getState().tabOrder).toEqual(["a.md", "d.md"]);
    expect(ws.getState().activeTabPath).toBe("d.md");

    // 3. Reopen `b.md` and trigger an external conflict on `b.md`; `closeOtherTabs("a.md")` stops if user cancels prompt.
    await ws.openDocument("b.md", { newTab: true });
    ws.handleSourceChange("# B local edit\n");
    fake.externalWrite("/vaults/main", "b.md", "# B external edit\n");
    await vi.waitFor(() =>
      expect(ws.getState().tabs["b.md"]?.conflict).toBe(true),
    );

    allowConfirm = false;
    await ws.closeOtherTabs("a.md");
    expect(confirmCalls).toHaveLength(1);
    expect(ws.getState().tabOrder).toEqual(["a.md", "b.md"]);

    allowConfirm = true;
    await ws.closeOtherTabs("a.md");
    expect(ws.getState().tabOrder).toEqual(["a.md"]);
    expect(ws.getState().activeTabPath).toBe("a.md");

    ws.dispose();
  });

  it("handles image assets in the file tree: preserves extensions on rename, moves images cleanly, counts folder images on delete, and refreshes tree after saving pasted assets", async () => {
    const fake = createFakeVault({
      "/vaults/main": {
        "README.md": "# Home\n",
        "assets/9f86d081.png": "PNG",
      },
    });
    fake.gateway.saveAsset = async (vault, _docPath, _data, ext) => {
      const savedRel = `assets/new-pasted.${ext}`;
      fake.externalWrite(vault, savedRel, "PNG2");
      return savedRel;
    };

    const ws = new WorkspaceController({ vault: fake.gateway });
    await ws.bootstrap();

    // Attempting to open an image as a Markdown note tab is safely ignored.
    await ws.openDocument("assets/9f86d081.png", { newTab: true });
    expect(ws.getState().tabOrder).toEqual(["README.md"]);

    // Renaming an image without typing an extension preserves `.png`.
    await ws.renameEntry("assets/9f86d081.png", "architecture-flow", false);
    const assetsNodeAfterRename = ws
      .getState()
      .tree.find((n) => n.kind === "folder" && n.path === "assets");
    expect(
      assetsNodeAfterRename?.kind === "folder" &&
        assetsNodeAfterRename.children.map((c) => c.path),
    ).toEqual(["assets/architecture-flow.png"]);

    // Saving a pasted image refreshes the file tree immediately.
    const savedRel = await ws.saveImageAsset("ZmFrZQ==", "png");
    expect(savedRel).toBe("assets/new-pasted.png");
    const assetsNodeAfterSave = ws
      .getState()
      .tree.find((n) => n.kind === "folder" && n.path === "assets");
    expect(
      assetsNodeAfterSave?.kind === "folder" &&
        assetsNodeAfterSave.children.map((c) => c.path),
    ).toEqual(["assets/architecture-flow.png", "assets/new-pasted.png"]);

    // Requesting deletion on `assets` reports nested image counts accurately, and requesting deletion on an image flags `isImage`.
    ws.requestDeleteEntry("assets", "assets", true);
    expect(ws.getState().pendingDelete).toMatchObject({
      path: "assets",
      isFolder: true,
      isImage: false,
      nestedNoteCount: 0,
      nestedImageCount: 2,
      nestedFolderCount: 0,
    });
    ws.cancelDeleteEntry();

    ws.requestDeleteEntry(
      "assets/architecture-flow.png",
      "architecture-flow.png",
      false,
    );
    expect(ws.getState().pendingDelete).toMatchObject({
      path: "assets/architecture-flow.png",
      isFolder: false,
      isImage: true,
    });
    await ws.confirmDeleteEntry();

    const assetsNodeAfterDelete = ws
      .getState()
      .tree.find((n) => n.kind === "folder" && n.path === "assets");
    expect(
      assetsNodeAfterDelete?.kind === "folder" &&
        assetsNodeAfterDelete.children.map((c) => c.path),
    ).toEqual(["assets/new-pasted.png"]);

    ws.dispose();
  });

  it("manages vaults non-destructively: creates new vaults, removes inactive or active vaults safely with dirty-save and conflict guards, and dispatches Manage Vaults menu action", async () => {
    const fake = createFakeVault({
      "/vaults/personal": {
        "inbox.md": "# Personal Inbox\n",
      },
      "/vaults/work": {
        "roadmap.md": "# Work Roadmap\n",
      },
    });
    const beforeSwitchVaults: string[] = [];
    let allowDiscardConflict = false;

    const layout = new LayoutController();
    const settings = new SettingsController({ startupCheckDelayMs: null });
    const ws = new WorkspaceController({
      vault: fake.gateway,
      confirm: async () => allowDiscardConflict,
      pickFolderDialog: async () => "/Users/jay/Documents",
      onBeforeSwitchVault: async (prev) => {
        beforeSwitchVaults.push(prev);
      },
    });

    ws.start();
    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));
    expect(ws.getState().vaultInfo?.path).toBe("/vaults/personal");
    expect(ws.getState().recentVaults).toEqual([
      "/vaults/personal",
      "/vaults/work",
    ]);

    // Native menu action `manage_vaults` opens the Vault Manager modal.
    expect(layout.getState().vaultManagerOpen).toBe(false);
    await dispatchWorkspaceMenuAction("manage_vaults", {
      workspace: ws,
      layout,
      settings,
      isMac: true,
      hideMainWindow: async () => {},
      openFindInNote: () => {},
    });
    expect(layout.getState().vaultManagerOpen).toBe(true);

    // Removing an inactive vault removes it from recentVaults without disturbing the active vault or disk files.
    const removedInactive = await ws.removeRecentVault("/vaults/work");
    expect(removedInactive).toBe(true);
    expect(ws.getState().vaultInfo?.path).toBe("/vaults/personal");
    expect(ws.getState().recentVaults).toEqual(["/vaults/personal"]);
    expect(fake.readDiskRaw("/vaults/work", "roadmap.md")).toBe(
      "# Work Roadmap\n",
    );

    // Create a brand new vault under a picked directory; pending dirty edits in the current vault are flushed first.
    ws.handleSourceChange("# Personal Inbox\n\nSaved before vault creation.\n");
    const pickedParent = await ws.pickDirectory();
    expect(pickedParent).toBe("/Users/jay/Documents");

    const createdOk = await ws.createVault(pickedParent!, "Research");
    expect(createdOk).toBe(true);
    expect(fake.readDiskRaw("/vaults/personal", "inbox.md")).toBe(
      "# Personal Inbox\n\nSaved before vault creation.\n",
    );
    expect(beforeSwitchVaults).toEqual(["/vaults/personal"]);
    expect(ws.getState().vaultInfo).toEqual({
      path: "/Users/jay/Documents/Research",
      name: "Research",
    });
    expect(ws.getState().tree).toEqual([]);
    expect(ws.getState().tabOrder).toEqual([]);
    expect(ws.getState().recentVaults).toEqual([
      "/Users/jay/Documents/Research",
      "/vaults/personal",
    ]);

    // Switch back to `/vaults/personal`, trigger an external conflict, and verify removing the active vault respects conflict cancellation.
    await ws.openVault("/vaults/personal");
    ws.handleSourceChange("# Personal Inbox\n\nLocal conflicting edit\n");
    fake.externalWrite(
      "/vaults/personal",
      "inbox.md",
      "# Personal Inbox\n\nExternal AI edit\n",
    );
    await vi.waitFor(() => expect(ws.getActiveDoc()?.conflict).toBe(true));

    allowDiscardConflict = false;
    const cancelledRemove = await ws.removeRecentVault("/vaults/personal");
    expect(cancelledRemove).toBe(false);
    expect(ws.getState().vaultInfo?.path).toBe("/vaults/personal");
    expect(ws.getState().recentVaults).toContain("/vaults/personal");

    // Once user confirms discarding the conflicted edit, removing the active vault automatically switches to the next known vault without deleting disk files.
    allowDiscardConflict = true;
    const confirmedRemove = await ws.removeRecentVault("/vaults/personal/");
    expect(confirmedRemove).toBe(true);
    expect(ws.getState().vaultInfo).toEqual({
      path: "/Users/jay/Documents/Research",
      name: "Research",
    });
    expect(ws.getState().tabOrder).toEqual([]);
    expect(ws.getState().recentVaults).toEqual([
      "/Users/jay/Documents/Research",
    ]);
    expect(fake.readDiskRaw("/vaults/personal", "inbox.md")).toBe(
      "# Personal Inbox\n\nExternal AI edit\n",
    );

    // Removing the final remaining active vault closes the workspace cleanly to the empty Vault Manager state.
    const removedLastActive = await ws.removeRecentVault(
      "/Users/jay/Documents/Research",
    );
    expect(removedLastActive).toBe(true);
    expect(ws.getState().vaultInfo).toBeNull();
    expect(ws.getState().recentVaults).toEqual([]);
    expect(ws.getState().tabOrder).toEqual([]);

    expect(normalizeDialogDirectoryPath("/Users/jay/Vault")).toBe(
      "/Users/jay/Vault",
    );
    expect(normalizeDialogDirectoryPath(["/Users/jay/ArrayVault"])).toBe(
      "/Users/jay/ArrayVault",
    );
    expect(
      normalizeDialogDirectoryPath("file:///Users/jay/My%20Vault%20%E7%A0%9A"),
    ).toBe("/Users/jay/My Vault 砚");
    expect(normalizeDialogDirectoryPath("file:///C:/Users/jay/Notes")).toBe(
      "C:/Users/jay/Notes",
    );
    expect(normalizeDialogDirectoryPath(null)).toBeNull();

    expect(isSameVaultPath("/vaults/personal/", "/vaults/personal")).toBe(true);
    expect(parentDirectoryOfVaultPath("/Users/jay/Documents/Research")).toBe(
      "/Users/jay/Documents",
    );
    expect(parentDirectoryOfVaultPath("C:\\Users\\jay\\Notes\\")).toBe(
      "C:\\Users\\jay",
    );

    ws.dispose();
    layout.dispose();
    settings.dispose();
  });

  it("switches vaults atomically without blocking on slow background exit-backup archives", async () => {
    const fake = createFakeVault({
      "/vaults/large": {
        "a.md": "# Large Vault Note\n",
      },
      "/vaults/fast": {
        "b.md": "# Fast Target Note\n",
      },
    });

    let releaseSlowBackup!: () => void;
    const slowBackupPromise = new Promise<void>((resolve) => {
      releaseSlowBackup = resolve;
    });
    const backupStartedFor: string[] = [];
    let backupCompleted = false;

    const ws = new WorkspaceController({
      vault: fake.gateway,
      onBeforeSwitchVault: async (prevPath) => {
        backupStartedFor.push(prevPath);
        await slowBackupPromise;
        backupCompleted = true;
      },
    });

    ws.start();
    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));
    expect(ws.getState().vaultInfo?.path).toBe("/vaults/large");

    // Dirty edits are flushed before switching, while the slow ZIP archive runs asynchronously in the background.
    ws.handleSourceChange(
      "# Large Vault Note\n\nFlushed before instant switch.\n",
    );
    const switched = await ws.openVault("/vaults/fast");
    expect(switched).toBe(true);
    expect(ws.getState().vaultInfo?.path).toBe("/vaults/fast");
    expect(ws.getState().activeTabPath).toBe("b.md");
    expect(ws.getActiveDoc()?.rawMarkdown).toBe("# Fast Target Note\n");
    expect(fake.readDiskRaw("/vaults/large", "a.md")).toBe(
      "# Large Vault Note\n\nFlushed before instant switch.\n",
    );
    expect(backupStartedFor).toEqual(["/vaults/large"]);
    expect(backupCompleted).toBe(false);

    releaseSlowBackup();
    await slowBackupPromise;
    await Promise.resolve();
    expect(backupCompleted).toBe(true);

    ws.dispose();
  });

  it("fails closed when window close confirmation throws and blocks manual snapshot flush on conflicted tabs", async () => {
    const destroySpy = vi.fn(async () => {});
    await expect(
      handleWindowCloseRequest({
        isMac: false,
        flushAllPendingSaves: async () => {},
        hasUnsavedOrConflictTabs: () => true,
        confirmCanCloseWindow: async () => {
          throw new Error("dialog crashed");
        },
        hideWindow: async () => {},
        showAndFocusWindow: async () => {},
        destroyWindow: destroySpy,
        confirmAppExit: async () => {},
        cancelAppExit: async () => {},
      }),
    ).rejects.toThrow("dialog crashed");
    expect(destroySpy).not.toHaveBeenCalled();

    const fake = createFakeVault({ "/vault": { "note.md": "# Base\n" } });
    const ws = new WorkspaceController({ vault: fake.gateway });
    ws.start();
    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));

    ws.handleSourceChange("# Local draft\n");
    fake.externalWrite("/vault", "note.md", "# External edit\n");
    await ws.flushActiveTabSave();
    expect(ws.getActiveDoc()?.conflict).toBe(true);
    await expect(ws.flushActiveForManualSnapshot()).rejects.toThrow(
      /CONFLICT:/,
    );
    ws.dispose();
  });

  it("cancels dirty write on revert to saved baseline, prunes unhydrated & folder-deleted tabs, pins saveImageAsset docPath, and blocks background menu mutations under modals", async () => {
    const fake = createFakeVault({
      "/vault": {
        "root.md": "# Root\n",
        "notes/a.md": "# Note A\n",
        "notes/b.md": "# Note B\n",
      },
    });
    fake.setOpenTabsSeed(
      "/vault",
      ["root.md", "notes/a.md", "notes/b.md"],
      "root.md",
    );
    const writeSpy = vi.spyOn(fake.gateway, "writeDoc");
    const saveAssetSpy = vi.spyOn(fake.gateway, "saveAsset");

    const ws = new WorkspaceController({
      vault: fake.gateway,
      saveDebounceMs: 30,
    });
    const layout = new LayoutController();
    const settings = new SettingsController();
    ws.start();
    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));

    // 1. Editing then reverting back to `savedMarkdown` resets `dirty: false` and performs zero disk writes.
    ws.handleSourceChange("# Root edited\n");
    expect(ws.getActiveDoc()?.dirty).toBe(true);
    ws.handleSourceChange("# Root\n");
    expect(ws.getActiveDoc()?.dirty).toBe(false);
    await ws.flushAllPendingSaves();
    expect(writeSpy).not.toHaveBeenCalled();

    // 2. `saveImageAsset` with `expectedDocPath` targets the originating note even after switching tabs.
    await ws.openDocument("notes/a.md", { newTab: true });
    await ws.activateTab("root.md");
    await ws.saveImageAsset("ZmFrZQ==", "png", "notes/a.md");
    expect(saveAssetSpy).toHaveBeenCalledWith(
      "/vault",
      "notes/a.md",
      "ZmFrZQ==",
      "png",
    );

    // 3. External folder deletion (`rm -rf notes`) closes both hydrated `notes/a.md` and unhydrated `notes/b.md`.
    expect(ws.getState().tabs["notes/a.md"]).toBeDefined();
    expect(ws.getState().tabs["notes/b.md"]).toBeUndefined();
    fake.externalDelete("/vault", "notes");
    await vi.waitFor(() => {
      expect(ws.getState().tabOrder).toEqual(["root.md"]);
    });
    expect(ws.getState().tabs["notes/a.md"]).toBeUndefined();

    // 4. Open modal overlays block background `close_tab_or_window` while allowing modal-own toggle actions.
    const target = {
      workspace: ws,
      layout,
      settings,
      isMac: true,
      hideMainWindow: vi.fn(async () => {}),
      openFindInNote: vi.fn(),
    };
    settings.openSettings();
    await dispatchWorkspaceMenuAction("close_tab_or_window", target);
    expect(ws.getState().activeTabPath).toBe("root.md");
    await dispatchWorkspaceMenuAction("preferences", target);
    expect(settings.getState().settingsOpen).toBe(false);

    // Non-modal `MissingLinkBanner` must not trap keyboard/menu shortcuts, and clears on tab actions.
    await ws.openLinkedDocument("missing-note.md");
    expect(ws.getState().missingLinkTarget).toEqual({
      path: "missing-note.md",
    });
    await dispatchWorkspaceMenuAction("new_tab", target);
    expect(ws.getState().missingLinkTarget).toBeNull();
    await dispatchWorkspaceMenuAction("close_tab_or_window", target);
    expect(ws.getState().activeTabPath).toBe("root.md");

    ws.requestDeleteEntry("root.md", "root", false);
    await dispatchWorkspaceMenuAction("close_tab_or_window", target);
    expect(ws.getState().activeTabPath).toBe("root.md");

    // `select_all` (`Cmd+A`) must never be blocked by open modals or delete confirmation inputs.
    const selectAllSpy = vi.fn();
    const targetWithSelectAll = { ...target, selectAll: selectAllSpy };
    await dispatchWorkspaceMenuAction("select_all", targetWithSelectAll);
    expect(selectAllSpy).toHaveBeenCalledTimes(1);
    ws.cancelDeleteEntry();

    layout.setSearchOpen(true);
    await dispatchWorkspaceMenuAction("select_all", targetWithSelectAll);
    expect(selectAllSpy).toHaveBeenCalledTimes(2);
    layout.setSearchOpen(false);

    ws.dispose();
    layout.dispose();
    settings.dispose();
  });

  it("preserves active draft tab when clicking unhydrated tabs, preserves CRLF on single-line Source edits, and guards external conflicts against stale in-flight writes", async () => {
    const fake = createFakeVault({
      "/vault": {
        "a.md": "# Title\r\n\r\nCRLF body.\r\n",
        "b.md": "# Unhydrated B\n",
      },
    });
    fake.setOpenTabsSeed("/vault", ["a.md", "b.md"], "a.md");
    const ws = new WorkspaceController({
      vault: fake.gateway,
      saveDebounceMs: 20,
    });
    ws.start();
    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));

    // 1. Opening a draft tab then clicking unhydrated `b.md` keeps the draft tab in `tabOrder`.
    await ws.openNewBlankTab();
    expect(ws.getState().tabOrder).toHaveLength(3);
    await ws.activateTab("b.md");
    expect(ws.getState().tabOrder).toHaveLength(3);
    expect(ws.getState().activeTabPath).toBe("b.md");

    // 2. Replacing a CRLF note with a single newline-free line in Source mode keeps `lineEnding === "\r\n"`.
    await ws.activateTab("a.md");
    ws.switchViewMode("source");
    ws.handleSourceChange("# Single Line Only");
    await ws.flushActiveTabSave();
    expect(ws.getActiveDoc()?.lineEnding).toBe("\r\n");
    ws.switchViewMode("edit");
    expect(ws.getActiveDoc()?.lineEnding).toBe("\r\n");

    // 3. Stale in-flight `writeDoc` resolving after an external conflict must not clear `conflict: true`.
    let releaseWrite!: () => void;
    fake.setWriteDelay(
      () =>
        new Promise<void>((resolve) => {
          releaseWrite = resolve;
        }),
    );
    ws.switchViewMode("source");
    ws.handleSourceChange("# First save in flight\r\n");
    const savePromise = ws.flushActiveTabSave();
    await Promise.resolve();
    ws.handleSourceChange(
      "# Newer local edit while first save is in flight\r\n",
    );
    fake.externalWrite("/vault", "a.md", "# Concurrent external change\r\n");
    await vi.waitFor(() => expect(ws.getActiveDoc()?.conflict).toBe(true));
    releaseWrite();
    await savePromise;
    expect(ws.getActiveDoc()?.conflict).toBe(true);

    ws.dispose();
  });

  it("resolves external-deletion conflicts cleanly on both Reload and Keep branches and resets lock state across vault switches", async () => {
    const fake = createFakeVault({
      "/vaultA": {
        "keep.md": "# Keep Me\n",
        "drop.md": "# Drop Me\n",
      },
      "/vaultB": {
        "other.md": "# Other Vault\n",
      },
    });
    const ws = new WorkspaceController({
      vault: fake.gateway,
      saveDebounceMs: 5000,
    });
    const layout = new LayoutController();
    ws.start();
    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));

    // 1. External deletion while dirty -> "Reload from disk" closes the deleted tab without trapping ConflictBanner.
    await ws.openDocument("drop.md", { newTab: true });
    ws.switchViewMode("source");
    ws.handleSourceChange("# Unsaved Drop Edit\n");
    fake.externalDelete("/vaultA", "drop.md");
    await vi.waitFor(() => expect(ws.getActiveDoc()?.conflict).toBe(true));

    await ws.reloadActiveFromDisk();
    expect(ws.getState().tabOrder).not.toContain("drop.md");
    expect(ws.getState().error).toBeNull();

    // 2. External deletion while dirty -> "Keep my edits" recreates the file and refreshes the FileTree.
    await ws.activateTab("keep.md");
    ws.switchViewMode("source");
    ws.handleSourceChange("# Resurrected Keep\n");
    fake.externalDelete("/vaultA", "keep.md");
    await vi.waitFor(() => expect(ws.getActiveDoc()?.conflict).toBe(true));

    await ws.overwriteDiskWithLocal();
    expect(ws.getActiveDoc()?.conflict).toBe(false);
    expect(ws.getActiveDoc()?.dirty).toBe(false);
    expect(
      ws.getState().tree.some((n) => n.kind === "file" && n.path === "keep.md"),
    ).toBe(true);

    // 3. `zenMode` sidebar/outline toggles exit Expanded Editor, and `noteLocked` resets on vault switch.
    layout.toggleZenMode();
    expect(layout.getState().zenMode).toBe(true);
    layout.toggleOutline();
    expect(layout.getState().zenMode).toBe(false);
    expect(layout.getState().outlineOpen).toBe(true);

    ws.toggleNoteLocked();
    expect(ws.getState().noteLocked).toBe(true);
    await ws.openVault("/vaultB");
    expect(ws.getState().noteLocked).toBe(false);

    ws.dispose();
    layout.dispose();
  });

  it("isolates Edit-mode externalRevision across mode switches, blocks stale in-flight writes after restore/reload, and retries saves remapped mid-flight", async () => {
    const fake = createFakeVault({
      "/vault": {
        "a.md": "# Alpha\n",
        "b.md": "# Beta\n",
      },
    });
    const ws = new WorkspaceController({
      vault: fake.gateway,
      saveDebounceMs: 5000,
    });
    ws.start();
    await vi.waitFor(() => expect(ws.getState().bootstrapping).toBe(false));
    await ws.openDocument("b.md", { newTab: true });
    await ws.activateTab("a.md");

    // 1. Edit-mode save scheduled on Tab A must not bump Tab A's externalRevision if user switches to Tab B and enters Source mode before Tab A flushes.
    const parsedEdit = parseMarkdownDocument("# Alpha Edited\n");
    ws.handleEditorChange(parsedEdit.doc);
    expect(ws.getState().tabs["a.md"]?.externalRevision).toBe(0);
    await ws.activateTab("b.md");
    ws.switchViewMode("source");
    await ws.flushAllPendingSaves();
    expect(ws.getState().tabs["a.md"]?.dirty).toBe(false);
    expect(ws.getState().tabs["a.md"]?.externalRevision).toBe(0);

    // 2. Stale in-flight write completing after `applyRestoredDocument` must never clobber restored contentHash / savedMarkdown.
    await ws.activateTab("a.md");
    let releaseStaleWrite!: () => void;
    fake.setWriteDelay(
      () =>
        new Promise<void>((resolve) => {
          releaseStaleWrite = resolve;
        }),
    );
    ws.handleSourceChange("# Stale In-Flight\n");
    const staleFlush = ws.flushTabSave("a.md");
    await Promise.resolve();

    fake.externalDelete("/vault", "a.md");
    fake.externalWrite("/vault", "A.md", "# Restored Snapshot\n");
    const restoredFromDisk = await fake.gateway.readDoc("/vault", "A.md");
    const restorePromise = ws.applyRestoredDocument(restoredFromDisk);
    releaseStaleWrite();
    await Promise.all([staleFlush, restorePromise]);
    fake.setWriteDelay(null);

    expect(ws.getState().tabs["a.md"]).toBeUndefined();
    expect(ws.getState().activeTabPath).toBe("A.md");
    expect(ws.getState().tabs["A.md"]?.savedMarkdown).toBe(
      "# Restored Snapshot\n",
    );
    expect(ws.getState().tabs["A.md"]?.contentHash).toBe(
      restoredFromDisk.contentHash,
    );

    // 3. In-flight write starting while `vault.renameEntry` is in flight re-schedules under the remapped path instead of raising a false conflict.
    let notifyRenameEntered!: () => void;
    const renameEntered = new Promise<void>((resolve) => {
      notifyRenameEntered = resolve;
    });
    let releaseRenameIpc!: () => void;
    const origRename = fake.gateway.renameEntry;
    fake.gateway.renameEntry = async (vault, oldPath, newPath) => {
      notifyRenameEntered();
      await new Promise<void>((resolve) => {
        releaseRenameIpc = resolve;
      });
      return origRename(vault, oldPath, newPath);
    };

    const renamePromise = ws.renameEntry("A.md", "renamed", false);
    await renameEntered;

    let releaseRenameRaceWrite!: () => void;
    fake.setWriteDelay(
      () =>
        new Promise<void>((resolve) => {
          releaseRenameRaceWrite = resolve;
        }),
    );
    ws.handleSourceChange("# Saved Across Rename\n");
    const inFlightDuringRename = ws.flushTabSave("A.md");
    await Promise.resolve();

    releaseRenameIpc();
    await renamePromise;
    fake.gateway.renameEntry = origRename;
    expect(ws.getState().activeTabPath).toBe("renamed.md");

    fake.setWriteDelay(null);
    releaseRenameRaceWrite();
    await inFlightDuringRename;
    expect(ws.getState().tabs["renamed.md"]?.conflict).toBe(false);

    await ws.flushAllPendingSaves();
    expect(ws.getState().tabs["renamed.md"]?.dirty).toBe(false);
    expect(ws.getState().tabs["renamed.md"]?.conflict).toBe(false);
    expect(fake.readDiskRaw("/vault", "renamed.md")).toBe(
      "# Saved Across Rename\n",
    );

    // 4. Deleting `b.md` and renaming `renamed.md` -> `b.md` must never drop saves due to stale destination invalidation state.
    await ws.openDocument("b.md");
    ws.requestDeleteEntry("b.md", "b", false);
    await ws.confirmDeleteEntry();
    expect(ws.getState().tabs["b.md"]).toBeUndefined();
    expect(ws.getState().activeTabPath).toBe("renamed.md");

    let notifyReuseRename!: () => void;
    const reuseRenameEntered = new Promise<void>((resolve) => {
      notifyReuseRename = resolve;
    });
    let releaseReuseRename!: () => void;
    fake.gateway.renameEntry = async (vault, oldPath, newPath) => {
      notifyReuseRename();
      await new Promise<void>((resolve) => {
        releaseReuseRename = resolve;
      });
      return origRename(vault, oldPath, newPath);
    };
    const reuseRenamePromise = ws.renameEntry("renamed.md", "b", false);
    await reuseRenameEntered;
    ws.handleSourceChange("# Saved Onto Previously Deleted Path\n");
    const reuseSavePromise = ws.flushTabSave("renamed.md");
    releaseReuseRename();
    await Promise.all([reuseRenamePromise, reuseSavePromise]);
    fake.gateway.renameEntry = origRename;
    await ws.flushAllPendingSaves();
    expect(ws.getState().activeTabPath).toBe("b.md");
    expect(ws.getState().tabs["b.md"]?.dirty).toBe(false);
    expect(fake.readDiskRaw("/vault", "b.md")).toBe(
      "# Saved Onto Previously Deleted Path\n",
    );

    // 5. Case-insensitive external rename (`b.md` -> `B.md`) remaps the open tab key and keeps conflict resolution functional
    // regardless of host OS `navigator.platform` (including Linux CI runners or case-insensitive mounted volumes).
    const platformSpy = vi
      .spyOn(navigator, "platform", "get")
      .mockReturnValue("Linux x86_64");
    const origReadDoc = fake.gateway.readDoc;
    const origWriteDoc = fake.gateway.writeDoc;
    fake.gateway.readDoc = async (vault, relPath) => {
      const target = relPath.toLowerCase() === "b.md" ? "B.md" : relPath;
      return origReadDoc(vault, target);
    };
    fake.gateway.writeDoc = async (vault, relPath, content, expectedHash) => {
      const target = relPath.toLowerCase() === "b.md" ? "B.md" : relPath;
      return origWriteDoc(vault, target, content, expectedHash);
    };

    ws.handleSourceChange("# Local Dirty Before Case Rename\n");
    fake.externalWrite("/vault", "B.md", "# External Case Renamed + Edited\n");
    fake.externalDelete("/vault", "b.md");

    await vi.waitFor(() => {
      expect(ws.getState().activeTabPath).toBe("B.md");
      expect(ws.getState().tabs["b.md"]).toBeUndefined();
      expect(ws.getState().tabs["B.md"]?.conflict).toBe(true);
    });

    await ws.overwriteDiskWithLocal();
    expect(ws.getState().tabs["B.md"]?.conflict).toBe(false);
    expect(ws.getState().tabs["B.md"]?.dirty).toBe(false);
    expect(fake.readDiskRaw("/vault", "B.md")).toBe(
      "# Local Dirty Before Case Rename\n",
    );

    platformSpy.mockRestore();
    fake.gateway.readDoc = origReadDoc;
    fake.gateway.writeDoc = origWriteDoc;
    ws.dispose();
  });
});
