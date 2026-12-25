import { lazy, Suspense, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ActionTooltipProvider } from "@/components/action-tooltip";
import { ConfirmDialogProvider } from "@/components/confirm-dialog";
import { ConfirmDialogController } from "@/components/confirm-dialog-controller";
import { SettingsProvider } from "@/features/settings/settings-context";
import { SettingsController } from "@/features/settings/settings-controller";
import { LayoutController } from "@/features/workspace/layout-controller";
import { useWorkspaceShortcuts } from "@/features/workspace/use-workspace-shortcuts";
import { WorkspaceProvider } from "@/features/workspace/workspace-context";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import {
  useStartupFirstPaintMetrics,
  useTitlebarWindowGestures,
  useWindowCloseGuard,
} from "@/hooks/use-platform-window";
import { useStore } from "@/hooks/use-store";
import { useToast } from "@/hooks/use-toast";
import { i18n } from "@/i18n";
import { normalizeDialogDirectoryPath } from "@/lib/vault";
import { WorkspacePage } from "@/pages/workspace-page";

const VaultManagerView = lazy(() =>
  import("@/features/workspace/vault-manager").then((mod) => ({
    default: mod.VaultManagerView,
  })),
);

function App() {
  const { toastMessage, showToast } = useToast();

  const [confirmController] = useState(() => new ConfirmDialogController());
  const [settingsController] = useState(() => new SettingsController());
  const [layoutController] = useState(() => new LayoutController());
  const [workspaceController] = useState(
    () =>
      new WorkspaceController({
        confirm: (message) =>
          confirmController.confirm({
            title: i18n.t("dialogs.confirm.discardTitle"),
            description: message,
            confirmLabel: i18n.t("dialogs.confirm.discardAction"),
            variant: "destructive",
          }),
        pickFolderDialog: async () => {
          const selected = await openDialog({ directory: true });
          return normalizeDialogDirectoryPath(selected);
        },
        getPreserveUntouchedBlocks: () =>
          settingsController.getState().preferences.preserveUntouchedBlocks,
        onExitZenMode: () => layoutController.exitZenModeSilently(),
        onBeforeSwitchVault: (prevVaultPath) =>
          settingsController.runExitOrSwitchBackup(prevVaultPath),
        onToast: showToast,
      }),
  );

  const { bootstrapping, vaultPath } = useStore(
    workspaceController,
    (state) => ({
      bootstrapping: state.bootstrapping,
      vaultPath: state.vaultInfo?.path ?? null,
    }),
  );
  const hasVault = vaultPath !== null;

  useEffect(() => {
    settingsController.setActiveVaultForBackup(vaultPath, () =>
      workspaceController.flushAllPendingSaves(),
    );
  }, [settingsController, vaultPath, workspaceController]);

  useTitlebarWindowGestures();
  useWindowCloseGuard(workspaceController, () =>
    settingsController.runExitOrSwitchBackup(),
  );
  useStartupFirstPaintMetrics(bootstrapping, workspaceController);
  useWorkspaceShortcuts({
    workspace: workspaceController,
    layout: layoutController,
    settings: settingsController,
  });

  return (
    <ActionTooltipProvider>
      <ConfirmDialogProvider controller={confirmController}>
        <SettingsProvider
          controller={settingsController}
          getInstallSafetyGate={workspaceController.createInstallSafetyGate}
          onToast={showToast}
        >
          <WorkspaceProvider
            workspace={workspaceController}
            layout={layoutController}
          >
            {!hasVault && bootstrapping ? (
              <div className="h-screen bg-background" />
            ) : !hasVault ? (
              <Suspense fallback={<div className="h-screen bg-background" />}>
                <VaultManagerView mode="standalone" />
              </Suspense>
            ) : (
              <WorkspacePage toastMessage={toastMessage} onToast={showToast} />
            )}
          </WorkspaceProvider>
        </SettingsProvider>
      </ConfirmDialogProvider>
    </ActionTooltipProvider>
  );
}

export default App;
