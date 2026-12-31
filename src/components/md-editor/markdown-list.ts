import { Extension } from "@tiptap/core";
import { OrderedList } from "@tiptap/extension-list";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { canJoin } from "@tiptap/pm/transform";

export const ORDERED_LIST_AUTO_JOIN_META = "inkstoneOrderedListAutoJoin";

const orderedListContinuityPluginKey = new PluginKey(
  "inkstoneOrderedListContinuity",
);

function isDefaultNumericListType(type: unknown): boolean {
  return !type || type === "1";
}

function getOrderedListStart(node: ProseMirrorNode): number {
  const raw = Number(node.attrs?.start ?? 1);
  return Number.isFinite(raw) && raw >= 0 ? raw : 1;
}

export function shouldJoinAdjacentOrderedLists(
  prev: ProseMirrorNode,
  next: ProseMirrorNode,
): boolean {
  if (prev.type.name !== "orderedList" || next.type.name !== "orderedList") {
    return false;
  }
  if (
    !isDefaultNumericListType(prev.attrs?.type) ||
    !isDefaultNumericListType(next.attrs?.type)
  ) {
    return false;
  }
  const prevStart = getOrderedListStart(prev);
  const nextStart = getOrderedListStart(next);
  return nextStart === 1 || nextStart === prevStart + prev.childCount;
}

interface TouchedRange {
  from: number;
  to: number;
}

function collectMappedTouchedRanges(
  transactions: readonly Transaction[],
): TouchedRange[] {
  const ranges: TouchedRange[] = [];

  for (let t = 0; t < transactions.length; t += 1) {
    const tr = transactions[t];
    if (!tr.docChanged) continue;
    const maps = tr.mapping.maps;

    for (let s = 0; s < maps.length; s += 1) {
      maps[s].forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        let from = newStart;
        let to = newEnd;

        const sameTxTail = tr.mapping.slice(s + 1);
        from = sameTxTail.map(from, -1);
        to = sameTxTail.map(to, 1);

        for (let nextT = t + 1; nextT < transactions.length; nextT += 1) {
          from = transactions[nextT].mapping.map(from, -1);
          to = transactions[nextT].mapping.map(to, 1);
        }

        ranges.push({
          from: Math.min(from, to),
          to: Math.max(from, to),
        });
      });
    }
  }

  return ranges;
}

function isPositionTouched(
  pos: number,
  ranges: readonly TouchedRange[],
): boolean {
  return ranges.some((range) => range.from <= pos && pos <= range.to);
}

function collectAutoJoinOrderedListPositions(
  doc: ProseMirrorNode,
  touchedRanges: readonly TouchedRange[],
): number[] {
  const joinPositions: number[] = [];

  const visitContainer = (node: ProseMirrorNode, contentStart: number) => {
    let offset = contentStart;
    let prevChild: ProseMirrorNode | null = null;

    for (let i = 0; i < node.childCount; i += 1) {
      const child = node.child(i);
      if (
        prevChild &&
        shouldJoinAdjacentOrderedLists(prevChild, child) &&
        isPositionTouched(offset, touchedRanges) &&
        canJoin(doc, offset)
      ) {
        joinPositions.push(offset);
      }

      if (!child.isLeaf && child.childCount > 0) {
        visitContainer(child, offset + 1);
      }

      prevChild = child;
      offset += child.nodeSize;
    }
  };

  visitContainer(doc, 0);
  return joinPositions;
}

/**
 * Joins an ordered list with the immediately preceding ordered list when pressing
 * Backspace at the very beginning of its first list item, allowing already-split
 * lists to reconnect instead of lifting the first item out into a paragraph.
 */
