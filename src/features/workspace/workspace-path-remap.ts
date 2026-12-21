import {
  buildTabState,
  type DeleteEntryTarget,
  type OpenTabState,
  type WorkspaceState,
} from "@/features/workspace/workspace-types";
import { i18n } from "@/i18n";
import { parseMarkdownDocument } from "@/lib/markdown";
import {
  countFolderDescendants,
  isImagePath,
  noteDisplayName,
} from "@/lib/tree-utils";
import type { VaultSessionSnapshot } from "@/lib/vault";

export function reparseSourceTab(tab: OpenTabState): OpenTabState {
  const parsed = parseMarkdownDocument(tab.rawMarkdown);
  return {
    ...tab,
    rawFrontmatter: parsed.rawFrontmatter,
    frontmatterData: parsed.frontmatterData,
    frontmatterError: parsed.frontmatterError,
    lineEnding: /[\r\n]/.test(tab.rawMarkdown)
      ? parsed.lineEnding
      : tab.lineEnding,
    blockMap: parsed.blockMap,
    doc: parsed.doc,
    externalRevision: tab.externalRevision + 1,
  };
}

export function buildSnapshotWorkspacePatch(
  snapshot: VaultSessionSnapshot,
): Partial<WorkspaceState> {
  if (!snapshot.vault) {
    return {
      vaultInfo: null,
      recentVaults: snapshot.recentVaults,
      tree: [],
      tabs: {},
      tabOrder: [],
      activeTabPath: null,
      pendingOpenPath: null,
      pendingSearchHighlight: null,
      missingLinkTarget: null,
      pendingDelete: null,
      noteLocked: false,
      activeHeadingIdx: 0,
      error: null,
    };
  }

  const initialTabs: Record<string, OpenTabState> = {};
  if (snapshot.activeDoc) {
    initialTabs[snapshot.activeDoc.path] = buildTabState(
      snapshot.activeDoc.path,
      snapshot.activeDoc.content,
      snapshot.activeDoc.contentHash,
    );
  }

  return {
    recentVaults: snapshot.recentVaults,
    vaultInfo: snapshot.vault,
    tree: snapshot.tree,
    tabs: initialTabs,
    tabOrder: snapshot.openTabs,
    activeTabPath: snapshot.activeDoc?.path ?? null,
    pendingOpenPath: null,
    pendingSearchHighlight: null,
    missingLinkTarget: null,
    pendingDelete: null,
    noteLocked: false,
    activeHeadingIdx: 0,
    error: null,
  };
}

export function formatUnsavedQuitMessage(unsaved: OpenTabState[]): string {
  const names = unsaved
    .map((tab) => `"${noteDisplayName(tab.path)}"`)
    .join(", ");
  const hasConflict = unsaved.some((tab) => tab.conflict);
  return hasConflict
    ? unsaved.length === 1
      ? i18n.t("app.confirmQuitConflictOne", { names })
      : i18n.t("app.confirmQuitConflictMany", { names })
    : i18n.t("app.confirmQuitSaveFailed", { names });
}

export function formatUnsavedSwitchVaultMessage(
  unsaved: OpenTabState[],
): string {
  const hasConflict = unsaved.some((tab) => tab.conflict);
  return hasConflict
    ? unsaved.length === 1
      ? i18n.t("app.confirmSwitchVaultConflictOne")
      : i18n.t("app.confirmSwitchVaultConflictMany", {
          count: unsaved.length,
        })
    : unsaved.length === 1
      ? i18n.t("app.confirmSwitchVaultSaveFailedOne")
      : i18n.t("app.confirmSwitchVaultSaveFailedMany", {
          count: unsaved.length,
        });
}

export function buildPendingDeleteTarget(
  state: Pick<WorkspaceState, "tree" | "tabOrder" | "tabs">,
  path: string,
  displayName: string,
  isFolder: boolean,
): DeleteEntryTarget {
  const counts = isFolder
    ? countFolderDescendants(state.tree, path)
    : { notes: 0, images: 0, folders: 0 };
  const hasUnsavedChanges = state.tabOrder.some(
    (p) =>
      (p === path || (isFolder && p.startsWith(`${path}/`))) &&
      Boolean(state.tabs[p]?.dirty),
  );
  return {
    path,
    displayName,
    isFolder,
    isImage: !isFolder && isImagePath(path),
    nestedNoteCount: counts.notes,
    nestedImageCount: counts.images,
    nestedFolderCount: counts.folders,
    hasUnsavedChanges,
  };
}

export function buildRemappedTabState(
  state: Pick<WorkspaceState, "tabs" | "tabOrder" | "activeTabPath">,
  oldPath: string,
  newPath: string,
  isFolder: boolean,
): {
  matches: (path: string) => boolean;
  rewrite: (path: string) => string;
  nextTabs: Record<string, OpenTabState>;
  nextOrder: string[];
  nextActive: string | null;
  activeWasRemapped: boolean;
} {
  const matches = (p: string) =>
    p === oldPath || (isFolder && p.startsWith(`${oldPath}/`));
  const rewrite = (p: string) =>
    p === oldPath ? newPath : `${newPath}${p.slice(oldPath.length)}`;

  const nextTabs: Record<string, OpenTabState> = {};
  for (const [key, tab] of Object.entries(state.tabs)) {
    if (!matches(key)) {
      nextTabs[key] = tab;
    }
  }
  for (const [key, tab] of Object.entries(state.tabs)) {
    if (matches(key)) {
      const updated = rewrite(key);
      nextTabs[updated] = { ...tab, path: updated };
    }
  }
  const nextOrder = Array.from(
    new Set(state.tabOrder.map((p) => (matches(p) ? rewrite(p) : p))),
  );
  const currentActive = state.activeTabPath;
  const activeWasRemapped = Boolean(currentActive && matches(currentActive));
  const nextActive =
    activeWasRemapped && currentActive ? rewrite(currentActive) : currentActive;

  return {
    matches,
    rewrite,
    nextTabs,
    nextOrder,
    nextActive,
    activeWasRemapped,
  };
}
