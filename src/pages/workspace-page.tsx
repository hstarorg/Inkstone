import { useCallback, useMemo, useRef } from "react";
import type { MdEditorHandle } from "@/components/md-editor";
import { StatusToast } from "@/components/status-toast";
import {
  ConflictBanner,
  MissingLinkBanner,
  WorkspaceErrorBanner,
} from "@/features/editor-pane/conflict-banner";
import { EditorPane } from "@/features/editor-pane/editor-pane";
import { WorkspaceHeader } from "@/features/editor-pane/workspace-header";
import { ZenFloatingBar } from "@/features/editor-pane/zen-floating-bar";
import { HistoryModal } from "@/features/history/history-modal";
import { SearchPalette } from "@/features/search/search-palette";
import { DeleteConfirmDialog } from "@/features/sidebar/delete-confirm-dialog";
import { WorkspaceSidebar } from "@/features/sidebar/workspace-sidebar";
import {
  useLayoutController,
  useLayoutSelector,
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import { VaultManagerModal } from "@/features/workspace/vault-manager";
import { useTrafficLightInset } from "@/hooks/use-platform-window";
import { isDraftTabId } from "@/lib/tabs";
import { buildRecentSearchHits } from "@/lib/tree-utils";

export function WorkspacePage({
  toastMessage,
  onToast,
}: {
  toastMessage: string | null;
  onToast?: (message: string) => void;
}) {
  const editorRef = useRef<MdEditorHandle>(null);
  const focusEditorNextFrame = useCallback(() => {
    requestAnimationFrame(() => {
      editorRef.current?.focus();
    });
  }, []);

  const hasTrafficLightInset = useTrafficLightInset();

  const layout = useLayoutController();
  const { searchOpen, historyOpen, historyInitialTab, vaultManagerOpen } =
    useLayoutSelector((s) => ({
      searchOpen: s.searchOpen,
      historyOpen: s.historyOpen,
      historyInitialTab: s.historyInitialTab,
      vaultManagerOpen: s.vaultManagerOpen,
    }));

  const workspace = useWorkspaceController();
  const {
    vaultPath,
    tree,
    pendingDelete,
    deletingEntry,
    activeDocPath,
    activeDocContent,
    activeDocHash,
  } = useWorkspaceSelector((s) => {
    const activeTab =
      s.activeTabPath && !isDraftTabId(s.activeTabPath)
        ? (s.tabs[s.activeTabPath] ?? null)
        : null;
    return {
      vaultPath: s.vaultInfo?.path ?? null,
      tree: s.tree,
      pendingDelete: s.pendingDelete,
      deletingEntry: s.deletingEntry,
      activeDocPath: activeTab?.path ?? null,
      activeDocContent: activeTab?.rawMarkdown ?? "",
      activeDocHash:
        activeTab && !activeTab.dirty ? activeTab.contentHash : null,
    };
  });

  const recentSearchHits = useMemo(
    () => buildRecentSearchHits(tree, 30),
    [tree],
  );

  return (
    <div className="relative flex h-screen overflow-hidden bg-background text-foreground">
      {searchOpen && (
        <SearchPalette
          initialHits={recentSearchHits}
          onOpen={(path, options) => void workspace.openDocument(path, options)}
          onCreateNote={async (parentDir, fileName) => {
            const ok = await workspace.createEntry(parentDir, "file", fileName);
            if (ok) {
              focusEditorNextFrame();
            }
            return ok;
          }}
          onClose={() => layout.setSearchOpen(false)}
        />
      )}

      {historyOpen && vaultPath && (
        <HistoryModal
          vaultPath={vaultPath}
          docPath={activeDocPath}
          currentContent={activeDocContent}
          currentContentHash={activeDocHash}
          initialTab={historyInitialTab}
          getSafetyGate={workspace.createInstallSafetyGate}
          onFlushActiveForSnapshot={workspace.flushActiveForManualSnapshot}
          onApplyRestored={workspace.applyRestoredDocument}
          onToast={onToast}
          onClose={layout.closeHistory}
        />
      )}

      {pendingDelete && (
        <DeleteConfirmDialog
          key={pendingDelete.path}
          target={pendingDelete}
          deleting={deletingEntry}
          onConfirm={() => void workspace.confirmDeleteEntry()}
          onCancel={workspace.cancelDeleteEntry}
        />
      )}

      {vaultManagerOpen && (
        <VaultManagerModal onClose={layout.closeVaultManager} />
      )}

      <StatusToast message={toastMessage} />

      <WorkspaceSidebar
        hasTrafficLightInset={hasTrafficLightInset}
        onCreatedNoteFocus={focusEditorNextFrame}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <WorkspaceHeader hasTrafficLightInset={hasTrafficLightInset} />
        <ZenFloatingBar onFocusEditor={focusEditorNextFrame} />
        <WorkspaceErrorBanner />
        <MissingLinkBanner onCreatedNoteFocus={focusEditorNextFrame} />
        <ConflictBanner />
        <EditorPane editorRef={editorRef} />
      </div>
    </div>
  );
}
