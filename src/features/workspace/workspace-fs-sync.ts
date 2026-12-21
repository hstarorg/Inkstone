import {
  buildTabState,
  type VaultGateway,
  type WorkspaceState,
} from "@/features/workspace/workspace-types";
import { resolvePlatformKind } from "@/lib/platform";
import { isDraftTabId } from "@/lib/tabs";
import type { FsChangedEvent, TreeNode } from "@/lib/vault";

export interface WorkspaceFsSyncHost {
  vault: VaultGateway;
  invalidatePendingSave: (path: string) => void;
  remapTabPath: (oldPath: string, newPath: string) => void;
  isInternalRenamePath?: (path: string) => boolean;
  isDisposed: () => boolean;
  getState: () => WorkspaceState;
  setState: (patch: Partial<WorkspaceState>) => void;
  refreshTree: (vaultPath?: string) => Promise<TreeNode[]>;
  closeTab: (path: string, skipConflictPrompt?: boolean) => Promise<void>;
}

export function reconcileExternalFsChange(
  event: FsChangedEvent,
  host: WorkspaceFsSyncHost,
): void {
  const state = host.getState();
  const vaultPath = state.vaultInfo?.path;
  if (!vaultPath) return;

  if (event.structural) {
    void host.refreshTree(vaultPath);
  }

  const caseInsensitiveFs = resolvePlatformKind() !== "other";
  const allTabPaths = Array.from(
    new Set([...state.tabOrder, ...Object.keys(state.tabs)]),
  ).filter((p) => !isDraftTabId(p));
  const candidatePaths = new Set<string>();
  for (const changedPath of event.changedPaths) {
    const dirPrefix = `${changedPath}/`;
    const changedLower = changedPath.toLowerCase();
    const dirPrefixLower = dirPrefix.toLowerCase();
    for (const tabPath of allTabPaths) {
      const matched = caseInsensitiveFs
        ? tabPath.toLowerCase() === changedLower ||
          tabPath.toLowerCase().startsWith(dirPrefixLower)
        : tabPath === changedPath || tabPath.startsWith(dirPrefix);
      if (matched && (state.tabs[tabPath] || event.structural)) {
        candidatePaths.add(tabPath);
      }
    }
  }

  for (const tabPath of candidatePaths) {
    if (host.isInternalRenamePath?.(tabPath)) continue;
    void host.vault
      .readDoc(vaultPath, tabPath)
      .then((diskDoc) => {
        if (
          host.isDisposed() ||
          host.getState().vaultInfo?.path !== vaultPath ||
          host.isInternalRenamePath?.(tabPath)
        ) {
          return;
        }
        let resolvedPath = tabPath;
        let latestTab = host.getState().tabs[resolvedPath];
        if (!latestTab) {
          if (
            diskDoc.path !== resolvedPath &&
            host.getState().tabOrder.includes(resolvedPath)
          ) {
            host.remapTabPath(resolvedPath, diskDoc.path);
          }
          return;
        }
        if (diskDoc.path !== resolvedPath) {
          host.remapTabPath(resolvedPath, diskDoc.path);
          resolvedPath = diskDoc.path;
          latestTab = host.getState().tabs[resolvedPath];
          if (!latestTab) return;
        }
        if (diskDoc.contentHash === latestTab.contentHash) {
          return;
        }

        if (!latestTab.dirty) {
          host.invalidatePendingSave(resolvedPath);
          const reloaded = buildTabState(
            resolvedPath,
            diskDoc.content,
            diskDoc.contentHash,
            latestTab.externalRevision + 1,
          );
          host.setState({
            tabs: {
              ...host.getState().tabs,
              [resolvedPath]: reloaded,
            },
          });
        } else {
          host.invalidatePendingSave(resolvedPath);
          host.setState({
            tabs: {
              ...host.getState().tabs,
              [resolvedPath]: {
                ...latestTab,
                path: resolvedPath,
                conflict: true,
              },
            },
          });
        }
      })
      .catch(() => {
        if (
          host.isDisposed() ||
          host.getState().vaultInfo?.path !== vaultPath ||
          host.isInternalRenamePath?.(tabPath)
        ) {
          return;
        }
        host.invalidatePendingSave(tabPath);
        const latestTab = host.getState().tabs[tabPath];
        if (!latestTab) {
          if (host.getState().tabOrder.includes(tabPath)) {
            void host.closeTab(tabPath, true);
          }
          return;
        }
        if (!latestTab.dirty) {
          void host.closeTab(tabPath, true);
        } else {
          host.setState({
            tabs: {
              ...host.getState().tabs,
              [tabPath]: {
                ...latestTab,
                conflict: true,
              },
            },
          });
        }
      });
  }
}
