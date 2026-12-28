import { IS_MAC } from "@/lib/platform";

export interface StartPointerDragOptions {
  event: {
    button: number;
    ctrlKey: boolean;
    clientX: number;
    clientY: number;
  };
  thresholdPx: number;
  onStart?: () => void;
  onMove: (event: PointerEvent) => void;
  onEnd: (event: PointerEvent) => void;
  onCancel?: () => void;
  onSettled?: () => void;
}

export interface PointerDragHandle {
  cancel: () => void;
}

let clearActiveClickSuppression: (() => void) | null = null;

function armTrailingClickSuppression(): void {
  clearActiveClickSuppression?.();

  let rafId: number | null = null;
  const clear = () => {
    window.removeEventListener("click", suppress, true);
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (clearActiveClickSuppression === clear) {
      clearActiveClickSuppression = null;
    }
  };

  const suppress = (clickEvent: MouseEvent) => {
    clickEvent.preventDefault();
    clickEvent.stopPropagation();
    clear();
  };

  clearActiveClickSuppression = clear;
  window.addEventListener("click", suppress, true);
  rafId = window.requestAnimationFrame(clear);
}

// Drag-only pointer gesture: leaves normal clicks (< thresholdPx) completely
// untouched so buttons fire standard native `onClick`, and suppresses only the
// single trailing `click` emitted after an actual drag completes or cancels.
export function startPointerDrag(
  options: StartPointerDragOptions,
): PointerDragHandle | null {
  const { event, thresholdPx, onStart, onMove, onEnd, onCancel, onSettled } =
    options;
  if (event.button !== 0 || (IS_MAC && event.ctrlKey)) {
    return null;
  }

  clearActiveClickSuppression?.();

  const startX = event.clientX;
  const startY = event.clientY;
  let dragging = false;
  let disposed = false;
  let prevUserSelect: string | null = null;

  const restoreUserSelect = () => {
    if (prevUserSelect !== null && typeof document !== "undefined") {
      document.body.style.userSelect = prevUserSelect;
      prevUserSelect = null;
    }
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    restoreUserSelect();
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onAbort, true);
    window.removeEventListener("blur", onAbort);
    window.removeEventListener("keydown", onKeyDown, true);
    onSettled?.();
  };

  const abort = () => {
    if (disposed) return;
    const wasDragging = dragging;
    cleanup();
    if (wasDragging) {
      armTrailingClickSuppression();
      onCancel?.();
    }
  };

  const onPointerMove = (moveEvent: PointerEvent) => {
    if (disposed) return;
    if (
      moveEvent.isTrusted &&
      moveEvent.pointerType === "mouse" &&
      (moveEvent.buttons & 1) === 0
    ) {
      abort();
      return;
    }
    const distance = Math.hypot(
      moveEvent.clientX - startX,
      moveEvent.clientY - startY,
    );
    if (!dragging && distance >= thresholdPx) {
      dragging = true;
      if (typeof document !== "undefined") {
        prevUserSelect = document.body.style.userSelect;
        document.body.style.userSelect = "none";
      }
      onStart?.();
    }
    if (!dragging) return;
    onMove(moveEvent);
  };

  const onPointerUp = (upEvent: PointerEvent) => {
    if (disposed || upEvent.button !== 0) return;
    const wasDragging = dragging;
    cleanup();
    if (wasDragging) {
      armTrailingClickSuppression();
      onEnd(upEvent);
    }
  };

  const onAbort = () => {
    abort();
  };

  const onKeyDown = (keyEvent: KeyboardEvent) => {
    if (!disposed && dragging && keyEvent.key === "Escape") {
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      abort();
    }
  };

  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onAbort, true);
  window.addEventListener("blur", onAbort);
  window.addEventListener("keydown", onKeyDown, true);

  return {
    cancel: () => {
      if (disposed) return;
      const wasDragging = dragging;
      cleanup();
      if (wasDragging) {
        onCancel?.();
      }
    },
  };
}
