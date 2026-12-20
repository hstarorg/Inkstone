import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { spaceCjkLatin } from "@/lib/cjk-spacing";

const META_KEY = "cjkAutoSpaced";

// Compute exact single-space insertion offsets so ProseMirror preserves cursor position
// instead of jumping to the end of the text node.
export function computeInsertedSpaceOffsets(
  before: string,
  after: string,
): number[] | null {
  if (before === after) return [];
  const offsets: number[] = [];
  let i = 0;
  let j = 0;
  while (j < after.length) {
    if (i < before.length && before[i] === after[j]) {
      i += 1;
      j += 1;
    } else if (after[j] === " ") {
      offsets.push(i);
      j += 1;
    } else {
      return null;
    }
  }
  return i === before.length ? offsets : null;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    cjkAutoSpacing: {
      setCjkAutoSpacing: (enabled: boolean) => ReturnType;
    };
  }
}

export const CjkAutoSpacing = Extension.create<
  { enabled: boolean },
  { enabled: boolean }
>({
  name: "cjkAutoSpacing",

  addOptions() {
    return { enabled: false };
  },

  addStorage() {
    return { enabled: this.options.enabled };
  },

  addCommands() {
    return {
      setCjkAutoSpacing: (enabled: boolean) => () => {
        this.storage.enabled = enabled;
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const isEnabled = () => this.storage.enabled;

    const buildSpacingTransaction = (
      state: import("@tiptap/pm/state").EditorState,
    ) => {
      const { $from } = state.selection;
      const parent = $from.parent;
      if (!parent.isTextblock || parent.type.name === "codeBlock") return null;

      const blockStart = $from.start();
      const tr = state.tr;
      let offset = 0;
      let changed = false;

      parent.forEach((child, pos) => {
        if (!child.isText || !child.text) return;
        const protectedMark = child.marks.some(
          (mark) => mark.type.name === "code" || mark.type.name === "link",
        );
        if (protectedMark) return;

        const spaced = spaceCjkLatin(child.text);
        if (spaced === child.text) return;

        const spaceOffsets = computeInsertedSpaceOffsets(child.text, spaced);
        if (spaceOffsets) {
          for (const charIdx of spaceOffsets) {
            const insertPos = blockStart + pos + charIdx + offset;
            tr.insertText(" ", insertPos, insertPos);
            offset += 1;
          }
        } else {
          const from = blockStart + pos + offset;
          const to = from + child.text.length;
          tr.insertText(spaced, from, to);
          offset += spaced.length - child.text.length;
        }
        changed = true;
      });

      if (!changed) return null;
      if (state.selection instanceof TextSelection) {
        tr.setSelection(
          TextSelection.create(
            tr.doc,
            tr.mapping.map(state.selection.anchor, -1),
            tr.mapping.map(state.selection.head, -1),
          ),
        );
      }
      tr.setMeta(META_KEY, true);
      return tr;
    };

    let compositionRafId: number | null = null;

    const formatActiveBlock = (expectedDoc: unknown) => {
      compositionRafId = null;
      if (
        !isEnabled() ||
        !editor.isEditable ||
        editor.isDestroyed ||
        editor.view?.composing ||
        editor.state.doc !== expectedDoc
      ) {
        return;
      }
      const tr = buildSpacingTransaction(editor.state);
      if (tr) {
        editor.view.dispatch(tr);
      }
    };

    return [
      new Plugin({
        key: new PluginKey("cjkAutoSpacing"),
        view() {
          return {
            destroy() {
              if (compositionRafId !== null) {
                cancelAnimationFrame(compositionRafId);
                compositionRafId = null;
              }
            },
          };
        },
        props: {
          handleDOMEvents: {
            compositionend: () => {
              // Defer until after WKWebView commits the final composition text.
              if (compositionRafId !== null) {
                cancelAnimationFrame(compositionRafId);
              }
              const capturedDoc = editor.state.doc;
              compositionRafId = requestAnimationFrame(() =>
                formatActiveBlock(capturedDoc),
              );
              return false;
            },
          },
        },
        appendTransaction(transactions, _oldState, newState) {
          if (!isEnabled() || !editor.isEditable) return null;
          if (editor.view?.composing) return null;

          const shouldCheck = transactions.some(
            (tr) =>
              tr.docChanged &&
              !tr.getMeta(META_KEY) &&
              !tr.getMeta("history$") &&
              !tr.getMeta("externalReload"),
          );
          if (!shouldCheck) return null;

          return buildSpacingTransaction(newState);
        },
      }),
    ];
  },
});
