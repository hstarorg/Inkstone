import {
  AllSelection,
  type EditorState,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";

export const CODE_BLOCK_INDENT = "  ";
export const INKSTONE_SELECT_ALL_META = "inkstoneSelectAll";

type DispatchFn = ((tr: Transaction) => void) | undefined;

interface ScopedCodeBlock {
  blockStart: number;
  blockEnd: number;
  text: string;
  relFrom: number;
  relTo: number;
}

function resolveScopedCodeBlock(state: EditorState): ScopedCodeBlock | null {
  const { $from, $to } = state.selection;
  if ($from.parent.type.name !== "codeBlock" || !$from.sameParent($to)) {
    return null;
  }
  const blockStart = $from.start();
  const blockEnd = $from.end();
  return {
    blockStart,
    blockEnd,
    text: $from.parent.textContent,
    relFrom: state.selection.from - blockStart,
    relTo: state.selection.to - blockStart,
  };
}

function collectTouchedLineStarts(
  text: string,
  relFrom: number,
  relTo: number,
): number[] {
  const firstLineBreak = text.lastIndexOf("\n", Math.max(0, relFrom - 1));
  const firstLineStart = firstLineBreak === -1 ? 0 : firstLineBreak + 1;

  // Exclude trailing line start when a multi-line selection ends right after '\n'.
  const effectiveEnd =
    relTo > relFrom && text[relTo - 1] === "\n" ? relTo - 1 : relTo;

  const starts: number[] = [firstLineStart];
  let cursor = firstLineStart;
  while (cursor < effectiveEnd) {
    const nextBreak = text.indexOf("\n", cursor);
    if (nextBreak === -1 || nextBreak >= effectiveEnd) break;
    starts.push(nextBreak + 1);
    cursor = nextBreak + 1;
  }
  return starts;
}

export function indentCodeBlockCommand(
  state: EditorState,
  dispatch?: DispatchFn,
): boolean {
  const scoped = resolveScopedCodeBlock(state);
  if (!scoped) return false;

  const { blockStart, text, relFrom, relTo } = scoped;
  const isSingleLine =
    relFrom === relTo || !text.slice(relFrom, relTo).includes("\n");

  if (isSingleLine) {
    if (dispatch) {
      dispatch(
        state.tr.insertText(
          CODE_BLOCK_INDENT,
          state.selection.from,
          state.selection.to,
        ),
      );
    }
    return true;
  }

  const lineStarts = collectTouchedLineStarts(text, relFrom, relTo);
  if (dispatch) {
    const tr = state.tr;
    for (let idx = lineStarts.length - 1; idx >= 0; idx -= 1) {
      const pos = blockStart + lineStarts[idx];
      tr.insertText(CODE_BLOCK_INDENT, pos, pos);
    }
    const nextFrom =
      blockStart + lineStarts[0] === state.selection.from
        ? state.selection.from
        : state.selection.from + CODE_BLOCK_INDENT.length;
    const nextTo =
      state.selection.to + lineStarts.length * CODE_BLOCK_INDENT.length;
    tr.setSelection(TextSelection.create(tr.doc, nextFrom, nextTo));
    dispatch(tr);
  }
  return true;
}

export function outdentCodeBlockCommand(
  state: EditorState,
  dispatch?: DispatchFn,
): boolean {
  const scoped = resolveScopedCodeBlock(state);
  if (!scoped) return false;

  const { blockStart, text, relFrom, relTo } = scoped;
  const lineStarts = collectTouchedLineStarts(text, relFrom, relTo);

  const removals: { lineStart: number; count: number }[] = [];
  for (const lineStart of lineStarts) {
    if (text.startsWith(CODE_BLOCK_INDENT, lineStart)) {
      removals.push({ lineStart, count: CODE_BLOCK_INDENT.length });
    } else if (text[lineStart] === " " || text[lineStart] === "\t") {
      removals.push({ lineStart, count: 1 });
    }
  }

  if (removals.length === 0) {
    return true;
  }

  if (dispatch) {
    const tr = state.tr;
    for (let idx = removals.length - 1; idx >= 0; idx -= 1) {
      const { lineStart, count } = removals[idx];
      const pos = blockStart + lineStart;
      tr.delete(pos, pos + count);
    }

    if (relFrom === relTo) {
      const { lineStart, count } = removals[0];
      const removedBeforeCursor = Math.min(
        count,
        Math.max(0, relFrom - lineStart),
      );
      const nextPos = state.selection.from - removedBeforeCursor;
      tr.setSelection(TextSelection.create(tr.doc, nextPos));
    } else {
      let removedBeforeFrom = 0;
      let totalRemoved = 0;
      for (const { lineStart, count } of removals) {
        totalRemoved += count;
        if (lineStart < relFrom) {
          removedBeforeFrom += Math.min(count, relFrom - lineStart);
        }
      }
      const nextFrom = state.selection.from - removedBeforeFrom;
      const nextTo = Math.max(nextFrom, state.selection.to - totalRemoved);
      tr.setSelection(TextSelection.create(tr.doc, nextFrom, nextTo));
    }
    dispatch(tr);
  }
  return true;
}

export function selectAllInCodeBlockCommand(
  state: EditorState,
  dispatch?: DispatchFn,
): boolean {
  const scoped = resolveScopedCodeBlock(state);
  if (!scoped) return false;

  const { blockStart, blockEnd } = scoped;
  if (blockStart === blockEnd) {
    return false;
  }

  if (state.selection.from === blockStart && state.selection.to === blockEnd) {
    return false;
  }

  if (dispatch) {
    dispatch(
      state.tr
        .setSelection(TextSelection.create(state.doc, blockStart, blockEnd))
        .setMeta(INKSTONE_SELECT_ALL_META, true),
    );
  }
  return true;
}

export function selectAllTwoStageCommand(
  state: EditorState,
  dispatch?: DispatchFn,
): boolean {
  if (selectAllInCodeBlockCommand(state, dispatch)) {
    return true;
  }
  if (dispatch) {
    dispatch(
      state.tr
        .setSelection(new AllSelection(state.doc))
        .setMeta(INKSTONE_SELECT_ALL_META, true),
    );
  }
  return true;
}
