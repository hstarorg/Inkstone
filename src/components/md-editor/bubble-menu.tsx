import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTextSelection } from "@tiptap/core";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  ListTodo,
  RemoveFormatting,
  Strikethrough,
  TextQuote,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { IS_MAC } from "@/lib/platform";
import { cn } from "@/lib/utils";
import {
  getActiveTableColumnAlign,
  setTableColumnAlignCommand,
  type TableColumnAlign,
} from "./markdown-table";

type BubbleActionKey =
  | "h1"
  | "h2"
  | "h3"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "blockquote"
  | "bold"
  | "italic"
  | "strike"
  | "code";

type TableActionKey = "addRow" | "delRow" | "addCol" | "delCol";

function formatBubbleShortcut(
  key: string,
  opts?: { shift?: boolean; alt?: boolean },
): string {
  if (IS_MAC) {
    return `${opts?.alt ? "⌥" : ""}${opts?.shift ? "⇧" : ""}⌘${key}`;
  }
  return `Ctrl+${opts?.alt ? "Alt+" : ""}${opts?.shift ? "Shift+" : ""}${key}`;
}

interface EditorAction {
  key: BubbleActionKey;
  icon: LucideIcon;
  shortcut?: string;
  isActive: (editor: Editor) => boolean;
  toggle: (editor: Editor) => void;
}

const BLOCK_ACTIONS: EditorAction[] = [
  {
    key: "h1",
    icon: Heading1,
    shortcut: formatBubbleShortcut("1", { alt: true }),
    isActive: (editor) => editor.isActive("heading", { level: 1 }),
    toggle: (editor) =>
      editor.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    key: "h2",
    icon: Heading2,
    shortcut: formatBubbleShortcut("2", { alt: true }),
    isActive: (editor) => editor.isActive("heading", { level: 2 }),
    toggle: (editor) =>
      editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    key: "h3",
    icon: Heading3,
    shortcut: formatBubbleShortcut("3", { alt: true }),
    isActive: (editor) => editor.isActive("heading", { level: 3 }),
    toggle: (editor) =>
      editor.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    key: "bulletList",
    icon: List,
    shortcut: formatBubbleShortcut("8", { shift: true }),
    isActive: (editor) => editor.isActive("bulletList"),
    toggle: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    key: "orderedList",
    icon: ListOrdered,
    shortcut: formatBubbleShortcut("7", { shift: true }),
    isActive: (editor) => editor.isActive("orderedList"),
    toggle: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    key: "taskList",
    icon: ListTodo,
    shortcut: formatBubbleShortcut("9", { shift: true }),
    isActive: (editor) => editor.isActive("taskList"),
    toggle: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
  {
    key: "blockquote",
    icon: TextQuote,
    shortcut: formatBubbleShortcut("B", { shift: true }),
    isActive: (editor) => editor.isActive("blockquote"),
    toggle: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
];

const MARK_ACTIONS: EditorAction[] = [
  {
    key: "bold",
    icon: Bold,
    shortcut: formatBubbleShortcut("B"),
    isActive: (editor) => editor.isActive("bold"),
    toggle: (editor) => editor.chain().focus().toggleBold().run(),
  },
  {
    key: "italic",
    icon: Italic,
    shortcut: formatBubbleShortcut("I"),
    isActive: (editor) => editor.isActive("italic"),
    toggle: (editor) => editor.chain().focus().toggleItalic().run(),
  },
  {
    key: "strike",
    icon: Strikethrough,
    shortcut: formatBubbleShortcut("X", { shift: true }),
    isActive: (editor) => editor.isActive("strike"),
    toggle: (editor) => editor.chain().focus().toggleStrike().run(),
  },
  {
    key: "code",
    icon: Code,
    shortcut: formatBubbleShortcut("E"),
    isActive: (editor) => editor.isActive("code"),
    toggle: (editor) => editor.chain().focus().toggleCode().run(),
  },
];

function ActionButton({
  action,
  label,
  active,
  editor,
}: {
  action: EditorAction;
  label: string;
  active: boolean;
  editor: Editor;
}) {
  const title = action.shortcut ? `${label} (${action.shortcut})` : label;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={title}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => action.toggle(editor)}
      className={cn(
        "rounded-md p-1.5 hover:bg-accent hover:text-accent-foreground",
        active && "bg-accent text-accent-foreground",
      )}
    >
      <action.icon className="size-4" />
    </button>
  );
}

const TABLE_ALIGN_ACTIONS: {
  align: Exclude<TableColumnAlign, null>;
  key: "alignLeft" | "alignCenter" | "alignRight";
  icon: LucideIcon;
}[] = [
  { align: "left", key: "alignLeft", icon: AlignLeft },
  { align: "center", key: "alignCenter", icon: AlignCenter },
  { align: "right", key: "alignRight", icon: AlignRight },
];

const TABLE_ACTIONS: {
  key: TableActionKey;
  run: (e: Editor) => void;
}[] = [
  {
    key: "addRow",
    run: (e) => e.chain().focus().addRowAfter().run(),
  },
  {
    key: "delRow",
    run: (e) => e.chain().focus().deleteRow().run(),
  },
  {
    key: "addCol",
    run: (e) => e.chain().focus().addColumnAfter().run(),
  },
  {
    key: "delCol",
    run: (e) => e.chain().focus().deleteColumn().run(),
  },
];

const EDIT_LINK_SHORTCUT = formatBubbleShortcut("K", { shift: true });

