import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import { TabBar } from "@/features/editor-pane/tab-bar";
import { FileTree } from "@/features/sidebar/file-tree";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { VaultGateway } from "@/features/workspace/workspace-types";
import { i18n } from "@/i18n";
import { startPointerDrag } from "@/lib/pointer-drag";
import {
  TREE_DRAG_THRESHOLD_PX,
  canAcceptTreeDrop,
  collectFolderPaths,
  hasAnyVisibleExpandedFolder,
} from "@/lib/tree-utils";
import type { TreeNode } from "@/lib/vault";

const SAMPLE_TREE: TreeNode[] = [
  {
    kind: "folder",
    name: "notes",
    path: "notes",
    children: [
      {
        kind: "folder",
        name: "2026",
        path: "notes/2026",
        children: [
          {
            kind: "file",
            name: "jan.md",
            displayName: "jan",
            path: "notes/2026/jan.md",
            mtimeMs: 100,
          },
        ],
      },
    ],
  },
  {
    kind: "folder",
    name: "archive",
    path: "archive",
    children: [],
  },
  {
    kind: "file",
    name: "README.md",
    displayName: "README",
    path: "README.md",
    mtimeMs: 200,
  },
];

describe("file tree expand/collapse helpers", () => {
  it("collects every nested folder path for expand-all and collapse-all operations", () => {
    expect(collectFolderPaths(SAMPLE_TREE)).toEqual([
      "notes",
      "notes/2026",
      "archive",
    ]);
  });

  it("detects visible expanded folders only from open top-level branches", () => {
    const onlyNestedOpen = new Map<string, boolean>([
      ["notes", false],
      ["notes/2026", true],
      ["archive", false],
    ]);
    expect(
      hasAnyVisibleExpandedFolder(
        SAMPLE_TREE,
        (path) => onlyNestedOpen.get(path) ?? false,
      ),
    ).toBe(false);

    const topLevelOpen = new Map<string, boolean>([
      ["notes", false],
      ["archive", true],
    ]);
    expect(
      hasAnyVisibleExpandedFolder(
        SAMPLE_TREE,
        (path) => topLevelOpen.get(path) ?? false,
      ),
    ).toBe(true);
  });
});

