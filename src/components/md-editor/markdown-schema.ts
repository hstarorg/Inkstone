import { Extension } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import StarterKit from "@tiptap/starter-kit";
import { CalloutBase } from "./callout";
import { MarkdownCode } from "./markdown-code";
import { MathBlockBase, MathInlineBase } from "./math";
import {
  MarkdownTable,
  MarkdownTableCell,
  MarkdownTableHeader,
  MarkdownTableRow,
} from "./markdown-table";
import { RawBlockBase, RawInline } from "./raw-markdown";

const CodeBlockMeta = Extension.create({
  name: "codeBlockMeta",
  addGlobalAttributes() {
    return [
      {
        types: ["codeBlock"],
        attributes: {
          meta: {
            default: null,
            parseHTML: (element) => element.getAttribute("data-meta") || null,
            renderHTML: (attributes) =>
              attributes.meta ? { "data-meta": String(attributes.meta) } : {},
          },
        },
      },
    ];
  },
});

export const MARKDOWN_LINK_OPTIONS = {
  openOnClick: false,
  linkOnPaste: false,
  shouldAutoLink: (url: string) => /^(?:https?:\/\/|mailto:|www\.)/i.test(url),
};

export function createHeadlessMarkdownExtensions() {
  return [
    StarterKit.configure({
      code: false,
      underline: false,
      link: MARKDOWN_LINK_OPTIONS,
    }),
    CodeBlockMeta,
    MarkdownCode,
    MarkdownTable,
    MarkdownTableRow,
    MarkdownTableHeader,
    MarkdownTableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Image.configure({ inline: true }),
    CalloutBase,
    MathBlockBase,
    MathInlineBase,
    RawBlockBase,
    RawInline,
  ];
}
