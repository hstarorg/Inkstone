import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import { FileTree } from "@/features/sidebar/file-tree";
import { i18n } from "@/i18n";
import {
  MICRO_DRAG_CLICK_MAX_MS,
  MICRO_DRAG_CLICK_SLOP_PX,
  shouldRecoverMicroDragClick,
} from "@/lib/tree-utils";
import {
  collectFolderPaths,
  hasAnyVisibleExpandedFolder,
  type TreeNode,
} from "@/lib/vault";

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

describe("file tree full-row click hit area & micro-drag recovery", () => {
  it("Recovers click only when an aborted drag stays within slop distance and click duration", () => {
    expect(
      shouldRecoverMicroDragClick(
        { path: "README.md", startedAt: 100, maxDistance: 4.5 },
        "README.md",
        100 + MICRO_DRAG_CLICK_MAX_MS,
      ),
    ).toBe(true);

    expect(
      shouldRecoverMicroDragClick(
        {
          path: "README.md",
          startedAt: 100,
          maxDistance: MICRO_DRAG_CLICK_SLOP_PX,
        },
        "README.md",
        180,
      ),
    ).toBe(false);

    expect(
      shouldRecoverMicroDragClick(
        { path: "README.md", startedAt: 100, maxDistance: 3 },
        "README.md",
        100 + MICRO_DRAG_CLICK_MAX_MS + 1,
      ),
    ).toBe(false);

    expect(
      shouldRecoverMicroDragClick(
        { path: "README.md", startedAt: 100, maxDistance: 2 },
        "archive",
        140,
      ),
    ).toBe(false);

    expect(shouldRecoverMicroDragClick(null, "README.md", 140)).toBe(false);
  });

  it("Places full horizontal padding on row buttons instead of outer draggable wrappers so highlighted pills have zero dead zones", () => {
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

    const draggableClassMatches = [
      ...html.matchAll(/<div draggable="true" class="([^"]+)"/g),
    ].map((match) => match[1]);
    expect(draggableClassMatches.length).toBeGreaterThanOrEqual(4);
    for (const rowClass of draggableClassMatches) {
      expect(rowClass).not.toMatch(/\b(px-1\.5|pl-\[26px\]|pl-1\.5|pr-2)\b/);
    }

    const buttonTokenLists = [
      ...html.matchAll(/<button[^>]*class="([^"]+)"/g),
    ].map((match) => match[1].split(/\s+/));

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
  });
});