describe("file tree pointer drag guards & full-row hit area", () => {
  it("Validates valid and invalid folder drop destinations across root, self, parent, and descendants", () => {
    expect(TREE_DRAG_THRESHOLD_PX).toBe(8);
    expect(canAcceptTreeDrop("README.md", "notes")).toBe(true);
    expect(canAcceptTreeDrop("README.md", "notes/2026")).toBe(true);
    expect(canAcceptTreeDrop("notes/2026/jan.md", "")).toBe(true);
    expect(canAcceptTreeDrop("notes/2026/jan.md", "notes")).toBe(true);

    expect(canAcceptTreeDrop("README.md", "")).toBe(false);
    expect(canAcceptTreeDrop("notes/2026/jan.md", "notes/2026")).toBe(false);
    expect(canAcceptTreeDrop("notes", "notes")).toBe(false);
    expect(canAcceptTreeDrop("notes", "notes/2026")).toBe(false);
    expect(canAcceptTreeDrop(null, "notes")).toBe(false);
    expect(canAcceptTreeDrop("README.md", null)).toBe(false);
  });

  it("Omits native HTML5 draggable attributes and places full padding plus 1px vertical gap bridges on row buttons", () => {
    const treeWithAsset: TreeNode[] = [
      ...SAMPLE_TREE,
      {
        kind: "file",
        name: "cover.png",
        displayName: "cover.png",
        path: "cover.png",
        mtimeMs: 300,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(FileTree, {
          nodes: treeWithAsset,
          activePath: "README.md",
          inlineCreate: null,
          onCancelCreate: () => {},
          onCommitCreate: () => {},
          onSelectFile: () => {},
          onStartCreateInFolder: () => {},
          onRename: () => {},
          onMove: () => {},
          onDelete: () => {},
          onReveal: () => {},
        }),
      ),
    );

    expect(html).not.toContain('draggable="true"');

    const rowClassMatches = [
      ...html.matchAll(/<div data-tree-row="[^"]+" class="([^"]+)"/g),
    ].map((match) => match[1]);
    expect(rowClassMatches.length).toBeGreaterThanOrEqual(4);
    for (const rowClass of rowClassMatches) {
      expect(rowClass).not.toMatch(/\b(px-1\.5|pl-\[26px\]|pl-1\.5|pr-2)\b/);
    }

    const buttonTokenLists = [
      ...html.matchAll(/<button[^>]*class="([^"]+)"/g),
    ].map((match) => match[1].split(/\s+/));

    expect(
      buttonTokenLists.every((tokens) => tokens.includes("after:-inset-y-px")),
    ).toBe(true);
    expect(buttonTokenLists.some((tokens) => tokens.includes("px-1.5"))).toBe(
      true,
    );
    expect(
      buttonTokenLists.some(
        (tokens) => tokens.includes("pr-2") && tokens.includes("pl-[26px]"),
      ),
    ).toBe(true);
    expect(
      buttonTokenLists.some(
        (tokens) => tokens.includes("pr-2") && tokens.includes("pl-1.5"),
      ),
    ).toBe(true);
    // Nested branch containers must not push rows rightward with outer margin/padding dead zones.
    expect(html).not.toContain("ml-3 space-y-0.5 border-l");

    const tabBarHtml = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(TabBar, {
          tabs: [
            {
              path: "README.md",
              displayName: "README",
              dirty: false,
              conflict: false,
            },
            {
              path: "notes/2026/jan.md",
              displayName: "jan",
              dirty: true,
              conflict: false,
            },
          ],
          activePath: "README.md",
          onSelect: () => {},
          onClose: () => {},
          onReorder: () => {},
          onNewTab: () => {},
        }),
      ),
    );
    expect(tabBarHtml).not.toContain('draggable="true"');
    expect(tabBarHtml).toContain('data-tauri-drag-region="false"');
    expect(tabBarHtml).toContain("size-6");
  });

  it("leaves sub-threshold clicks untouched and suppresses only trailing clicks after a real pointer drag", () => {
    const listeners = new Map<string, Set<EventListener>>();
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const bodyStyle = { userSelect: "auto" };
    const fakeWindow = {
      addEventListener(type: string, fn: EventListener) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener(type: string, fn: EventListener) {
        listeners.get(type)?.delete(fn);
      },
      setTimeout: () => 1,
      clearTimeout: () => {},
    };
    Object.defineProperty(globalThis, "window", {
      value: fakeWindow,
      configurable: true,
    });
    Object.defineProperty(globalThis, "document", {
      value: { body: { style: bodyStyle } },
      configurable: true,
    });

    const emit = (type: string, event: Record<string, unknown>) => {
      for (const fn of [...(listeners.get(type) ?? [])]) {
        fn(event as unknown as Event);
      }
    };

    try {
      let started = 0;
      let ended = 0;
      let settled = 0;

      // 1. Sub-threshold jitter (< 8px): no drag start/end, userSelect untouched, onSettled runs, native click NOT intercepted.
      startPointerDrag({
        event: { button: 0, ctrlKey: false, clientX: 10, clientY: 10 },
        thresholdPx: TREE_DRAG_THRESHOLD_PX,
        onStart: () => {
          started += 1;
        },
        onMove: () => {},
        onEnd: () => {
          ended += 1;
        },
        onSettled: () => {
          settled += 1;
        },
      });
      emit("pointermove", {
        isTrusted: true,
        pointerType: "mouse",
        buttons: 1,
        clientX: 14,
        clientY: 12,
      });
      expect(bodyStyle.userSelect).toBe("auto");
      emit("pointerup", { button: 0, clientX: 14, clientY: 12 });
      let clickPrevented = false;
      emit("click", {
        preventDefault: () => {
          clickPrevented = true;
        },
        stopPropagation: () => {},
      });
      expect(started).toBe(0);
      expect(ended).toBe(0);
      expect(settled).toBe(1);
      expect(clickPrevented).toBe(false);

      // 2. Real drag (>= 8px): locks userSelect, triggers start/end/settled, restores userSelect, and suppresses the single trailing click.
      startPointerDrag({
        event: { button: 0, ctrlKey: false, clientX: 10, clientY: 10 },
        thresholdPx: TREE_DRAG_THRESHOLD_PX,
        onStart: () => {
          started += 1;
        },
        onMove: () => {},
        onEnd: () => {
          ended += 1;
        },
        onSettled: () => {
          settled += 1;
        },
      });
      emit("pointermove", {
        isTrusted: true,
        pointerType: "mouse",
        buttons: 1,
        clientX: 25,
        clientY: 10,
      });
      expect(bodyStyle.userSelect).toBe("none");
      emit("pointerup", { button: 0, clientX: 25, clientY: 10 });
      expect(bodyStyle.userSelect).toBe("auto");
      emit("click", {
        preventDefault: () => {
          clickPrevented = true;
        },
        stopPropagation: () => {},
      });
      expect(started).toBe(1);
      expect(ended).toBe(1);
      expect(settled).toBe(2);
      expect(clickPrevented).toBe(true);

      // 2b. A fresh pointerdown immediately disarms any unconsumed drag click suppression.
      startPointerDrag({
        event: { button: 0, ctrlKey: false, clientX: 10, clientY: 10 },
        thresholdPx: TREE_DRAG_THRESHOLD_PX,
        onMove: () => {},
        onEnd: () => {},
      });
      emit("pointermove", {
        isTrusted: true,
        pointerType: "mouse",
        buttons: 1,
        clientX: 25,
        clientY: 10,
      });
      emit("pointerup", { button: 0, clientX: 25, clientY: 10 });
      emit("pointerdown", { button: 0, clientX: 80, clientY: 10 });
      clickPrevented = false;
      emit("click", {
        preventDefault: () => {
          clickPrevented = true;
        },
        stopPropagation: () => {},
      });
      expect(clickPrevented).toBe(false);

      // 3. Explicit cancel() cleans up listeners, restores userSelect, and invokes onSettled without leaking listeners.
      const handle = startPointerDrag({
        event: { button: 0, ctrlKey: false, clientX: 10, clientY: 10 },
        thresholdPx: TREE_DRAG_THRESHOLD_PX,
        onMove: () => {},
        onEnd: () => {},
        onSettled: () => {
          settled += 1;
        },
      });
      emit("pointermove", {
        isTrusted: true,
        pointerType: "mouse",
        buttons: 1,
        clientX: 30,
        clientY: 10,
      });
      expect(bodyStyle.userSelect).toBe("none");
      handle?.cancel();
      expect(bodyStyle.userSelect).toBe("auto");
      expect(settled).toBe(3);
      for (const set of listeners.values()) {
        expect(set.size).toBe(0);
      }
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: prevWindow,
        configurable: true,
      });
      Object.defineProperty(globalThis, "document", {
        value: prevDocument,
        configurable: true,
      });
    }
  });

  it("resolves canonical full paths via VaultGateway and copies them to clipboard for files, folders, and vault root", async () => {
    const copied: string[] = [];
    const resolvedCalls: Array<{ vault: string; path: string | null }> = [];
    const vaultRoot = "/Users/test/MyVault";

    const gateway: VaultGateway = {
      bootstrap: async () => ({
        recentVaults: [vaultRoot],
        vault: { path: vaultRoot, name: "MyVault" },
        tree: SAMPLE_TREE,
        openTabs: [],
        activeDoc: null,
        rustElapsedMs: 1,
      }),
      open: async () => {
        throw new Error("unused");
      },
      setLastDoc: async () => {},
      setOpenTabs: async () => {},
      listTree: async () => SAMPLE_TREE,
      readDoc: async (_v, path) => ({
        path,
        content: "",
        mtimeMs: 1,
        contentHash: "h",
      }),
      writeDoc: async (_v, path) => ({ path, mtimeMs: 1, contentHash: "h" }),
      createDoc: async (_v, path) => ({
        path,
        content: "",
        mtimeMs: 1,
        contentHash: "h",
      }),
      createFolder: async (_v, path) => path,
      renameEntry: async (_v, _old, next) => next,
      deleteEntry: async () => {},
      revealEntry: async () => {},
      resolveEntryPath: async (vault, relPath) => {
        resolvedCalls.push({ vault, path: relPath ?? null });
        return relPath ? `${vault}/${relPath}` : vault;
      },
      saveAsset: async () => "assets/a.png",
      onFsChanged: async () => () => {},
    };

    const controller = new WorkspaceController({
      vault: gateway,
      writeClipboardText: async (text) => {
        copied.push(text);
      },
    });
    await controller.bootstrap();

    expect(await controller.copyFullPath("notes/2026/jan.md")).toBe(
      "/Users/test/MyVault/notes/2026/jan.md",
    );
    expect(await controller.copyFullPath("notes")).toBe(
      "/Users/test/MyVault/notes",
    );
    expect(await controller.copyFullPath()).toBe("/Users/test/MyVault");

    expect(copied).toEqual([
      "/Users/test/MyVault/notes/2026/jan.md",
      "/Users/test/MyVault/notes",
      "/Users/test/MyVault",
    ]);
    expect(resolvedCalls).toEqual([
      { vault: vaultRoot, path: "notes/2026/jan.md" },
      { vault: vaultRoot, path: "notes" },
      { vault: vaultRoot, path: null },
    ]);
  });
});