export function MdEditorBubbleMenu({
  editor,
  scrollTarget,
}: {
  editor: Editor;
  scrollTarget?: HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState("");
  const linkOpenRef = useRef(false);
  const linkInputRef = useRef<HTMLInputElement>(null);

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
    if (linkOpen) {
      requestAnimationFrame(() => {
        linkInputRef.current?.focus();
        linkInputRef.current?.select();
      });
    }
  }, [linkOpen]);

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
    // Dispatch a meta-only transaction so TipTap's BubbleMenu re-evaluates `shouldShow` immediately.
    editor.view.dispatch(
      editor.state.tr
        .setMeta("inkstone:open-link-editor", true)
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
    selector: ({ editor }) => ({
      blocks: BLOCK_ACTIONS.map((action) => action.isActive(editor)),
      marks: MARK_ACTIONS.map((action) => action.isActive(editor)),
      link: editor.isActive("link"),
      table: editor.isActive("table"),
      tableAlign: editor.isActive("table")
        ? getActiveTableColumnAlign(editor.state)
        : null,
      selectionEmpty: editor.state.selection.empty,
    }),
  });

  const closeLinkInput = () => {
    linkOpenRef.current = false;
    setLinkOpen(false);
    editor.chain().focus().run();
  };

  const applyLink = () => {
    const href = url.trim();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (href) {
      chain.setLink({ href }).run();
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

  const tableControls = (
    <>
      {TABLE_ALIGN_ACTIONS.map((item) => {
        const label = t(`editor.bubbleMenu.${item.key}`);
        const active = state.tableAlign === item.align;
        const Icon = item.icon;
        return (
          <button
            key={item.key}
            type="button"
            aria-label={label}
            aria-pressed={active}
            title={label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setTableColumnAlignCommand(editor.state, item.align, (tr) =>
                editor.view.dispatch(tr),
              );
              editor.commands.focus();
            }}
            className={cn(
              "rounded-md p-1.5 hover:bg-accent hover:text-accent-foreground",
              active && "bg-accent text-accent-foreground",
            )}
          >
            <Icon className="size-3.5" />
          </button>
        );
      })}
      <div className="mx-0.5 h-5 w-px bg-border" />
      {TABLE_ACTIONS.map((action) => {
        const label = t(`editor.bubbleMenu.${action.key}`);
        return (
          <button
            key={action.key}
            type="button"
            aria-label={label}
            title={label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => action.run(editor)}
            className="rounded-md px-1.5 py-1 text-xs hover:bg-accent hover:text-accent-foreground"
          >
            {label}
          </button>
        );
      })}
      <button
        type="button"
        aria-label={t("editor.bubbleMenu.deleteTable")}
        title={t("editor.bubbleMenu.deleteTable")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().deleteTable().run()}
        className="rounded-md p-1.5 hover:bg-accent hover:text-accent-foreground"
      >
        <Trash2 className="size-4" />
      </button>
    </>
  );

  const editLinkLabel = t("editor.bubbleMenu.editLink");
  const clearFormattingLabel = t("editor.bubbleMenu.clearFormatting");

  return (
    <BubbleMenu
      editor={editor}
      appendTo={() => document.body}
      resizeDelay={0}
      options={floatingOptions}
      shouldShow={({ editor, state, from, to }) => {
        if (!editor.isEditable || editor.isActive("codeBlock")) {
          return false;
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
      {state.table && state.selectionEmpty && !linkOpen ? (
        tableControls
      ) : linkOpen ? (
        <div
          className="flex items-center gap-0.5"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              linkOpenRef.current = false;
              setLinkOpen(false);
            }
          }}
        >
          <input
            ref={linkInputRef}
            autoFocus
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyLink();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                closeLinkInput();
              }
            }}
            placeholder="https://"
            className="h-7 w-56 bg-transparent px-2 text-sm focus:outline-none"
          />
          <button
            type="button"
            aria-label={t("editor.bubbleMenu.applyLink")}
            title={t("editor.bubbleMenu.applyLink")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={applyLink}
            className="rounded-md p-1.5 hover:bg-accent hover:text-accent-foreground"
          >
            <Check className="size-4" />
          </button>
          <button
            type="button"
            aria-label={t("editor.bubbleMenu.removeLink")}
            title={t("editor.bubbleMenu.removeLink")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={removeLink}
            className="rounded-md p-1.5 hover:bg-accent hover:text-accent-foreground"
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      ) : (
        <>
          {BLOCK_ACTIONS.map((action, index) => (
            <ActionButton
              key={action.key}
              action={action}
              label={t(`editor.bubbleMenu.${action.key}`)}
              active={state.blocks[index]}
              editor={editor}
            />
          ))}
          <div className="mx-0.5 h-5 w-px bg-border" />
          {MARK_ACTIONS.map((action, index) => (
            <ActionButton
              key={action.key}
              action={action}
              label={t(`editor.bubbleMenu.${action.key}`)}
              active={state.marks[index]}
              editor={editor}
            />
          ))}
          <div className="mx-0.5 h-5 w-px bg-border" />
          <button
            type="button"
            aria-label={editLinkLabel}
            aria-pressed={state.link}
            title={`${editLinkLabel} (${EDIT_LINK_SHORTCUT})`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={openLinkInput}
            className={cn(
              "rounded-md p-1.5 hover:bg-accent hover:text-accent-foreground",
              state.link && "bg-accent text-accent-foreground",
            )}
          >
            <LinkIcon className="size-4" />
          </button>
          <button
            type="button"
            aria-label={clearFormattingLabel}
            title={clearFormattingLabel}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor.chain().focus().unsetAllMarks().run()}
            className="rounded-md p-1.5 hover:bg-accent hover:text-accent-foreground"
          >
            <RemoveFormatting className="size-4" />
          </button>
          {state.table && (
            <>
              <div className="mx-0.5 h-5 w-px bg-border" />
              {tableControls}
            </>
          )}
        </>
      )}
    </BubbleMenu>
  );
}
