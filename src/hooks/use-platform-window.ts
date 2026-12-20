import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { StartupMetrics } from "@/features/workspace/workspace-types";
import { IS_MAC, IS_MAC_OVERLAY, IS_TAURI } from "@/lib/platform";

export const APP_QUIT_REQUESTED_EVENT = "inkstone://quit-requested";
export const TITLEBAR_DRAG_THRESHOLD_PX = 3;

const DOUBLE_CLICK_MAX_DRIFT_PX = 8;
const TAURI_DRAG_REGION_ATTR = "data-tauri-drag-region";

const CLICKABLE_TAGS = new Set([
  "A",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "LABEL",
  "SUMMARY",
]);

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "menuitem",
  "tab",
  "checkbox",
  "radio",
  "switch",
  "option",
]);

export interface DragRegionElementLike {
  tagName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}

export interface TitlebarMouseEventLike {
  button: number;
  buttons: number;
  detail: number;
  clientX: number;
  clientY: number;
  composedPath(): readonly unknown[];
  preventDefault(): void;
  stopPropagation(): void;
}

export interface TitlebarGestureHost {
  onDocMouse(
    type: "mousedown" | "mouseup" | "dblclick",
    listener: (event: TitlebarMouseEventLike) => void,
  ): () => void;
  onWinMouse(
    type: "mousemove" | "mouseup",
    listener: (event: TitlebarMouseEventLike) => void,
  ): () => void;
  onWinBlur(listener: () => void): () => void;
}

export interface TitlebarWindowGestureActions {
  startDragging: () => Promise<void> | void;
  toggleMaximize: () => Promise<void> | void;
}

function isDragRegionElement(target: unknown): target is DragRegionElementLike {
  if (typeof HTMLElement !== "undefined") {
    return target instanceof HTMLElement;
  }
  if (!target || typeof target !== "object") return false;
  const candidate = target as Partial<DragRegionElementLike>;
  return (
    typeof candidate.tagName === "string" &&
    typeof candidate.getAttribute === "function" &&
    typeof candidate.hasAttribute === "function"
  );
}

