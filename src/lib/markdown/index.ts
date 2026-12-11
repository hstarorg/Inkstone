import type { JSONContent } from "@tiptap/core";
import { parseMarkdownBody, serializeMarkdownBody } from "./converter";
import {
  joinFrontmatter,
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
}

export function parseMarkdownDocument(raw: string): ParsedMarkdownDocument {
  const split = splitFrontmatter(raw);
  const doc = parseMarkdownBody(split.body);
  return {
    rawFrontmatter: split.rawFrontmatter,
    frontmatterData: split.data,
    frontmatterError: split.parseError,
    lineEnding: split.lineEnding,
    doc,
  };
}

export function serializeMarkdownDocument(params: {
  doc: JSONContent;
  rawFrontmatter: string | null;
  frontmatterData: Record<string, unknown>;
  frontmatterDirty: boolean;
  lineEnding: LineEnding;
}): string {
  const body = serializeMarkdownBody(params.doc);
  const frontmatter = params.frontmatterDirty
    ? serializeFrontmatter(params.frontmatterData, params.lineEnding)
    : params.rawFrontmatter;
  return joinFrontmatter(frontmatter, body, params.lineEnding);
}

export {
  parseMarkdownBody,
  serializeMarkdownBody,
  splitFrontmatter,
  serializeFrontmatter,
  joinFrontmatter,
};
export {
  extractOutline,
  computeReadingStats,
  resolveVaultImagePath,
  type HeadingItem,
  type ReadingStats,
} from "./paths";
export type { LineEnding, FrontmatterSplit } from "./frontmatter";
