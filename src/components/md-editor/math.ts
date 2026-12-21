import { InputRule, mergeAttributes, Node, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { getCachedKatexHtml, renderKatexHtml } from "./katex-renderer";
import { MathBlockView } from "./math-block-view";

// Pandoc/GitHub inline math trigger when typing closing `$`:
// opening `$` not preceded by `\` or `$` and not followed by whitespace; closing `$` not preceded by whitespace.
export const INLINE_MATH_INPUT_REGEX =
  /(?:^|[^$\\])\$([^\s$](?:[^$\n]*[^\s$])?)\$$/;

export const BLOCK_MATH_INPUT_REGEX = /^\$\$\s$/;

export function insertEmptyMathBlock(
  tr: Transaction,
  range: { from: number; to: number },
  apply = true,
): boolean {
  const mathType = tr.doc.type.schema.nodes.mathBlock;
  if (!mathType) return false;
  if (!apply) return true;

  const mathNode = mathType.create({ latex: "" });
  tr.delete(range.from, range.to);
  tr.replaceSelectionWith(mathNode);

  const searchFrom = Math.max(0, tr.mapping.map(range.from, -1) - 2);
  const searchTo = Math.min(
    tr.doc.content.size,
    tr.mapping.map(range.to, 1) + mathNode.nodeSize + 2,
  );
  let insertedPos: number | null = null;
  tr.doc.nodesBetween(searchFrom, searchTo, (node, pos) => {
    if (insertedPos === null && node === mathNode) {
      insertedPos = pos;
      return false;
    }
    return undefined;
  });
  if (insertedPos !== null) {
    tr.setSelection(NodeSelection.create(tr.doc, insertedPos));
  }
  return true;
}

export function updateSelectedMathInlineCommand(
  state: EditorState,
  nextLatex: string,
  dispatch?: (tr: Transaction) => void,
  options?: { moveCursorAfter?: boolean },
): boolean {
  const { selection } = state;
  if (
    !(selection instanceof NodeSelection) ||
    selection.node.type.name !== "mathInline"
  ) {
    return false;
  }

  const normalized = nextLatex.replace(/[\r\n]+/g, " ").trim();
  if (!normalized) {
    return false;
  }

  const current = String(selection.node.attrs.latex ?? "");
  const pos = selection.from;

  if (normalized === current) {
    if (dispatch && options?.moveCursorAfter) {
      const afterPos = Math.min(
        pos + selection.node.nodeSize,
        state.doc.content.size,
      );
      dispatch(
        state.tr.setSelection(TextSelection.create(state.doc, afterPos)),
      );
    }
    return true;
  }

  if (dispatch) {
    const tr = state.tr.setNodeMarkup(pos, undefined, {
      ...selection.node.attrs,
      latex: normalized,
    });
    if (options?.moveCursorAfter) {
      const updatedNode = tr.doc.nodeAt(pos);
      const afterPos = Math.min(
        pos + (updatedNode?.nodeSize ?? 1),
        tr.doc.content.size,
      );
      tr.setSelection(TextSelection.create(tr.doc, afterPos));
    } else {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    }
    dispatch(tr);
  }
  return true;
}

export const MathBlockBase = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-latex") ?? "",
        renderHTML: (attributes) => ({
          "data-latex": attributes.latex,
        }),
      },
      meta: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-meta") || null,
        renderHTML: (attributes) =>
          attributes.meta ? { "data-meta": attributes.meta } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "math-block" }),
      String(HTMLAttributes["data-latex"] ?? ""),
    ];
  },
});

export const MathBlock = MathBlockBase.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MathBlockView);
  },

  addInputRules() {
    return [
      new InputRule({
        find: BLOCK_MATH_INPUT_REGEX,
        handler: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          if (
            $from.parent.type.name !== "paragraph" ||
            $from.parent.content.size !== range.to - range.from
          ) {
            return null;
          }
          const pos = $from.before();
          const blockNode = this.type.create({ latex: "" });
          state.tr.replaceRangeWith(pos, $from.after(), blockNode);
          state.tr.setSelection(NodeSelection.create(state.tr.doc, pos));
        },
      }),
    ];
  },
});

