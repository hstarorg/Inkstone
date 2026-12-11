import {
  Mark,
  markInputRule,
  markPasteRule,
  mergeAttributes,
} from "@tiptap/core";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    code: {
      setCode: () => ReturnType;
      toggleCode: () => ReturnType;
      unsetCode: () => ReturnType;
    };
  }
}

// Lookbehind avoids capturing the preceding character, which markInputRule would otherwise delete.
export const CODE_INPUT_REGEX = /(?<!`)(`([^`]+)`)$/;
export const CODE_PASTE_REGEX = /(?<!`)(`([^`]+)`)(?!`)/g;

// Custom inline code mark with `excludes: ""` so Markdown constructs like
// `[`code`](url)` and `**`code`**` survive ProseMirror schema validation.
export const MarkdownCode = Mark.create({
  name: "code",
  excludes: "",
  code: true,
  exitable: true,

  parseHTML() {
    return [{ tag: "code" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["code", mergeAttributes(HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setCode:
        () =>
        ({ commands }) =>
          commands.setMark(this.name),
      toggleCode:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
      unsetCode:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-`": () => this.editor.commands.toggleCode(),
    };
  },

  addInputRules() {
    return [
      markInputRule({
        find: CODE_INPUT_REGEX,
        type: this.type,
      }),
    ];
  },

  addPasteRules() {
    return [
      markPasteRule({
        find: CODE_PASTE_REGEX,
        type: this.type,
      }),
    ];
  },
});
