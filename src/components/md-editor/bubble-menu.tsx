import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isNodeSelection } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { hasPrimaryModifier } from "@/lib/platform";
import {
  LinkBubbleEditor,
  TableBubbleControls,
  TextFormattingBubbleControls,
} from "./bubble-format-controls";
import {
  BUBBLE_MENU_UPDATE_DELAY_MS,
  formatBubbleSelectionKey,
  MARK_ACTIONS,
  shouldShowEditorBubbleMenu,
} from "./bubble-menu-actions";
import {
  ImageBubbleControls,
  MathInlineBubbleControls,
} from "./bubble-node-controls";
import { INKSTONE_SELECT_ALL_META } from "./code-block-keymap";
import { getMountedEditorDom } from "./focus-mode";
import { getActiveTableColumnAlign } from "./markdown-table";

const BUBBLE_MENU_PLUGIN_KEY = new PluginKey("inkstoneBubbleMenu");

export function MdEditorBubbleMenu({
  editor,
  enableTextBubble = false,
  scrollTarget,
  onPreviewImage,
  canRevealImage,
  onRevealImage,
}: {
  editor: Editor;
  enableTextBubble?: boolean;
  scrollTarget?: HTMLElement | null;
  onPreviewImage?: (canonicalSrc: string, alt: string) => void;
  canRevealImage?: (canonicalSrc: string) => boolean;
  onRevealImage?: (canonicalSrc: string) => void;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState("");
  const linkOpenRef = useRef(false);
  const enableTextBubbleRef = useRef(enableTextBubble);
  const pointerSelectingRef = useRef(false);
  const selectAllPendingRef = useRef(false);
  const suppressedSelectionKeyRef = useRef<string | null>(null);
  const pointerReleaseTimerRef = useRef<number | null>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const blurRafRef = useRef<number | null>(null);

  const floatingOptions = useMemo(
    () => ({
      strategy: "fixed" as const,
      placement: "top" as const,
      offset: 8,
      flip: { padding: 12 },
      shift: { padding: 12 },
      hide: {
        strategy: "referenceHidden" as const,
        ...(scrollTarget ? { boundary: scrollTarget } : {}),
      },
      ...(scrollTarget ? { scrollTarget } : {}),
    }),
    [scrollTarget],
  );

  const evaluateVisibilityNow = useCallback(
    (targetState = editor.state) => {
      if (editor.isDestroyed) return false;
      const dom = getMountedEditorDom(editor);
      const activeEl = dom?.ownerDocument.activeElement ?? null;
      const menuEl = menuRef.current;
      const hasFocusWithin = Boolean(
        linkOpenRef.current ||
        editor.isFocused ||
        (activeEl &&
          (activeEl === dom || (menuEl && menuEl.contains(activeEl)))),
      );
      return shouldShowEditorBubbleMenu({
        state: targetState,
        isEditable: editor.isEditable,
        isCodeBlockActive: editor.isActive("codeBlock"),
        isTableActive: editor.isActive("table"),
        hasFocusWithin,
        linkOpen: linkOpenRef.current,
        enableTextBubble: enableTextBubbleRef.current,
        pointerSelecting: pointerSelectingRef.current,
        suppressedSelectionKey: suppressedSelectionKeyRef.current,
      });
    },
    [editor],
  );

  const syncMenuVisibility = useCallback(() => {
    if (editor.isDestroyed) return;
    const nextVisible = evaluateVisibilityNow();
    editor.view.dispatch(
      editor.state.tr
        .setMeta(BUBBLE_MENU_PLUGIN_KEY, nextVisible ? "show" : "hide")
        .setMeta("addToHistory", false),
    );
  }, [editor, evaluateVisibilityNow]);

  useEffect(() => {
    enableTextBubbleRef.current = enableTextBubble;
    syncMenuVisibility();
  }, [enableTextBubble, syncMenuVisibility]);

  useEffect(() => {
    linkOpenRef.current = linkOpen;
    const raf = requestAnimationFrame(() => {
      if (linkOpen) {
        linkInputRef.current?.focus();
        linkInputRef.current?.select();
      }
      if (!editor.isDestroyed) {
        editor.view.dispatch(
          editor.state.tr
            .setMeta(BUBBLE_MENU_PLUGIN_KEY, "updatePosition")
            .setMeta("addToHistory", false),
        );
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [editor, linkOpen]);

  const scheduleHideIfFocusOutside = useCallback(() => {
    if (blurRafRef.current !== null) {
      cancelAnimationFrame(blurRafRef.current);
    }
    blurRafRef.current = requestAnimationFrame(() => {
      blurRafRef.current = null;
      const dom = getMountedEditorDom(editor);
      if (!dom) return;
      const activeEl = dom.ownerDocument.activeElement;
      const inMenu = Boolean(activeEl && menuRef.current?.contains(activeEl));
      const inEditor = activeEl === dom;
      if (!inMenu && linkOpenRef.current) {
        linkOpenRef.current = false;
        setLinkOpen(false);
      }
      if (!inMenu && !inEditor) {
        editor.view.dispatch(
          editor.state.tr
            .setMeta(BUBBLE_MENU_PLUGIN_KEY, "hide")
            .setMeta("addToHistory", false),
        );
      }
    });
  }, [editor]);

  useEffect(() => {
    editor.on("blur", scheduleHideIfFocusOutside);
    return () => {
      editor.off("blur", scheduleHideIfFocusOutside);
      if (blurRafRef.current !== null) {
        cancelAnimationFrame(blurRafRef.current);
        blurRafRef.current = null;
      }
    };
  }, [editor, scheduleHideIfFocusOutside]);

  // Track pointer drag selection so the toolbar stays hidden until pointer release,
  // and clear stale Escape / Select-All suppression when the selection range moves.
  useEffect(() => {
    const dom = editor.view.dom;
    const clearReleaseTimer = () => {
      if (pointerReleaseTimerRef.current !== null) {
        window.clearTimeout(pointerReleaseTimerRef.current);
        pointerReleaseTimerRef.current = null;
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      clearReleaseTimer();
      pointerSelectingRef.current = true;
      suppressedSelectionKeyRef.current = null;
    };

    const finishPointerSelection = () => {
      if (!pointerSelectingRef.current) return;
      pointerSelectingRef.current = false;
      clearReleaseTimer();
      if (editor.isDestroyed) return;
      if (editor.state.selection.empty) {
        syncMenuVisibility();
        return;
      }
      pointerReleaseTimerRef.current = window.setTimeout(() => {
        pointerReleaseTimerRef.current = null;
        syncMenuVisibility();
      }, BUBBLE_MENU_UPDATE_DELAY_MS);
    };

    const handleSelectionUpdate = () => {
      const currentKey = formatBubbleSelectionKey(editor.state.selection);
      if (selectAllPendingRef.current) {
        selectAllPendingRef.current = false;
        if (!editor.state.selection.empty) {
          suppressedSelectionKeyRef.current = currentKey;
        }
        return;
      }
      if (
        suppressedSelectionKeyRef.current !== null &&
        suppressedSelectionKeyRef.current !== currentKey
      ) {
        suppressedSelectionKeyRef.current = null;
      }
    };

    const handleTransaction = ({
      transaction,
    }: {
      transaction: { getMeta: (key: string) => unknown };
    }) => {
      if (!transaction.getMeta(INKSTONE_SELECT_ALL_META)) return;
      selectAllPendingRef.current = false;
      if (!editor.state.selection.empty) {
        suppressedSelectionKeyRef.current = formatBubbleSelectionKey(
          editor.state.selection,
        );
        queueMicrotask(() => {
          syncMenuVisibility();
        });
      }
    };

    dom.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", finishPointerSelection);
    window.addEventListener("pointercancel", finishPointerSelection);
    window.addEventListener("mouseup", finishPointerSelection);
    window.addEventListener("dragend", finishPointerSelection);
    window.addEventListener("blur", finishPointerSelection);
    editor.on("transaction", handleTransaction);
    editor.on("selectionUpdate", handleSelectionUpdate);

    return () => {
      clearReleaseTimer();
      pointerSelectingRef.current = false;
      dom.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", finishPointerSelection);
      window.removeEventListener("pointercancel", finishPointerSelection);
      window.removeEventListener("mouseup", finishPointerSelection);
      window.removeEventListener("dragend", finishPointerSelection);
      window.removeEventListener("blur", finishPointerSelection);
      editor.off("transaction", handleTransaction);
      editor.off("selectionUpdate", handleSelectionUpdate);
    };
  }, [editor, syncMenuVisibility]);

  // Reset link editor if selection moves outside when opened on an empty non-link cursor.
  useEffect(() => {
    if (!linkOpen) return;
    const handleSelectionUpdate = () => {
      if (editor.state.selection.empty && !editor.isActive("link")) {
        setLinkOpen(false);
      }
    };
    editor.on("selectionUpdate", handleSelectionUpdate);
    return () => {
      editor.off("selectionUpdate", handleSelectionUpdate);
    };
  }, [editor, linkOpen]);

  const openLinkInput = useCallback(() => {
    if (!editor.isEditable || editor.isActive("codeBlock")) return;
    if (editor.state.selection.empty && editor.isActive("link")) {
      editor.chain().focus().extendMarkRange("link").run();
    }
    setUrl(editor.getAttributes("link").href ?? "");
    linkOpenRef.current = true;
    setLinkOpen(true);
    editor.view.dispatch(
      editor.state.tr
        .setMeta(BUBBLE_MENU_PLUGIN_KEY, "show")
        .setMeta("addToHistory", false),
    );
  }, [editor]);

  // Handle `Mod+Shift+K` (open link editor), `Mod+A` (suppress toolbar on Select All),
  // and `Escape` (dismiss visible toolbar while preserving text selection).
  useEffect(() => {
    const dom = editor.view.dom;
    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.isComposing || !editor.isEditable) return;
      if (
        hasPrimaryModifier(event) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "a"
      ) {
        selectAllPendingRef.current = true;
        queueMicrotask(() => {
          if (!selectAllPendingRef.current) return;
          selectAllPendingRef.current = false;
          if (!editor.isDestroyed && !editor.state.selection.empty) {
            suppressedSelectionKeyRef.current = formatBubbleSelectionKey(
              editor.state.selection,
            );
            syncMenuVisibility();
          }
        });
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || !editor.isEditable) {
        return;
      }
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !linkOpenRef.current
      ) {
        const menuEl = menuRef.current;
        const menuVisible = Boolean(
          menuEl?.isConnected && menuEl.style.visibility === "visible",
        );
        if (menuVisible) {
          event.preventDefault();
          suppressedSelectionKeyRef.current = formatBubbleSelectionKey(
            editor.state.selection,
          );
          if (pointerReleaseTimerRef.current !== null) {
            window.clearTimeout(pointerReleaseTimerRef.current);
            pointerReleaseTimerRef.current = null;
          }
          editor.view.dispatch(
            editor.state.tr
              .setMeta(BUBBLE_MENU_PLUGIN_KEY, "hide")
              .setMeta("addToHistory", false),
          );
          return;
        }
      }
      if (editor.isActive("codeBlock")) {
        return;
      }
      if (
        hasPrimaryModifier(event) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        if (!editor.state.selection.empty || editor.isActive("link")) {
          event.preventDefault();
          event.stopPropagation();
          openLinkInput();
        }
      }
    };

    const onCustomOpen = () => {
      if (!editor.state.selection.empty || editor.isActive("link")) {
        openLinkInput();
      }
    };

    dom.addEventListener("keydown", onKeyDownCapture, true);
    dom.addEventListener("keydown", onKeyDown);
    window.addEventListener("inkstone:open-link-editor", onCustomOpen);
    return () => {
      dom.removeEventListener("keydown", onKeyDownCapture, true);
      dom.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("inkstone:open-link-editor", onCustomOpen);
    };
  }, [editor, openLinkInput, syncMenuVisibility]);

  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      const sel = editor.state.selection;
      const imageNode =
        isNodeSelection(sel) && sel.node.type.name === "image"
          ? sel.node
          : null;
      const mathInlineNode =
        isNodeSelection(sel) && sel.node.type.name === "mathInline"
          ? sel.node
          : null;
      const imageDom = imageNode
        ? (editor.view.nodeDOM(sel.from) as HTMLElement | null)
        : null;
      return {
        marks: MARK_ACTIONS.map((action) => action.isActive(editor)),
        link: editor.isActive("link"),
        table: editor.isActive("table"),
        tableAlign: editor.isActive("table")
          ? getActiveTableColumnAlign(editor.state)
          : null,
        selectionEmpty: sel.empty,
        cellSelection: sel instanceof CellSelection,
        imageSelected: imageNode !== null,
        imagePos: imageNode ? sel.from : -1,
        imageSrc: imageNode ? String(imageNode.attrs.src ?? "") : "",
        imageAlt: imageNode ? String(imageNode.attrs.alt ?? "") : "",
        imageBroken: imageDom?.dataset.status === "broken",
        mathInlineSelected: mathInlineNode !== null,
        mathInlinePos: mathInlineNode ? sel.from : -1,
        mathInlineLatex: mathInlineNode
          ? String(mathInlineNode.attrs.latex ?? "")
          : "",
      };
    },
  });

  const closeLinkInput = () => {
    linkOpenRef.current = false;
    setLinkOpen(false);
    editor.chain().focus().run();
  };

  const applyLink = () => {
    const href = url.trim();
    const prevTitle = editor.getAttributes("link").title as
      string | null | undefined;
    const chain = editor.chain().focus().extendMarkRange("link");
    if (href) {
      chain.setLink(prevTitle ? { href, title: prevTitle } : { href }).run();
    } else {
      chain.unsetLink().run();
    }
    linkOpenRef.current = false;
    setLinkOpen(false);
  };

  const removeLink = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    linkOpenRef.current = false;
    setLinkOpen(false);
  };

  return (
    <BubbleMenu
      ref={menuRef}
      pluginKey={BUBBLE_MENU_PLUGIN_KEY}
      editor={editor}
      appendTo={() => document.body}
      updateDelay={BUBBLE_MENU_UPDATE_DELAY_MS}
      resizeDelay={0}
      options={floatingOptions}
      onBlur={scheduleHideIfFocusOutside}
      shouldShow={({ editor, element, state }) => {
        const dom = getMountedEditorDom(editor);
        const activeEl = dom?.ownerDocument.activeElement ?? null;
        const hasFocusWithin = Boolean(
          linkOpenRef.current ||
          editor.isFocused ||
          (activeEl && (activeEl === dom || element.contains(activeEl))),
        );
        return shouldShowEditorBubbleMenu({
          state,
          isEditable: editor.isEditable,
          isCodeBlockActive: editor.isActive("codeBlock"),
          isTableActive: editor.isActive("table"),
          hasFocusWithin,
          linkOpen: linkOpenRef.current,
          enableTextBubble: enableTextBubbleRef.current,
          pointerSelecting: pointerSelectingRef.current,
          suppressedSelectionKey: suppressedSelectionKeyRef.current,
        });
      }}
      className="print-hide z-50 flex items-center gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
    >
      {state.mathInlineSelected && !linkOpen ? (
        <MathInlineBubbleControls
          key={`math-inline:${state.mathInlinePos}`}
          editor={editor}
          initialLatex={state.mathInlineLatex}
        />
      ) : state.imageSelected && !linkOpen ? (
        <ImageBubbleControls
          key={`${state.imagePos}:${state.imageSrc}:${state.imageAlt}`}
          editor={editor}
          imageSrc={state.imageSrc}
          imageAlt={state.imageAlt}
          imageBroken={state.imageBroken}
          onPreviewImage={onPreviewImage}
          canRevealImage={canRevealImage}
          onRevealImage={onRevealImage}
        />
      ) : state.table &&
        (state.selectionEmpty || state.cellSelection) &&
        !linkOpen ? (
        <TableBubbleControls editor={editor} tableAlign={state.tableAlign} />
      ) : linkOpen ? (
        <LinkBubbleEditor
          inputRef={linkInputRef}
          url={url}
          onUrlChange={setUrl}
          onApply={applyLink}
          onRemove={removeLink}
          onCancel={closeLinkInput}
        />
      ) : (
        <TextFormattingBubbleControls
          editor={editor}
          activeMarks={state.marks}
          linkActive={state.link}
          inTable={state.table}
          tableAlign={state.tableAlign}
          onOpenLink={openLinkInput}
        />
      )}
    </BubbleMenu>
  );
}
