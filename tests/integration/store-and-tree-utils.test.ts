import { describe, expect, it, vi } from "vitest";
import { formatModShortcut, isPrimaryModifierEvent } from "@/lib/platform";
import { ExternalStore, shallowEqual } from "@/lib/store";
import {
  buildRecentSearchHits,
  countFolderDescendants,
  findFirstFile,
  folderDisplayName,
  isImagePath,
  isMarkdownPath,
  noteDisplayName,
  resolveParentDirectory,
  resolveRenamedFileName,
  sortTreeNodes,
  treeContainsFile,
} from "@/lib/tree-utils";
import type { TreeNode } from "@/lib/vault";

interface CounterState {
  count: number;
  label: string;
  tags: string[];
}

class CounterStore extends ExternalStore<CounterState> {
  constructor() {
    super({ count: 0, label: "init", tags: ["a"] });
  }

  increment() {
    this.setState((prev) => ({ ...prev, count: prev.count + 1 }));
  }

  setLabel(label: string) {
    this.setState({ label });
  }

  noopPatch() {
    this.setState({ count: this.getState().count });
  }

  dispose() {
    this.clearListeners();
  }
}

const SAMPLE_TREE: TreeNode[] = [
  {
    kind: "folder",
    name: "empty-dir",
    path: "empty-dir",
    children: [],
  },
  {
    kind: "folder",
    name: "projects",
    path: "projects",
    children: [
      {
        kind: "folder",
        name: "2026",
        path: "projects/2026",
        children: [
          {
            kind: "file",
            name: "roadmap.md",
            displayName: "roadmap",
            path: "projects/2026/roadmap.md",
            mtimeMs: 100,
          },
          {
            kind: "file",
            name: "spec.markdown",
            displayName: "spec",
            path: "projects/2026/spec.markdown",
            mtimeMs: 200,
          },
          {
            kind: "file",
            name: "diagram.png",
            displayName: "diagram.png",
            path: "projects/2026/diagram.png",
            mtimeMs: 500,
          },
        ],
      },
      {
        kind: "file",
        name: "overview.md",
        displayName: "overview",
        path: "projects/overview.md",
        mtimeMs: 300,
      },
    ],
  },
  {
    kind: "file",
    name: "README.md",
    displayName: "README",
    path: "README.md",
    mtimeMs: 400,
  },
];

describe("ExternalStore & shallowEqual", () => {
  it("compares primitives, arrays, and plain objects shallowly", () => {
    expect(shallowEqual(1, 1)).toBe(true);
    expect(shallowEqual(NaN, NaN)).toBe(true);
    expect(shallowEqual(+0, -0)).toBe(false);
    expect(shallowEqual({ a: 1, b: "x" }, { a: 1, b: "x" })).toBe(true);
    expect(shallowEqual({ a: 1, b: "x" }, { a: 1, b: "y" })).toBe(false);
    expect(shallowEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(shallowEqual(["a", "b"], ["a", "b"])).toBe(true);
    expect(shallowEqual(["a", "b"], ["a", "c"])).toBe(false);
    expect(shallowEqual(["a"], { 0: "a" } as unknown as string[])).toBe(false);
    expect(shallowEqual(null, { a: 1 })).toBe(false);
  });

  it("notifies subscribers only when shallow state changes and supports unsubscribing & disposal", () => {
    const store = new CounterStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.noopPatch();
    expect(listener).not.toHaveBeenCalled();

    store.increment();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState().count).toBe(1);

    store.setLabel("init");
    expect(listener).toHaveBeenCalledTimes(1);

    store.setLabel("updated");
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getState().label).toBe("updated");

    unsubscribe();
    store.increment();
    expect(listener).toHaveBeenCalledTimes(2);

    const secondListener = vi.fn();
    store.subscribe(secondListener);
    store.dispose();
    store.increment();
    expect(secondListener).not.toHaveBeenCalled();
  });
});

