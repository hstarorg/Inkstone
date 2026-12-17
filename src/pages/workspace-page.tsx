import { useCallback, useMemo, useRef } from "react";
import type { MdEditorHandle } from "@/components/md-editor";
import { StatusToast } from "@/components/status-toast";
import {
  ConflictBanner,
  WorkspaceErrorBanner,
} from "@/features/editor-pane/conflict-banner";
import { EditorPane } from "@/features/editor-pane/editor-pane";
import { WorkspaceHeader } from "@/features/editor-pane/workspace-header";
import { ZenFloatingBar } from "@/features/editor-pane/zen-floating-bar";
import { SearchPalette } from "@/features/search/search-palette";
import { UpdateBanner } from "@/features/settings/update-banner";
import {
  useSettingsController,
  useSettingsInstallUpdate,
  useSettingsSelector,
} from "@/features/settings/use-settings";
import { DeleteConfirmDialog } from "@/features/sidebar/delete-confirm-dialog";
import { WorkspaceSidebar } from "@/features/sidebar/workspace-sidebar";
import {
  useLayoutController,
  useLayoutSelector,
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import { useTrafficLightInset } from "@/hooks/use-platform-window";
import { buildRecentSearchHits } from "@/lib/tree-utils";

export function WorkspacePage({
  toastMessage,
}: {
  toastMessage: string | null;
}) {
  const editorRef = useRef<MdEditorHandle>(null);
  const focusEditorNextFrame = useCallback(() => {
    requestAnimationFrame(() => {
      editorRef.current?.focus();
    });
  }, []);

  const hasTrafficLightInset = useTrafficLightInset();

  const settings = useSettingsController();
  const installUpdate = useSettingsInstallUpdate();
  const updaterState = useSettingsSelector((s) => s.updater);

  const layout = useLayoutController();
  const { zenMode, searchOpen } = useLayoutSelector((s) => ({
    zenMode: s.zenMode,
    searchOpen: s.searchOpen,
  }));

  const workspace = useWorkspaceController();
  const { tree, pendingDelete, deletingEntry } = useWorkspaceSelector((s) => ({
    tree: s.tree,
    pendingDelete: s.pendingDelete,
    deletingEntry: s.deletingEntry,
  }));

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
          onClose={() => layout.setSearchOpen(false)}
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

      <StatusToast message={toastMessage} />

      <WorkspaceSidebar
        hasTrafficLightInset={hasTrafficLightInset}
        onCreatedNoteFocus={focusEditorNextFrame}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <WorkspaceHeader hasTrafficLightInset={hasTrafficLightInset} />
        <ZenFloatingBar onFocusEditor={focusEditorNextFrame} />

        {!zenMode && (
          <UpdateBanner
            state={updaterState}
            onInstall={installUpdate}
            onDownloadPage={settings.openReleasePage}
            onDismiss={settings.dismissUpdateBanner}
          />
        )}

        <WorkspaceErrorBanner />
        <ConflictBanner />
        <EditorPane editorRef={editorRef} />
      </div>
    </div>
  );
}
