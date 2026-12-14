import { Extension, type JSONContent } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { parseMarkdownBody, serializeMarkdownBody } from "@/lib/markdown";

const MARKDOWN_PATTERNS = [
  /^#{1,6}[ \t]/m,
  /^[ \t]*[-*+][ \t]/m,
  /^[ \t]*\d+\.[ \t]/m,
  /^[ \t]*>[ \t]/m,
  /```/,
  /\*\*[^*\n]+\*\*/,
  /\[[^[\]\n]+\]\([^()\n]+\)/,
  /^[ \t]*[-*_]{3,}[ \t]*$/m,
  /^\|[^\n]*\|/m,
];

function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN_PATTERNS.some((pattern) => pattern.test(text));
}

// TableCell/TableHeader schema allows inline* only; flatten pasted blocks into inline nodes.
export function flattenBlocksToInline(blocks: JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];

  const pushSpace = () => {
    if (out.length === 0) return;
    const last = out[out.length - 1];
    if (last.type === "text" && (last.text ?? "").endsWith(" ")) return;
    out.push({ type: "text", text: " " });
  };

  const walk = (nodes: JSONContent[]) => {
    for (const node of nodes) {
      switch (node.type) {
        case "text":
        case "image":
        case "rawInline":
          out.push(node);
          break;
        case "hardBreak":
          pushSpace();
          break;
        case "codeBlock": {
          const text = (node.content ?? [])
            .map((c) => (c.type === "text" ? (c.text ?? "") : ""))
            .join("")
            .replace(/\r?\n/g, " ")
            .trim();
          if (text) {
            pushSpace();
            out.push({ type: "text", text, marks: [{ type: "code" }] });
          }
          break;
        }
        case "rawBlock": {
          const markdown = String(node.attrs?.markdown ?? "")
            .replace(/\r?\n/g, " ")
            .trim();
          if (markdown) {
            pushSpace();
            out.push({ type: "text", text: markdown });
          }
          break;
        }
        default: {
          if (node.content && node.content.length > 0) {
            if (
              node.type === "paragraph" ||
              node.type === "heading" ||
              node.type === "listItem" ||
              node.type === "taskItem" ||
              node.type === "tableCell" ||
              node.type === "tableHeader"
            ) {
              pushSpace();
            }
            walk(node.content);
          }
          break;
        }
      }
    }
  };

  walk(blocks);
  return out;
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

              if (
                editor.isActive("tableCell") ||
                editor.isActive("tableHeader")
              ) {
                const inline = flattenBlocksToInline(content);
                if (inline.length === 0) return false;
                editor.commands.insertContent(inline);
                return true;
              }

              if (
                content.length === 1 &&
                content[0].type === "paragraph" &&
                content[0].content &&
                content[0].content.length > 0
              ) {
                const { $from } = editor.state.selection;
                if (
                  $from.parent.isTextblock &&
                  $from.parent.textContent.length > 0
                ) {
                  editor.commands.insertContent(content[0].content);
                  return true;
                }
              }

              editor.commands.insertContent(content);
              return true;
            } catch {
              return false;
            }
          },
          clipboardTextSerializer: (slice) => {
            const rawContent = slice.content.toJSON() as
              JSONContent[] | null | undefined;
            if (!rawContent || rawContent.length === 0) {
              return slice.content.textBetween(0, slice.content.size, "\n\n");
            }
            const inlineTypes = new Set([
              "text",
              "image",
              "rawInline",
              "hardBreak",
            ]);
            const normalizedContent: JSONContent[] = rawContent.every((node) =>
              inlineTypes.has(node.type ?? ""),
            )
              ? [{ type: "paragraph", content: rawContent }]
              : rawContent;
            try {
              return serializeMarkdownBody({
                type: "doc",
                content: normalizedContent,
              }).trimEnd();
            } catch {
              return slice.content.textBetween(0, slice.content.size, "\n\n");
            }
          },
        },
      }),
    ];
  },
});
