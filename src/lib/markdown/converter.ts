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
} from "@/components/richer-editor/callout-variants";

type MarkSpec = NonNullable<JSONContent["marks"]>[number];

const ALERT_HEADER_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|$)/i;

const parser = unified().use(remarkParse).use(remarkGfm);
const serializer = unified().use(remarkGfm).use(remarkStringify, {
  bullet: "-",
  emphasis: "*",
  strong: "*",
  rule: "-",
  fence: "`",
  fences: true,
  listItemIndent: "one",
  tightDefinitions: true,
});

function sliceRaw(
  source: string,
  node: {
    position?: { start?: { offset?: number }; end?: { offset?: number } };
  },
  fallback = "",
): string {
  const start = node.position?.start?.offset;
  const end = node.position?.end?.offset;
  if (typeof start === "number" && typeof end === "number" && end >= start) {
    return source.slice(start, end);
  }
  return fallback;
}

function parseAlertFromBlockquote(
  node: Blockquote,
  source: string,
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
    const content = convertPhrasingList(nextFirstInlines, source, []);
    blocks.push(
      content.length > 0
        ? { type: "paragraph", content }
        : { type: "paragraph" },
    );
  }

  for (const child of node.children.slice(1)) {
    const converted = convertBlockNode(child, source);
    if (converted) blocks.push(converted);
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
  source: string,
): JSONContent[] {
  const blocks: JSONContent[] = [];
  for (const child of item.children) {
    const converted = convertBlockNode(child, source);
    if (converted) blocks.push(converted);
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

function convertTable(node: Table, source: string): JSONContent {
  const aligns = node.align ?? [];
  const rows: JSONContent[] = node.children.map((row, rowIndex) => {
    const isHeader = rowIndex === 0;
    const cells: JSONContent[] = row.children.map((cell, colIndex) => {
      const content = convertPhrasingList(cell.children, source, []);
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
  source: string,
): JSONContent | null {
  switch (node.type) {
    case "paragraph": {
      const content = convertPhrasingList(node.children, source, []);
      return content.length > 0
        ? { type: "paragraph", content }
        : { type: "paragraph" };
    }

    case "heading": {
      const content = convertPhrasingList(node.children, source, []);
      const heading: JSONContent = {
        type: "heading",
        attrs: { level: node.depth },
      };
      if (content.length > 0) {
        heading.content = content;
      }
      return heading;
    }

    case "blockquote": {
      const alert = parseAlertFromBlockquote(node, source);
      if (alert) return alert;

      const content = node.children
        .map((child) => convertBlockNode(child, source))
        .filter((item): item is JSONContent => item !== null);
      return {
        type: "blockquote",
        content: content.length > 0 ? content : [{ type: "paragraph" }],
      };
    }

    case "list": {
      const isTaskList =
        !node.ordered &&
        node.children.length > 0 &&
        node.children.every((item) => typeof item.checked === "boolean");

      if (isTaskList) {
        return {
          type: "taskList",
          content: node.children.map((item) => ({
            type: "taskItem",
            attrs: { checked: Boolean(item.checked) },
            content: convertListItemChildren(item, source),
          })),
        };
      }

      if (node.ordered) {
        return {
          type: "orderedList",
          attrs: { start: node.start ?? 1 },
          content: node.children.map((item) => ({
            type: "listItem",
            content: convertListItemChildren(item, source),
          })),
        };
      }

      return {
        type: "bulletList",
        content: node.children.map((item) => ({
          type: "listItem",
          content: convertListItemChildren(item, source),
        })),
      };
    }

    case "code": {
      const codeNode: JSONContent = {
        type: "codeBlock",
        attrs: { language: node.lang ?? null },
      };
      if (node.value.length > 0) {
        codeNode.content = [{ type: "text", text: node.value }];
      }
      return codeNode;
    }

    case "thematicBreak":
      return { type: "horizontalRule" };

    case "table":
      return convertTable(node, source);

    case "html": {
      const markdown = node.value.trimEnd();
      return { type: "rawBlock", attrs: { markdown } };
    }

    default: {
      const markdown = sliceRaw(source, node).trimEnd();
      if (!markdown) return null;
      return { type: "rawBlock", attrs: { markdown } };
    }
  }
}

function convertPhrasingList(
  nodes: PhrasingContent[],
  source: string,
  marks: MarkSpec[],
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
          ...convertPhrasingList(node.children, source, [
            ...marks,
            { type: "bold" },
          ]),
        );
        break;

      case "emphasis":
        out.push(
          ...convertPhrasingList(node.children, source, [
            ...marks,
            { type: "italic" },
          ]),
        );
        break;

      case "delete":
        out.push(
          ...convertPhrasingList(node.children, source, [
            ...marks,
            { type: "strike" },
          ]),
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

      case "link": {
        const linkMark: MarkSpec = {
          type: "link",
          attrs: {
            href: node.url,
            title: node.title ?? null,
          },
        };
        out.push(
          ...convertPhrasingList(node.children, source, [...marks, linkMark]),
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

      case "break":
        out.push({ type: "hardBreak" });
        break;

      case "html":
        out.push({ type: "rawInline", attrs: { markdown: node.value } });
        break;

      default: {
        const markdown = sliceRaw(source, node);
        if (markdown) {
          out.push({ type: "rawInline", attrs: { markdown } });
        }
        break;
      }
    }
  }

  return out;
}

export function parseMarkdownBody(body: string): JSONContent {
  if (!body.trim()) {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }

  const root = parser.parse(body) as Root;
  const content: JSONContent[] = [];

  for (const child of root.children) {
    const converted = convertBlockNode(child, body);
    if (converted) content.push(converted);
  }

  if (content.length === 0) {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }

  return { type: "doc", content };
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
    const m = /(\s+)$/.exec(last.value);
    if (m) {
      trailing = m[1];
      last.value = last.value.slice(0, last.value.length - trailing.length);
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

function serializeLeafInline(node: JSONContent): PhrasingContent[] {
  if (node.type === "text") {
    const text = node.text ?? "";
    if (!text) return [];
    return [{ type: "text", value: text }];
  }
  if (node.type === "hardBreak") {
    return [{ type: "break" }];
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
  if (node.type === "rawInline") {
    const value = String(node.attrs?.markdown ?? "");
    if (!value) return [];
    const html: Html = { type: "html", value };
    return [html];
  }
  return [];
}

function serializeInlineNodes(nodes?: JSONContent[]): PhrasingContent[] {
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
        out.push(...serializeLeafInline(current.node));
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
        children: serializeInlineNodes(inlineSource),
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
      const code: Code = { type: "code", lang, value: text };
      return code;
    }

    case "horizontalRule":
      return { type: "thematicBreak" };

    case "table":
      return serializeTable(node);

    case "rawBlock": {
      const value = String(node.attrs?.markdown ?? "");
      if (!value) return null;
      return { type: "html", value };
    }

    default:
      return null;
  }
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
