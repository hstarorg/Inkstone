import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Settings } from "lucide-react";
import {
  ActionTooltip,
  ActionTooltipProvider,
} from "@/components/action-tooltip";
import type { MdEditorHandle } from "@/components/md-editor";
import { StatusToast } from "@/components/status-toast";
import { Button } from "@/components/ui/button";
import {
  ConflictBanner,
  WorkspaceErrorBanner,
} from "@/features/editor-pane/conflict-banner";
import { EditorPane } from "@/features/editor-pane/editor-pane";
import {
  HEADER_ICON_BTN_CLASS,
  WorkspaceHeader,
} from "@/features/editor-pane/workspace-header";
import { ZenFloatingBar } from "@/features/editor-pane/zen-floating-bar";
import { SearchPalette } from "@/features/search/search-palette";
import { SettingsProvider } from "@/features/settings/settings-context";
import { SettingsController } from "@/features/settings/settings-controller";
import { UpdateBanner } from "@/features/settings/update-banner";
import { DeleteConfirmDialog } from "@/features/sidebar/delete-confirm-dialog";
import { WorkspaceSidebar } from "@/features/sidebar/workspace-sidebar";
import { LayoutController } from "@/features/workspace/layout-controller";
import { useWorkspaceShortcuts } from "@/features/workspace/use-workspace-shortcuts";
import { WorkspaceProvider } from "@/features/workspace/workspace-context";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import {
  useStartupFirstPaintMetrics,
  useTrafficLightInset,
  useWindowCloseGuard,
} from "@/hooks/use-platform-window";
import { useStore } from "@/hooks/use-store";
import { useToast } from "@/hooks/use-toast";
import { formatModShortcut, IS_MAC_OVERLAY } from "@/lib/platform";
import { folderDisplayName } from "@/lib/tree-utils";
import { buildRecentSearchHits } from "@/lib/vault";

