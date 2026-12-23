import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { SettingsController } from "@/features/settings/settings-controller";
import type { LayoutController } from "@/features/workspace/layout-controller";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";
import { IS_MAC, IS_TAURI, isPrimaryModifierEvent } from "@/lib/platform";
import { isDraftTabId } from "@/lib/tabs";
import { resolveParentDirectory } from "@/lib/tree-utils";

export const APP_MENU_ACTION_EVENT = "inkstone://menu-action";

export type AppMenuActionId =
  | "preferences"
  | "new_note"
  | "new_tab"
  | "open_folder"
  | "manage_vaults"
  | "save"
  | "version_history"
  | "close_tab_or_window"
  | "select_all"
  | "search_notes"
  | "find_in_note"
  | "toggle_sidebar"
  | "toggle_outline"
  | "toggle_view_mode"
  | "toggle_lock"
  | "toggle_zen";

export interface MenuActionTarget {
  workspace: WorkspaceController;
  layout: LayoutController;
  settings: SettingsController;
  isMac: boolean;
  hideMainWindow: () => Promise<void>;
  openFindInNote: () => void;
  selectAll?: () => void;
}

const KNOWN_MENU_ACTIONS = new Set<AppMenuActionId>([
  "preferences",
  "new_note",
  "new_tab",
  "open_folder",
  "manage_vaults",
  "save",
  "version_history",
  "close_tab_or_window",
  "select_all",
  "search_notes",
  "find_in_note",
  "toggle_sidebar",
  "toggle_outline",
  "toggle_view_mode",
  "toggle_lock",
  "toggle_zen",
]);

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

export function runContextualSelectAll(): void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return;
  }
  const activeEl = document.activeElement;
  if (activeEl instanceof HTMLTextAreaElement) {
    activeEl.select();
    return;
  }
  if (
    activeEl instanceof HTMLInputElement &&
    !NON_TEXT_INPUT_TYPES.has(activeEl.type.toLowerCase())
  ) {
    activeEl.select();
    return;
  }

  // Keep `Cmd+A` inside open modal overlays instead of selecting text in the background editor.
  const openOverlays = document.querySelectorAll(
    '[role="dialog"], [role="alertdialog"], [data-testid="editor-image-lightbox"]',
  );
  if (openOverlays.length > 0) {
    const topOverlay = openOverlays[openOverlays.length - 1];
    if (
      activeEl instanceof HTMLElement &&
      activeEl.isContentEditable &&
      topOverlay.contains(activeEl)
    ) {
      document.execCommand("selectAll");
    }
    return;
  }

  const customEvent = new CustomEvent("inkstone:select-all", {
    cancelable: true,
  });
  window.dispatchEvent(customEvent);
  if (customEvent.defaultPrevented) {
    return;
  }

  if (activeEl instanceof HTMLElement && activeEl.isContentEditable) {
    document.execCommand("selectAll");
  }
}

function hasActiveTopOverlay(): boolean {
  return (
    typeof document !== "undefined" &&
    document.querySelector(
      '[role="alertdialog"], [data-testid="editor-image-lightbox"]',
    ) !== null
  );
}

export function isActionBlockedByOverlay(
  action: AppMenuActionId,
  target: Pick<MenuActionTarget, "workspace" | "layout" | "settings">,
): boolean {
  if (action === "select_all") {
    return false;
  }
  const ws = target.workspace.getState();
  if (ws.pendingDelete !== null || hasActiveTopOverlay()) {
    return true;
  }
  const ly = target.layout.getState();
  const st = target.settings.getState();
  const openCount =
    Number(st.settingsOpen) +
    Number(ly.searchOpen) +
    Number(ly.historyOpen) +
    Number(ly.wechatExportOpen) +
    Number(ly.vaultManagerOpen);
  if (openCount === 0) return false;
  if (openCount === 1) {
    if (st.settingsOpen && action === "preferences") return false;
    if (ly.searchOpen && action === "search_notes") return false;
    if (ly.historyOpen && action === "version_history") return false;
  }
  return true;
}

