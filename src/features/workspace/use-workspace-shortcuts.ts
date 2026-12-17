import { useEffect } from "react";
import type { SettingsController } from "@/features/settings/settings-controller";
import type { LayoutController } from "@/features/workspace/layout-controller";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";
import { isPrimaryModifierEvent } from "@/lib/platform";
import { isDraftTabId } from "@/lib/tabs";

export function useWorkspaceShortcuts({
  workspace,
  layout,
  settings,
}: {
  workspace: WorkspaceController;
  layout: LayoutController;
  settings: SettingsController;
}): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;

      const layoutState = layout.getState();
      const wsState = workspace.getState();

      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        layoutState.zenMode &&
        !layoutState.searchOpen &&
        !layoutState.historyOpen &&
        !settings.getState().settingsOpen
      ) {
        event.preventDefault();
        layout.toggleZenMode();
        return;
      }

      if (!isPrimaryModifierEvent(event)) return;

      if (event.key === ",") {
        event.preventDefault();
        settings.toggleSettingsOpen();
        return;
      }

      const key = event.key.toLowerCase();
      const hasVault = Boolean(wsState.vaultInfo);
      const hasActiveDoc = Boolean(
        wsState.activeTabPath &&
        !isDraftTabId(wsState.activeTabPath) &&
        wsState.tabs[wsState.activeTabPath],
      );

      if (key === "k" && hasVault) {
        event.preventDefault();
        layout.toggleSearchOpen();
      } else if (key === "t" && hasVault) {
        event.preventDefault();
        void workspace.openNewBlankTab();
      } else if (key === "n" && hasVault) {
        event.preventDefault();
        layout.startCreateNoteFromShortcut();
      } else if (key === "w" && wsState.activeTabPath) {
        event.preventDefault();
        void workspace.closeTab(wsState.activeTabPath);
      } else if (key === "s" && hasActiveDoc) {
        event.preventDefault();
        void workspace.flushActiveTabSave();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [layout, settings, workspace]);
}
