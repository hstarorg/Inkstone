import { describe, expect, it } from "vitest";
import {
  buildTabPresentation,
  collectOtherTabPaths,
  collectTabsToRightPaths,
  createDraftTabId,
  filterPersistedTabPaths,
  reorderTabOrder,
  resolveTabOrderOnNewDraftTab,
  resolveTabOrderOnOpen,
  type TabBarItem,
} from "@/lib/tabs";

describe("tab presentation & Obsidian-style tab lifecycle", () => {
  const SAMPLE_TABS: TabBarItem[] = [
    {
      path: "README.md",
      displayName: "README",
      dirty: false,
      conflict: false,
    },
    {
      path: "projects/README.md",
      displayName: "README",
      dirty: false,
      conflict: false,
    },
    {
      path: "daily-journal.md",
      displayName: "daily-journal",
      dirty: true,
      conflict: false,
    },
    {
      path: "projects/2026/architecture.md",
      displayName: "architecture",
      dirty: false,
      conflict: false,
    },
  ];

  it("disambiguates duplicate display names with parent folder labels while keeping unique tabs clean", () => {
    const items = buildTabPresentation(SAMPLE_TABS, "projects/README.md");

    expect(items.map((item) => item.folderLabel)).toEqual([
      "",
      "projects",
      "",
      "",
    ]);
  });

  it("renders dividers only between adjacent inactive tabs and suppresses them around the active tab", () => {
    const firstActive = buildTabPresentation(SAMPLE_TABS, "README.md");
    expect(firstActive.map((item) => item.showDivider)).toEqual([
      false,
      true,
      true,
      false,
    ]);

    const middleActive = buildTabPresentation(SAMPLE_TABS, "daily-journal.md");
    expect(middleActive.map((item) => item.showDivider)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("replaces the active tab in place on normal open, and appends when newTab or preserveActive is set", () => {
    const replaced = resolveTabOrderOnOpen(
      ["README.md", "daily-journal.md"],
      "daily-journal.md",
      "projects/architecture.md",
    );
    expect(replaced).toEqual({
      nextOrder: ["README.md", "projects/architecture.md"],
      evictedPath: "daily-journal.md",
    });

    const explicitNew = resolveTabOrderOnOpen(
      ["README.md"],
      "README.md",
      "daily-journal.md",
      { newTab: true },
    );
    expect(explicitNew).toEqual({
      nextOrder: ["README.md", "daily-journal.md"],
      evictedPath: null,
    });

    const protectedConflict = resolveTabOrderOnOpen(
      ["README.md"],
      "README.md",
      "daily-journal.md",
      { preserveActive: true },
    );
    expect(protectedConflict).toEqual({
      nextOrder: ["README.md", "daily-journal.md"],
      evictedPath: null,
    });
  });

  it("creates at most one blank draft tab, fills it in place, and strips draft IDs from persisted paths", () => {
    const draft1 = createDraftTabId(1);
    const created = resolveTabOrderOnNewDraftTab(["README.md"], draft1);
    expect(created).toEqual({
      nextOrder: ["README.md", draft1],
      nextActive: draft1,
    });

    const deduplicated = resolveTabOrderOnNewDraftTab(
      created.nextOrder,
      createDraftTabId(2),
    );
    expect(deduplicated).toEqual({
      nextOrder: ["README.md", draft1],
      nextActive: draft1,
    });

    expect(filterPersistedTabPaths(created.nextOrder)).toEqual(["README.md"]);

    const filled = resolveTabOrderOnOpen(
      created.nextOrder,
      draft1,
      "projects/architecture.md",
    );
    expect(filled).toEqual({
      nextOrder: ["README.md", "projects/architecture.md"],
      evictedPath: null,
    });

    const collapsedToExisting = resolveTabOrderOnOpen(
      created.nextOrder,
      draft1,
      "README.md",
    );
    expect(collapsedToExisting).toEqual({
      nextOrder: ["README.md"],
      evictedPath: null,
    });
  });

  it("reorders tabs before/after drop targets and resolves Close Others / Close to Right candidates", () => {
    const order = ["a.md", "b.md", "c.md", "d.md"];

    expect(reorderTabOrder(order, "a.md", "c.md", "after")).toEqual([
      "b.md",
      "c.md",
      "a.md",
      "d.md",
    ]);
    expect(reorderTabOrder(order, "d.md", "b.md", "before")).toEqual([
      "a.md",
      "d.md",
      "b.md",
      "c.md",
    ]);
    expect(reorderTabOrder(order, "b.md", "b.md", "before")).toEqual(order);
    expect(reorderTabOrder(order, "missing.md", "b.md", "after")).toEqual(
      order,
    );

    expect(collectOtherTabPaths(order, "b.md")).toEqual([
      "a.md",
      "c.md",
      "d.md",
    ]);
    expect(collectTabsToRightPaths(order, "b.md")).toEqual(["c.md", "d.md"]);
    expect(collectTabsToRightPaths(order, "d.md")).toEqual([]);
  });
});
