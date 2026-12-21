import { useEffect, type RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { isPrimaryModifierEvent } from "@/lib/platform";

export function useTypewriterScroll({
  editor,
  editable,
  focusMode,
  scrollContainer,
  scrollContainerRef,
  suppressingUpdateRef,
}: {
  editor: Editor | null;
  editable: boolean;
  focusMode: boolean;
  scrollContainer: HTMLDivElement | null;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  suppressingUpdateRef: RefObject<boolean>;
}): void {
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const active = editable && focusMode;
    editor.commands.setFocusMode(active);
    editor.view.dom.classList.toggle("focus-typewriter", active);
  }, [editor, editable, focusMode]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || !editable || !focusMode) return;
    const container = scrollContainer;
    const dom = editor.view.dom;
    const pointerTarget = container ?? dom;
    let rafId: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let targetScrollTop = 0;
    let lastStepAt = 0;
    let pointerDown = false;
    let keyboardIntentUntil = 0;

    const stopGlide = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const scheduleNextStep = () => {
      if (rafId !== null || fallbackTimer !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        stepGlide();
      });
      // Fallback if the OS suspends rAF while the window is occluded (e.g. background E2E runs).
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        stepGlide();
      }, 24);
    };

    const stepGlide = (initialKick = false) => {
      const el = scrollContainerRef.current;
      if (!el || !el.isConnected || pointerDown) {
        stopGlide();
        return;
      }
      const now = performance.now();
      const dt = initialKick ? 16 : Math.max(8, now - lastStepAt);
      lastStepAt = now;
      const diff = targetScrollTop - el.scrollTop;
      if (Math.abs(diff) <= 0.75) {
        el.scrollTop = targetScrollTop;
        stopGlide();
        return;
      }
      const alpha = Math.min(1, 1 - Math.exp(-dt / 45));
      el.scrollTop += diff * alpha;
      if (Math.abs(targetScrollTop - el.scrollTop) <= 0.75) {
        el.scrollTop = targetScrollTop;
        stopGlide();
        return;
      }
      scheduleNextStep();
    };

    const onPointerDown = (event: MouseEvent | PointerEvent) => {
      if (event.button === 0) {
        pointerDown = true;
      }
      keyboardIntentUntil = 0;
      stopGlide();
    };

    const onPointerMove = (event: MouseEvent | PointerEvent) => {
      if (pointerDown && event.buttons === 0) {
        pointerDown = false;
      }
    };

    const onPointerRelease = () => {
      pointerDown = false;
    };

    const onManualScroll = () => {
      keyboardIntentUntil = 0;
      stopGlide();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (pointerDown) return;
      if (
        event.key === "Shift" ||
        event.key === "Meta" ||
        event.key === "Control" ||
        event.key === "Alt"
      ) {
        return;
      }
      if (
        isPrimaryModifierEvent(event) &&
        (event.key.toLowerCase() === "a" || event.key.toLowerCase() === "c")
      ) {
        return;
      }
      keyboardIntentUntil = performance.now() + 250;
    };

    const onTextInput = () => {
      if (!pointerDown) {
        keyboardIntentUntil = performance.now() + 250;
      }
    };

    const onTransaction = ({
      transaction,
    }: {
      transaction: {
        docChanged: boolean;
        selectionSet: boolean;
        scrolledIntoView: boolean;
        getMeta: (key: string) => unknown;
      };
    }) => {
      if (
        editor.isDestroyed ||
        suppressingUpdateRef.current ||
        pointerDown ||
        Boolean(transaction.getMeta("pointer")) ||
        Boolean(transaction.getMeta("externalReload"))
      ) {
        return;
      }
      const isKeyboardMove =
        transaction.selectionSet &&
        (transaction.scrolledIntoView ||
          performance.now() <= keyboardIntentUntil);
      if (!transaction.docChanged && !isKeyboardMove) {
        return;
      }
      if (
        !(editor.isFocused || dom.contains(dom.ownerDocument.activeElement)) ||
        !editor.state.selection.empty
      ) {
        return;
      }
      const el = scrollContainerRef.current;
      if (!el) return;
      const cursorRect = editor.view.coordsAtPos(editor.state.selection.head);
      const containerRect = el.getBoundingClientRect();
      const anchorY = containerRect.top + containerRect.height * 0.4;
      const rawDelta = cursorRect.top - anchorY;
      const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
      const desired = Math.max(
        0,
        Math.min(maxScrollTop, el.scrollTop + rawDelta),
      );
      if (Math.abs(desired - el.scrollTop) < 2) {
        stopGlide();
        return;
      }
      const wasIdle = rafId === null && fallbackTimer === null;
      targetScrollTop = desired;
      if (wasIdle) {
        stepGlide(true);
      } else {
        scheduleNextStep();
      }
    };

    pointerTarget.addEventListener("pointerdown", onPointerDown, {
      capture: true,
    });
    pointerTarget.addEventListener("mousedown", onPointerDown, {
      capture: true,
    });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerRelease, { capture: true });
    window.addEventListener("pointercancel", onPointerRelease, {
      capture: true,
    });
    window.addEventListener("mouseup", onPointerRelease, { capture: true });
    window.addEventListener("blur", onPointerRelease);
    window.addEventListener("contextmenu", onPointerRelease, {
      capture: true,
    });
    dom.addEventListener("keydown", onKeyDown, { capture: true });
    dom.addEventListener("beforeinput", onTextInput);
    dom.addEventListener("compositionend", onTextInput);
    container?.addEventListener("wheel", onManualScroll, { passive: true });
    container?.addEventListener("touchmove", onManualScroll, {
      passive: true,
    });
    editor.on("transaction", onTransaction);

    return () => {
      stopGlide();
      pointerTarget.removeEventListener("pointerdown", onPointerDown, {
        capture: true,
      });
      pointerTarget.removeEventListener("mousedown", onPointerDown, {
        capture: true,
      });
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerRelease, {
        capture: true,
      });
      window.removeEventListener("pointercancel", onPointerRelease, {
        capture: true,
      });
      window.removeEventListener("mouseup", onPointerRelease, {
        capture: true,
      });
      window.removeEventListener("blur", onPointerRelease);
      window.removeEventListener("contextmenu", onPointerRelease, {
        capture: true,
      });
      dom.removeEventListener("keydown", onKeyDown, { capture: true });
      dom.removeEventListener("beforeinput", onTextInput);
      dom.removeEventListener("compositionend", onTextInput);
      container?.removeEventListener("wheel", onManualScroll);
      container?.removeEventListener("touchmove", onManualScroll);
      editor.off("transaction", onTransaction);
    };
  }, [
    editor,
    editable,
    focusMode,
    scrollContainer,
    scrollContainerRef,
    suppressingUpdateRef,
  ]);
}
