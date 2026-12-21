import type { JSONContent } from "@tiptap/core";
import { parseMarkdownBody } from "@/lib/markdown";
import type { TableColumnAlign } from "./markdown-table";

interface MarkSpec {
  type: "bold" | "italic" | "strike" | "code" | "link";
  attrs?: Record<string, unknown>;
}

interface ParsedHtmlElement {
  kind: "element";
  tag: string;
  attrs: Record<string, string>;
  children: ParsedHtmlNode[];
}

interface ParsedHtmlText {
  kind: "text";
  value: string;
}

type ParsedHtmlNode = ParsedHtmlElement | ParsedHtmlText;

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const SKIPPED_HTML_TAGS = new Set([
  "script",
  "style",
  "head",
  "meta",
  "title",
  "noscript",
  "colgroup",
  "col",
]);

const BLOCK_BOUNDARY_TAGS = new Set([
  "p",
  "div",
  "li",
  "ul",
  "ol",
  "blockquote",
  "pre",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "section",
  "article",
  "header",
  "footer",
]);

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  rarr: "→",
  larr: "←",
  times: "×",
  divide: "÷",
  plusmn: "±",
  euro: "€",
  pound: "£",
  yen: "¥",
  bull: "•",
  middot: "·",
  deg: "°",
  copy: "©",
  reg: "®",
  trade: "™",
};

function decodeHtmlEntities(input: string): string {
  if (!input.includes("&")) return input;
  return input.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g,
    (full, dec?: string, hex?: string, named?: string) => {
      if (dec) {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code > 0
          ? String.fromCodePoint(code)
          : full;
      }
      if (hex) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0
          ? String.fromCodePoint(code)
          : full;
      }
      if (named) {
        const mapped =
          NAMED_HTML_ENTITIES[named] ??
          NAMED_HTML_ENTITIES[named.toLowerCase()];
        return mapped ?? full;
      }
      return full;
    },
  );
}

function parseTagAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrSource)) !== null) {
    const name = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[name] = decodeHtmlEntities(rawVal);
  }
  return attrs;
}

function domElementToParsed(el: Element): ParsedHtmlElement {
  const attrs: Record<string, string> = {};
  for (let i = 0; i < el.attributes.length; i += 1) {
    const attr = el.attributes[i];
    attrs[attr.name.toLowerCase()] = attr.value;
  }
  const children: ParsedHtmlNode[] = [];
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const child = el.childNodes[i];
    if (child.nodeType === 3) {
      const value = child.nodeValue ?? "";
      if (value.length > 0) {
        children.push({ kind: "text", value });
      }
    } else if (child.nodeType === 1) {
      children.push(domElementToParsed(child as Element));
    }
  }
  return {
    kind: "element",
    tag: el.tagName.toLowerCase(),
    attrs,
    children,
  };
}

function parseHtmlFragment(html: string): ParsedHtmlElement {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return {
      kind: "element",
      tag: "root",
      attrs: {},
      children: domElementToParsed(doc.body).children,
    };
  }

  // Headless Node fallback for integration tests without browser DOMParser.
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!DOCTYPE[^>]*>/gi, "");
  const root: ParsedHtmlElement = {
    kind: "element",
    tag: "root",
    attrs: {},
    children: [],
  };
  const stack: ParsedHtmlElement[] = [root];

  const tokenRegex =
    /<\/?([a-zA-Z][a-zA-Z0-9:-]*)(\s(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      const rawText = cleaned.slice(lastIndex, match.index);
      const text = decodeHtmlEntities(rawText);
      if (text.length > 0) {
        stack[stack.length - 1].children.push({ kind: "text", value: text });
      }
    }
    lastIndex = tokenRegex.lastIndex;

    const fullToken = match[0];
    const tag = match[1].toLowerCase();
    const isClosing = fullToken.startsWith("</");
    const isSelfClosing = fullToken.endsWith("/>") || VOID_HTML_TAGS.has(tag);

    if (isClosing) {
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    // Implicitly close sibling table cells/rows when unclosed HTML omits `</td>` or `</tr>`.
    if (tag === "td" || tag === "th") {
      const top = stack[stack.length - 1];
      if (top.tag === "td" || top.tag === "th") {
        stack.pop();
      }
    } else if (tag === "tr") {
      while (stack.length > 1) {
        const topTag = stack[stack.length - 1].tag;
        if (topTag === "td" || topTag === "th" || topTag === "tr") {
          stack.pop();
        } else {
          break;
        }
      }
    }

    const el: ParsedHtmlElement = {
      kind: "element",
      tag,
      attrs: parseTagAttributes(match[2] ?? ""),
      children: [],
    };
    stack[stack.length - 1].children.push(el);
    if (!isSelfClosing) {
      stack.push(el);
    }
  }

  if (lastIndex < cleaned.length) {
    const text = decodeHtmlEntities(cleaned.slice(lastIndex));
    if (text.length > 0) {
      stack[stack.length - 1].children.push({ kind: "text", value: text });
    }
  }

  return root;
}

