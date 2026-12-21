import type { JSONContent } from "@tiptap/core";
import type {
  BlockContent,
  Blockquote,
  DefinitionContent,
  ListItem,
  PhrasingContent,
  Root,
  RootContent,
  Table,
} from "mdast";
import {
  isCalloutVariant,
  type CalloutVariant,
} from "@/components/md-editor/callout-variants";
import { serializeSingleBlock } from "./doc-to-mdast";
import {
  parser,
  stringifyMdastBlock,
  stringifyMdastInline,
  type MarkSpec,
} from "./remark-processors";

const ALERT_HEADER_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|$)/i;

export interface BlockSnapshot {
  canonical: string;
  raw: string;
  separatorBefore: string;
}

export interface BlockPreservationMap {
  leadingWhitespace: string;
  trailingWhitespace: string;
  blocks: BlockSnapshot[];
}

export interface ParsedBodyWithBlocks {
  doc: JSONContent;
  blockMap: BlockPreservationMap;
}

function parseAlertFromBlockquote(
  node: Blockquote,
  sourceText?: string,
): JSONContent | null {
  const first = node.children[0];
  if (!first || first.type !== "paragraph" || first.children.length === 0) {
    return null;
  }
  const firstInline = first.children[0];
  if (firstInline.type !== "text") return null;

  const match = ALERT_HEADER_RE.exec(firstInline.value);
  if (!match) return null;

  const rawVariant = match[1].toLowerCase();
  const startOffset = firstInline.position?.start?.offset;
  if (
    sourceText &&
    typeof startOffset === "number" &&
    sourceText
      .slice(startOffset, startOffset + match[1].length + 3)
      .toLowerCase() !== `[!${rawVariant}]`
  ) {
    return null;
  }
  const variant: CalloutVariant = isCalloutVariant(rawVariant)
    ? rawVariant
    : "note";

  const remainingText = firstInline.value.slice(match[0].length);
  let restInlines = first.children.slice(1);
  if (!match[0].endsWith("\n")) {
    if (restInlines.length > 0 && restInlines[0].type !== "break") {
      return null;
    }
    if (restInlines[0]?.type === "break") {
      restInlines = restInlines.slice(1);
    }
  }
  const nextFirstInlines: PhrasingContent[] = [];
  if (remainingText.length > 0) {
    nextFirstInlines.push({ type: "text", value: remainingText });
  }
  nextFirstInlines.push(...restInlines);

  const blocks: JSONContent[] = [];
  if (nextFirstInlines.length > 0) {
    const content = convertPhrasingList(nextFirstInlines, []);
    blocks.push(
      content.length > 0
        ? { type: "paragraph", content }
        : { type: "paragraph" },
    );
  }

  for (const child of node.children.slice(1)) {
    blocks.push(...convertBlockNode(child, sourceText));
  }

  if (blocks.length === 0) {
    blocks.push({ type: "paragraph" });
  }

  return {
    type: "callout",
    attrs: { variant },
    content: blocks,
  };
}

function convertListItemChildren(
  item: ListItem,
  sourceText?: string,
): JSONContent[] {
  const blocks: JSONContent[] = [];
  for (const child of item.children) {
    blocks.push(...convertBlockNode(child, sourceText));
  }
  if (blocks.length === 0) {
    return [{ type: "paragraph" }];
  }
  // Tiptap listItem/taskItem requires the first child to be a paragraph.
  if (blocks[0].type !== "paragraph") {
    blocks.unshift({ type: "paragraph" });
  }
  return blocks;
}

function convertTable(node: Table): JSONContent {
  const aligns = node.align ?? [];
  const rows: JSONContent[] = node.children.map((row, rowIndex) => {
    const isHeader = rowIndex === 0;
    const cells: JSONContent[] = row.children.map((cell, colIndex) => {
      const content = convertPhrasingList(cell.children, [], true);
      const align = aligns[colIndex] ?? null;
      const cellNode: JSONContent = {
        type: isHeader ? "tableHeader" : "tableCell",
        attrs: { colspan: 1, rowspan: 1, colwidth: null, align },
      };
      if (content.length > 0) {
        cellNode.content = content;
      }
      return cellNode;
    });
    return {
      type: "tableRow",
      content: cells,
    };
  });

  return {
    type: "table",
    content: rows,
  };
}

