import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";

export interface WrapPair {
  open: string;
  close: string;
}

export const PUNCTUATION_WRAP_PAIRS: Readonly<Record<string, WrapPair>> = {
  "(": { open: "(", close: ")" },
  ")": { open: "(", close: ")" },
  "[": { open: "[", close: "]" },
  "]": { open: "[", close: "]" },
  "{": { open: "{", close: "}" },
  "}": { open: "{", close: "}" },
  '"': { open: '"', close: '"' },
  "'": { open: "'", close: "'" },
  "“": { open: "“", close: "”" },
  "”": { open: "“", close: "”" },
  "‘": { open: "‘", close: "’" },
  "’": { open: "‘", close: "’" },
  "（": { open: "（", close: "）" },
  "）": { open: "（", close: "）" },
  "【": { open: "【", close: "】" },
  "】": { open: "【", close: "】" },
  "《": { open: "《", close: "》" },
  "》": { open: "《", close: "》" },
  "「": { open: "「", close: "」" },
  "」": { open: "「", close: "」" },
  "『": { open: "『", close: "』" },
  "』": { open: "『", close: "』" },
};

const STANDALONE_URL_RE =
  /^(?:https?:\/\/[^\s<>]+|mailto:[^\s<>@]+@[^\s<>]+)$/i;

export function parseStandalonePasteUrl(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) {
    return null;
  }
  if (!STANDALONE_URL_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function canWrapSelectionInSingleTextblock(state: EditorState): boolean {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.empty) {
    return false;
  }
  if (!selection.$from.sameParent(selection.$to)) {
    return false;
  }
  if (!selection.$from.parent.isTextblock) {
    return false;
  }
  const text = state.doc.textBetween(
    selection.from,
    selection.to,
    "\n",
    "\uFFFC",
  );
  return text.length > 0 && !text.includes("\n") && !text.includes("\uFFFC");
}

export function wrapProseMirrorSelectionWithPair(
  state: EditorState,
  pair: WrapPair,
  dispatch?: (tr: Transaction) => void,
): boolean {
  if (!canWrapSelectionInSingleTextblock(state)) {
    return false;
  }
  const { from, to, $from, $to } = state.selection;
  if (dispatch) {
    const { schema } = state;
    const beforeMarks =
      from > $from.start()
        ? (state.doc.resolve(from - 1).marksAcross($from) ?? [])
        : [];
    const afterMarks =
      to < $to.end() ? ($to.marksAcross(state.doc.resolve(to + 1)) ?? []) : [];

    let tr = state.tr;
    tr = tr.replaceWith(to, to, schema.text(pair.close, afterMarks));
    tr = tr.replaceWith(from, from, schema.text(pair.open, beforeMarks));
    const nextFrom = from + pair.open.length;
    const nextTo = to + pair.open.length;
    tr = tr.setSelection(TextSelection.create(tr.doc, nextFrom, nextTo));
    dispatch(tr);
  }
  return true;
}

export const SmartInputPairs = Extension.create({
  name: "smartInputPairs",

  addKeyboardShortcuts() {
    return {
      "Mod-e": () => this.editor.commands.toggleCode(),
      "Mod-Shift-x": () => this.editor.commands.toggleStrike(),
      "Mod-Shift-9": () => this.editor.commands.toggleTaskList(),
      "Mod-Alt-1": () => this.editor.commands.toggleHeading({ level: 1 }),
      "Mod-Alt-2": () => this.editor.commands.toggleHeading({ level: 2 }),
      "Mod-Alt-3": () => this.editor.commands.toggleHeading({ level: 3 }),
      "Mod-Alt-0": () => this.editor.commands.setParagraph(),
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin({
        key: new PluginKey("smartInputPairs"),
        props: {
          handleKeyDown: (view, event) => {
            if (
              !editor.isEditable ||
              event.isComposing ||
              event.keyCode === 229 ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey
            ) {
              return false;
            }

            const { state } = view;
            if (!canWrapSelectionInSingleTextblock(state)) {
              return false;
            }

            const inCodeBlock = editor.isActive("codeBlock");
            const key = event.key;

            if (!inCodeBlock) {
              if (key === "`") {
                event.preventDefault();
                return editor.commands.toggleCode();
              }
              if (key === "*") {
                event.preventDefault();
                return editor.commands.toggleItalic();
              }
              if (key === "~") {
                event.preventDefault();
                return editor.commands.toggleStrike();
              }
            } else if (key === "`" || key === "*" || key === "~") {
              event.preventDefault();
              return wrapProseMirrorSelectionWithPair(
                state,
                { open: key, close: key },
                (tr) => view.dispatch(tr),
              );
            }

            const pair = PUNCTUATION_WRAP_PAIRS[key];
            if (pair) {
              event.preventDefault();
              return wrapProseMirrorSelectionWithPair(state, pair, (tr) =>
                view.dispatch(tr),
              );
            }

            return false;
          },
        },
      }),
    ];
  },
});