export function joinAdjacentOrderedListBackwardCommand(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parentOffset !== 0) return false;

  // Must be in the first block of the first listItem of an orderedList.
  if ($from.depth < 3) return false;
  const listItemDepth = $from.depth - 1;
  const listDepth = $from.depth - 2;
  if (
    $from.node(listItemDepth).type.name !== "listItem" ||
    $from.node(listDepth).type.name !== "orderedList"
  ) {
    return false;
  }
  if ($from.index(listItemDepth) !== 0 || $from.index(listDepth) !== 0) {
    return false;
  }

  const listPos = $from.before(listDepth);
  const $listPos = state.doc.resolve(listPos);
  const prevNode = $listPos.nodeBefore;
  const currNode = $listPos.nodeAfter;
  if (!prevNode || !currNode) return false;
  if (prevNode.type.name !== "orderedList") return false;
  if (!canJoin(state.doc, listPos)) return false;

  if (dispatch) {
    const tr = state.tr.join(listPos).scrollIntoView();
    dispatch(tr);
  }
  return true;
}

/**
 * Joins an ordered list with the immediately following ordered list when pressing
 * Delete at the very end of its last list item.
 */
export function joinAdjacentOrderedListForwardCommand(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if (
    !$from.parent.isTextblock ||
    $from.parentOffset !== $from.parent.content.size
  ) {
    return false;
  }

  if ($from.depth < 3) return false;
  const listItemDepth = $from.depth - 1;
  const listDepth = $from.depth - 2;
  const listItem = $from.node(listItemDepth);
  const list = $from.node(listDepth);
  if (listItem.type.name !== "listItem" || list.type.name !== "orderedList") {
    return false;
  }
  if (
    $from.index(listItemDepth) !== listItem.childCount - 1 ||
    $from.index(listDepth) !== list.childCount - 1
  ) {
    return false;
  }

  const joinPos = $from.after(listDepth);
  const $joinPos = state.doc.resolve(joinPos);
  const nextNode = $joinPos.nodeAfter;
  if (!nextNode || nextNode.type.name !== "orderedList") return false;
  if (!canJoin(state.doc, joinPos)) return false;

  if (dispatch) {
    const tr = state.tr.join(joinPos).scrollIntoView();
    dispatch(tr);
  }
  return true;
}

const OrderedListReconnectKeymap = Extension.create({
  name: "orderedListReconnectKeymap",
  priority: 105,
  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) =>
        joinAdjacentOrderedListBackwardCommand(editor.state, (tr) =>
          editor.view.dispatch(tr),
        ),
      Delete: ({ editor }) =>
        joinAdjacentOrderedListForwardCommand(editor.state, (tr) =>
          editor.view.dispatch(tr),
        ),
    };
  },
});

export const MarkdownOrderedList = OrderedList.extend({
  addExtensions() {
    return [OrderedListReconnectKeymap];
  },

  addProseMirrorPlugins() {
    // Deliberately omit @tiptap/extension-list's plain-text orderedList paste plugin:
    // it runs before MarkdownClipboard, bypasses code/table guards, and splits active lists.
    return [
      new Plugin({
        key: orderedListContinuityPluginKey,
        appendTransaction(transactions, _oldState, newState) {
          const hasUserDocChange = transactions.some((tr) => tr.docChanged);
          if (!hasUserDocChange) return null;

          const shouldSkip = transactions.some(
            (tr) =>
              Boolean(tr.getMeta("history$")) ||
              Boolean(tr.getMeta("externalReload")) ||
              Boolean(tr.getMeta(ORDERED_LIST_AUTO_JOIN_META)) ||
              tr.getMeta("addToHistory") === false,
          );
          if (shouldSkip) return null;

          const touchedRanges = collectMappedTouchedRanges(transactions);
          if (touchedRanges.length === 0) return null;

          const joinPositions = collectAutoJoinOrderedListPositions(
            newState.doc,
            touchedRanges,
          );
          if (joinPositions.length === 0) return null;

          const tr = newState.tr.setMeta(ORDERED_LIST_AUTO_JOIN_META, true);
          for (let i = joinPositions.length - 1; i >= 0; i -= 1) {
            const pos = joinPositions[i];
            if (canJoin(tr.doc, pos)) {
              tr.join(pos);
            }
          }
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});
