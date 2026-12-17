import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { StartupMetrics } from "@/features/workspace/workspace-types";
import { IS_MAC_OVERLAY, IS_TAURI } from "@/lib/platform";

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
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault();
        let shouldDestroy = true;
        try {
          shouldDestroy = await workspace.confirmCanCloseWindow();
          if (shouldDestroy && beforeDestroyRef.current) {
            await beforeDestroyRef.current().catch(() => {});
          }
        } finally {
          if (shouldDestroy) {
            await getCurrentWindow().destroy();
          }
        }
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
