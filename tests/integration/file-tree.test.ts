import { describe, expect, it, vi } from "vitest";
import { createBackdropPressTracker } from "@/hooks/use-backdrop-dismiss";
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

describe("modal backdrop press tracker", () => {
  it("ignores trailing click/mouseup from a menu pointerdown that opened the modal and drag-release from inside the dialog", () => {
    const onDismiss = vi.fn();
    let canDismiss = true;
    const tracker = createBackdropPressTracker(onDismiss, () => canDismiss);

    const backdrop = { id: "backdrop" } as unknown as EventTarget;
    const dialogCard = { id: "dialog-card" } as unknown as EventTarget;

    // 1. ContextMenuItem opens modal synchronously on `pointerdown`; trailing `click` hits the newly mounted backdrop
    // without a preceding `pointerdown` on the backdrop -> MUST NOT dismiss!
    tracker.onClick({ target: backdrop, currentTarget: backdrop });
    expect(onDismiss).not.toHaveBeenCalled();

    // 2. User presses inside dialog text input (`pointerdown` target === dialogCard) and drags out onto backdrop before releasing -> MUST NOT dismiss!
    tracker.onPointerDown({
      button: 0,
      target: dialogCard,
      currentTarget: backdrop,
    });
    tracker.onClick({ target: backdrop, currentTarget: backdrop });
    expect(onDismiss).not.toHaveBeenCalled();

    // 3. Right-click (`button === 2`) on backdrop -> MUST NOT arm dismissal!
    tracker.onPointerDown({
      button: 2,
      target: backdrop,
      currentTarget: backdrop,
    });
    tracker.onClick({ target: backdrop, currentTarget: backdrop });
    expect(onDismiss).not.toHaveBeenCalled();

    // 4. Disabled while an async deletion is in flight -> MUST NOT dismiss!
    canDismiss = false;
    tracker.onPointerDown({
      button: 0,
      target: backdrop,
      currentTarget: backdrop,
    });
    tracker.onClick({ target: backdrop, currentTarget: backdrop });
    expect(onDismiss).not.toHaveBeenCalled();

    // 5. Genuine primary-button press AND release on the backdrop itself -> dismisses cleanly once.
    canDismiss = true;
    tracker.onPointerDown({
      button: 0,
      target: backdrop,
      currentTarget: backdrop,
    });
    tracker.onClick({ target: backdrop, currentTarget: backdrop });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
