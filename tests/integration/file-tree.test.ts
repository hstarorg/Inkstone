import { describe, expect, it } from "vitest";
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
