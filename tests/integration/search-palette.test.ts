import { describe, expect, it } from "vitest";
import {
  parseSearchCreateTarget,
  resolveHitHighlightTerm,
} from "@/features/search/search-utils";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { VaultGateway } from "@/features/workspace/workspace-types";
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

describe("SearchPalette match highlight & create-note fallback helpers", () => {
  it("extracts highlight terms only for content matches and validates safe create-note targets", () => {
    expect(
      resolveHitHighlightTerm(
        {
          path: "projects/arch.md",
          displayName: "arch",
          folder: "projects",
          matchKind: "content",
          snippetPrefix: "...with ",
          snippetMatch: "Rust in-memory",
          snippetSuffix: " index...",
          mtimeMs: 100,
        },
        "rust in-memory",
      ),
    ).toBe("Rust in-memory");

    expect(
      resolveHitHighlightTerm(
        {
          path: "projects/arch.md",
          displayName: "arch",
          folder: "projects",
          matchKind: "title",
          snippetPrefix: "",
          snippetMatch: "",
          snippetSuffix: "",
          mtimeMs: 100,
        },
        "arch",
      ),
    ).toBeUndefined();

    expect(parseSearchCreateTarget("daily-log")).toEqual({
      parentDir: "",
      fileName: "daily-log.md",
      displayPath: "daily-log.md",
    });
    expect(parseSearchCreateTarget("  projects/2026/roadmap.md ")).toEqual({
      parentDir: "projects/2026",
      fileName: "roadmap.md",
      displayPath: "projects/2026/roadmap.md",
    });
    expect(parseSearchCreateTarget("")).toBeNull();
    expect(parseSearchCreateTarget("../escape")).toBeNull();
    expect(parseSearchCreateTarget(".hidden/secret")).toBeNull();
    expect(parseSearchCreateTarget("bad:name?")).toBeNull();
    expect(parseSearchCreateTarget("CON")).toBeNull();
    expect(parseSearchCreateTarget("con.txt")).toBeNull();
    expect(parseSearchCreateTarget("node_modules/note")).toBeNull();
    expect(parseSearchCreateTarget("trailing.")).toBeNull();
    expect(parseSearchCreateTarget("draft.inkstone-tmp-1")).toBeNull();
  });

  it("queues and clears one-shot pendingSearchHighlight across newly opened and already-active tabs", async () => {
    const fakeVault: VaultGateway = {
      bootstrap: async () => ({
        recentVaults: ["/vault"],
        vault: { path: "/vault", name: "vault" },
        tree: [
          {
            kind: "file",
            name: "a.md",
            displayName: "a",
            path: "a.md",
            mtimeMs: 100,
          },
          {
            kind: "file",
            name: "b.md",
            displayName: "b",
            path: "b.md",
            mtimeMs: 200,
          },
        ],
        openTabs: ["a.md"],
        activeDoc: {
          path: "a.md",
          content: "# Note A\n\nAlpha keyword\n",
          mtimeMs: 100,
          contentHash: "ha",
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
      getLastDoc: async () => "a.md",
      setLastDoc: async () => {},
      getOpenTabs: async () => ["a.md"],
      setOpenTabs: async () => {},
      listTree: async () => [],
      readDoc: async (_v, path) => ({
        path,
        content: `# ${path}\n\nDeep rate limiter section\n`,
        mtimeMs: 200,
        contentHash: `h:${path}`,
      }),
      writeDoc: async (_v, path) => ({
        path,
        mtimeMs: 300,
        contentHash: "hw",
      }),
      createDoc: async (_v, path, initial) => ({
        path,
        content: initial ?? "",
        mtimeMs: 300,
        contentHash: "hc",
      }),
      createFolder: async (_v, path) => path,
      renameEntry: async (_v, _o, n) => n,
      deleteEntry: async () => {},
      revealEntry: async () => {},
      saveAsset: async () => "assets/x.png",
      onFsChanged: async () => () => {},
    };

    const ws = new WorkspaceController({ vault: fakeVault });
    await ws.bootstrap();

    // 1. Opening a cold tab with `highlightTerm` queues `pendingSearchHighlight`.
    await ws.openDocument("b.md", {
      newTab: true,
      highlightTerm: "rate limiter",
    });
    const firstHighlight = ws.getState().pendingSearchHighlight;
    expect(firstHighlight).toEqual({
      path: "b.md",
      term: "rate limiter",
      seq: 1,
    });

    ws.clearPendingSearchHighlight(firstHighlight!.seq);
    expect(ws.getState().pendingSearchHighlight).toBeNull();

    // 2. Searching inside the ALREADY-ACTIVE tab (`b.md`) also queues a fresh `seq` so the editor jumps immediately.
    await ws.openDocument("b.md", { highlightTerm: "Deep" });
    expect(ws.getState().pendingSearchHighlight).toEqual({
      path: "b.md",
      term: "Deep",
      seq: 2,
    });

    ws.dispose();
  });
});
