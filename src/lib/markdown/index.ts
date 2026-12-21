import type { JSONContent } from "@tiptap/core";
import type { Heading, PhrasingContent, Root, RootContent } from "mdast";
import { serializeMarkdownBodyWithPreservation } from "./block-preservation";
import { serializeMarkdownBody } from "./doc-to-mdast";
import {
  parseMarkdownBody,
  parseMarkdownBodyWithBlocks,
  type BlockPreservationMap,
  type BlockSnapshot,
} from "./mdast-to-doc";
import {
  joinFrontmatter,
  splitFrontmatter,
  type LineEnding,
} from "./frontmatter";
import { slugifyHeading, type HeadingItem } from "./paths";
import { parser } from "./remark-processors";

export interface ParsedMarkdownDocument {
  rawFrontmatter: string | null;
  frontmatterData: Record<string, unknown>;
  frontmatterError: string | null;
  lineEnding: LineEnding;
  doc: JSONContent;
  blockMap: BlockPreservationMap;
}

export function parseMarkdownDocument(raw: string): ParsedMarkdownDocument {
  const split = splitFrontmatter(raw);
  const { doc, blockMap } = parseMarkdownBodyWithBlocks(split.body);
  return {
    rawFrontmatter: split.rawFrontmatter,
    frontmatterData: split.data,
    frontmatterError: split.parseError,
    lineEnding: split.lineEnding,
    doc,
    blockMap,
  };
}

export function serializeMarkdownDocument(params: {
  doc: JSONContent;
  rawFrontmatter: string | null;
  lineEnding: LineEnding;
  blockMap?: BlockPreservationMap | null;
}): string {
  const body = params.blockMap
    ? serializeMarkdownBodyWithPreservation(params.doc, params.blockMap)
    : serializeMarkdownBody(params.doc);
  return joinFrontmatter(params.rawFrontmatter, body, params.lineEnding);
}

function collectMdastHeadingText(node: RootContent | PhrasingContent): string {
  if (
    (node.type === "text" ||
      node.type === "inlineCode" ||
      (node as { type: string }).type === "inlineMath") &&
    "value" in node &&
    typeof node.value === "string"
  ) {
    return node.value;
  }
  if (node.type === "break") return " ";
  if ("children" in node && Array.isArray(node.children)) {
    return (node.children as PhrasingContent[])
      .map(collectMdastHeadingText)
      .join("");
  }
  return "";
}

export function extractMarkdownOutline(raw: string): HeadingItem[] {
  const split = splitFrontmatter(raw);
  const normalized = (
    split.body.startsWith("\uFEFF") ? split.body.slice(1) : split.body
  ).replace(/\r\n/g, "\n");
  if (!normalized.trim()) return [];

  const root = parser.parse(normalized) as Root;
  const items: HeadingItem[] = [];
  const seenSlugs = new Map<string, number>();
  let index = 0;

  const visit = (node: Root | RootContent) => {
    if (node.type === "heading") {
      const heading = node as Heading;
      const text = heading.children
        .map(collectMdastHeadingText)
        .join("")
        .trim();
      if (text) {
        items.push({
          id: `heading-${index}`,
          slug: slugifyHeading(text, seenSlugs),
          level: heading.depth,
          text,
          index,
        });
      }
      index += 1;
      return;
    }
    if ("children" in node && Array.isArray(node.children)) {
      for (const child of node.children as RootContent[]) {
        visit(child);
      }
    }
  };

  visit(root);
  return items;
}

export {
  parseMarkdownBody,
  parseMarkdownBodyWithBlocks,
  serializeMarkdownBody,
  serializeMarkdownBodyWithPreservation,
  splitFrontmatter,
  joinFrontmatter,
};
export {
  extractOutline,
  findOutlineHeadingByAnchor,
  slugifyHeading,
  slugifyHeadingBase,
  computeReadingStats,
  joinVaultDiskPath,
  resolveVaultImagePath,
  resolveVaultRelativeImagePath,
  resolveVaultMarkdownLink,
  type HeadingItem,
  type ReadingStats,
  type ResolvedMarkdownLink,
} from "./paths";
export type { LineEnding, FrontmatterSplit } from "./frontmatter";
export type { BlockPreservationMap, BlockSnapshot };
