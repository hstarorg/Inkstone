import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import StarterKit from "@tiptap/starter-kit";
import { CalloutBase } from "./callout";
import { MarkdownCode } from "./markdown-code";
import {
  MarkdownTable,
  MarkdownTableCell,
  MarkdownTableHeader,
  MarkdownTableRow,
} from "./markdown-table";
import { RawBlockBase, RawInline } from "./raw-markdown";

export function createHeadlessMarkdownExtensions() {
  return [
    StarterKit.configure({
      code: false,
      underline: false,
      link: { openOnClick: false },
    }),
    MarkdownCode,
    MarkdownTable,
    MarkdownTableRow,
    MarkdownTableHeader,
    MarkdownTableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Image.configure({ inline: true }),
    CalloutBase,
    RawBlockBase,
    RawInline,
  ];
}
