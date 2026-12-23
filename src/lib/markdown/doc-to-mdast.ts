import type { JSONContent } from "@tiptap/core";
import type {
  AlignType,
  BlockContent,
  Blockquote,
  Code,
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
import { isCalloutVariant } from "@/components/md-editor/callout-variants";
import {
  serializer,
  stripTrailingNewlines,
  type MarkSpec,
} from "./remark-processors";

const MARK_ORDER = ["link", "bold", "italic", "strike", "code"] as const;

function markKey(mark: MarkSpec): string {
  if (mark.type === "link") {
    return `link:${String(mark.attrs?.href ?? "")}:${String(mark.attrs?.title ?? "")}`;
  }
  return mark.type;
}

function sameMarks(a: readonly MarkSpec[], b: readonly MarkSpec[]): boolean {
  return (
    a.length === b.length &&
    a.every((mark, idx) => markKey(mark) === markKey(b[idx]))
  );
}

function escapeUnescapedPipes(value: string): string {
  return value.replace(/(\\*)\|/g, (full, slashes: string) =>
    slashes.length % 2 === 0 ? `${slashes}\\|` : full,
  );
}

function sortMarks(marks: MarkSpec[] | undefined): MarkSpec[] {
  if (!marks || marks.length === 0) return [];
  return [...marks].sort((a, b) => {
    const ia = MARK_ORDER.indexOf(a.type as (typeof MARK_ORDER)[number]);
    const ib = MARK_ORDER.indexOf(b.type as (typeof MARK_ORDER)[number]);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

function isBoundaryBreakNode(node: PhrasingContent): boolean {
  return (
    node.type === "break" || (node.type === "html" && node.value === "<br>")
  );
}

function wrapWithBoundarySpaces(
  children: PhrasingContent[],
  wrap: (inner: PhrasingContent[]) => PhrasingContent,
): PhrasingContent[] {
  if (children.length === 0) return [];
  const cloned = children.map((c) => ({ ...c }));
  const leadingNodes: PhrasingContent[] = [];
  const trailingNodes: PhrasingContent[] = [];

  while (cloned.length > 0) {
    const first = cloned[0];
    if (isBoundaryBreakNode(first)) {
      leadingNodes.push(cloned.shift()!);
      continue;
    }
    if (first.type === "text") {
      const m = /^(\s+)/.exec(first.value);
      if (m) {
        leadingNodes.push({ type: "text", value: m[1] });
        first.value = first.value.slice(m[1].length);
        if (!first.value) {
          cloned.shift();
          continue;
        }
      }
    }
    break;
  }

  while (cloned.length > 0) {
    const last = cloned[cloned.length - 1];
    if (isBoundaryBreakNode(last)) {
      trailingNodes.unshift(cloned.pop()!);
      continue;
    }
    if (last.type === "text") {
      const trimmed = last.value.trimEnd();
      if (trimmed.length < last.value.length) {
        trailingNodes.unshift({
          type: "text",
          value: last.value.slice(trimmed.length),
        });
        last.value = trimmed;
        if (!last.value) {
          cloned.pop();
          continue;
        }
      }
    }
    break;
  }

  const filtered = cloned.filter(
    (item) => !(item.type === "text" && item.value === ""),
  );

  const result: PhrasingContent[] = [...leadingNodes];
  if (filtered.length > 0) result.push(wrap(filtered));
  result.push(...trailingNodes);
  return result;
}

function serializeLeafInline(
  node: JSONContent,
  inTableCell = false,
  followedByDigit = false,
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
      value = escapeUnescapedPipes(value);
    }
    const endsWithOddBackslash = /(?:^|[^\\])(?:\\\\)*\\$/.test(value);
    if (endsWithOddBackslash && !value.includes("$$")) {
      return [{ type: "html", value: `$$ ${value} $$` }];
    }
    if (followedByDigit && !value.includes("$")) {
      return [{ type: "html", value: `$$${value}$$` }];
    }
    return [{ type: "inlineMath", value }];
  }
  if (node.type === "rawInline") {
    let value = String(node.attrs?.markdown ?? "");
    if (!value) return [];
    if (inTableCell) {
      value = escapeUnescapedPipes(value);
    }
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
    followedByDigit: boolean;
  }

  const sortedMarks = nodes.map((node) => sortMarks(node.marks));
  const items: AnnotatedNode[] = nodes.map((node, idx) => ({
    node,
    marks: sortedMarks[idx],
    followedByDigit:
      idx + 1 < nodes.length &&
      nodes[idx + 1]?.type === "text" &&
      /^[0-9]/.test(nodes[idx + 1]?.text ?? "") &&
      sameMarks(sortedMarks[idx], sortedMarks[idx + 1]),
  }));

  const build = (slice: AnnotatedNode[], depth: number): PhrasingContent[] => {
    const out: PhrasingContent[] = [];
    let i = 0;

    while (i < slice.length) {
      const current = slice[i];
      const activeMark = current.marks[depth];

      if (!activeMark) {
        out.push(
          ...serializeLeafInline(
            current.node,
            inTableCell,
            current.followedByDigit,
          ),
        );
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
  if (typeof checked !== "boolean") {
    while (
      children.length > 1 &&
      children[0].type === "paragraph" &&
      children[0].children.length === 0
    ) {
      children.shift();
    }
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

  while (
    blocks.length > 1 &&
    blocks[0].type === "paragraph" &&
    blocks[0].children.length === 0
  ) {
    blocks.shift();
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

export function serializeBlockNode(node: JSONContent): RootContent | null {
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
      // CommonMark parses the first info-string token as `lang`, so `meta` requires a non-empty `lang`.
      const effectiveLang = lang ?? (meta ? "text" : null);
      const code: Code = {
        type: "code",
        lang: effectiveLang,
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
      const value = String(node.attrs?.markdown ?? "").trimEnd();
      if (!value) return null;
      return { type: "html", value };
    }

    default:
      return null;
  }
}

export function serializeSingleBlock(
  block: JSONContent,
  activeSerializer = serializer,
): string {
  const converted = serializeBlockNode(block);
  if (!converted) return "";
  const root: Root = { type: "root", children: [converted] };
  return stripTrailingNewlines(activeSerializer.stringify(root));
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