function parseAlignFromAttrs(attrs: Record<string, string>): TableColumnAlign {
  const dataAlign = (attrs["data-align"] ?? "").trim().toLowerCase();
  if (dataAlign === "left" || dataAlign === "center" || dataAlign === "right") {
    return dataAlign;
  }
  const style = attrs.style ?? "";
  const styleMatch = /text-align\s*:\s*(left|center|right)\b/i.exec(style);
  if (styleMatch) {
    return styleMatch[1].toLowerCase() as TableColumnAlign;
  }
  const alignAttr = (attrs.align ?? "").trim().toLowerCase();
  if (alignAttr === "left" || alignAttr === "center" || alignAttr === "right") {
    return alignAttr;
  }
  return null;
}

function extractStandaloneTableElement(
  root: ParsedHtmlElement,
): ParsedHtmlElement | null {
  const tables: ParsedHtmlElement[] = [];
  let hasNonWhitespaceOutsideTable = false;

  const visit = (node: ParsedHtmlNode, insideTable: boolean) => {
    if (node.kind === "text") {
      if (
        !insideTable &&
        node.value.replace(/\u00A0/g, " ").trim().length > 0
      ) {
        hasNonWhitespaceOutsideTable = true;
      }
      return;
    }
    if (SKIPPED_HTML_TAGS.has(node.tag)) return;
    if (node.tag === "table") {
      if (!insideTable) {
        tables.push(node);
      }
      for (const child of node.children) {
        visit(child, true);
      }
      return;
    }
    for (const child of node.children) {
      visit(child, insideTable);
    }
  };

  for (const child of root.children) {
    visit(child, false);
  }

  if (tables.length !== 1 || hasNonWhitespaceOutsideTable) {
    return null;
  }
  return tables[0];
}

function collectDirectTableRows(
  tableEl: ParsedHtmlElement,
): ParsedHtmlElement[] {
  const rows: ParsedHtmlElement[] = [];
  const walkSection = (el: ParsedHtmlElement) => {
    for (const child of el.children) {
      if (child.kind !== "element") continue;
      if (child.tag === "tr") {
        rows.push(child);
      } else if (
        child.tag === "thead" ||
        child.tag === "tbody" ||
        child.tag === "tfoot"
      ) {
        walkSection(child);
      }
    }
  };
  walkSection(tableEl);
  return rows;
}

function marksEqual(a?: MarkSpec[], b?: MarkSpec[]): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i += 1) {
    if (listA[i].type !== listB[i].type) return false;
    if (
      JSON.stringify(listA[i].attrs ?? null) !==
      JSON.stringify(listB[i].attrs ?? null)
    ) {
      return false;
    }
  }
  return true;
}

