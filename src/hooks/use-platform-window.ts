import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { StartupMetrics } from "@/features/workspace/workspace-types";
import { IS_MAC, IS_MAC_OVERLAY, IS_TAURI } from "@/lib/platform";

export const APP_QUIT_REQUESTED_EVENT = "inkstone://quit-requested";

export interface WindowLifecycleDeps {
  isMac: boolean;
  flushAllPendingSaves: () => Promise<void>;
  hasUnsavedOrConflictTabs: () => boolean;
  confirmCanCloseWindow: () => Promise<boolean>;
  onBeforeExit?: () => Promise<void>;
  hideWindow: () => Promise<void>;
  showAndFocusWindow: () => Promise<void>;
  destroyWindow: () => Promise<void>;
  confirmAppExit: () => Promise<void>;
  cancelAppExit: () => Promise<void>;
}

// On macOS, clicking the red titlebar close button (`×`) hides the window to the Dock
// after silently flushing clean debounced edits, matching native macOS document apps;
// on Windows and Linux, closing the main window performs full exit guards and terminates.
export async function handleWindowCloseRequest(
  deps: WindowLifecycleDeps,
): Promise<void> {
  if (deps.isMac) {
    await deps.flushAllPendingSaves().catch(() => {});
    await deps.hideWindow();
    return;
  }

  let shouldDestroy = true;
  try {
    shouldDestroy = await deps.confirmCanCloseWindow();
    if (shouldDestroy && deps.onBeforeExit) {
      await deps.onBeforeExit().catch(() => {});
    }
  } finally {
    if (shouldDestroy) {
      await deps.destroyWindow();
    }
  }
}

// Handles explicit application quit (`Cmd+Q`, menu Quit, or Dock Quit on macOS).
// If the window was previously hidden to the Dock while an external conflict existed,
// bring it back on screen first so the user can see the conflict confirmation context.
export async function handleAppQuitRequest(
  deps: WindowLifecycleDeps,
): Promise<void> {
  await deps.flushAllPendingSaves().catch(() => {});
  if (deps.hasUnsavedOrConflictTabs()) {
    await deps.showAndFocusWindow().catch(() => {});
  }

  let shouldQuit = false;
  try {
    shouldQuit = await deps.confirmCanCloseWindow();
    if (shouldQuit && deps.onBeforeExit) {
      await deps.onBeforeExit().catch(() => {});
    }
  } finally {
    if (shouldQuit) {
      await deps.confirmAppExit();
    } else {
      await deps.cancelAppExit().catch(() => {});
    }
  }
}

export function useTrafficLightInset(): boolean {
  const [isWindowFullscreen, setIsWindowFullscreen] = useState(false);

  useEffect(() => {
    if (!IS_MAC_OVERLAY) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const win = getCurrentWindow();
    const syncFullscreen = () => {
      void win
        .isFullscreen()
        .then((full) => {
          if (!disposed) setIsWindowFullscreen(full);
        })
        .catch(() => {});
    };
    syncFullscreen();
    void win
      .onResized(() => {
        syncFullscreen();
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return IS_MAC_OVERLAY && !isWindowFullscreen;
}

export function useWindowCloseGuard(
  workspace: WorkspaceController,
  onBeforeDestroy?: () => Promise<void>,
): void {
  const beforeDestroyRef = useRef(onBeforeDestroy);
  useEffect(() => {
    beforeDestroyRef.current = onBeforeDestroy;
  }, [onBeforeDestroy]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let disposed = false;
    let unlistenClose: (() => void) | undefined;
    let unlistenQuit: (() => void) | undefined;
    const win = getCurrentWindow();

    const createDeps = (): WindowLifecycleDeps => ({
      isMac: IS_MAC,
      flushAllPendingSaves: () => workspace.flushAllPendingSaves(),
      hasUnsavedOrConflictTabs: () =>
        Object.values(workspace.getState().tabs).some(
          (tab) => tab.conflict || tab.dirty,
        ),
      confirmCanCloseWindow: () => workspace.confirmCanCloseWindow(),
      onBeforeExit: beforeDestroyRef.current,
      hideWindow: () => win.hide(),
      showAndFocusWindow: async () => {
        await win.unminimize().catch(() => {});
        await win.show();
        await win.setFocus();
      },
      destroyWindow: () => win.destroy(),
      confirmAppExit: () => invoke("app_confirm_exit"),
      cancelAppExit: () => invoke("app_cancel_exit"),
    });

    void win
      .onCloseRequested(async (event) => {
        event.preventDefault();
        await handleWindowCloseRequest(createDeps());
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlistenClose = fn;
        }
      })
      .catch(() => {});

    if (IS_MAC) {
      void listen(APP_QUIT_REQUESTED_EVENT, () => {
        void handleAppQuitRequest(createDeps());
      })
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlistenQuit = fn;
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      unlistenClose?.();
      unlistenQuit?.();
    };
  }, [workspace]);
}

export function useStartupFirstPaintMetrics(
  bootstrapping: boolean,
  workspace: WorkspaceController,
): void {
  const windowRevealedRef = useRef(false);

  useEffect(() => {
    if (bootstrapping || windowRevealedRef.current) return;
    const rafId = requestAnimationFrame(() => {
      if (windowRevealedRef.current) return;
      windowRevealedRef.current = true;
      const metrics = workspace.recordFirstPaint();
      (
        window as unknown as {
          __INKSTONE_STARTUP__?: StartupMetrics;
        }
      ).__INKSTONE_STARTUP__ = metrics;
      if (import.meta.env.DEV) {
        console.debug("[inkstone:startup]", metrics);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [bootstrapping, workspace]);
}
