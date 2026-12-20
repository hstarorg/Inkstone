import {
  buildTabState,
  type VaultGateway,
  type WorkspaceState,
} from "@/features/workspace/workspace-types";
import type { FsChangedEvent, TreeNode } from "@/lib/vault";

export interface WorkspaceFsSyncHost {
  vault: VaultGateway;
  cancelPendingSave: (path: string) => void;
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
  const vaultPath = host.getState().vaultInfo?.path;
  if (!vaultPath) return;

  if (event.structural) {
    void host.refreshTree(vaultPath);
  }

  const openMap = host.getState().tabs;
  for (const changedPath of event.changedPaths) {
    const tab = openMap[changedPath];
    if (!tab) continue;

    void host.vault
      .readDoc(vaultPath, changedPath)
      .then((diskDoc) => {
        if (
          host.isDisposed() ||
          host.getState().vaultInfo?.path !== vaultPath
        ) {
          return;
        }
        const latestTab = host.getState().tabs[changedPath];
        if (!latestTab || diskDoc.contentHash === latestTab.contentHash) {
          return;
        }

        if (!latestTab.dirty) {
          const reloaded = buildTabState(
            diskDoc.path,
            diskDoc.content,
            diskDoc.contentHash,
            latestTab.externalRevision + 1,
          );
          host.setState({
            tabs: {
              ...host.getState().tabs,
              [diskDoc.path]: reloaded,
            },
          });
        } else {
          host.cancelPendingSave(changedPath);
          host.setState({
            tabs: {
              ...host.getState().tabs,
              [diskDoc.path]: {
                ...latestTab,
                conflict: true,
              },
            },
          });
        }
      })
      .catch(() => {
        if (
          host.isDisposed() ||
          host.getState().vaultInfo?.path !== vaultPath
        ) {
          return;
        }
        const latestTab = host.getState().tabs[changedPath];
        if (!latestTab) return;
        if (!latestTab.dirty) {
          void host.closeTab(changedPath, true);
        } else {
          host.setState({
            tabs: {
              ...host.getState().tabs,
              [changedPath]: {
                ...latestTab,
                conflict: true,
              },
            },
          });
        }
      });
  }
}
