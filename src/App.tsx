import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ActionTooltipProvider } from "@/components/action-tooltip";
import { SettingsProvider } from "@/features/settings/settings-context";
import { SettingsController } from "@/features/settings/settings-controller";
import { LayoutController } from "@/features/workspace/layout-controller";
import { useWorkspaceShortcuts } from "@/features/workspace/use-workspace-shortcuts";
import { WorkspaceProvider } from "@/features/workspace/workspace-context";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import {
  useStartupFirstPaintMetrics,
  useWindowCloseGuard,
} from "@/hooks/use-platform-window";
import { useStore } from "@/hooks/use-store";
import { useToast } from "@/hooks/use-toast";
import { WelcomePage } from "@/pages/welcome-page";
import { WorkspacePage } from "@/pages/workspace-page";

function App() {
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

  const { bootstrapping, hasVault } = useStore(
    workspaceController,
    (state) => ({
      bootstrapping: state.bootstrapping,
      hasVault: state.vaultInfo !== null,
    }),
  );

  useWindowCloseGuard(workspaceController);
  useStartupFirstPaintMetrics(bootstrapping, workspaceController);
  useWorkspaceShortcuts({
    workspace: workspaceController,
    layout: layoutController,
    settings: settingsController,
  });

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
          {!hasVault && bootstrapping ? (
            <div className="h-screen bg-background" />
          ) : !hasVault ? (
            <WelcomePage />
          ) : (
            <WorkspacePage toastMessage={toastMessage} />
          )}
        </WorkspaceProvider>
      </SettingsProvider>
    </ActionTooltipProvider>
  );
}

export default App;
