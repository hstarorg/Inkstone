import type { JSONContent } from "@tiptap/core";
import {
  Fragment,
  Slice,
  type Node as ProseMirrorNode,
} from "@tiptap/pm/model";
import {
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { serializeMarkdownBody } from "@/lib/markdown";

export interface ResolvedTopLevelBlock {
  node: ProseMirrorNode;
  pos: number;
}

export function resolveTopLevelBlockAt(
  doc: ProseMirrorNode,
  pos: number,
): ResolvedTopLevelBlock | null {
  if (pos < 0 || pos >= doc.content.size) return null;
  const $pos = doc.resolve(pos);
  if ($pos.depth === 0) {
    const node = doc.nodeAt(pos);
    return node ? { node, pos } : null;
  }
  const topPos = $pos.before(1);
  const topNode = doc.nodeAt(topPos);
  return topNode ? { node: topNode, pos: topPos } : null;
}

export function serializeBlockMarkdown(node: ProseMirrorNode): string {
  return serializeMarkdownBody({
    type: "doc",
    content: [node.toJSON() as JSONContent],
  }).trimEnd();
}

export async function copyTopLevelBlockToClipboard(
  editor: Editor,
  pos: number,
): Promise<boolean> {
  if (editor.isDestroyed) return false;
  const target = resolveTopLevelBlockAt(editor.state.doc, pos);
  if (!target) return false;

  const markdown = serializeBlockMarkdown(target.node);
  const slice = new Slice(Fragment.from(target.node), 0, 0);
  const html = editor.view.serializeForClipboard(slice).dom.innerHTML;

  if (
    typeof ClipboardItem !== "undefined" &&
    typeof navigator.clipboard?.write === "function"
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([markdown], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
      return true;
    } catch {
      // Fall back to plain-text Markdown clipboard write below.
    }
  }

  await navigator.clipboard.writeText(markdown);
  return true;
}

export function insertParagraphBelowAtCommand(
  state: EditorState,
  pos: number,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const target = resolveTopLevelBlockAt(state.doc, pos);
  const paragraphType = state.schema.nodes.paragraph;
  if (!target || !paragraphType) return false;

  if (dispatch) {
    const insertPos = target.pos + target.node.nodeSize;
    const tr = state.tr.insert(insertPos, paragraphType.create());
    tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
    tr.scrollIntoView();
    dispatch(tr);
  }
  return true;
}

export function deleteTopLevelBlockAtCommand(
  state: EditorState,
  pos: number,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const target = resolveTopLevelBlockAt(state.doc, pos);
  if (!target) return false;

  const from = target.pos;
  const to = target.pos + target.node.nodeSize;

  if (dispatch) {
    const isOnlyBlock = from === 0 && to === state.doc.content.size;
    if (isOnlyBlock) {
      if (
        target.node.type.name === "paragraph" &&
        target.node.content.size === 0
      ) {
        dispatch(
          state.tr
            .setSelection(TextSelection.create(state.doc, 1))
            .setMeta("addToHistory", false),
        );
        return true;
      }
      const paragraphType = state.schema.nodes.paragraph;
      if (!paragraphType) return false;
      const tr = state.tr
        .replaceWith(0, to, paragraphType.create())
        .setMeta("hideDragHandle", true);
      tr.setSelection(TextSelection.create(tr.doc, 1));
      tr.scrollIntoView();
      dispatch(tr);
      return true;
    }

    const tr = state.tr.delete(from, to).setMeta("hideDragHandle", true);
    const clampedPos = Math.min(from, tr.doc.content.size);
    tr.setSelection(Selection.near(tr.doc.resolve(clampedPos), 1));
    tr.scrollIntoView();
    dispatch(tr);
  }
  return true;
}
