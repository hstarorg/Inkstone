import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { parseMarkdownBody, serializeMarkdownBody } from "@/lib/markdown";

const MARKDOWN_PATTERNS = [
  /^#{1,6}\s/m,
  /^\s*[-*+]\s/m,
  /^\s*\d+\.\s/m,
  /^\s*>\s/m,
  /```/,
  /\*\*[^*]+\*\*/,
  /\[[^\]]+\]\([^)]+\)/,
  /^\s*[-*_]{3,}\s*$/m,
  /^\|.*\|/m,
];

function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN_PATTERNS.some((pattern) => pattern.test(text));
}

export const MarkdownClipboard = Extension.create({
  name: "markdownClipboard",

  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin({
        key: new PluginKey("markdownClipboard"),
        props: {
          handlePaste: (_view, event) => {
            if (!editor.isEditable) return false;
            const clipboard = event.clipboardData;
            if (!clipboard) return false;
            if (clipboard.getData("text/html")) return false;
            if (editor.isActive("codeBlock")) return false;

            const text = clipboard.getData("text/plain");
            if (!text || !looksLikeMarkdown(text)) return false;

            try {
              const doc = parseMarkdownBody(text);
              const content = doc.content;
              if (!content || content.length === 0) return false;
              editor.commands.insertContent(content);
              return true;
            } catch {
              return false;
            }
          },
          clipboardTextSerializer: (slice) => {
            const content = slice.content.toJSON();
            if (!content) {
              return slice.content.textBetween(0, slice.content.size, "\n\n");
            }
            try {
              return serializeMarkdownBody({ type: "doc", content }).trimEnd();
            } catch {
              return slice.content.textBetween(0, slice.content.size, "\n\n");
            }
          },
        },
      }),
    ];
  },
});
