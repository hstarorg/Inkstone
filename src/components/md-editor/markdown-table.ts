import type { EditorState, Transaction } from "@tiptap/pm/state";
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";

export type TableColumnAlign = "left" | "center" | "right" | null;

const alignAttribute = {
  default: null as TableColumnAlign,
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

interface ActiveTableColumnContext {
  tablePos: number;
  colIndices: number[];
  firstColAlign: TableColumnAlign;
}

function resolveActiveTableColumnContext(
  state: EditorState,
): ActiveTableColumnContext | null {
  const { $from } = state.selection;
  let tableDepth = -1;
  let cellDepth = -1;
  for (let d = $from.depth; d > 0; d -= 1) {
    const typeName = $from.node(d).type.name;
    if (
      cellDepth === -1 &&
      (typeName === "tableCell" || typeName === "tableHeader")
    ) {
      cellDepth = d;
    }
    if (typeName === "table") {
      tableDepth = d;
      break;
    }
  }
  if (tableDepth === -1) return null;

  const tableNode = $from.node(tableDepth);
  const tablePos = $from.before(tableDepth);

  const selectionLike = state.selection as unknown as {
    ranges?: readonly { $from: { pos: number } }[];
    $anchorCell?: { pos: number };
    $headCell?: { pos: number };
  };

  const targetCellPositions = new Set<number>();
  if (
    selectionLike.$anchorCell &&
    selectionLike.$headCell &&
    selectionLike.ranges
  ) {
    for (const r of selectionLike.ranges) {
      targetCellPositions.add(r.$from.pos - 1);
    }
  } else if (cellDepth !== -1) {
    targetCellPositions.add($from.before(cellDepth));
  }

  const colIndexSet = new Set<number>();
  let posCursor = tablePos + 1;
  for (let rowIdx = 0; rowIdx < tableNode.childCount; rowIdx += 1) {
    const row = tableNode.child(rowIdx);
    let cellPos = posCursor + 1;
    for (let colIdx = 0; colIdx < row.childCount; colIdx += 1) {
      const cell = row.child(colIdx);
      if (targetCellPositions.has(cellPos)) {
        colIndexSet.add(colIdx);
      }
      cellPos += cell.nodeSize;
    }
    posCursor += row.nodeSize;
  }

  if (colIndexSet.size === 0) return null;
  const colIndices = Array.from(colIndexSet).sort((a, b) => a - b);
  const firstRow = tableNode.childCount > 0 ? tableNode.child(0) : null;
  const firstCol = colIndices[0];
  const rawAlign =
    firstRow && firstCol < firstRow.childCount
      ? (firstRow.child(firstCol).attrs.align as TableColumnAlign)
      : null;
  const firstColAlign =
    rawAlign === "left" || rawAlign === "center" || rawAlign === "right"
      ? rawAlign
      : null;

  return {
    tablePos,
    colIndices,
    firstColAlign,
  };
}

export function getActiveTableColumnAlign(
  state: EditorState,
): TableColumnAlign {
  return resolveActiveTableColumnContext(state)?.firstColAlign ?? null;
}

export function setTableColumnAlignCommand(
  state: EditorState,
  align: TableColumnAlign,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const ctx = resolveActiveTableColumnContext(state);
  if (!ctx) return false;

  const tableNode = state.doc.nodeAt(ctx.tablePos);
  if (!tableNode || tableNode.type.name !== "table") return false;

  const targetCols = new Set(ctx.colIndices);
  const nextAlign =
    ctx.colIndices.length === 1 && ctx.firstColAlign === align ? null : align;

  if (dispatch) {
    const tr = state.tr;
    let rowPos = ctx.tablePos + 1;
    for (let rowIdx = 0; rowIdx < tableNode.childCount; rowIdx += 1) {
      const row = tableNode.child(rowIdx);
      let cellPos = rowPos + 1;
      for (let colIdx = 0; colIdx < row.childCount; colIdx += 1) {
        const cell = row.child(colIdx);
        if (targetCols.has(colIdx) && cell.attrs.align !== nextAlign) {
          tr.setNodeMarkup(cellPos, undefined, {
            ...cell.attrs,
            align: nextAlign,
          });
        }
        cellPos += cell.nodeSize;
      }
      rowPos += row.nodeSize;
    }
    if (tr.docChanged) {
      dispatch(tr);
    }
  }
  return true;
}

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
