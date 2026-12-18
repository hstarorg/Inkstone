import { useCallback, useRef } from "react";

export interface BackdropPointerLike {
  button: number;
  target: EventTarget | null;
  currentTarget: EventTarget | null;
}

export interface BackdropClickLike {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
}

export interface BackdropPressTracker {
  onPointerDown: (event: BackdropPointerLike) => void;
  onClick: (event: BackdropClickLike) => void;
}

export function createBackdropPressTracker(
  onDismiss: () => void,
  canDismiss: () => boolean = () => true,
): BackdropPressTracker {
  let armedOnBackdrop = false;

  return {
    onPointerDown: (event) => {
      armedOnBackdrop =
        event.button === 0 && event.target === event.currentTarget;
    },
    onClick: (event) => {
      const shouldDismiss =
        armedOnBackdrop && event.target === event.currentTarget && canDismiss();
      armedOnBackdrop = false;
      if (shouldDismiss) {
        onDismiss();
      }
    },
  };
}

// Require both pointerdown and click to originate on the backdrop itself so:
// 1. Opening a modal synchronously inside a trigger's `onPointerDown` never self-dismisses
//    on the trailing `mousedown` / `mouseup` / `click` of that same press.
// 2. Drag-selecting text from inside a dialog and releasing outside never closes the modal.
export function useBackdropDismiss(
  onDismiss: () => void,
  enabled = true,
): BackdropPressTracker {
  const armedRef = useRef(false);

  const onPointerDown = useCallback((event: BackdropPointerLike) => {
    armedRef.current =
      event.button === 0 && event.target === event.currentTarget;
  }, []);

  const onClick = useCallback(
    (event: BackdropClickLike) => {
      const shouldDismiss =
        armedRef.current && event.target === event.currentTarget && enabled;
      armedRef.current = false;
      if (shouldDismiss) {
        onDismiss();
      }
    },
    [enabled, onDismiss],
  );

  return { onPointerDown, onClick };
}
