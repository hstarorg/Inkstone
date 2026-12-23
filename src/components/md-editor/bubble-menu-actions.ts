import { isNodeSelection, isTextSelection } from "@tiptap/core";
import {
  AllSelection,
  type EditorState,
  type Selection,
} from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import type { Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Code,
  Italic,
  Strikethrough,
  type LucideIcon,
} from "lucide-react";
import { IS_MAC } from "@/lib/platform";
import type { TableColumnAlign } from "./markdown-table";

export type BubbleActionKey = "bold" | "italic" | "strike" | "code";

export type TableActionKey = "addRow" | "delRow" | "addCol" | "delCol";

export function formatBubbleShortcut(
  key: string,
  opts?: { shift?: boolean; alt?: boolean },
): string {
  if (IS_MAC) {
    return `${opts?.alt ? "⌥" : ""}${opts?.shift ? "⇧" : ""}⌘${key}`;
  }
  return `Ctrl+${opts?.alt ? "Alt+" : ""}${opts?.shift ? "Shift+" : ""}${key}`;
}

export const EDIT_LINK_SHORTCUT = formatBubbleShortcut("K", { shift: true });

export const BUBBLE_MENU_UPDATE_DELAY_MS = 180;

export function formatBubbleSelectionKey(selection: Selection): string {
  return `${selection.from}:${selection.to}`;
}

export function isEligibleInlineTextSelection(state: EditorState): boolean {
  const { selection, doc } = state;
  if (selection instanceof AllSelection) {
    return false;
  }
  if (!isTextSelection(selection) || selection.empty) {
    return false;
  }
  if (
    !selection.$from.parent.isTextblock ||
    !selection.$from.sameParent(selection.$to)
  ) {
    return false;
  }
  return doc.textBetween(selection.from, selection.to).trim().length > 0;
}

export interface BubbleMenuVisibilityContext {
  state: EditorState;
  isEditable: boolean;
  isCodeBlockActive: boolean;
  isTableActive: boolean;
  hasFocusWithin: boolean;
  linkOpen: boolean;
  enableTextBubble: boolean;
  pointerSelecting: boolean;
  suppressedSelectionKey: string | null;
}

export function shouldShowEditorBubbleMenu({
  state,
  isEditable,
  isCodeBlockActive,
  isTableActive,
  hasFocusWithin,
  linkOpen,
  enableTextBubble,
  pointerSelecting,
  suppressedSelectionKey,
}: BubbleMenuVisibilityContext): boolean {
  if (!isEditable || isCodeBlockActive || !hasFocusWithin) {
    return false;
  }
  const { selection } = state;
  if (selection instanceof AllSelection) {
    return false;
  }
  if (
    isNodeSelection(selection) &&
    (selection.node.type.name === "image" ||
      selection.node.type.name === "mathInline")
  ) {
    return true;
  }
  if (linkOpen) {
    return true;
  }
  if (pointerSelecting) {
    return false;
  }
  const selectionKey = formatBubbleSelectionKey(selection);
  if (
    suppressedSelectionKey !== null &&
    selectionKey === suppressedSelectionKey
  ) {
    return false;
  }
  if (
    isTableActive &&
    (selection.empty || selection instanceof CellSelection)
  ) {
    return true;
  }
  if (!enableTextBubble) {
    return false;
  }
  return isEligibleInlineTextSelection(state);
}

export interface EditorAction {
  key: BubbleActionKey;
  icon: LucideIcon;
  shortcut?: string;
  isActive: (editor: Editor) => boolean;
  toggle: (editor: Editor) => void;
}

export const MARK_ACTIONS: EditorAction[] = [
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

export const TABLE_ALIGN_ACTIONS: {
  align: Exclude<TableColumnAlign, null>;
  key: "alignLeft" | "alignCenter" | "alignRight";
  icon: LucideIcon;
}[] = [
  { align: "left", key: "alignLeft", icon: AlignLeft },
  { align: "center", key: "alignCenter", icon: AlignCenter },
  { align: "right", key: "alignRight", icon: AlignRight },
];

export const TABLE_ACTIONS: {
  key: TableActionKey;
  run: (editor: Editor) => void;
}[] = [
  {
    key: "addRow",
    run: (editor) => editor.chain().focus().addRowAfter().run(),
  },
  {
    key: "delRow",
    run: (editor) => editor.chain().focus().deleteRow().run(),
  },
  {
    key: "addCol",
    run: (editor) => editor.chain().focus().addColumnAfter().run(),
  },
  {
    key: "delCol",
    run: (editor) => editor.chain().focus().deleteColumn().run(),
  },
];
