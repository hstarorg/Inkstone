import { Extension } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { ReactRenderer } from "@tiptap/react";
import Suggestion, {
  exitSuggestion,
  type SuggestionKeyDownProps,
  type SuggestionProps,
} from "@tiptap/suggestion";
import {
  Code,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Info,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Pilcrow,
  Sigma,
  Table,
  TextQuote,
  Workflow,
} from "lucide-react";
import { i18n } from "@/i18n";
import {
  SlashList,
  type SlashCommandItem,
  type SlashListProps,
  type SlashListRef,
} from "./slash-list";

const COMMANDS: SlashCommandItem[] = [
  {
    key: "text",
    keywords: "text paragraph plain 正文 文本 zhengwen wenben",
    icon: Pilcrow,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).setParagraph().run(),
  },
  {
    key: "h1",
    keywords: "heading 1 h1 title 一级标题 标题 biaoti yiji",
    icon: Heading1,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run(),
  },
  {
    key: "h2",
    keywords: "heading 2 h2 subtitle 二级标题 标题 biaoti erji",
    icon: Heading2,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run(),
  },
  {
    key: "h3",
    keywords: "heading 3 h3 三级标题 标题 biaoti sanji",
    icon: Heading3,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run(),
  },
  {
    key: "bulletList",
    keywords: "bullet list ul unordered 无序列表 列表 liebiao wuxu",
    icon: List,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    key: "orderedList",
    keywords: "ordered list ol numbered 有序列表 列表 liebiao youxu",
    icon: ListOrdered,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    key: "taskList",
    keywords: "task list todo checkbox check 任务 待办 清单 renwu daiban",
    icon: ListTodo,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    key: "table",
    keywords: "table grid rows columns 表格 biaoge bg",
    icon: Table,
    run: (editor, range) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run(),
  },
  {
    key: "image",
    keywords:
      "image img picture photo figure media insert upload 图片 插图 配图 选图 tupian tp chatu",
    icon: ImageIcon,
    run: (editor, range) => {
      editor.chain().focus().deleteRange(range).run();
      editor.commands.pickAndInsertImages();
    },
  },
  {
    key: "quote",
    keywords: "quote blockquote citation 引用 yinyong",
    icon: TextQuote,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    key: "codeBlock",
    keywords: "code block snippet pre fence 代码 代码块 daima",
    icon: Code,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    key: "mermaid",
    keywords:
      "mermaid mmd diagram flowchart sequence graph architecture 流程图 时序图 架构图 图表 liuchengtu shixutu jiagoutu tubiao lct",
    icon: Workflow,
    run: (editor, range) => {
      const starter = "flowchart LR\n  A[Start] --> B[End]";
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "codeBlock",
          attrs: { language: "mermaid" },
          content: [{ type: "text", text: starter }],
        })
        .run();
    },
  },
  {
    key: "mathBlock",
    keywords:
      "math equation formula latex katex sigma calculus 公式 数学 数学公式 块级公式 gongshi shuxue gs",
    icon: Sigma,
    run: (editor, range) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "mathBlock",
          attrs: { latex: "" },
        })
        .run(),
  },
  {
    key: "callout",
    keywords:
      "alert callout note tip important warning caution info admonition 信息块 提示 提示块 xinxikuai tishi",
    icon: Info,
    run: (editor, range) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .toggleCallout({ variant: "note" })
        .run(),
  },
  {
    key: "divider",
    keywords:
      "divider hr horizontal rule separator 分割线 分隔线 fengexian fgx",
    icon: Minus,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
];

export function filterSlashCommands(query: string): SlashCommandItem[] {
  const q = query.toLowerCase().trim();
  if (!q) return COMMANDS;
  return COMMANDS.filter((item) => {
    const label = i18n.t(`editor.slashMenu.${item.key}`).toLowerCase();
    return label.includes(q) || item.keywords.includes(q);
  });
}

function getMountedView(editor: {
  isDestroyed?: boolean;
  editorView?: EditorView | null;
}): EditorView | null {
  if (editor.isDestroyed) return null;
  return editor.editorView ?? null;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    slashCommand: {
      setSlashCommandEnabled: (enabled: boolean) => ReturnType;
      dismissSlashMenu: () => ReturnType;
    };
  }
}

export const SlashCommand = Extension.create<
  { enabled: boolean },
  { enabled: boolean }
>({
  name: "slashCommand",

  addOptions() {
    return { enabled: true };
  },

  addStorage() {
    return { enabled: this.options.enabled };
  },

  addCommands() {
    return {
      setSlashCommandEnabled: (enabled: boolean) => () => {
        this.storage.enabled = enabled;
        if (!enabled) {
          const view = getMountedView(
            this.editor as unknown as {
              isDestroyed?: boolean;
              editorView?: EditorView | null;
            },
          );
          if (view) exitSuggestion(view);
        }
        return true;
      },
      dismissSlashMenu: () => () => {
        const view = getMountedView(
          this.editor as unknown as {
            isDestroyed?: boolean;
            editorView?: EditorView | null;
          },
        );
        if (view) exitSuggestion(view);
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion<SlashCommandItem>({
        editor: this.editor,
        char: "/",
        floatingUi: { strategy: "fixed" },
        allow: ({ editor }) =>
          editor.isEditable &&
          this.storage.enabled &&
          !editor.isActive("codeBlock") &&
          !editor.isActive("tableCell") &&
          !editor.isActive("tableHeader"),
        command: ({ editor, range, props }) => props.run(editor, range),
        items: ({ query }) => filterSlashCommands(query),
        render: () => {
          let component: ReactRenderer<SlashListRef, SlashListProps> | null =
            null;
          let unmount: (() => void) | null = null;

          const destroy = () => {
            unmount?.();
            unmount = null;
            component?.element.remove();
            component?.destroy();
            component = null;
          };

          return {
            onStart: (props: SuggestionProps<SlashCommandItem>) => {
              destroy();
              component = new ReactRenderer(SlashList, {
                props: {
                  items: props.items,
                  command: (item: SlashCommandItem) => props.command(item),
                },
                editor: props.editor,
              });
              const el = component.element as HTMLElement;
              el.style.zIndex = "50";
              unmount = props.mount(el);
            },
            onUpdate: (props: SuggestionProps<SlashCommandItem>) => {
              component?.updateProps({
                items: props.items,
                command: (item: SlashCommandItem) => props.command(item),
              });
            },
            onKeyDown: (props: SuggestionKeyDownProps) => {
              if (props.event.isComposing || props.event.keyCode === 229) {
                return false;
              }
              if (props.event.key === "Escape") {
                exitSuggestion(props.view);
                return true;
              }
              return component?.ref?.onKeyDown(props.event) ?? false;
            },
            onExit: destroy,
          };
        },
      }),
    ];
  },
});

export type { SlashCommandItem };
