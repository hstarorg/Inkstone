export const DRAFT_TAB_PREFIX = "__inkstone_new_tab__:";

export interface TabBarItem {
  path: string;
  displayName: string;
  dirty: boolean;
  conflict: boolean;
  isDraft?: boolean;
}

export interface TabPresentationItem extends TabBarItem {
  active: boolean;
  folderLabel: string;
  showDivider: boolean;
}

export function isDraftTabId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith(DRAFT_TAB_PREFIX));
}

export function createDraftTabId(seq: number): string {
  return `${DRAFT_TAB_PREFIX}${seq}`;
}

export function filterPersistedTabPaths(tabOrder: readonly string[]): string[] {
  return tabOrder.filter((id) => !isDraftTabId(id));
}

function parentFolderLabel(path: string): string {
  if (isDraftTabId(path)) return "";
  const idx = path.lastIndexOf("/");
  if (idx === -1) return "";
  const dir = path.slice(0, idx);
  return dir.split("/").pop() ?? dir;
}

export function buildTabPresentation(
  tabs: readonly TabBarItem[],
  activePath: string | null,
): TabPresentationItem[] {
  const counts = new Map<string, number>();
  for (const tab of tabs) {
    if (tab.isDraft || isDraftTabId(tab.path)) continue;
    counts.set(tab.displayName, (counts.get(tab.displayName) ?? 0) + 1);
  }

  return tabs.map((tab, index) => {
    const active = tab.path === activePath;
    const isDraft = Boolean(tab.isDraft || isDraftTabId(tab.path));
    const duplicate = !isDraft && (counts.get(tab.displayName) ?? 0) > 1;
    const nextTab = tabs[index + 1];
    const nextActive = nextTab ? nextTab.path === activePath : false;

    return {
      ...tab,
      isDraft,
      active,
      folderLabel: duplicate ? parentFolderLabel(tab.path) : "",
      showDivider: !active && Boolean(nextTab) && !nextActive,
    };
  });
}

export function resolveTabOrderOnOpen(
  tabOrder: readonly string[],
  activeTabPath: string | null,
  targetPath: string,
  options?: {
    newTab?: boolean;
    preserveActive?: boolean;
  },
): {
  nextOrder: string[];
  evictedPath: string | null;
} {
  if (tabOrder.includes(targetPath)) {
    if (
      !options?.newTab &&
      activeTabPath &&
      isDraftTabId(activeTabPath) &&
      activeTabPath !== targetPath
    ) {
      return {
        nextOrder: tabOrder.filter((id) => id !== activeTabPath),
        evictedPath: null,
      };
    }
    return {
      nextOrder: [...tabOrder],
      evictedPath: null,
    };
  }

  if (
    activeTabPath &&
    isDraftTabId(activeTabPath) &&
    tabOrder.includes(activeTabPath)
  ) {
    return {
      nextOrder: tabOrder.map((id) => (id === activeTabPath ? targetPath : id)),
      evictedPath: null,
    };
  }

  if (
    options?.newTab ||
    options?.preserveActive ||
    !activeTabPath ||
    !tabOrder.includes(activeTabPath)
  ) {
    return {
      nextOrder: [...tabOrder, targetPath],
      evictedPath: null,
    };
  }

  return {
    nextOrder: tabOrder.map((id) => (id === activeTabPath ? targetPath : id)),
    evictedPath: activeTabPath,
  };
}

export function resolveTabOrderOnNewDraftTab(
  tabOrder: readonly string[],
  nextDraftId: string,
): {
  nextOrder: string[];
  nextActive: string;
} {
  const existingDraft = tabOrder.find((id) => isDraftTabId(id));
  if (existingDraft) {
    return {
      nextOrder: [...tabOrder],
      nextActive: existingDraft,
    };
  }
  return {
    nextOrder: [...tabOrder, nextDraftId],
    nextActive: nextDraftId,
  };
}

export function reorderTabOrder(
  tabOrder: readonly string[],
  draggedPath: string,
  targetPath: string,
  placement: "before" | "after",
): string[] {
  const fromIdx = tabOrder.indexOf(draggedPath);
  const toIdx = tabOrder.indexOf(targetPath);
  if (fromIdx === -1 || toIdx === -1 || draggedPath === targetPath) {
    return [...tabOrder];
  }

  const withoutDragged = tabOrder.filter((id) => id !== draggedPath);
  const nextTargetIdx = withoutDragged.indexOf(targetPath);
  const insertIdx = placement === "before" ? nextTargetIdx : nextTargetIdx + 1;
  const nextOrder = [
    ...withoutDragged.slice(0, insertIdx),
    draggedPath,
    ...withoutDragged.slice(insertIdx),
  ];

  if (
    nextOrder.length === tabOrder.length &&
    nextOrder.every((id, idx) => id === tabOrder[idx])
  ) {
    return [...tabOrder];
  }
  return nextOrder;
}

export function collectOtherTabPaths(
  tabOrder: readonly string[],
  keepPath: string,
): string[] {
  if (!tabOrder.includes(keepPath)) return [];
  return tabOrder.filter((id) => id !== keepPath);
}

export function collectTabsToRightPaths(
  tabOrder: readonly string[],
  anchorPath: string,
): string[] {
  const idx = tabOrder.indexOf(anchorPath);
  if (idx === -1 || idx >= tabOrder.length - 1) return [];
  return tabOrder.slice(idx + 1);
}
