import { describe, expect, it } from "vitest";
import { buildTabPresentation, type TabBarItem } from "@/components/tab-bar";

describe("buildTabPresentation", () => {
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
});
