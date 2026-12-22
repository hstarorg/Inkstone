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
