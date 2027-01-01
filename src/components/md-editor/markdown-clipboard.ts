import { Extension, isTextSelection, type JSONContent } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { parseMarkdownBody, serializeMarkdownBody } from "@/lib/markdown";
import { parseStandalonePasteUrl } from "./smart-input";
import {
  parseHtmlTableToInlineTable,
  parseTsvToInlineTable,
} from "./table-paste";

const MARKDOWN_PATTERNS = [
  /^#{1,6}[ \t]/m,
  /^[ \t]*[-*+][ \t]/m,
  /^[ \t]*\d+\.[ \t]/m,
  /^[ \t]*>[ \t]/m,
  /```/,
  /\*\*[^*\n]+\*\*/,
  /(?:^|[^*\\])\*[^*\s][^*\n]*\*(?!\*)/,
  /~~[^~\n]+~~/,
  /`[^`\n]+`/,
  /<!--[\s\S]*?-->/,
  /!?\[[^[\]\n]*\]\([^()\n]+\)/,
  /^[ \t]*[-*_]{3,}[ \t]*$/m,
  /^\|[^\n]*\|/m,
  /^\$\$[\s\S]*\$\$$/m,
  /(?:^|[^$\\])\$[^\s$](?:[^$\n]*[^\s$])?\$(?![0-9])/,
];

const INLINE_TYPES = new Set([
  "text",
  "image",
  "rawInline",
  "mathInline",
  "hardBreak",
]);

function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN_PATTERNS.some((pattern) => pattern.test(text));
}

function isOpenSingleCodeBlockSlice(slice: Slice): boolean {
  return (
    slice.openStart > 0 &&
    slice.openEnd > 0 &&
    slice.content.childCount === 1 &&
    slice.content.firstChild?.type.name === "codeBlock"
  );
}

function wrapOrphanClipboardNodes(rawContent: JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];
  let i = 0;
  while (i < rawContent.length) {
    const type = rawContent[i].type ?? "";
    if (INLINE_TYPES.has(type)) {
      const run: JSONContent[] = [];
      while (
        i < rawContent.length &&
        INLINE_TYPES.has(rawContent[i].type ?? "")
      ) {
        run.push(rawContent[i++]);
      }
      out.push({ type: "paragraph", content: run });
    } else if (type === "listItem" || type === "taskItem") {
      const containerType = type === "taskItem" ? "taskList" : "bulletList";
      const run: JSONContent[] = [];
      while (i < rawContent.length && rawContent[i].type === type) {
        run.push(rawContent[i++]);
      }
      out.push({ type: containerType, content: run });
    } else if (type === "tableCell" || type === "tableHeader") {
      const run: JSONContent[] = [];
      while (
        i < rawContent.length &&
        (rawContent[i].type === "tableCell" ||
          rawContent[i].type === "tableHeader")
      ) {
        run.push(rawContent[i++]);
      }
      out.push({
        type: "table",
        content: [{ type: "tableRow", content: run }],
      });
    } else if (type === "tableRow") {
      const run: JSONContent[] = [];
      while (i < rawContent.length && rawContent[i].type === "tableRow") {
        run.push(rawContent[i++]);
      }
      out.push({ type: "table", content: run });
    } else {
      out.push(rawContent[i++]);
    }
  }
  return out;
}

export function serializeClipboardSliceText(slice: Slice): string {
  if (isOpenSingleCodeBlockSlice(slice)) {
    return slice.content.firstChild?.textContent ?? "";
  }

  const rawContent = slice.content.toJSON() as JSONContent[] | null | undefined;
  if (!rawContent || rawContent.length === 0) {
    return slice.content.textBetween(0, slice.content.size, "\n\n");
  }

  const normalizedContent: JSONContent[] =
    slice.openStart > 0 &&
    slice.openEnd > 0 &&
    rawContent.length === 1 &&
    rawContent[0].type === "heading"
      ? [{ type: "paragraph", content: rawContent[0].content ?? [] }]
      : wrapOrphanClipboardNodes(rawContent);

  try {
    const serialized = serializeMarkdownBody({
      type: "doc",
      content: normalizedContent,
    }).trimEnd();
    if (!serialized && slice.content.size > 0) {
      return slice.content.textBetween(0, slice.content.size, "\n\n");
    }
    return serialized;
  } catch {
    return slice.content.textBetween(0, slice.content.size, "\n\n");
  }
}

