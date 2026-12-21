import type { JSONContent } from "@tiptap/core";
import type { PhrasingContent, Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { remarkPandocMath } from "./remark-pandoc-math";

export type MarkSpec = NonNullable<JSONContent["marks"]>[number];

export const parser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkPandocMath);

export const serializer = unified()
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

export const altBulletSerializer = unified()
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

export const altOrderedSerializer = unified()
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

export function stripTrailingNewlines(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 10) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function stringifyMdastBlock(node: RootContent): string {
  const root: Root = { type: "root", children: [node] };
  return stripTrailingNewlines(serializer.stringify(root));
}

export function stringifyMdastInline(node: PhrasingContent): string {
  const root: Root = {
    type: "root",
    children: [{ type: "paragraph", children: [node] }],
  };
  return stripTrailingNewlines(serializer.stringify(root));
}