function App() {
  const { t } = useTranslation();
  const { toastMessage, showToast } = useToast();

  const [settingsController] = useState(() => new SettingsController());
  const [layoutController] = useState(() => new LayoutController());
  const [workspaceController] = useState(
    () =>
      new WorkspaceController({
        pickFolderDialog: async () => {
          const selected = await openDialog({ directory: true });
          return typeof selected === "string" ? selected : null;
        },
        getPreserveUntouchedBlocks: () =>
          settingsController.getState().preferences.preserveUntouchedBlocks,
        onExitZenMode: () => layoutController.exitZenModeSilently(),
        onToast: showToast,
      }),
  );

  useEffect(() => {
    return () => {
      workspaceController.dispose();
      layoutController.dispose();
      settingsController.dispose();
    };
  }, [layoutController, settingsController, workspaceController]);

  const updaterState = useStore(settingsController, (state) => state.updater);
  const { zenMode, searchOpen } = useStore(layoutController, (state) => ({
    zenMode: state.zenMode,
    searchOpen: state.searchOpen,
  }));
  const {
    bootstrapping,
    vaultInfo,
    recentVaults,
    tree,
    pendingDelete,
    deletingEntry,
    error,
  } = useStore(workspaceController, (state) => ({
    bootstrapping: state.bootstrapping,
    vaultInfo: state.vaultInfo,
    recentVaults: state.recentVaults,
    tree: state.tree,
    pendingDelete: state.pendingDelete,
    deletingEntry: state.deletingEntry,
    error: state.error,
  }));

  const editorRef = useRef<MdEditorHandle>(null);
  const focusEditorNextFrame = useCallback(() => {
    requestAnimationFrame(() => {
      editorRef.current?.focus();
    });
  }, []);

  const hasTrafficLightInset = useTrafficLightInset();
  useWindowCloseGuard(workspaceController);
  useStartupFirstPaintMetrics(bootstrapping, workspaceController);
  useWorkspaceShortcuts({
    workspace: workspaceController,
    layout: layoutController,
    settings: settingsController,
  });

  const handleInstallUpdate = useCallback(() => {
    settingsController.installUpdate(
      workspaceController.createInstallSafetyGate(),
    );
  }, [settingsController, workspaceController]);

  const recentSearchHits = useMemo(
    () => buildRecentSearchHits(tree, 30),
    [tree],
  );

  return (
    <ActionTooltipProvider>
      <SettingsProvider
        controller={settingsController}
        getInstallSafetyGate={workspaceController.createInstallSafetyGate}
      >
        <WorkspaceProvider
          workspace={workspaceController}
          layout={layoutController}
        >
          {!vaultInfo && bootstrapping ? (
            <div className="h-screen bg-background" />
          ) : !vaultInfo ? (
            <div className="relative flex h-screen flex-col items-center justify-center gap-6 bg-background px-6 text-foreground">
              {IS_MAC_OVERLAY && (
                <div
                  data-tauri-drag-region
                  className="print-hide fixed inset-x-0 top-0 z-10 h-10"
                />
              )}
              <div className="absolute top-1.5 right-3 z-20 flex items-center gap-1">
                <ActionTooltip
                  label={t("app.preferences")}
                  shortcut={formatModShortcut(",")}
                  align="end"
                >
                  <Button
                    variant="ghost"
                    size="icon"
                    className={HEADER_ICON_BTN_CLASS}
                    aria-label={t("app.preferences")}
                    onClick={() => settingsController.setSettingsOpen(true)}
                  >
                    <Settings className="size-4" />
                  </Button>
                </ActionTooltip>
              </div>
              <div className="flex flex-col items-center gap-3 text-center">
                <img
                  src="/logo.svg"
                  alt={t("app.brand")}
                  className="size-16 rounded-2xl shadow-sm"
                />
                <h1 className="text-xl font-semibold tracking-tight">
                  {t("app.brand")}
                </h1>
                <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
                  {t("app.welcomeTagline")}
                </p>
              </div>

              <Button
                onClick={() => void workspaceController.pickAndOpenFolder()}
                className="gap-2"
              >
                <FolderOpen className="size-4" />
                {t("app.openFolder")}
              </Button>

              {recentVaults.length > 0 && (
                <div className="w-full max-w-sm space-y-1.5">
                  <p className="px-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                    {t("app.recentFolders")}
                  </p>
                  <div className="rounded-lg border bg-card/50 p-1">
                    {recentVaults.map((path) => (
                      <button
                        key={path}
                        type="button"
                        onClick={() => void workspaceController.openVault(path)}
                        className="flex w-full flex-col rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent"
                      >
                        <span className="truncate text-sm font-medium">
                          {folderDisplayName(path)}
                        </span>
                        <span className="truncate text-[11px] text-muted-foreground">
                          {path}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {error && (
                <p className="max-w-md text-center text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
          ) : (
            <div className="relative flex h-screen overflow-hidden bg-background text-foreground">
              {searchOpen && (
                <SearchPalette
                  initialHits={recentSearchHits}
                  onOpen={(path, options) =>
                    void workspaceController.openDocument(path, options)
                  }
                  onClose={() => layoutController.setSearchOpen(false)}
                />
              )}

              {pendingDelete && (
                <DeleteConfirmDialog
                  key={pendingDelete.path}
                  target={pendingDelete}
                  deleting={deletingEntry}
                  onConfirm={() =>
                    void workspaceController.confirmDeleteEntry()
                  }
                  onCancel={workspaceController.cancelDeleteEntry}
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
                    onInstall={handleInstallUpdate}
                    onDownloadPage={settingsController.openReleasePage}
                    onDismiss={settingsController.dismissUpdateBanner}
                  />
                )}

                <WorkspaceErrorBanner />
                <ConflictBanner />
                <EditorPane editorRef={editorRef} />
              </div>
            </div>
          )}
        </WorkspaceProvider>
      </SettingsProvider>
    </ActionTooltipProvider>
  );
}

export default App;