function convertBlockNode(
  node: RootContent | BlockContent | DefinitionContent,
  sourceText?: string,
): JSONContent[] {
  switch (node.type) {
    case "paragraph": {
      if (
        sourceText &&
        node.children.length === 1 &&
        node.children[0].type === "inlineMath"
      ) {
        const start = node.position?.start?.offset;
        const end = node.position?.end?.offset;
        if (typeof start === "number" && typeof end === "number") {
          const rawSlice = sourceText.slice(start, end).trim();
          const mathVal = node.children[0].value;
          if (
            rawSlice.startsWith("$$") &&
            rawSlice.endsWith("$$") &&
            rawSlice.length >= 5 &&
            !mathVal.includes("$")
          ) {
            return [{ type: "mathBlock", attrs: { latex: mathVal.trim() } }];
          }
        }
      }
      const content = convertPhrasingList(node.children, []);
      return [
        content.length > 0
          ? { type: "paragraph", content }
          : { type: "paragraph" },
      ];
    }

    case "heading": {
      const content = convertPhrasingList(node.children, []);
      const heading: JSONContent = {
        type: "heading",
        attrs: { level: node.depth },
      };
      if (content.length > 0) {
        heading.content = content;
      }
      return [heading];
    }

    case "blockquote": {
      const alert = parseAlertFromBlockquote(node, sourceText);
      if (alert) return [alert];

      const content = node.children.flatMap((child) =>
        convertBlockNode(child, sourceText),
      );
      return [
        {
          type: "blockquote",
          content: content.length > 0 ? content : [{ type: "paragraph" }],
        },
      ];
    }

    case "list": {
      const hasTask = node.children.some(
        (item) => typeof item.checked === "boolean",
      );
      const allTask =
        node.children.length > 0 &&
        node.children.every((item) => typeof item.checked === "boolean");

      if (node.ordered) {
        if (hasTask) {
          // ProseMirror orderedList cannot carry per-item task checkboxes; keep raw.
          return [
            {
              type: "rawBlock",
              attrs: { markdown: stringifyMdastBlock(node) },
            },
          ];
        }
        return [
          {
            type: "orderedList",
            attrs: { start: node.start ?? 1 },
            content: node.children.map((item) => ({
              type: "listItem",
              content: convertListItemChildren(item, sourceText),
            })),
          },
        ];
      }

      if (allTask) {
        return [
          {
            type: "taskList",
            content: node.children.map((item) => ({
              type: "taskItem",
              attrs: { checked: Boolean(item.checked) },
              content: convertListItemChildren(item, sourceText),
            })),
          },
        ];
      }

      if (!hasTask) {
        return [
          {
            type: "bulletList",
            content: node.children.map((item) => ({
              type: "listItem",
              content: convertListItemChildren(item, sourceText),
            })),
          },
        ];
      }

      // Mixed unordered list: split into consecutive taskList / bulletList runs
      // so no task checkbox is silently stripped.
      const runs: JSONContent[] = [];
      let currentIsTask: boolean | null = null;
      let currentItems: ListItem[] = [];

      const flushRun = () => {
        if (currentItems.length === 0 || currentIsTask === null) return;
        if (currentIsTask) {
          runs.push({
            type: "taskList",
            content: currentItems.map((item) => ({
              type: "taskItem",
              attrs: { checked: Boolean(item.checked) },
              content: convertListItemChildren(item, sourceText),
            })),
          });
        } else {
          runs.push({
            type: "bulletList",
            content: currentItems.map((item) => ({
              type: "listItem",
              content: convertListItemChildren(item, sourceText),
            })),
          });
        }
        currentItems = [];
      };

      for (const item of node.children) {
        const itemIsTask = typeof item.checked === "boolean";
        if (currentIsTask !== null && itemIsTask !== currentIsTask) {
          flushRun();
        }
        currentIsTask = itemIsTask;
        currentItems.push(item);
      }
      flushRun();
      return runs;
    }

    case "code": {
      const codeNode: JSONContent = {
        type: "codeBlock",
        attrs: {
          language: node.lang ?? null,
          meta: node.meta ?? null,
        },
      };
      if (node.value.length > 0) {
        codeNode.content = [{ type: "text", text: node.value }];
      }
      return [codeNode];
    }

    case "math": {
      const mathAttrs: Record<string, unknown> = {
        latex: node.value,
      };
      if (node.meta) {
        mathAttrs.meta = node.meta;
      }
      return [{ type: "mathBlock", attrs: mathAttrs }];
    }

    case "thematicBreak":
      return [{ type: "horizontalRule" }];

    case "table":
      return [convertTable(node)];

    case "html": {
      const markdown = node.value.trimEnd();
      return [{ type: "rawBlock", attrs: { markdown } }];
    }

    default: {
      const markdown = stringifyMdastBlock(node);
      if (!markdown) return [];
      return [{ type: "rawBlock", attrs: { markdown } }];
    }
  }
}