export async function dispatchWorkspaceMenuAction(
  action: string,
  target: MenuActionTarget,
): Promise<boolean> {
  if (!KNOWN_MENU_ACTIONS.has(action as AppMenuActionId)) {
    return false;
  }
  if (isActionBlockedByOverlay(action as AppMenuActionId, target)) {
    return true;
  }

  const { workspace, layout, settings, isMac, hideMainWindow, openFindInNote } =
    target;
  const wsState = workspace.getState();
  const hasVault = Boolean(wsState.vaultInfo);
  const hasActiveDoc = Boolean(
    wsState.activeTabPath &&
    !isDraftTabId(wsState.activeTabPath) &&
    wsState.tabs[wsState.activeTabPath],
  );

  switch (action as AppMenuActionId) {
    case "preferences":
      settings.toggleSettingsOpen();
      return true;
    case "new_note":
      if (hasVault) {
        const activeParentDir = hasActiveDoc
          ? resolveParentDirectory(wsState.activeTabPath)
          : "";
        layout.startCreateNoteFromShortcut(activeParentDir);
      }
      return true;
    case "new_tab":
      if (hasVault) {
        await workspace.openNewBlankTab();
      }
      return true;
    case "open_folder":
      await workspace.pickAndOpenFolder();
      return true;
    case "manage_vaults":
      if (hasVault) {
        layout.openVaultManager();
      }
      return true;
    case "save":
      if (hasActiveDoc) {
        await workspace.flushActiveTabSave();
      }
      return true;
    case "version_history":
      if (hasVault) {
        layout.toggleHistory(hasActiveDoc ? "document" : "deleted");
      }
      return true;
    case "close_tab_or_window":
      if (wsState.activeTabPath) {
        await workspace.closeTab(wsState.activeTabPath);
      } else if (isMac) {
        await workspace.flushAllPendingSaves().catch(() => {});
        await hideMainWindow().catch(() => {});
      }
      return true;
    case "select_all":
      if (target.selectAll) {
        target.selectAll();
      } else {
        runContextualSelectAll();
      }
      return true;
    case "search_notes":
      if (hasVault) {
        layout.toggleSearchOpen();
      }
      return true;
    case "find_in_note":
      if (hasActiveDoc) {
        openFindInNote();
      }
      return true;
    case "toggle_sidebar":
      if (hasVault) {
        layout.toggleSidebar();
      }
      return true;
    case "toggle_outline":
      if (hasActiveDoc) {
        layout.toggleOutline();
      }
      return true;
    case "toggle_view_mode":
      if (hasActiveDoc) {
        workspace.switchViewMode(
          wsState.viewMode === "source" ? "edit" : "source",
        );
      }
      return true;
    case "toggle_lock":
      if (hasActiveDoc) {
        workspace.toggleNoteLocked();
      }
      return true;
    case "toggle_zen":
      if (hasActiveDoc) {
        layout.toggleZenMode();
      }
      return true;
    default:
      return false;
  }
}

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
    // Prevent double-execution if an OS menu accelerator and a WebView keydown both fire within the same press.
    let lastMenuHandledAt = -Infinity;
    const MENU_DEDUP_WINDOW_MS = 80;

    const createTarget = (): MenuActionTarget => ({
      workspace,
      layout,
      settings,
      isMac: IS_MAC,
      hideMainWindow: () =>
        IS_TAURI ? getCurrentWindow().hide() : Promise.resolve(),
      openFindInNote: () => {
        window.dispatchEvent(new CustomEvent("inkstone:open-find-in-note"));
      },
      selectAll: runContextualSelectAll,
    });

    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (
        isPrimaryModifierEvent(event) &&
        performance.now() - lastMenuHandledAt <= MENU_DEDUP_WINDOW_MS
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;

      const layoutState = layout.getState();
      const wsState = workspace.getState();
      const overlayCtx = { workspace, layout, settings };

      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        layoutState.zenMode &&
        !isActionBlockedByOverlay("toggle_zen", overlayCtx)
      ) {
        event.preventDefault();
        layout.toggleZenMode();
        return;
      }

      if (!isPrimaryModifierEvent(event)) return;
      if (performance.now() - lastMenuHandledAt <= MENU_DEDUP_WINDOW_MS) {
        event.preventDefault();
        return;
      }

      if (event.key === ",") {
        if (isActionBlockedByOverlay("preferences", overlayCtx)) return;
        event.preventDefault();
        void dispatchWorkspaceMenuAction("preferences", createTarget());
        return;
      }

      const key = event.key.toLowerCase();
      const hasVault = Boolean(wsState.vaultInfo);
      const hasActiveDoc = Boolean(
        wsState.activeTabPath &&
        !isDraftTabId(wsState.activeTabPath) &&
        wsState.tabs[wsState.activeTabPath],
      );

      let action: AppMenuActionId | null = null;
      if (key === "k" && hasVault) {
        action = "search_notes";
      } else if (key === "t" && hasVault) {
        action = "new_tab";
      } else if (key === "n" && hasVault) {
        action = "new_note";
      } else if (
        key === "w" &&
        (wsState.activeTabPath || (IS_MAC && IS_TAURI))
      ) {
        action = "close_tab_or_window";
      } else if (key === "s" && hasActiveDoc) {
        action = "save";
      } else if (key === "f" && hasActiveDoc) {
        action = "find_in_note";
      }

      if (action && !isActionBlockedByOverlay(action, overlayCtx)) {
        event.preventDefault();
        void dispatchWorkspaceMenuAction(action, createTarget());
      }
    };

    window.addEventListener("keydown", onKeyDownCapture, true);
    window.addEventListener("keydown", onKeyDown);

    let disposed = false;
    let unlistenMenu: (() => void) | undefined;
    if (IS_TAURI && IS_MAC) {
      void listen<string>(APP_MENU_ACTION_EVENT, (event) => {
        lastMenuHandledAt = performance.now();
        void dispatchWorkspaceMenuAction(event.payload, createTarget());
      })
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlistenMenu = fn;
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      window.removeEventListener("keydown", onKeyDownCapture, true);
      window.removeEventListener("keydown", onKeyDown);
      unlistenMenu?.();
    };
  }, [layout, settings, workspace]);
}
