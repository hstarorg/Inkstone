import type { JSONContent } from "@tiptap/core";
import type {
  AlignType,
  BlockContent,
  Blockquote,
  Code,
  DefinitionContent,
  Heading,
  Html,
  Image,
  List,
  ListItem,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
  Table,
  TableCell,
  TableRow,
} from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import {
  isCalloutVariant,
  type CalloutVariant,
} from "@/components/md-editor/callout-variants";
import { remarkPandocMath } from "./remark-pandoc-math";

type MarkSpec = NonNullable<JSONContent["marks"]>[number];

const ALERT_HEADER_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|$)/i;

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkPandocMath);
const serializer = unified()
  .use(remarkGfm)
  .use(remarkPandocMath)
  .use(remarkStringify, {
    bullet: "-",
    emphasis: "*",
    strong: "*",
    rule: "-",
    fence: "`",
    fences: true,
    listItemIndent: "one",
    tightDefinitions: true,
  });
const altBulletSerializer = unified()
  .use(remarkGfm)
  .use(remarkPandocMath)
  .use(remarkStringify, {
    bullet: "*",
    emphasis: "*",
    strong: "*",
    rule: "-",
    fence: "`",
    fences: true,
    listItemIndent: "one",
    tightDefinitions: true,
  });
const altOrderedSerializer = unified()
  .use(remarkGfm)
  .use(remarkPandocMath)
  .use(remarkStringify, {
    bullet: "-",
    bulletOrdered: ")",
    emphasis: "*",
    strong: "*",
    rule: "-",
    fence: "`",
    fences: true,
    listItemIndent: "one",
    tightDefinitions: true,
  });

function stripTrailingNewlines(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 10) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

function stringifyMdastBlock(node: RootContent): string {
  const root: Root = { type: "root", children: [node] };
  return stripTrailingNewlines(serializer.stringify(root));
}