export const MathInlineBase = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-latex") ?? "",
        renderHTML: (attributes) => ({
          "data-latex": attributes.latex,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="math-inline"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": "math-inline",
        class: "inkstone-math-inline",
      }),
      `$${String(HTMLAttributes["data-latex"] ?? "")}$`,
    ];
  },
});

class MathInlineNodeView implements NodeView {
  node: ProseMirrorNode;
  view: EditorView;
  editor: Editor;
  getPos: () => number | undefined;
  dom: HTMLSpanElement;
  private renderToken = 0;

  constructor(
    node: ProseMirrorNode,
    view: EditorView,
    editor: Editor,
    getPos: () => number | undefined,
  ) {
    this.node = node;
    this.view = view;
    this.editor = editor;
    this.getPos = getPos;

    const doc = view.dom.ownerDocument;
    this.dom = doc.createElement("span");
    this.dom.className = "inkstone-math-inline";
    this.dom.dataset.type = "math-inline";
    this.dom.dataset.testid = "math-inline";
    this.dom.dataset.nodeViewWrapper = "true";
    this.dom.contentEditable = "false";

    this.dom.addEventListener("click", (event) => {
      if (
        !this.editor.isEditable ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const pos = this.getPos();
      if (typeof pos !== "number") return;
      event.preventDefault();
      const { selection } = this.view.state;
      if (!(selection instanceof NodeSelection) || selection.from !== pos) {
        this.view.dispatch(
          this.view.state.tr.setSelection(
            NodeSelection.create(this.view.state.doc, pos),
          ),
        );
      }
      this.view.focus();
    });

    this.syncContent();
  }

  private syncContent(): void {
    const latex = String(this.node.attrs.latex ?? "").trim();
    this.dom.setAttribute("data-latex", latex);
    const token = ++this.renderToken;

    if (!latex) {
      this.dom.dataset.status = "empty";
      this.dom.removeAttribute("title");
      this.dom.textContent = "$…$";
      return;
    }

    const cached = getCachedKatexHtml(latex, false);
    if (cached !== null) {
      this.dom.dataset.status = "rendered";
      this.dom.removeAttribute("title");
      this.dom.innerHTML = cached;
      return;
    }

    // Show clean raw TeX placeholder until lazy KaTeX chunk resolves on first formula mount.
    this.dom.dataset.status = "loading";
    this.dom.textContent = `$${latex}$`;

    void renderKatexHtml(latex, false).then((outcome) => {
      if (this.renderToken !== token) return;
      if (outcome.ok) {
        this.dom.dataset.status = "rendered";
        this.dom.removeAttribute("title");
        this.dom.innerHTML = outcome.html;
      } else {
        this.dom.dataset.status = "error";
        this.dom.title = outcome.error;
        this.dom.textContent = `$${latex}$`;
      }
    });
  }

  update(updatedNode: ProseMirrorNode): boolean {
    if (updatedNode.type !== this.node.type) {
      return false;
    }
    if (updatedNode.attrs.latex !== this.node.attrs.latex) {
      this.node = updatedNode;
      this.syncContent();
    } else {
      this.node = updatedNode;
    }
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }
}

export const MathInline = MathInlineBase.extend({
  addNodeView() {
    if (typeof document === "undefined") {
      return null;
    }
    return ({ node, view, getPos, editor }) =>
      new MathInlineNodeView(node, view, editor, getPos);
  },

  addInputRules() {
    return [
      new InputRule({
        find: INLINE_MATH_INPUT_REGEX,
        handler: ({ state, range, match }) => {
          const latex = match[1];
          if (!latex || /^\d[\d.,]*[-+*/~–—]$/.test(latex)) return null;

          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name === "codeBlock") return null;

          const fullMatch = match[0];
          const dollarOffset = fullMatch.indexOf("$");
          const replaceFrom = range.from + Math.max(0, dollarOffset);
          const replaceTo = range.to;

          const codeMark = state.schema.marks.code;
          if (
            codeMark &&
            (state.doc.rangeHasMark(replaceFrom, replaceTo, codeMark) ||
              $from.marks().some((m) => m.type === codeMark))
          ) {
            return null;
          }

          const mathNode = this.type.create({ latex });
          state.tr.replaceWith(replaceFrom, replaceTo, mathNode);
        },
      }),
    ];
  },
});