function normalizeInlineNodes(nodes: JSONContent[]): JSONContent[] {
  const merged: JSONContent[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      const normalizedText = (node.text ?? "")
        .replace(/\u00A0/g, " ")
        .replace(/[\r\n\t]+/g, " ")
        .replace(/ {2,}/g, " ");
      if (normalizedText.length === 0) continue;
      const marks = node.marks as MarkSpec[] | undefined;
      const prev = merged[merged.length - 1];
      if (
        prev &&
        prev.type === "text" &&
        marksEqual(prev.marks as MarkSpec[] | undefined, marks)
      ) {
        prev.text = `${prev.text ?? ""}${normalizedText}`.replace(
          / {2,}/g,
          " ",
        );
      } else {
        merged.push(
          marks && marks.length > 0
            ? { type: "text", text: normalizedText, marks }
            : { type: "text", text: normalizedText },
        );
      }
    } else {
      merged.push(node);
    }
  }

  // Trim leading and trailing plain whitespace inside a cell.
  while (merged.length > 0) {
    const first = merged[0];
    if (first.type !== "text") break;
    const trimmed = (first.text ?? "").replace(/^ +/, "");
    if (trimmed.length === 0) {
      merged.shift();
    } else {
      first.text = trimmed;
      break;
    }
  }
  while (merged.length > 0) {
    const last = merged[merged.length - 1];
    if (last.type !== "text") break;
    const trimmed = (last.text ?? "").replace(/ +$/, "");
    if (trimmed.length === 0) {
      merged.pop();
    } else {
      last.text = trimmed;
      break;
    }
  }

  return merged;
}

function extractInlineFromHtmlCell(cellEl: ParsedHtmlElement): JSONContent[] {
  const raw: JSONContent[] = [];

  const pushSpace = () => {
    if (raw.length === 0) return;
    const last = raw[raw.length - 1];
    if (last.type === "text" && (last.text ?? "").endsWith(" ")) return;
    raw.push({ type: "text", text: " " });
  };

  const withMark = (marks: MarkSpec[], next: MarkSpec): MarkSpec[] => {
    if (marks.some((m) => m.type === next.type)) return marks;
    return [...marks, next];
  };

  const walk = (nodes: ParsedHtmlNode[], marks: MarkSpec[]) => {
    for (const node of nodes) {
      if (node.kind === "text") {
        const clean = node.value.replace(/\s+/g, " ");
        if (clean.length > 0) {
          raw.push(
            marks.length > 0
              ? { type: "text", text: clean, marks: [...marks] }
              : { type: "text", text: clean },
          );
        }
        continue;
      }

      if (SKIPPED_HTML_TAGS.has(node.tag)) continue;

      if (node.tag === "br") {
        pushSpace();
        continue;
      }

      if (node.tag === "img") {
        const src = (node.attrs.src ?? "").trim();
        if (src && !src.startsWith("data:")) {
          const imgNode: JSONContent = {
            type: "image",
            attrs: {
              src,
              alt: node.attrs.alt ?? "",
              title: node.attrs.title ?? null,
            },
          };
          if (marks.length > 0) {
            imgNode.marks = [...marks];
          }
          raw.push(imgNode);
        }
        continue;
      }

      let nextMarks = marks;
      const style = (node.attrs.style ?? "").toLowerCase();

      if (
        node.tag === "strong" ||
        node.tag === "b" ||
        /font-weight\s*:\s*(bold|[6-9]00)\b/.test(style)
      ) {
        nextMarks = withMark(nextMarks, { type: "bold" });
      }
      if (
        node.tag === "em" ||
        node.tag === "i" ||
        /font-style\s*:\s*italic\b/.test(style)
      ) {
        nextMarks = withMark(nextMarks, { type: "italic" });
      }
      if (
        node.tag === "s" ||
        node.tag === "del" ||
        node.tag === "strike" ||
        /text-decoration[^;]*line-through/.test(style)
      ) {
        nextMarks = withMark(nextMarks, { type: "strike" });
      }
      if (node.tag === "code") {
        const codeText = collectPlainText(node)
          .replace(/\u00A0/g, " ")
          .replace(/[\r\n\t]+/g, " ")
          .trim();
        if (codeText.length > 0) {
          raw.push({
            type: "text",
            text: codeText,
            marks: withMark(nextMarks, { type: "code" }),
          });
        }
        continue;
      }
      if (node.tag === "a") {
        const href = (node.attrs.href ?? "").trim();
        if (href && !/^javascript:/i.test(href)) {
          nextMarks = withMark(nextMarks, {
            type: "link",
            attrs: {
              href,
              title: node.attrs.title ?? null,
            },
          });
        }
      }

      const isBlock = BLOCK_BOUNDARY_TAGS.has(node.tag);
      if (isBlock) {
        pushSpace();
      }
      walk(node.children, nextMarks);
      if (isBlock) {
        pushSpace();
      }
    }
  };

  walk(cellEl.children, []);
  return normalizeInlineNodes(raw);
}

