import { mergeAttributes, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { addRowAfter, addRowBefore } from "@tiptap/pm/tables";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
  updateColumns,
} from "@tiptap/extension-table";
import { i18n } from "@/i18n";

export type TableColumnAlign = "left" | "center" | "right" | null;

function normalizeAlign(raw: unknown): TableColumnAlign {
  return raw === "left" || raw === "center" || raw === "right" ? raw : null;
}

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
    return normalizeAlign(raw);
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

function resolveEnclosingTablePos(state: EditorState): number | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    if ($from.node(d).type.name === "table") {
      return $from.before(d);
    }
  }
  return null;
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
  const firstColAlign =
    firstRow && firstCol < firstRow.childCount
      ? normalizeAlign(firstRow.child(firstCol).attrs.align)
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

// Re-apply header row `align` attributes onto every body cell in the same column
// so newly inserted rows inherit GFM column alignment immediately.
function syncTableColumnAlignFromHeader(
  tr: Transaction,
  tablePos: number,
): void {
  const tableNode = tr.doc.nodeAt(tablePos);
  if (
    !tableNode ||
    tableNode.type.name !== "table" ||
    tableNode.childCount < 2
  ) {
    return;
  }
  const headerRow = tableNode.child(0);
  const colAligns: TableColumnAlign[] = [];
  for (let c = 0; c < headerRow.childCount; c += 1) {
    colAligns.push(normalizeAlign(headerRow.child(c).attrs.align));
  }
  if (!colAligns.some((a) => a !== null)) return;

  let rowPos = tablePos + 1 + headerRow.nodeSize;
  for (let rowIdx = 1; rowIdx < tableNode.childCount; rowIdx += 1) {
    const row = tableNode.child(rowIdx);
    let cellPos = rowPos + 1;
    for (let colIdx = 0; colIdx < row.childCount; colIdx += 1) {
      const cell = row.child(colIdx);
      const expectedAlign = colAligns[colIdx] ?? null;
      if (normalizeAlign(cell.attrs.align) !== expectedAlign) {
        tr.setNodeMarkup(cellPos, undefined, {
          ...cell.attrs,
          align: expectedAlign,
        });
      }
      cellPos += cell.nodeSize;
    }
    rowPos += row.nodeSize;
  }
}

export function appendTableRowAtCommand(
  state: EditorState,
  tablePos: number,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const tableNode = state.doc.nodeAt(tablePos);
  if (
    !tableNode ||
    tableNode.type.name !== "table" ||
    tableNode.childCount === 0
  ) {
    return false;
  }
  const { schema } = state;
  const rowType = schema.nodes.tableRow;
  const cellType = schema.nodes.tableCell;
  if (!rowType || !cellType) return false;

  const headerRow = tableNode.child(0);
  const colCount = headerRow.childCount;
  if (colCount === 0) return false;

  if (dispatch) {
    const cells: ProseMirrorNode[] = [];
    for (let colIdx = 0; colIdx < colCount; colIdx += 1) {
      const align = normalizeAlign(headerRow.child(colIdx).attrs.align);
      cells.push(cellType.create({ align }));
    }
    const newRow = rowType.create(null, cells);
    const insertPos = tablePos + tableNode.nodeSize - 1;
    const tr = state.tr.insert(insertPos, newRow);
    // `insertPos + 2` lands inside the first cell of the newly appended row (`<tr>` + `<td>`).
    const firstCellContentPos = Math.min(insertPos + 2, tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(firstCellContentPos)));
    tr.scrollIntoView();
    dispatch(tr);
  }
  return true;
}

