import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";

const alignAttribute = {
  default: null as "left" | "center" | "right" | null,
  parseHTML: (element: HTMLElement) => {
    const raw = (
      element.getAttribute("data-align") ||
      element.style.textAlign ||
      element.getAttribute("align") ||
      ""
    )
      .trim()
      .toLowerCase();
    return raw === "left" || raw === "center" || raw === "right" ? raw : null;
  },
  renderHTML: (attributes: Record<string, unknown>) =>
    attributes.align
      ? {
          "data-align": attributes.align,
          style: `text-align: ${String(attributes.align)}`,
        }
      : {},
};

// Lock table cells to `inline*` so users cannot create multi-paragraph or
// nested-block cells that cannot be serialized to valid GFM tables.
export const MarkdownTableCell = TableCell.extend({
  content: "inline*",

  addAttributes() {
    return {
      ...this.parent?.(),
      align: alignAttribute,
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        if (!this.editor.isActive("tableCell")) return false;
        return this.editor.commands.goToNextCell();
      },
    };
  },
});

export const MarkdownTableHeader = TableHeader.extend({
  content: "inline*",

  addAttributes() {
    return {
      ...this.parent?.(),
      align: alignAttribute,
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        if (!this.editor.isActive("tableHeader")) return false;
        return this.editor.commands.goToNextCell();
      },
    };
  },
});

export const MarkdownTable = Table.configure({
  resizable: false,
});

export const MarkdownTableRow = TableRow;
