import { InputRule, type AnyExtension } from "@tiptap/core";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Typography from "@tiptap/extension-typography";
import { Placeholder } from "@tiptap/extensions";
import { ReactNodeViewRenderer } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { i18n } from "@/i18n";
import {
  createAssetImage,
  createImageDropPaste,
  type PasteNativeClipboardImages,
  type PickImages,
  type ResolveAssetSrc,
  type UploadImage,
} from "./asset-image";
import { Callout } from "./callout";
import { CjkAutoSpacing } from "./cjk-spacing-extension";
import { createLazyLowlightPlugin, lowlight } from "./code-block-highlight";
import {
  indentCodeBlockCommand,
  outdentCodeBlockCommand,
  selectAllInCodeBlockCommand,
} from "./code-block-keymap";
import { CodeBlockView } from "./code-block-view";
import { FocusMode } from "./focus-mode";
import { MarkdownClipboard } from "./markdown-clipboard";
import { MarkdownCode } from "./markdown-code";
import { MarkdownOrderedList } from "./markdown-list";
import { MARKDOWN_LINK_OPTIONS } from "./markdown-schema";
import {
  MarkdownTable,
  MarkdownTableCell,
  MarkdownTableHeader,
  MarkdownTableRow,
} from "./markdown-table";
import { MathBlock, MathInline } from "./math";
import { RawBlock, RawInline } from "./raw-markdown";
import { Search } from "./search";
import { SlashCommand } from "./slash-menu";
import { SmartInputPairs } from "./smart-input";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    toggleableTypography: {
      setSmartTypography: (enabled: boolean) => ReturnType;
    };
  }
}

const CodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      meta: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-meta") || null,
        renderHTML: (attributes) =>
          attributes.meta ? { "data-meta": String(attributes.meta) } : {},
      },
    };
  },
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Tab: ({ editor }) =>
        indentCodeBlockCommand(editor.state, (tr) => editor.view.dispatch(tr)),
      "Shift-Tab": ({ editor }) =>
        outdentCodeBlockCommand(editor.state, (tr) => editor.view.dispatch(tr)),
      "Mod-a": ({ editor }) =>
        selectAllInCodeBlockCommand(editor.state, (tr) =>
          editor.view.dispatch(tr),
        ),
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView, {
      contentDOMElementTag: "code",
    });
  },
  addProseMirrorPlugins() {
    const parentPlugins = (this.parent?.() ?? []).filter(
      (plugin) =>
        !String((plugin as { key?: string }).key ?? "").startsWith("lowlight"),
    );
    return [...parentPlugins, createLazyLowlightPlugin(this.name)];
  },
}).configure({ lowlight });

const ToggleableTypography = Typography.extend({
  addStorage() {
    return { enabled: true };
  },
  addCommands() {
    return {
      setSmartTypography: (enabled: boolean) => () => {
        this.storage.enabled = enabled;
        return true;
      },
    };
  },
  addInputRules() {
    const parentRules = this.parent?.() ?? [];
    return parentRules.map(
      (rule) =>
        new InputRule({
          find: rule.find,
          handler: (props) =>
            this.storage.enabled ? rule.handler(props) : null,
        }),
    );
  },
});

export function createMdEditorExtensions(options: {
  resolveAssetSrc: ResolveAssetSrc;
  uploadImage?: UploadImage;
  pasteNativeClipboardImages?: PasteNativeClipboardImages;
  pickImages?: PickImages;
  autoCjkSpacing: boolean;
  enableSlashMenu: boolean;
}): AnyExtension[] {
  return [
    createAssetImage(options.resolveAssetSrc),
    createImageDropPaste(
      options.uploadImage,
      options.pasteNativeClipboardImages,
      options.pickImages,
    ),
    StarterKit.configure({
      codeBlock: false,
      code: false,
      orderedList: false,
      underline: false,
      link: MARKDOWN_LINK_OPTIONS,
    }),
    MarkdownOrderedList,
    MarkdownCode,
    CodeBlock,
    MarkdownTable,
    MarkdownTableRow,
    MarkdownTableHeader,
    MarkdownTableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    ToggleableTypography,
    CjkAutoSpacing.configure({ enabled: options.autoCjkSpacing }),
    Placeholder.configure({
      placeholder: () => i18n.t("editor.placeholder"),
    }),
    Search,
    FocusMode,
    Callout,
    MathBlock,
    MathInline,
    RawBlock,
    RawInline,
    SlashCommand.configure({ enabled: options.enableSlashMenu }),
    SmartInputPairs,
    MarkdownClipboard,
  ];
}
