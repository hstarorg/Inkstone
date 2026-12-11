import type { JSONContent } from "@tiptap/core";
import {
  parseMarkdownBody,
  parseMarkdownBodyWithBlocks,
  serializeMarkdownBody,
  serializeMarkdownBodyWithPreservation,
  type BlockPreservationMap,
  type BlockSnapshot,
} from "./converter";
import {
  joinFrontmatter,
  parsePropertyValue,
  serializeFrontmatter,
  splitFrontmatter,
  type LineEnding,
} from "./frontmatter";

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
  frontmatterData: Record<string, unknown>;
  frontmatterDirty: boolean;
  lineEnding: LineEnding;
  blockMap?: BlockPreservationMap | null;
}): string {
  const body = params.blockMap
    ? serializeMarkdownBodyWithPreservation(params.doc, params.blockMap)
    : serializeMarkdownBody(params.doc);
  const frontmatter = params.frontmatterDirty
    ? serializeFrontmatter(params.frontmatterData, params.lineEnding)
    : params.rawFrontmatter;
  return joinFrontmatter(frontmatter, body, params.lineEnding);
}

export {
  parseMarkdownBody,
  parseMarkdownBodyWithBlocks,
  serializeMarkdownBody,
  serializeMarkdownBodyWithPreservation,
  splitFrontmatter,
  serializeFrontmatter,
  parsePropertyValue,
  joinFrontmatter,
};
export {
  extractOutline,
  computeReadingStats,
  resolveVaultImagePath,
  resolveVaultMarkdownLink,
  type HeadingItem,
  type ReadingStats,
  type ResolvedMarkdownLink,
} from "./paths";
export type { LineEnding, FrontmatterSplit } from "./frontmatter";
export type { BlockPreservationMap, BlockSnapshot };
