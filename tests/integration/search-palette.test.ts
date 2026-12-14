import { describe, expect, it } from "vitest";
import { buildRecentSearchHits, type TreeNode } from "@/lib/vault";

describe("buildRecentSearchHits", () => {
  it("flattens nested folders, sorts by mtime desc then case-insensitive path, and honors limit", () => {
    const tree: TreeNode[] = [
      {
        kind: "folder",
        name: "projects",
        path: "projects",
        children: [
          {
            kind: "file",
            name: "Beta.md",
            displayName: "Beta",
            path: "projects/Beta.md",
            mtimeMs: 2000,
          },
          {
            kind: "folder",
            name: "deep",
            path: "projects/deep",
            children: [
              {
                kind: "file",
                name: "alpha.md",
                displayName: "alpha",
                path: "projects/deep/alpha.md",
                mtimeMs: 3000,
              },
            ],
          },
          {
            kind: "file",
            name: "a-tie.md",
            displayName: "a-tie",
            path: "projects/a-tie.md",
            mtimeMs: 2000,
          },
        ],
      },
      {
        kind: "file",
        name: "README.md",
        displayName: "README",
        path: "README.md",
        mtimeMs: 1000,
      },
    ];

    const hits = buildRecentSearchHits(tree, 3);
    expect(hits).toEqual([
      {
        path: "projects/deep/alpha.md",
        displayName: "alpha",
        folder: "projects/deep",
        matchKind: "recent",
        snippetPrefix: "",
        snippetMatch: "",
        snippetSuffix: "",
        mtimeMs: 3000,
      },
      {
        path: "projects/a-tie.md",
        displayName: "a-tie",
        folder: "projects",
        matchKind: "recent",
        snippetPrefix: "",
        snippetMatch: "",
        snippetSuffix: "",
        mtimeMs: 2000,
      },
      {
        path: "projects/Beta.md",
        displayName: "Beta",
        folder: "projects",
        matchKind: "recent",
        snippetPrefix: "",
        snippetMatch: "",
        snippetSuffix: "",
        mtimeMs: 2000,
      },
    ]);

    const all = buildRecentSearchHits(tree, 10);
    expect(all[3]).toMatchObject({
      path: "README.md",
      folder: "",
      mtimeMs: 1000,
    });
  });
});