describe("tree-utils & cross-platform shortcut helpers", () => {
  it("resolves display names across Unix/Windows separators and Markdown extensions", () => {
    expect(folderDisplayName("/Users/jay/MyNotes/")).toBe("MyNotes");
    expect(folderDisplayName("C:\\Users\\jay\\Vault")).toBe("Vault");
    expect(noteDisplayName("projects/2026/roadmap.md")).toBe("roadmap");
    expect(noteDisplayName("projects/2026/spec.markdown")).toBe("spec");
    expect(noteDisplayName("README.MD")).toBe("README");
  });

  it("finds first file, checks membership, and counts nested folder descendants accurately", () => {
    expect(findFirstFile(SAMPLE_TREE)).toBe("projects/2026/roadmap.md");
    expect(findFirstFile([SAMPLE_TREE[0]])).toBeNull();

    expect(treeContainsFile(SAMPLE_TREE, "projects/2026/spec.markdown")).toBe(
      true,
    );
    expect(treeContainsFile(SAMPLE_TREE, "projects/2026/diagram.png")).toBe(
      false,
    );
    expect(treeContainsFile(SAMPLE_TREE, "README.md")).toBe(true);
    expect(treeContainsFile(SAMPLE_TREE, "projects")).toBe(false);
    expect(treeContainsFile(SAMPLE_TREE, "missing.md")).toBe(false);

    expect(countFolderDescendants(SAMPLE_TREE, "projects")).toEqual({
      notes: 3,
      images: 1,
      folders: 1,
    });
    expect(countFolderDescendants(SAMPLE_TREE, "projects/2026")).toEqual({
      notes: 2,
      images: 1,
      folders: 0,
    });
    expect(countFolderDescendants(SAMPLE_TREE, "empty-dir")).toEqual({
      notes: 0,
      images: 0,
      folders: 0,
    });
    expect(countFolderDescendants(SAMPLE_TREE, "non-existent")).toEqual({
      notes: 0,
      images: 0,
      folders: 0,
    });

    const recentHits = buildRecentSearchHits(SAMPLE_TREE, 10);
    expect(recentHits.map((h) => h.path)).toEqual([
      "README.md",
      "projects/overview.md",
      "projects/2026/spec.markdown",
      "projects/2026/roadmap.md",
    ]);

    expect(isMarkdownPath("notes/today.md")).toBe(true);
    expect(isMarkdownPath("assets/hero.png")).toBe(false);
    expect(isImagePath("assets/hero.WEBP")).toBe(true);
    expect(isImagePath("notes/today.md")).toBe(false);
    expect(resolveRenamedFileName("assets/9f86.png", "diagram", false)).toBe(
      "diagram.png",
    );
    expect(
      resolveRenamedFileName("assets/9f86.png", "diagram.webp", false),
    ).toBe("diagram.webp");
    expect(resolveRenamedFileName("notes/a.md", "b", false)).toBe("b.md");
    expect(resolveRenamedFileName("notes/guide.markdown", "guide", false)).toBe(
      "guide.markdown",
    );
    expect(resolveRenamedFileName("notes/README.MD", "INTRO", false)).toBe(
      "INTRO.MD",
    );
    expect(resolveRenamedFileName("assets", "images", true)).toBe("images");
  });

  it("formats and matches platform primary modifier shortcuts cleanly", () => {
    expect(formatModShortcut("K", true)).toBe("⌘K");
    expect(formatModShortcut("K", false)).toBe("Ctrl+K");

    expect(
      isPrimaryModifierEvent(
        { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
        true,
      ),
    ).toBe(true);
    expect(
      isPrimaryModifierEvent(
        { metaKey: true, ctrlKey: true, altKey: false, shiftKey: false },
        true,
      ),
    ).toBe(false);
    expect(
      isPrimaryModifierEvent(
        { metaKey: false, ctrlKey: true, altKey: false, shiftKey: false },
        false,
      ),
    ).toBe(true);
    expect(
      isPrimaryModifierEvent(
        { metaKey: false, ctrlKey: true, altKey: false, shiftKey: true },
        false,
      ),
    ).toBe(false);
  });

  it("resolves parent directories and sorts tree nodes by Name (A–Z) or Recently Modified while keeping folders first", () => {
    expect(resolveParentDirectory("projects/2026/roadmap.md")).toBe(
      "projects/2026",
    );
    expect(resolveParentDirectory("README.md")).toBe("");
    expect(resolveParentDirectory(null)).toBe("");

    const unsorted: TreeNode[] = [
      {
        kind: "file",
        name: "zebra.md",
        displayName: "zebra",
        path: "zebra.md",
        mtimeMs: 900,
      },
      {
        kind: "folder",
        name: "docs",
        path: "docs",
        children: [
          {
            kind: "file",
            name: "alpha.md",
            displayName: "alpha",
            path: "docs/alpha.md",
            mtimeMs: 100,
          },
          {
            kind: "file",
            name: "beta.md",
            displayName: "beta",
            path: "docs/beta.md",
            mtimeMs: 500,
          },
        ],
      },
      {
        kind: "file",
        name: "apple.md",
        displayName: "apple",
        path: "apple.md",
        mtimeMs: 200,
      },
    ];

    const byName = sortTreeNodes(unsorted, "name");
    expect(byName.map((n) => n.path)).toEqual(["docs", "apple.md", "zebra.md"]);

    const byModified = sortTreeNodes(unsorted, "modified");
    expect(byModified.map((n) => n.path)).toEqual([
      "docs",
      "zebra.md",
      "apple.md",
    ]);
    const docsFolder = byModified[0];
    expect(
      docsFolder.kind === "folder" && docsFolder.children.map((c) => c.path),
    ).toEqual(["docs/beta.md", "docs/alpha.md"]);
  });
});