function collectPlainText(el: ParsedHtmlElement): string {
  let out = "";
  for (const child of el.children) {
    if (child.kind === "text") {
      out += child.value;
    } else if (child.tag === "br") {
      out += " ";
    } else if (!SKIPPED_HTML_TAGS.has(child.tag)) {
      out += collectPlainText(child);
    }
  }
  return out;
}

export function parseHtmlTableToInlineTable(html: string): JSONContent | null {
  if (!html || !/<table[\s>]/i.test(html)) return null;

  const root = parseHtmlFragment(html);
  const tableEl = extractStandaloneTableElement(root);
  if (!tableEl) return null;

  const trElements = collectDirectTableRows(tableEl);
  if (trElements.length === 0) return null;

  interface CellSlot {
    content: JSONContent[];
    align: TableColumnAlign;
  }

  const grid: (CellSlot | null)[][] = [];
  const pendingRowspans: { remaining: number; align: TableColumnAlign }[] = [];

  for (const tr of trElements) {
    const rowSlots: (CellSlot | null)[] = [];
    let colCursor = 0;

    const consumePendingSpans = () => {
      while (
        colCursor < pendingRowspans.length &&
        pendingRowspans[colCursor] &&
        pendingRowspans[colCursor].remaining > 0
      ) {
        const span = pendingRowspans[colCursor];
        rowSlots.push({ content: [], align: span.align });
        span.remaining -= 1;
        colCursor += 1;
      }
    };

    consumePendingSpans();

    for (const child of tr.children) {
      if (
        child.kind !== "element" ||
        (child.tag !== "td" && child.tag !== "th")
      ) {
        continue;
      }
      consumePendingSpans();

      const colspan = Math.min(
        32,
        Math.max(1, Number.parseInt(child.attrs.colspan ?? "1", 10) || 1),
      );
      const rowspan = Math.min(
        128,
        Math.max(1, Number.parseInt(child.attrs.rowspan ?? "1", 10) || 1),
      );
      const align = parseAlignFromAttrs(child.attrs);
      const content = extractInlineFromHtmlCell(child);

      for (let c = 0; c < colspan; c += 1) {
        rowSlots.push({
          content: c === 0 ? content : [],
          align,
        });
        if (rowspan > 1) {
          pendingRowspans[colCursor] = { remaining: rowspan - 1, align };
        }
        colCursor += 1;
      }
    }

    consumePendingSpans();
    if (rowSlots.length > 0) {
      grid.push(rowSlots);
    }
  }

  const colCount = grid.reduce((max, row) => Math.max(max, row.length), 0);
  if (grid.length === 0 || colCount === 0) return null;

  // Ensure GFM compatibility: always emit at least 1 header row + 1 body row.
  if (grid.length === 1) {
    grid.push(
      Array.from({ length: colCount }, () => ({ content: [], align: null })),
    );
  }

  const columnAligns: TableColumnAlign[] = Array.from(
    { length: colCount },
    (_, colIdx) => {
      for (const row of grid) {
        const align = row[colIdx]?.align ?? null;
        if (align) return align;
      }
      return null;
    },
  );

  const pmRows: JSONContent[] = grid.map((row, rowIdx) => {
    const cellType = rowIdx === 0 ? "tableHeader" : "tableCell";
    const cells: JSONContent[] = Array.from(
      { length: colCount },
      (_, colIdx) => {
        const slot = row[colIdx];
        const align = columnAligns[colIdx];
        const cell: JSONContent = {
          type: cellType,
          attrs: { align },
        };
        if (slot && slot.content.length > 0) {
          cell.content = slot.content;
        }
        return cell;
      },
    );
    return {
      type: "tableRow",
      content: cells,
    };
  });

  return {
    type: "table",
    content: pmRows,
  };
}