function convertPhrasingList(
  nodes: PhrasingContent[],
  marks: MarkSpec[],
  inTableCell = false,
): JSONContent[] {
  const out: JSONContent[] = [];

  for (const node of nodes) {
    switch (node.type) {
      case "text": {
        if (node.value.length > 0) {
          out.push(
            marks.length > 0
              ? { type: "text", text: node.value, marks: [...marks] }
              : { type: "text", text: node.value },
          );
        }
        break;
      }

      case "strong":
        out.push(
          ...convertPhrasingList(
            node.children,
            [...marks, { type: "bold" }],
            inTableCell,
          ),
        );
        break;

      case "emphasis":
        out.push(
          ...convertPhrasingList(
            node.children,
            [...marks, { type: "italic" }],
            inTableCell,
          ),
        );
        break;

      case "delete":
        out.push(
          ...convertPhrasingList(
            node.children,
            [...marks, { type: "strike" }],
            inTableCell,
          ),
        );
        break;

      case "inlineCode":
        if (node.value.length > 0) {
          out.push({
            type: "text",
            text: node.value,
            marks: [...marks, { type: "code" }],
          });
        }
        break;

      case "inlineMath": {
        const latex = node.value.trim();
        if (latex.length > 0) {
          const mathNode: JSONContent = {
            type: "mathInline",
            attrs: { latex },
          };
          if (marks.length > 0) {
            mathNode.marks = [...marks];
          }
          out.push(mathNode);
        }
        break;
      }

      case "link": {
        if (node.children.length === 0) {
          const markdown = stringifyMdastInline(node);
          if (markdown) {
            const rawNode: JSONContent = {
              type: "rawInline",
              attrs: { markdown },
            };
            if (marks.length > 0) rawNode.marks = [...marks];
            out.push(rawNode);
          }
          break;
        }
        const linkMark: MarkSpec = {
          type: "link",
          attrs: {
            href: node.url,
            title: node.title ?? null,
          },
        };
        out.push(
          ...convertPhrasingList(
            node.children,
            [...marks, linkMark],
            inTableCell,
          ),
        );
        break;
      }

      case "image": {
        const imgNode: JSONContent = {
          type: "image",
          attrs: {
            src: node.url,
            alt: node.alt ?? "",
            title: node.title ?? null,
          },
        };
        if (marks.length > 0) {
          imgNode.marks = [...marks];
        }
        out.push(imgNode);
        break;
      }

      case "break": {
        const breakNode: JSONContent = { type: "hardBreak" };
        if (marks.length > 0) breakNode.marks = [...marks];
        out.push(breakNode);
        break;
      }

      case "html": {
        if (inTableCell && /^<br\s*\/?>$/i.test(node.value.trim())) {
          const breakNode: JSONContent = { type: "hardBreak" };
          if (marks.length > 0) breakNode.marks = [...marks];
          out.push(breakNode);
        } else {
          const rawNode: JSONContent = {
            type: "rawInline",
            attrs: { markdown: node.value },
          };
          if (marks.length > 0) rawNode.marks = [...marks];
          out.push(rawNode);
        }
        break;
      }

      default: {
        const markdown = stringifyMdastInline(node);
        if (markdown) {
          const rawNode: JSONContent = {
            type: "rawInline",
            attrs: { markdown },
          };
          if (marks.length > 0) rawNode.marks = [...marks];
          out.push(rawNode);
        }
        break;
      }
    }
  }

  return out;
}