export function appendTableColumnAtCommand(
  state: EditorState,
  tablePos: number,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const tableNode = state.doc.nodeAt(tablePos);
  if (
    !tableNode ||
    tableNode.type.name !== "table" ||
    tableNode.childCount === 0
  ) {
    return false;
  }
  const { schema } = state;
  const headerType = schema.nodes.tableHeader;
  const cellType = schema.nodes.tableCell;
  if (!headerType || !cellType) return false;

  if (dispatch) {
    const tr = state.tr;
    let rowPos = tablePos + 1;
    let newHeaderInteriorPos: number | null = null;

    for (let rowIdx = 0; rowIdx < tableNode.childCount; rowIdx += 1) {
      const row = tableNode.child(rowIdx);
      const isHeader =
        rowIdx === 0 &&
        (row.childCount === 0 || row.child(0).type === headerType);
      const targetType = isHeader ? headerType : cellType;
      const newCell = targetType.create({ align: null });
      const rowEndBeforeClose = tr.mapping.map(rowPos + row.nodeSize - 1);
      tr.insert(rowEndBeforeClose, newCell);
      if (rowIdx === 0) {
        newHeaderInteriorPos = rowEndBeforeClose + 1;
      }
      rowPos += row.nodeSize;
    }

    if (newHeaderInteriorPos !== null) {
      const safePos = Math.min(newHeaderInteriorPos, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      tr.scrollIntoView();
    }
    dispatch(tr);
  }
  return true;
}

class MarkdownTableView implements NodeView {
  node: ProseMirrorNode;
  cellMinWidth: number;
  view: EditorView;
  editor: Editor;
  getPos: () => number | undefined;
  dom: HTMLDivElement;
  wrapper: HTMLDivElement;
  table: HTMLTableElement;
  colgroup: HTMLTableColElement;
  contentDOM: HTMLTableSectionElement;
  private addColBtn: HTMLButtonElement;
  private addRowBtn: HTMLButtonElement;
  private unsubscribeLang: () => void;

  constructor(
    node: ProseMirrorNode,
    cellMinWidth: number,
    view: EditorView,
    editor: Editor,
    getPos: () => number | undefined,
    HTMLAttributes: Record<string, unknown> = {},
  ) {
    this.node = node;
    this.cellMinWidth = cellMinWidth;
    this.view = view;
    this.editor = editor;
    this.getPos = getPos;

    this.dom = document.createElement("div");
    this.dom.className = "inkstone-table-box";
    this.dom.dataset.editable = String(editor.isEditable);

    this.wrapper = this.dom.appendChild(document.createElement("div"));
    this.wrapper.className = "tableWrapper";

    this.table = this.wrapper.appendChild(document.createElement("table"));
    for (const [key, value] of Object.entries(HTMLAttributes)) {
      if (value !== undefined && value !== null) {
        if (key === "style") {
          this.table.style.cssText = String(value);
        } else {
          this.table.setAttribute(key, String(value));
        }
      }
    }
    if (node.attrs.style) {
      this.table.style.cssText = String(node.attrs.style);
    }

    this.colgroup = this.table.appendChild(document.createElement("colgroup"));
    updateColumns(node, this.colgroup, this.table, cellMinWidth);
    this.contentDOM = this.table.appendChild(document.createElement("tbody"));

    this.addColBtn = this.dom.appendChild(document.createElement("button"));
    this.addColBtn.type = "button";
    this.addColBtn.className = "inkstone-table-add-col print-hide";
    this.addColBtn.dataset.testid = "table-add-col";
    this.addColBtn.contentEditable = "false";
    this.addColBtn.tabIndex = -1;
    this.addColBtn.textContent = "+";
    this.addColBtn.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    this.addColBtn.addEventListener("click", (event) => {
      event.preventDefault();
      this.handleAppendColumn();
    });

    this.addRowBtn = this.dom.appendChild(document.createElement("button"));
    this.addRowBtn.type = "button";
    this.addRowBtn.className = "inkstone-table-add-row print-hide";
    this.addRowBtn.dataset.testid = "table-add-row";
    this.addRowBtn.contentEditable = "false";
    this.addRowBtn.tabIndex = -1;
    this.addRowBtn.textContent = "+";
    this.addRowBtn.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    this.addRowBtn.addEventListener("click", (event) => {
      event.preventDefault();
      this.handleAppendRow();
    });

    this.syncLabels();
    const onLangChanged = () => this.syncLabels();
    i18n.on("languageChanged", onLangChanged);
    const onEditorUpdate = () => this.syncEditable();
    editor.on("transaction", onEditorUpdate);
    this.unsubscribeLang = () => {
      i18n.off("languageChanged", onLangChanged);
      editor.off("transaction", onEditorUpdate);
    };
  }

  private syncLabels(): void {
    const colLabel = i18n.t("editor.table.addColumn");
    const rowLabel = i18n.t("editor.table.addRow");
    this.addColBtn.setAttribute("aria-label", colLabel);
    this.addColBtn.title = colLabel;
    this.addRowBtn.setAttribute("aria-label", rowLabel);
    this.addRowBtn.title = rowLabel;
  }

  private syncEditable(): void {
    const next = String(this.editor.isEditable);
    if (this.dom.dataset.editable !== next) {
      this.dom.dataset.editable = next;
    }
  }

  private handleAppendColumn(): void {
    if (!this.editor.isEditable) return;
    const pos = this.getPos();
    if (typeof pos !== "number") return;
    const handled = appendTableColumnAtCommand(this.view.state, pos, (tr) =>
      this.view.dispatch(tr),
    );
    if (handled) {
      this.view.focus();
      requestAnimationFrame(() => {
        this.wrapper.scrollLeft = this.wrapper.scrollWidth;
      });
    }
  }

  private handleAppendRow(): void {
    if (!this.editor.isEditable) return;
    const pos = this.getPos();
    if (typeof pos !== "number") return;
    const handled = appendTableRowAtCommand(this.view.state, pos, (tr) =>
      this.view.dispatch(tr),
    );
    if (handled) {
      this.view.focus();
    }
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type !== this.node.type) {
      return false;
    }
    this.node = node;
    this.syncEditable();
    updateColumns(node, this.colgroup, this.table, this.cellMinWidth);
    return true;
  }

  ignoreMutation(
    mutation: MutationRecord | { type: "selection"; target: Node },
  ): boolean {
    const target = mutation.target;
    const isInsideBox = this.dom.contains(target);
    const isInsideContent = this.contentDOM.contains(target);
    if (isInsideBox && !isInsideContent) {
      return true;
    }
    return false;
  }

  destroy(): void {
    this.unsubscribeLang();
  }
}

