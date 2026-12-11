import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { spaceCjkLatin } from "@/lib/cjk-spacing";

const META_KEY = "cjkAutoSpaced";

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

    const formatActiveBlock = () => {
      if (!isEnabled() || !editor.isEditable) return;
      const { state } = editor;
      const { $from } = state.selection;
      const parent = $from.parent;
      if (!parent.isTextblock || parent.type.name === "codeBlock") return;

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
        if (spaced !== child.text) {
          const from = blockStart + pos + offset;
          const to = from + child.text.length;
          tr.insertText(spaced, from, to);
          offset += spaced.length - child.text.length;
          changed = true;
        }
      });

      if (changed) {
        tr.setMeta(META_KEY, true);
        editor.view.dispatch(tr);
      }
    };

    return [
      new Plugin({
        key: new PluginKey("cjkAutoSpacing"),
        props: {
          handleDOMEvents: {
            compositionend: () => {
              queueMicrotask(formatActiveBlock);
              return false;
            },
          },
        },
        appendTransaction(transactions, _oldState, newState) {
          if (!isEnabled()) return null;
          if (editor.view?.composing) return null;

          const shouldCheck = transactions.some(
            (tr) =>
              tr.docChanged &&
              !tr.getMeta(META_KEY) &&
              !tr.getMeta("history$") &&
              !tr.getMeta("externalReload"),
          );
          if (!shouldCheck) return null;

          const { $from } = newState.selection;
          const parent = $from.parent;
          if (!parent.isTextblock || parent.type.name === "codeBlock") {
            return null;
          }

          const blockStart = $from.start();
          const tr = newState.tr;
          let offset = 0;
          let changed = false;

          parent.forEach((child, pos) => {
            if (!child.isText || !child.text) return;
            const protectedMark = child.marks.some(
              (mark) => mark.type.name === "code" || mark.type.name === "link",
            );
            if (protectedMark) return;

            const spaced = spaceCjkLatin(child.text);
            if (spaced !== child.text) {
              const from = blockStart + pos + offset;
              const to = from + child.text.length;
              tr.insertText(spaced, from, to);
              offset += spaced.length - child.text.length;
              changed = true;
            }
          });

          if (!changed) return null;
          tr.setMeta(META_KEY, true);
          return tr;
        },
      }),
    ];
  },
});