export function parseMarkdownBodyWithBlocks(
  body: string,
): ParsedBodyWithBlocks {
  const withoutBom = body.startsWith("\uFEFF") ? body.slice(1) : body;
  const normalized = withoutBom.replace(/\r\n/g, "\n");
  if (!normalized.trim()) {
    return {
      doc: { type: "doc", content: [{ type: "paragraph" }] },
      blockMap: {
        leadingWhitespace: "",
        trailingWhitespace: "",
        blocks: [],
      },
    };
  }

  const root = parser.parse(normalized) as Root;
  const content: JSONContent[] = [];
  const blocks: BlockSnapshot[] = [];
  let leadingWhitespace = "";
  let prevEnd = 0;

  for (const child of root.children) {
    const convertedList = convertBlockNode(child, normalized);
    if (convertedList.length === 0) continue;

    const start = child.position?.start?.offset;
    const end = child.position?.end?.offset;
    const hasValidSpan =
      typeof start === "number" &&
      typeof end === "number" &&
      end >= start &&
      start >= prevEnd;

    if (convertedList.length === 1) {
      const converted = convertedList[0];
      content.push(converted);
      const canonical = serializeSingleBlock(converted);
      if (hasValidSpan) {
        const gap = normalized.slice(prevEnd, start);
        if (blocks.length === 0) {
          leadingWhitespace = gap;
          blocks.push({
            canonical,
            raw: normalized.slice(start, end),
            separatorBefore: "",
          });
        } else {
          blocks.push({
            canonical,
            raw: normalized.slice(start, end),
            separatorBefore: gap,
          });
        }
        prevEnd = end;
      } else {
        blocks.push({
          canonical,
          raw: canonical,
          separatorBefore: blocks.length === 0 ? "" : "\n\n",
        });
      }
    } else {
      // One mdast node expanded into multiple PM blocks (e.g. a mixed bullet/task list).
      const gap = hasValidSpan ? normalized.slice(prevEnd, start) : "\n\n";
      convertedList.forEach((converted, idx) => {
        content.push(converted);
        const canonical = serializeSingleBlock(converted);
        if (blocks.length === 0 && idx === 0) {
          if (hasValidSpan) leadingWhitespace = gap;
          blocks.push({ canonical, raw: canonical, separatorBefore: "" });
        } else {
          blocks.push({
            canonical,
            raw: canonical,
            separatorBefore: idx === 0 ? gap : "\n\n",
          });
        }
      });
      if (hasValidSpan) {
        prevEnd = end;
      }
    }
  }

  const trailingWhitespace = blocks.length > 0 ? normalized.slice(prevEnd) : "";

  if (content.length === 0) {
    return {
      doc: { type: "doc", content: [{ type: "paragraph" }] },
      blockMap: {
        leadingWhitespace: "",
        trailingWhitespace: "",
        blocks: [],
      },
    };
  }

  return {
    doc: { type: "doc", content },
    blockMap: {
      leadingWhitespace,
      trailingWhitespace,
      blocks,
    },
  };
}

export function parseMarkdownBody(body: string): JSONContent {
  return parseMarkdownBodyWithBlocks(body).doc;
}