function isClickableElement(el: DragRegionElementLike): boolean {
  const role = el.getAttribute("role");
  return (
    CLICKABLE_TAGS.has(el.tagName.toUpperCase()) ||
    (el.hasAttribute("contenteditable") &&
      el.getAttribute("contenteditable") !== "false") ||
    (el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1") ||
    (role !== null && INTERACTIVE_ROLES.has(role))
  );
}

export function isTitlebarDragRegionTarget(
  composedPath: readonly unknown[],
): boolean {
  for (const node of composedPath) {
    if (!isDragRegionElement(node)) continue;
    const attr = node.getAttribute(TAURI_DRAG_REGION_ATTR);
    if (isClickableElement(node) && attr === null) return false;
    if (attr === null) continue;
    if (attr === "false") return false;
    if (attr === "deep") return true;
    if (attr === "" || attr === "true") return node === composedPath[0];
  }
  return false;
}

// Tauri's built-in drag.js invokes start_dragging immediately on mousedown (0px threshold),
// which enters AppKit's modal window-drag loop on macOS and swallows the second click of a
// titlebar double-click. Intercepting drag-region gestures in the capture phase delays native
// window dragging until pointer movement reaches TITLEBAR_DRAG_THRESHOLD_PX so stationary
// double-clicks reliably reach toggleMaximize().
export function attachTitlebarWindowGestures(
  host: TitlebarGestureHost,
  actions: TitlebarWindowGestureActions,
): () => void {
  let cleanupPendingDrag: (() => void) | null = null;
  let doubleClickDownPos: { x: number; y: number } | null = null;

  const cancelPendingDrag = () => {
    if (!cleanupPendingDrag) return;
    const dispose = cleanupPendingDrag;
    cleanupPendingDrag = null;
    dispose();
  };

  const offMouseDown = host.onDocMouse("mousedown", (event) => {
    if (event.button !== 0) return;
    if (!isTitlebarDragRegionTarget(event.composedPath())) {
      doubleClickDownPos = null;
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    cancelPendingDrag();

    if (event.detail >= 2 && event.detail % 2 === 0) {
      doubleClickDownPos = { x: event.clientX, y: event.clientY };
      return;
    }

    doubleClickDownPos = null;
    const startX = event.clientX;
    const startY = event.clientY;

    const offMove = host.onWinMouse("mousemove", (moveEvent) => {
      if ((moveEvent.buttons & 1) !== 1) {
        cancelPendingDrag();
        return;
      }
      const distance = Math.hypot(
        moveEvent.clientX - startX,
        moveEvent.clientY - startY,
      );
      if (distance < TITLEBAR_DRAG_THRESHOLD_PX) return;
      cancelPendingDrag();
      void Promise.resolve(actions.startDragging()).catch(() => {});
    });

    const offUp = host.onWinMouse("mouseup", () => {
      cancelPendingDrag();
    });

    const offBlur = host.onWinBlur(() => {
      cancelPendingDrag();
    });

    cleanupPendingDrag = () => {
      offMove();
      offUp();
      offBlur();
    };
  });

  const offMouseUp = host.onDocMouse("mouseup", (event) => {
    if (event.button !== 0) return;
    cancelPendingDrag();
    if (isTitlebarDragRegionTarget(event.composedPath())) {
      event.stopPropagation();
    }
  });

  const offDblClick = host.onDocMouse("dblclick", (event) => {
    if (event.button !== 0) return;
    cancelPendingDrag();
    const downPos = doubleClickDownPos;
    doubleClickDownPos = null;
    if (!isTitlebarDragRegionTarget(event.composedPath())) return;

    event.preventDefault();
    event.stopPropagation();
    if (
      downPos &&
      Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y) >
        DOUBLE_CLICK_MAX_DRIFT_PX
    ) {
      return;
    }
    void Promise.resolve(actions.toggleMaximize()).catch(() => {});
  });

  return () => {
    cancelPendingDrag();
    offMouseDown();
    offMouseUp();
    offDblClick();
  };
}

export function useTitlebarWindowGestures(): void {
  useEffect(() => {
    if (!IS_TAURI) return;
    const win = getCurrentWindow();
    return attachTitlebarWindowGestures(
      {
        onDocMouse: (type, listener) => {
          const handler = (event: Event) => {
            listener(event as unknown as TitlebarMouseEventLike);
          };
          document.addEventListener(type, handler, { capture: true });
          return () =>
            document.removeEventListener(type, handler, { capture: true });
        },
        onWinMouse: (type, listener) => {
          const handler = (event: Event) => {
            listener(event as unknown as TitlebarMouseEventLike);
          };
          window.addEventListener(type, handler, { capture: true });
          return () =>
            window.removeEventListener(type, handler, { capture: true });
        },
        onWinBlur: (listener) => {
          window.addEventListener("blur", listener);
          return () => window.removeEventListener("blur", listener);
        },
      },
      {
        startDragging: () => win.startDragging(),
        toggleMaximize: () => win.toggleMaximize(),
      },
    );
  }, []);
}

export interface WindowLifecycleDeps {
  isMac: boolean;
  flushAllPendingSaves: () => Promise<void>;
  hasUnsavedOrConflictTabs: () => boolean;
  confirmCanCloseWindow: (options?: {
    alreadyFlushed?: boolean;
  }) => Promise<boolean>;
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

  let shouldDestroy = false;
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
    shouldQuit = await deps.confirmCanCloseWindow({ alreadyFlushed: true });
    if (shouldQuit && deps.onBeforeExit) {
      await deps.onBeforeExit().catch(() => {});
    }
  } finally {
    if (shouldQuit) {
      await deps.confirmAppExit().catch(async () => {
        await deps.cancelAppExit().catch(() => {});
      });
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
      confirmCanCloseWindow: (options) =>
        workspace.confirmCanCloseWindow(options),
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

    let closeInFlight = false;
    void win
      .onCloseRequested(async (event) => {
        event.preventDefault();
        if (closeInFlight) return;
        closeInFlight = true;
        try {
          await handleWindowCloseRequest(createDeps());
        } finally {
          closeInFlight = false;
        }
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
            void invoke("app_mark_quit_guard_ready").catch(() => {});
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      unlistenClose?.();
      if (unlistenQuit) {
        unlistenQuit();
        void invoke("app_unmark_quit_guard_ready").catch(() => {});
      }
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