function extractInCodeBlockDomSelection(view: EditorView): string | null {
  const domSel = view.dom.ownerDocument.getSelection();
  if (!domSel || domSel.rangeCount === 0 || domSel.isCollapsed) return null;

  const anchorEl =
    domSel.anchorNode?.nodeType === Node.ELEMENT_NODE
      ? (domSel.anchorNode as Element)
      : domSel.anchorNode?.parentElement;
  const focusEl =
    domSel.focusNode?.nodeType === Node.ELEMENT_NODE
      ? (domSel.focusNode as Element)
      : domSel.focusNode?.parentElement;
  if (!anchorEl || !focusEl) return null;

  const anchorCode = anchorEl.closest(".code-block pre code");
  const focusCode = focusEl.closest(".code-block pre code");
  if (
    !anchorCode ||
    anchorCode !== focusCode ||
    !view.dom.contains(anchorCode)
  ) {
    return null;
  }

  return domSel.toString().replace(/\r\n?/g, "\n");
}

function handleCodeBlockCopyOrCut(
  view: EditorView,
  event: ClipboardEvent,
): boolean {
  const clipboard = event.clipboardData;
  if (!clipboard) return false;

  const isCut = event.type === "cut";
  const { selection } = view.state;

  if (
    !selection.empty &&
    selection.$from.sameParent(selection.$to) &&
    selection.$from.parent.type.name === "codeBlock"
  ) {
    const text = view.state.doc.textBetween(
      selection.from,
      selection.to,
      "\n",
      "\n",
    );
    event.preventDefault();
    clipboard.clearData();
    clipboard.setData("text/plain", text);
    if (isCut && view.editable) {
      view.dispatch(
        view.state.tr
          .deleteSelection()
          .scrollIntoView()
          .setMeta("uiEvent", "cut"),
      );
    }
    return true;
  }

  if (!isCut) {
    const domCodeText = extractInCodeBlockDomSelection(view);
    if (domCodeText !== null) {
      event.preventDefault();
      clipboard.clearData();
      clipboard.setData("text/plain", domCodeText);
      return true;
    }
  }

  return false;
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
        case "mathInline":
          out.push(node);
          break;
        case "mathBlock": {
          const latex = String(node.attrs?.latex ?? "")
            .replace(/\r?\n/g, " ")
            .trim();
          if (latex) {
            pushSpace();
            out.push({ type: "mathInline", attrs: { latex } });
          }
          break;
        }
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

const LIST_PASTE_TYPES = new Set(["orderedList", "bulletList", "taskList"]);

function tryInsertMatchingListSlice(
  view: EditorView,
  pastedListJson: JSONContent,
): boolean {
  const pastedType = pastedListJson.type;
  if (!pastedType || !LIST_PASTE_TYPES.has(pastedType)) return false;

  const itemType = pastedType === "taskList" ? "taskItem" : "listItem";
  const { $from, $to } = view.state.selection;
  if (
    $from.depth < 3 ||
    $to.depth < 3 ||
    $from.parent.type.name !== "paragraph" ||
    $to.parent.type.name !== "paragraph" ||
    $from.node($from.depth - 1).type.name !== itemType ||
    $to.node($to.depth - 1).type.name !== itemType ||
    $from.node($from.depth - 2).type.name !== pastedType ||
    $to.node($to.depth - 2).type.name !== pastedType ||
    $from.before($from.depth - 2) !== $to.before($to.depth - 2)
  ) {
    return false;
  }

  const listNode = view.state.schema.nodeFromJSON(pastedListJson);
  if (listNode.childCount === 0) return false;

  const firstItem = listNode.firstChild;
  const lastItem = listNode.lastChild;
  if (!firstItem || !lastItem) return false;

  const openStart = firstItem.firstChild?.type.name === "paragraph" ? 2 : 1;
  const openEnd = lastItem.lastChild?.type.name === "paragraph" ? 2 : 1;
  const listSlice = new Slice(listNode.content, openStart, openEnd);

  view.dispatch(view.state.tr.replaceSelection(listSlice).scrollIntoView());
  return true;
}

export const MarkdownClipboard = Extension.create({
  name: "markdownClipboard",

  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin({
        key: new PluginKey("markdownClipboard"),
        props: {
          handleDOMEvents: {
            copy: (view, event) =>
              handleCodeBlockCopyOrCut(view, event as ClipboardEvent),
            cut: (view, event) =>
              handleCodeBlockCopyOrCut(view, event as ClipboardEvent),
          },
          handlePaste: (_view, event, slice) => {
            if (!editor.isEditable) return false;
            const clipboard = event.clipboardData;
            if (!clipboard) return false;
            if (editor.isActive("codeBlock")) return false;

            const text = clipboard.getData("text/plain");
            const standaloneUrl = text ? parseStandalonePasteUrl(text) : null;
            if (standaloneUrl) {
              const { selection, doc } = editor.state;
              if (isTextSelection(selection) && !selection.empty) {
                const selectedText = doc.textBetween(
                  selection.from,
                  selection.to,
                  "\n",
                  "\uFFFC",
                );
                if (
                  selectedText.trim().length > 0 &&
                  !selectedText.includes("\n") &&
                  !selectedText.includes("\uFFFC")
                ) {
                  event.preventDefault();
                  editor.chain().focus().setLink({ href: standaloneUrl }).run();
                  return true;
                }
              }
            }

            const inTableCell =
              editor.isActive("tableCell") || editor.isActive("tableHeader");
            const html = clipboard.getData("text/html");

            if (!inTableCell) {
              const pastedTable =
                (html ? parseHtmlTableToInlineTable(html) : null) ??
                (text
                  ? parseTsvToInlineTable(text, flattenBlocksToInline)
                  : null);
              if (pastedTable) {
                event.preventDefault();
                editor.commands.insertContent(pastedTable);
                return true;
              }
            } else if (html && !("$anchorCell" in editor.state.selection)) {
              const sliceJson =
                (slice.content.toJSON() as JSONContent[] | null) ?? [];
              const isPureTableGridSlice =
                sliceJson.length > 0 &&
                sliceJson.every((n) =>
                  ["table", "tableRow", "tableCell", "tableHeader"].includes(
                    n.type ?? "",
                  ),
                );
              const hasNonInlineBlocks = sliceJson.some(
                (n) => !INLINE_TYPES.has(n.type ?? ""),
              );
              if (!isPureTableGridSlice && hasNonInlineBlocks) {
                const inline = flattenBlocksToInline(sliceJson);
                event.preventDefault();
                if (inline.length > 0) {
                  editor.commands.insertContent(inline);
                }
                return true;
              }
            }

            if (html) return false;
            if (!text) return false;

            if (inTableCell && (text.includes("\n") || text.includes("\t"))) {
              const flattened = text
                .replace(/[\r\n\t]+/g, " ")
                .replace(/ {2,}/g, " ")
                .trim();
              if (!looksLikeMarkdown(flattened)) {
                if (!flattened) return true;
                event.preventDefault();
                editor.commands.insertContent({
                  type: "text",
                  text: flattened,
                });
                return true;
              }
            }

            if (!looksLikeMarkdown(text)) return false;

            try {
              const doc = parseMarkdownBody(text);
              const content = doc.content;
              if (!content || content.length === 0) return false;

              if (inTableCell) {
                const inline = flattenBlocksToInline(content);
                if (inline.length === 0) return false;
                event.preventDefault();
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
                  ($from.parent.type.name !== "paragraph" ||
                    $from.parent.textContent.length > 0)
                ) {
                  editor.commands.insertContent(content[0].content);
                  return true;
                }
              }

              if (
                content.length === 1 &&
                content[0].type &&
                LIST_PASTE_TYPES.has(content[0].type) &&
                tryInsertMatchingListSlice(_view, content[0])
              ) {
                event.preventDefault();
                return true;
              }

              event.preventDefault();
              editor.commands.insertContent(content);
              return true;
            } catch {
              return false;
            }
          },
          clipboardTextSerializer: (slice) =>
            serializeClipboardSliceText(slice),
        },
      }),
    ];
  },
});