// Parse Excel / Numbers / Google Sheets tab-separated grid (including quoted multiline cells).
function parseTsvGrid(text: string): string[][] | null {
  if (!text.includes("\t")) return null;
  const normalized = text.replace(/\r\n?/g, "\n");
  if (!normalized.includes("\n")) return null;

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;
  let atCellStart = true;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];

    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (atCellStart && ch === '"') {
      inQuotes = true;
      atCellStart = false;
      continue;
    }

    if (ch === "\t") {
      currentRow.push(currentCell);
      currentCell = "";
      atCellStart = true;
      continue;
    }

    if (ch === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      atCellStart = true;
      continue;
    }

    currentCell += ch;
    atCellStart = false;
  }

  if (inQuotes) {
    // Unbalanced quote: fall back to literal line/tab splitting.
    const rawLines = normalized.split("\n");
    if (rawLines[rawLines.length - 1] === "") {
      rawLines.pop();
    }
    return rawLines.map((line) => line.split("\t"));
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  // Drop a single trailing empty row produced by a trailing newline on clipboard data.
  if (
    rows.length > 1 &&
    rows[rows.length - 1].length === 1 &&
    rows[rows.length - 1][0] === ""
  ) {
    rows.pop();
  }

  return rows;
}

function isLikelyTsvTableGrid(rows: string[][]): boolean {
  if (rows.length < 2) return false;

  // Reject indented code/prose where tabs only appear as leading indentation (`^\t+...`).
  const rowsWithInternalTabs = rows.filter((r) => r.length >= 2);
  if (rowsWithInternalTabs.length < 2) return false;
  if (rowsWithInternalTabs.length < Math.ceil(rows.length * 0.75)) return false;

  // If every row's first column is empty (i.e. leading `\t` indentation on code lines), reject.
  const allLeadingTabIndented = rows.every(
    (r) => r.length >= 2 && r[0].trim() === "",
  );
  if (allLeadingTabIndented) return false;

  const colCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
  return colCount >= 2;
}

function parseTsvCellInline(
  rawCell: string,
  flattenBlocks: (blocks: JSONContent[]) => JSONContent[],
): JSONContent[] {
  const singleLine = rawCell
    .replace(/\u00A0/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  if (!singleLine) return [];

  // Prevent leading list/heading/blockquote/hr/unclosed-fence/unclosed-math prefixes inside a spreadsheet cell from parsing as block syntax.
  const escapedBlockTrigger = singleLine
    .replace(/^([#>]|[-*+](?=\s)|`{3,}(?!.*`)|~{3,}|\$\$(?!.*\$\$))/, "\\$1")
    .replace(/^([-*_])(?:\s*\1){2,}$/, "\\$&")
    .replace(/^(\d+)([.)])(?=\s)/, "$1\\$2");

  try {
    const doc = parseMarkdownBody(escapedBlockTrigger);
    if (doc.content && doc.content.length > 0) {
      const inline = normalizeInlineNodes(flattenBlocks(doc.content));
      if (inline.length > 0) {
        return inline;
      }
    }
  } catch {
    // Fall back to plain text if Markdown parsing fails.
  }

  return [{ type: "text", text: singleLine }];
}

export function parseTsvToInlineTable(
  text: string,
  flattenBlocks: (blocks: JSONContent[]) => JSONContent[],
): JSONContent | null {
  if (!text) return null;
  const rows = parseTsvGrid(text);
  if (!rows || !isLikelyTsvTableGrid(rows)) return null;

  const colCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
  if (colCount < 2) return null;

  const pmRows: JSONContent[] = rows.map((row, rowIdx) => {
    const cellType = rowIdx === 0 ? "tableHeader" : "tableCell";
    const cells: JSONContent[] = Array.from(
      { length: colCount },
      (_, colIdx) => {
        const content = parseTsvCellInline(row[colIdx] ?? "", flattenBlocks);
        const cell: JSONContent = {
          type: cellType,
          attrs: { align: null },
        };
        if (content.length > 0) {
          cell.content = content;
        }
        return cell;
      },
    );
    return {
      type: "tableRow",
      content: cells,
    };
  });

  return {
    type: "table",
    content: pmRows,
  };
}