function stringifyMdastInline(node: PhrasingContent): string {
  const root: Root = {
    type: "root",
    children: [{ type: "paragraph", children: [node] }],
  };
  return stripTrailingNewlines(serializer.stringify(root));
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
  const variant: CalloutVariant = isCalloutVariant(rawVariant)
    ? rawVariant
    : "note";

  const remainingText = firstInline.value.slice(match[0].length);
  const restInlines = first.children.slice(1);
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
        if (node.value.length > 0) {
          const mathNode: JSONContent = {
            type: "mathInline",
            attrs: { latex: node.value },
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

export function parseMarkdownBodyWithBlocks(
  body: string,
): ParsedBodyWithBlocks {
  const normalized = body.replace(/\r\n/g, "\n");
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

// ============================================================================
// ProseMirror JSONContent -> mdast -> Markdown
// ============================================================================

const MARK_ORDER = ["link", "bold", "italic", "strike", "code"] as const;

function markKey(mark: MarkSpec): string {
  if (mark.type === "link") {
    return `link:${String(mark.attrs?.href ?? "")}:${String(mark.attrs?.title ?? "")}`;
  }
  return mark.type;
}

function sortMarks(marks: MarkSpec[] | undefined): MarkSpec[] {
  if (!marks || marks.length === 0) return [];
  return [...marks].sort((a, b) => {
    const ia = MARK_ORDER.indexOf(a.type as (typeof MARK_ORDER)[number]);
    const ib = MARK_ORDER.indexOf(b.type as (typeof MARK_ORDER)[number]);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

function wrapWithBoundarySpaces(
  children: PhrasingContent[],
  wrap: (inner: PhrasingContent[]) => PhrasingContent,
): PhrasingContent[] {
  if (children.length === 0) return [];
  const cloned = children.map((c) => ({ ...c }));
  let leading = "";
  let trailing = "";

  const first = cloned[0];
  if (first && first.type === "text") {
    const m = /^(\s+)/.exec(first.value);
    if (m) {
      leading = m[1];
      first.value = first.value.slice(leading.length);
    }
  }

  const last = cloned[cloned.length - 1];
  if (last && last.type === "text") {
    const trimmed = last.value.trimEnd();
    if (trimmed.length < last.value.length) {
      trailing = last.value.slice(trimmed.length);
      last.value = trimmed;
    }
  }

  const filtered = cloned.filter(
    (item) => !(item.type === "text" && item.value === ""),
  );

  const result: PhrasingContent[] = [];
  if (leading) result.push({ type: "text", value: leading });
  if (filtered.length > 0) result.push(wrap(filtered));
  if (trailing) result.push({ type: "text", value: trailing });
  return result;
}

function serializeLeafInline(
  node: JSONContent,
  inTableCell = false,
): PhrasingContent[] {
  if (node.type === "text") {
    const text = node.text ?? "";
    if (!text) return [];
    return [{ type: "text", value: text }];
  }
  if (node.type === "hardBreak") {
    // GFM tables disallow raw newlines inside cells; serialize Shift-Enter as <br>.
    return inTableCell
      ? [{ type: "html", value: "<br>" }]
      : [{ type: "break" }];
  }
  if (node.type === "image") {
    const img: Image = {
      type: "image",
      url: String(node.attrs?.src ?? ""),
      alt: String(node.attrs?.alt ?? ""),
      title: node.attrs?.title ? String(node.attrs.title) : null,
    };
    return [img];
  }
  if (node.type === "mathInline") {
    let value = String(node.attrs?.latex ?? "")
      .replace(/\r?\n/g, " ")
      .trim();
    if (!value) return [];
    if (inTableCell) {
      value = value.replace(/(^|[^\\])\|/g, "$1\\|");
    }
    return [{ type: "inlineMath", value }];
  }
  if (node.type === "rawInline") {
    const value = String(node.attrs?.markdown ?? "");
    if (!value) return [];
    const html: Html = { type: "html", value };
    return [html];
  }
  return [];
}

function serializeInlineNodes(
  nodes?: JSONContent[],
  inTableCell = false,
): PhrasingContent[] {
  if (!nodes || nodes.length === 0) return [];

  interface AnnotatedNode {
    node: JSONContent;
    marks: MarkSpec[];
  }

  const items: AnnotatedNode[] = nodes.map((node) => ({
    node,
    marks: sortMarks(node.marks),
  }));

  const build = (slice: AnnotatedNode[], depth: number): PhrasingContent[] => {
    const out: PhrasingContent[] = [];
    let i = 0;

    while (i < slice.length) {
      const current = slice[i];
      const activeMark = current.marks[depth];

      if (!activeMark) {
        out.push(...serializeLeafInline(current.node, inTableCell));
        i += 1;
        continue;
      }

      if (activeMark.type === "code" && current.node.type === "text") {
        // Group consecutive text nodes carrying the code mark.
        let codeValue = current.node.text ?? "";
        let j = i + 1;
        while (
          j < slice.length &&
          slice[j].node.type === "text" &&
          slice[j].marks[depth]?.type === "code"
        ) {
          codeValue += slice[j].node.text ?? "";
          j += 1;
        }
        out.push({ type: "inlineCode", value: codeValue });
        i = j;
        continue;
      }

      const key = markKey(activeMark);
      let j = i + 1;
      while (
        j < slice.length &&
        slice[j].marks[depth] &&
        markKey(slice[j].marks[depth]) === key
      ) {
        j += 1;
      }

      const inner = build(slice.slice(i, j), depth + 1);
      switch (activeMark.type) {
        case "link":
          out.push({
            type: "link",
            url: String(activeMark.attrs?.href ?? ""),
            title: activeMark.attrs?.title
              ? String(activeMark.attrs.title)
              : null,
            children: inner,
          });
          break;
        case "bold":
          out.push(
            ...wrapWithBoundarySpaces(inner, (children) => ({
              type: "strong",
              children,
            })),
          );
          break;
        case "italic":
          out.push(
            ...wrapWithBoundarySpaces(inner, (children) => ({
              type: "emphasis",
              children,
            })),
          );
          break;
        case "strike":
          out.push(
            ...wrapWithBoundarySpaces(inner, (children) => ({
              type: "delete",
              children,
            })),
          );
          break;
        default:
          out.push(...inner);
          break;
      }

      i = j;
    }

    return out;
  };

  return build(items, 0);
}

function serializeListItem(node: JSONContent, checked?: boolean): ListItem {
  const children: BlockContent[] = [];
  for (const child of node.content ?? []) {
    const converted = serializeBlockNode(child);
    if (converted) children.push(converted as BlockContent);
  }
  const hasMultipleParagraphs =
    children.filter((c) => c.type === "paragraph").length > 1;
  return {
    type: "listItem",
    checked: typeof checked === "boolean" ? checked : null,
    spread: hasMultipleParagraphs,
    children,
  };
}

function serializeTable(node: JSONContent): Table {
  const pmRows = node.content ?? [];
  const aligns: AlignType[] = [];

  const rows: TableRow[] = pmRows.map((pmRow, rowIndex) => {
    const pmCells = pmRow.content ?? [];
    const cells: TableCell[] = pmCells.map((pmCell, colIndex) => {
      if (rowIndex === 0) {
        const align = pmCell.attrs?.align as AlignType | undefined;
        aligns[colIndex] = align ?? null;
      }
      // Enforce single-line inline cell content even if a cell somehow wraps a paragraph.
      const inlineSource =
        pmCell.content?.[0]?.type === "paragraph"
          ? pmCell.content.flatMap((p) => p.content ?? [])
          : (pmCell.content ?? []);
      return {
        type: "tableCell",
        children: serializeInlineNodes(inlineSource, true),
      };
    });
    return { type: "tableRow", children: cells };
  });

  return {
    type: "table",
    align: aligns.some((a) => a !== null) ? aligns : undefined,
    children: rows,
  };
}

function serializeCallout(node: JSONContent): Blockquote {
  const rawVariant = String(node.attrs?.variant ?? "note").toLowerCase();
  const variant = isCalloutVariant(rawVariant) ? rawVariant : "note";
  const marker = `[!${variant.toUpperCase()}]`;

  const blocks: BlockContent[] = [];
  for (const child of node.content ?? []) {
    const converted = serializeBlockNode(child);
    if (converted) blocks.push(converted as BlockContent);
  }

  // Use an mdast `html` node for `[!VARIANT]` so remark-stringify never escapes `[`.
  if (blocks.length > 0 && blocks[0].type === "paragraph") {
    const firstPara = blocks[0];
    if (firstPara.children.length === 0) {
      firstPara.children = [{ type: "html", value: marker }];
    } else {
      firstPara.children = [
        { type: "html", value: `${marker}\n` },
        ...firstPara.children,
      ];
    }
  } else {
    blocks.unshift({
      type: "paragraph",
      children: [{ type: "html", value: marker }],
    });
  }

  return {
    type: "blockquote",
    children: blocks,
  };
}

function serializeBlockNode(node: JSONContent): RootContent | null {
  switch (node.type) {
    case "paragraph": {
      const children = serializeInlineNodes(node.content);
      const para: Paragraph = { type: "paragraph", children };
      return para;
    }

    case "heading": {
      const rawLevel = Number(node.attrs?.level ?? 1);
      const depth = Math.min(6, Math.max(1, rawLevel)) as 1 | 2 | 3 | 4 | 5 | 6;
      const heading: Heading = {
        type: "heading",
        depth,
        children: serializeInlineNodes(node.content),
      };
      return heading;
    }

    case "blockquote": {
      const children: BlockContent[] = [];
      for (const child of node.content ?? []) {
        const converted = serializeBlockNode(child);
        if (converted) children.push(converted as BlockContent);
      }
      return { type: "blockquote", children };
    }

    case "callout":
      return serializeCallout(node);

    case "bulletList": {
      const items = (node.content ?? []).map((item) => serializeListItem(item));
      const list: List = {
        type: "list",
        ordered: false,
        spread: items.some((i) => Boolean(i.spread)),
        children: items,
      };
      return list;
    }

    case "orderedList": {
      const items = (node.content ?? []).map((item) => serializeListItem(item));
      const list: List = {
        type: "list",
        ordered: true,
        start: Number(node.attrs?.start ?? 1),
        spread: items.some((i) => Boolean(i.spread)),
        children: items,
      };
      return list;
    }

    case "taskList": {
      const items = (node.content ?? []).map((item) =>
        serializeListItem(item, Boolean(item.attrs?.checked)),
      );
      const list: List = {
        type: "list",
        ordered: false,
        spread: items.some((i) => Boolean(i.spread)),
        children: items,
      };
      return list;
    }

    case "codeBlock": {
      const text = (node.content ?? [])
        .map((c) => (c.type === "text" ? (c.text ?? "") : ""))
        .join("");
      const lang =
        typeof node.attrs?.language === "string" &&
        node.attrs.language.trim().length > 0
          ? node.attrs.language.trim()
          : null;
      const meta =
        typeof node.attrs?.meta === "string" &&
        node.attrs.meta.trim().length > 0
          ? node.attrs.meta.trim()
          : null;
      const code: Code = {
        type: "code",
        lang,
        ...(meta ? { meta } : {}),
        value: text,
      };
      return code;
    }

    case "horizontalRule":
      return { type: "thematicBreak" };

    case "table":
      return serializeTable(node);

    case "mathBlock": {
      const value = String(node.attrs?.latex ?? "").replace(/\r\n/g, "\n");
      const meta =
        typeof node.attrs?.meta === "string" &&
        node.attrs.meta.trim().length > 0
          ? node.attrs.meta.trim()
          : null;
      return {
        type: "math",
        ...(meta ? { meta } : {}),
        value,
      };
    }

    case "rawBlock": {
      const value = String(node.attrs?.markdown ?? "");
      if (!value) return null;
      return { type: "html", value };
    }

    default:
      return null;
  }
}

function serializeSingleBlock(
  block: JSONContent,
  activeSerializer = serializer,
): string {
  const converted = serializeBlockNode(block);
  if (!converted) return "";
  const root: Root = { type: "root", children: [converted] };
  return stripTrailingNewlines(activeSerializer.stringify(root));
}

function isUnorderedListType(type?: string): boolean {
  return type === "bulletList" || type === "taskList";
}

function detectUnorderedListMarker(markdown: string): "-" | "*" | "+" | null {
  const match = /^[ \t]*([-*+])[ \t]/.exec(markdown);
  if (!match) return null;
  return match[1] as "-" | "*" | "+";
}

function detectOrderedListMarker(markdown: string): "." | ")" | null {
  const match = /^[ \t]*\d+([.)])[ \t]/.exec(markdown);
  if (!match) return null;
  return match[1] as "." | ")";
}

function matchBlocksWithLcs(
  origKeys: string[],
  currKeys: string[],
): (number | null)[] {
  const m = origKeys.length;
  const n = currKeys.length;
  const matched: (number | null)[] = new Array<number | null>(n).fill(null);

  // Fast-path common prefix and suffix so small edits in large documents stay O(1) in LCS size.
  let prefix = 0;
  while (prefix < m && prefix < n && origKeys[prefix] === currKeys[prefix]) {
    matched[prefix] = prefix;
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < m - prefix &&
    suffix < n - prefix &&
    origKeys[m - 1 - suffix] === currKeys[n - 1 - suffix]
  ) {
    matched[n - 1 - suffix] = m - 1 - suffix;
    suffix += 1;
  }

  const midM = m - prefix - suffix;
  const midN = n - prefix - suffix;

  if (midM > 0 && midN > 0 && midM * midN <= 250_000) {
    const dp = new Int32Array((midM + 1) * (midN + 1));
    const stride = midN + 1;
    for (let i = midM - 1; i >= 0; i -= 1) {
      for (let j = midN - 1; j >= 0; j -= 1) {
        if (origKeys[prefix + i] === currKeys[prefix + j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < midM && j < midN) {
      if (origKeys[prefix + i] === currKeys[prefix + j]) {
        matched[prefix + j] = prefix + i;
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        i += 1;
      } else {
        j += 1;
      }
    }
  }

  // Second pass: preserve reordered untouched blocks (e.g. dragged via DragHandle).
  const usedOrig = new Set<number>();
  for (const idx of matched) {
    if (idx !== null) usedOrig.add(idx);
  }
  const availableByKey = new Map<string, number[]>();
  for (let i = 0; i < m; i += 1) {
    if (usedOrig.has(i)) continue;
    const key = origKeys[i];
    const bucket = availableByKey.get(key);
    if (bucket) {
      bucket.push(i);
    } else {
      availableByKey.set(key, [i]);
    }
  }
  for (let j = 0; j < n; j += 1) {
    if (matched[j] !== null) continue;
    const bucket = availableByKey.get(currKeys[j]);
    if (bucket && bucket.length > 0) {
      matched[j] = bucket.shift() ?? null;
    }
  }

  return matched;
}

export function serializeMarkdownBodyWithPreservation(
  doc: JSONContent,
  blockMap?: BlockPreservationMap | null,
): string {
  if (!blockMap || blockMap.blocks.length === 0) {
    return serializeMarkdownBody(doc);
  }

  const pmBlocks = doc.content ?? [];
  if (
    pmBlocks.length === 0 ||
    (pmBlocks.length === 1 &&
      pmBlocks[0].type === "paragraph" &&
      (!pmBlocks[0].content || pmBlocks[0].content.length === 0))
  ) {
    return "";
  }

  const activeEntries: { block: JSONContent; canonical: string }[] = [];
  for (const block of pmBlocks) {
    const canonical = serializeSingleBlock(block);
    if (canonical.length > 0) {
      activeEntries.push({ block, canonical });
    }
  }
  if (activeEntries.length === 0) {
    return "";
  }

  const origKeys = blockMap.blocks.map((b) => b.canonical);
  const currKeys = activeEntries.map((e) => e.canonical);
  const matched = matchBlocksWithLcs(origKeys, currKeys);

  let out = matched[0] === 0 ? blockMap.leadingWhitespace : "";
  let prevEmitted = "";
  for (let j = 0; j < activeEntries.length; j += 1) {
    const currOrig = matched[j];
    let text =
      currOrig !== null
        ? blockMap.blocks[currOrig].raw
        : activeEntries[j].canonical;

    if (j > 0) {
      const prevOrig = matched[j - 1];
      const prevType = activeEntries[j - 1].block.type;
      const currType = activeEntries[j].block.type;

      // Prevent CommonMark from merging two adjacent lists that share a marker.
      if (isUnorderedListType(prevType) && isUnorderedListType(currType)) {
        const prevMarker = detectUnorderedListMarker(prevEmitted);
        const currMarker = detectUnorderedListMarker(text);
        if (prevMarker && currMarker && prevMarker === currMarker) {
          text = serializeSingleBlock(
            activeEntries[j].block,
            prevMarker === "-" ? altBulletSerializer : serializer,
          );
        }
      } else if (prevType === "orderedList" && currType === "orderedList") {
        const prevMarker = detectOrderedListMarker(prevEmitted);
        const currMarker = detectOrderedListMarker(text);
        if (prevMarker && currMarker && prevMarker === currMarker) {
          text = serializeSingleBlock(
            activeEntries[j].block,
            prevMarker === "." ? altOrderedSerializer : serializer,
          );
        }
      }

      if (prevOrig !== null && currOrig !== null && currOrig === prevOrig + 1) {
        out += blockMap.blocks[currOrig].separatorBefore || "\n\n";
      } else {
        out += "\n\n";
      }
    }
    out += text;
    prevEmitted = text;
  }

  const lastOrig = matched[activeEntries.length - 1];
  if (
    lastOrig === blockMap.blocks.length - 1 &&
    blockMap.trailingWhitespace.length > 0
  ) {
    out += blockMap.trailingWhitespace;
  } else {
    out += "\n";
  }

  return out;
}

export function serializeMarkdownBody(doc: JSONContent): string {
  const blocks = doc.content ?? [];
  if (
    blocks.length === 0 ||
    (blocks.length === 1 &&
      blocks[0].type === "paragraph" &&
      (!blocks[0].content || blocks[0].content.length === 0))
  ) {
    return "";
  }

  const children: RootContent[] = [];
  for (const block of blocks) {
    const converted = serializeBlockNode(block);
    if (converted) children.push(converted);
  }

  const root: Root = { type: "root", children };
  return serializer.stringify(root);
}
