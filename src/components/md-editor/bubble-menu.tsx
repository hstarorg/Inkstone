import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isNodeSelection, isTextSelection } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { IS_MAC } from "@/lib/platform";
import {
  LinkBubbleEditor,
  TableBubbleControls,
  TextFormattingBubbleControls,
} from "./bubble-format-controls";
import { BLOCK_ACTIONS, MARK_ACTIONS } from "./bubble-menu-actions";
import {
  ImageBubbleControls,
  MathInlineBubbleControls,
} from "./bubble-node-controls";
import { getMountedEditorDom } from "./focus-mode";
import { getActiveTableColumnAlign } from "./markdown-table";

const BUBBLE_MENU_PLUGIN_KEY = new PluginKey("inkstoneBubbleMenu");

export function MdEditorBubbleMenu({
  editor,
  scrollTarget,
  onPreviewImage,
  canRevealImage,
  onRevealImage,
}: {
  editor: Editor;
  scrollTarget?: HTMLElement | null;
  onPreviewImage?: (canonicalSrc: string, alt: string) => void;
  canRevealImage?: (canonicalSrc: string) => boolean;
  onRevealImage?: (canonicalSrc: string) => void;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState("");
  const linkOpenRef = useRef(false);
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

  // Allow `Mod+Shift+K` inside the editor to open the link editor popup directly.
  useEffect(() => {
    const dom = editor.view.dom;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        !editor.isEditable ||
        editor.isActive("codeBlock")
      ) {
        return;
      }
      const mod = IS_MAC
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey;
      if (
        mod &&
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
    dom.addEventListener("keydown", onKeyDown);
    window.addEventListener("inkstone:open-link-editor", onCustomOpen);
    return () => {
      dom.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("inkstone:open-link-editor", onCustomOpen);
    };
  }, [editor, openLinkInput]);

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
        blocks: BLOCK_ACTIONS.map((action) => action.isActive(editor)),
        marks: MARK_ACTIONS.map((action) => action.isActive(editor)),
        link: editor.isActive("link"),
        table: editor.isActive("table"),
        tableAlign: editor.isActive("table")
          ? getActiveTableColumnAlign(editor.state)
          : null,
        selectionEmpty: sel.empty,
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
      updateDelay={60}
      resizeDelay={0}
      options={floatingOptions}
      onBlur={scheduleHideIfFocusOutside}
      shouldShow={({ editor, element, state, from, to }) => {
        if (!editor.isEditable || editor.isActive("codeBlock")) {
          return false;
        }
        const dom = getMountedEditorDom(editor);
        const activeEl = dom?.ownerDocument.activeElement ?? null;
        const hasFocusWithin = Boolean(
          linkOpenRef.current ||
          editor.isFocused ||
          (activeEl && (activeEl === dom || element.contains(activeEl))),
        );
        if (!hasFocusWithin) {
          return false;
        }
        if (
          isNodeSelection(state.selection) &&
          (state.selection.node.type.name === "image" ||
            state.selection.node.type.name === "mathInline")
        ) {
          return true;
        }
        if (linkOpenRef.current || editor.isActive("table")) {
          return true;
        }
        if (!isTextSelection(state.selection) || state.selection.empty) {
          return false;
        }
        return state.doc.textBetween(from, to).trim().length > 0;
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
      ) : state.table && state.selectionEmpty && !linkOpen ? (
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
          activeBlocks={state.blocks}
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
