import { lazy, useCallback, useMemo, useRef } from "react";
import { LazyOverlayBoundary } from "@/components/error-boundary";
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
import { WorkspaceSidebar } from "@/features/sidebar/workspace-sidebar";
import {
  useLayoutController,
  useLayoutSelector,
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import { useTrafficLightInset } from "@/hooks/use-platform-window";
import { isDraftTabId } from "@/lib/tabs";
import { buildRecentSearchHits } from "@/lib/tree-utils";

const SearchPalette = lazy(() =>
  import("@/features/search/search-palette").then((mod) => ({
    default: mod.SearchPalette,
  })),
);
const HistoryModal = lazy(() =>
  import("@/features/history/history-modal").then((mod) => ({
    default: mod.HistoryModal,
  })),
);
const DeleteConfirmDialog = lazy(() =>
  import("@/features/sidebar/delete-confirm-dialog").then((mod) => ({
    default: mod.DeleteConfirmDialog,
  })),
);
const VaultManagerModal = lazy(() =>
  import("@/features/workspace/vault-manager").then((mod) => ({
    default: mod.VaultManagerModal,
  })),
);
const WeChatExportModal = lazy(() =>
  import("@/features/wechat-export/wechat-export-modal").then((mod) => ({
    default: mod.WeChatExportModal,
  })),
);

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
  const {
    searchOpen,
    historyOpen,
    historyInitialTab,
    wechatExportOpen,
    vaultManagerOpen,
  } = useLayoutSelector((s) => ({
    searchOpen: s.searchOpen,
    historyOpen: s.historyOpen,
    historyInitialTab: s.historyInitialTab,
    wechatExportOpen: s.wechatExportOpen,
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
      activeDocContent:
        historyOpen || wechatExportOpen ? (activeTab?.rawMarkdown ?? "") : "",
      activeDocHash:
        historyOpen && activeTab && !activeTab.dirty
          ? activeTab.contentHash
          : null,
    };
  });

  const recentSearchHits = useMemo(
    () => buildRecentSearchHits(tree, 30),
    [tree],
  );

  return (
    <div className="relative flex h-screen overflow-hidden bg-background text-foreground">
      {searchOpen && (
        <LazyOverlayBoundary onClose={() => layout.setSearchOpen(false)}>
          <SearchPalette
            initialHits={recentSearchHits}
            onOpen={(path, options) =>
              void workspace.openDocument(path, options)
            }
            onCreateNote={async (parentDir, fileName) => {
              const ok = await workspace.createEntry(
                parentDir,
                "file",
                fileName,
              );
              if (ok) {
                focusEditorNextFrame();
              }
              return ok;
            }}
            onClose={() => layout.setSearchOpen(false)}
          />
        </LazyOverlayBoundary>
      )}

      {historyOpen && vaultPath && (
        <LazyOverlayBoundary
          resetKey={`${vaultPath}:${activeDocPath ?? ""}`}
          onClose={layout.closeHistory}
        >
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
        </LazyOverlayBoundary>
      )}

      {pendingDelete && (
        <LazyOverlayBoundary
          resetKey={pendingDelete.path}
          onClose={workspace.cancelDeleteEntry}
        >
          <DeleteConfirmDialog
            key={pendingDelete.path}
            target={pendingDelete}
            deleting={deletingEntry}
            onConfirm={() => void workspace.confirmDeleteEntry()}
            onCancel={workspace.cancelDeleteEntry}
          />
        </LazyOverlayBoundary>
      )}

      {vaultManagerOpen && (
        <LazyOverlayBoundary onClose={layout.closeVaultManager}>
          <VaultManagerModal onClose={layout.closeVaultManager} />
        </LazyOverlayBoundary>
      )}

      {wechatExportOpen && vaultPath && activeDocPath && (
        <LazyOverlayBoundary
          resetKey={`${vaultPath}:${activeDocPath}`}
          onClose={layout.closeWeChatExport}
        >
          <WeChatExportModal
            vaultPath={vaultPath}
            docPath={activeDocPath}
            markdown={activeDocContent}
            onToast={onToast}
            onClose={layout.closeWeChatExport}
          />
        </LazyOverlayBoundary>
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