const lockedSpanAttribute = {
  default: 1,
  parseHTML: () => 1,
  renderHTML: () => ({}),
};

// Lock table cells to `inline*` so users cannot create multi-paragraph or
// nested-block cells that cannot be serialized to valid GFM tables.
export const MarkdownTableCell = TableCell.extend({
  content: "inline*",

  addAttributes() {
    return {
      ...this.parent?.(),
      colspan: lockedSpanAttribute,
      rowspan: lockedSpanAttribute,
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
      colspan: lockedSpanAttribute,
      rowspan: lockedSpanAttribute,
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

export const MarkdownTable = Table.extend({
  addCommands() {
    return {
      ...this.parent?.(),
      addRowBefore:
        () =>
        ({ state, dispatch }) => {
          const tablePos = resolveEnclosingTablePos(state);
          return addRowBefore(
            state,
            dispatch
              ? (tr) => {
                  if (tablePos !== null) {
                    syncTableColumnAlignFromHeader(tr, tablePos);
                  }
                  dispatch(tr);
                }
              : undefined,
          );
        },
      addRowAfter:
        () =>
        ({ state, dispatch }) => {
          const tablePos = resolveEnclosingTablePos(state);
          return addRowAfter(
            state,
            dispatch
              ? (tr) => {
                  if (tablePos !== null) {
                    syncTableColumnAlignFromHeader(tr, tablePos);
                  }
                  dispatch(tr);
                }
              : undefined,
          );
        },
    };
  },

  addNodeView() {
    return ({ node, view, getPos, HTMLAttributes }) => {
      const mergedAttributes = mergeAttributes(
        this.options.HTMLAttributes,
        HTMLAttributes,
      );
      return new MarkdownTableView(
        node,
        this.options.cellMinWidth,
        view,
        this.editor,
        getPos,
        mergedAttributes,
      );
    };
  },
}).configure({
  resizable: false,
  cellMinWidth: 88,
});

export const MarkdownTableRow = TableRow;
