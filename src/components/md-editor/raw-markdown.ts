import { mergeAttributes, Node } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { RawBlockView } from "./raw-block-view";

export const RawBlockBase = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      markdown: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-markdown") ?? "",
        renderHTML: (attributes) => ({
          "data-markdown": attributes.markdown,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="raw-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "raw-block" }),
      String(HTMLAttributes["data-markdown"] ?? ""),
    ];
  },
});

export const RawBlock = RawBlockBase.extend({
  addNodeView() {
    return ReactNodeViewRenderer(RawBlockView);
  },
});

export const RawInline = Node.create({
  name: "rawInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      markdown: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-markdown") ?? "",
        renderHTML: (attributes) => ({
          "data-markdown": attributes.markdown,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="raw-inline"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": "raw-inline",
        class: "raw-inline-token",
      }),
      String(HTMLAttributes["data-markdown"] ?? ""),
    ];
  },
});
