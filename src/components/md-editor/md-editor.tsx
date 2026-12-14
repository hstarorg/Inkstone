import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { InputRule } from "@tiptap/core";
import {
  EditorContent,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
  type Editor,
  type JSONContent,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { CharacterCount, Placeholder } from "@tiptap/extensions";
import Typography from "@tiptap/extension-typography";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import NodeRange from "@tiptap/extension-node-range";
import { DragHandle } from "@tiptap/extension-drag-handle-react";
import { GripVertical, X } from "lucide-react";
import { i18n } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  createAssetImage,
  createImageDropPaste,
  type ResolveAssetSrc,
  type UploadImage,
} from "./asset-image";
import { MdEditorBubbleMenu } from "./bubble-menu";
import { Callout } from "./callout";
import { CjkAutoSpacing } from "./cjk-spacing-extension";
import { createLazyLowlightPlugin, lowlight } from "./code-block-highlight";
import { CodeBlockView } from "./code-block-view";
import { FocusMode } from "./focus-mode";
import { MarkdownClipboard } from "./markdown-clipboard";
import { MarkdownCode } from "./markdown-code";
import {
  MarkdownTable,
  MarkdownTableCell,
  MarkdownTableHeader,
  MarkdownTableRow,
} from "./markdown-table";
import { RawBlock, RawInline } from "./raw-markdown";
import { Search } from "./search";
import { SearchPanel } from "./search-panel";
import { SlashCommand } from "./slash-menu";
import "./md-editor.css";

const CodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      meta: { default: null },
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

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    toggleableTypography: {
      setSmartTypography: (enabled: boolean) => ReturnType;
    };
  }
}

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

export interface MdEditorHandle {
  scrollToHeading: (index: number) => void;
  focus: () => void;
  getHTML: () => string;
}

export interface MdEditorProps {
  defaultValue?: JSONContent;
  /** Increment whenever external disk content or an explicit transform replaces the document. */
  externalRevision?: number;
  /** Latest document value to apply when externalRevision increments. */
  externalValue?: JSONContent;
  onChange?: (value: JSONContent) => void;
  onActiveHeadingChange?: (index: number) => void;
  editable?: boolean;
  autofocus?: boolean;
  placeholder?: string;
  showStats?: boolean;
  smartTypography?: boolean;
  autoCjkSpacing?: boolean;
  enableSlashMenu?: boolean;
  focusMode?: boolean;
  readingMinutes?: number;
  uploadImage?: UploadImage;
  resolveAssetSrc?: ResolveAssetSrc;
  onOpenLink?: (href: string) => void;
  topSlot?: React.ReactNode;
  className?: string;
  contentClassName?: string;
}

function StatsBadge({
  editor,
  readingMinutes,
}: {
  editor: Editor;
  readingMinutes?: number;
}) {
  const { t } = useTranslation();
  const { words, characters } = useEditorState({
    editor,
    selector: ({ editor }) => ({
      words: editor.storage.characterCount.words(),
      characters: editor.storage.characterCount.characters(),
    }),
  });

  return (
    <div className="print-hide pointer-events-none absolute right-4 bottom-2.5 z-20 flex items-center gap-2 rounded-md bg-background/85 px-2 py-0.5 text-[11px] text-muted-foreground backdrop-blur-xs">
      <span>{t("editor.stats.words", { count: words })}</span>
      <span className="opacity-40">·</span>
      <span>{t("editor.stats.chars", { count: characters })}</span>
      {readingMinutes !== undefined && readingMinutes > 0 && (
        <>
          <span className="opacity-40">·</span>
          <span>{t("editor.stats.minRead", { count: readingMinutes })}</span>
        </>
      )}
    </div>
  );
}

export const MdEditor = forwardRef<MdEditorHandle, MdEditorProps>(
  function MdEditor(
    {
      defaultValue,
      externalRevision = 0,
      externalValue,
      onChange,
      onActiveHeadingChange,
      editable = true,
      autofocus = false,
      placeholder,
      showStats = true,
      smartTypography = true,
      autoCjkSpacing = false,
      enableSlashMenu = true,
      focusMode = false,
      readingMinutes,
      uploadImage,
      resolveAssetSrc = (src) => src,
      onOpenLink,
      topSlot,
      className,
      contentClassName,
    },
    ref,
  ) {
    const { t, i18n: activeI18n } = useTranslation();
    const [searchOpen, setSearchOpen] = useState(false);
    const [lightbox, setLightbox] = useState<{
      src: string;
      alt: string;
    } | null>(null);
    const [scrollContainer, setScrollContainer] =
      useState<HTMLDivElement | null>(null);
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const lastExternalRevisionRef = useRef(externalRevision);
    const suppressingUpdateRef = useRef(false);
    const onChangeRef = useRef(onChange);
    const editableRef = useRef(editable);
    const onOpenLinkRef = useRef(onOpenLink);

    useEffect(() => {
      onChangeRef.current = onChange;
    }, [onChange]);

    useEffect(() => {
      editableRef.current = editable;
    }, [editable]);

    useEffect(() => {
      onOpenLinkRef.current = onOpenLink;
    }, [onOpenLink]);

    const rawEditor = useEditor({
      // Avoid Tiptap v3's 1ms pre-mount scheduleDestroy race when MdEditor mounts inside React Suspense.
      immediatelyRender: false,
      extensions: [
        createAssetImage(resolveAssetSrc),
        createImageDropPaste(uploadImage),
        StarterKit.configure({
          codeBlock: false,
          code: false,
          underline: false,
          link: { openOnClick: false },
        }),
        MarkdownCode,
        CodeBlock,
        MarkdownTable,
        MarkdownTableRow,
        MarkdownTableHeader,
        MarkdownTableCell,
        TaskList,
        TaskItem.configure({ nested: true }),
        ToggleableTypography,
        CjkAutoSpacing.configure({ enabled: autoCjkSpacing }),
        Placeholder.configure({
          placeholder: () => placeholder ?? i18n.t("editor.placeholder"),
        }),
        CharacterCount,
        Search,
        FocusMode,
        Callout,
        RawBlock,
        RawInline,
        SlashCommand.configure({ enabled: enableSlashMenu }),
        NodeRange,
        MarkdownClipboard,
      ],
      content: defaultValue,
      editable,
      autofocus: false,
      editorProps: {
        attributes: {
          class: cn(
            "prose prose-neutral dark:prose-invert inkstone-prose-measure mx-auto px-8 py-10 focus:outline-none",
            contentClassName,
          ),
        },
        handleClick: (_view, _pos, event) => {
          const target = event.target as HTMLElement | null;
          if (!target) return false;

          const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
          if (
            anchor &&
            (!editableRef.current || event.metaKey || event.ctrlKey)
          ) {
            const href = anchor.getAttribute("href");
            if (href && /^(https?:|mailto:)/i.test(href)) {
              event.preventDefault();
              void openUrl(href);
              return true;
            }
            if (href && onOpenLinkRef.current) {
              event.preventDefault();
              onOpenLinkRef.current(href);
              return true;
            }
          }

          if (!editableRef.current && target.tagName === "IMG") {
            const img = target as HTMLImageElement;
            if (img.src) {
              setLightbox({ src: img.src, alt: img.alt ?? "" });
              return true;
            }
          }
          return false;
        },
      },
      onUpdate: ({ editor: updatedEditor, transaction }) => {
        if (suppressingUpdateRef.current || !transaction.docChanged) return;
        onChangeRef.current?.(updatedEditor.getJSON());
      },
    });
    const editor = rawEditor && !rawEditor.isDestroyed ? rawEditor : null;

    // Only autofocus when no other input (e.g. inline rename in FileTree) owns focus.
    const didAutofocusRef = useRef(false);
    useEffect(() => {
      if (!editor || editor.isDestroyed || didAutofocusRef.current) return;
      didAutofocusRef.current = true;
      if (!autofocus || !editable) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
      editor.commands.focus("end");
    }, [editor, autofocus, editable]);

    // Synchronize edit vs reading mode in place without remounting or marking dirty.
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      editor.setEditable(editable, false);
    }, [editor, editable]);

    // Refresh Placeholder decorations in place when the UI language or placeholder prop changes.
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
    }, [editor, activeI18n.language, placeholder]);

    // Sync runtime writing preference toggles directly via commands without remounting.
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      editor.commands.setSmartTypography(smartTypography);
      editor.commands.setCjkAutoSpacing(autoCjkSpacing);
      editor.commands.setSlashCommandEnabled(enableSlashMenu);
    }, [editor, smartTypography, autoCjkSpacing, enableSlashMenu]);

    // Apply external reloads without emitting dirty change callbacks or triggering CJK auto-spacing.
    useEffect(() => {
      if (
        !editor ||
        editor.isDestroyed ||
        externalRevision === lastExternalRevisionRef.current
      ) {
        return;
      }
      lastExternalRevisionRef.current = externalRevision;
      if (!externalValue) return;
      suppressingUpdateRef.current = true;
      try {
        editor.commands.command(({ tr, dispatch }) => {
          if (!dispatch) return true;
          const nextDoc = editor.schema.nodeFromJSON(externalValue);
          tr.replaceWith(0, tr.doc.content.size, nextDoc.content);
          tr.setMeta("externalReload", true);
          tr.setMeta("addToHistory", false);
          dispatch(tr);
          return true;
        });
      } finally {
        suppressingUpdateRef.current = false;
      }
    }, [editor, externalRevision, externalValue]);

    // Global keyboard listeners so Cmd/Ctrl+F and lightbox Esc work even when focus is on body in Read mode.
    useEffect(() => {
      const onWindowKeyDown = (event: KeyboardEvent) => {
        if (event.isComposing) return;
        if (
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === "f"
        ) {
          event.preventDefault();
          setSearchOpen(true);
        } else if (event.key === "Escape" && lightbox) {
          event.preventDefault();
          setLightbox(null);
        }
      };
      window.addEventListener("keydown", onWindowKeyDown);
      return () => window.removeEventListener("keydown", onWindowKeyDown);
    }, [lightbox]);

    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const active = editable && focusMode;
      editor.commands.setFocusMode(active);
      editor.view.dom.classList.toggle("focus-typewriter", active);
    }, [editor, editable, focusMode]);

    useEffect(() => {
      if (!editor || editor.isDestroyed || !editable || !focusMode) return;
      const recenter = () => {
        if (editor.isDestroyed) return;
        const container = scrollContainerRef.current;
        if (!container) return;
        const cursorRect = editor.view.coordsAtPos(editor.state.selection.from);
        const containerRect = container.getBoundingClientRect();
        const target = containerRect.top + containerRect.height * 0.4;
        container.scrollBy({
          top: cursorRect.top - target,
          behavior: "smooth",
        });
      };
      editor.on("selectionUpdate", recenter);
      recenter();
      return () => {
        editor.off("selectionUpdate", recenter);
      };
    }, [editor, editable, focusMode]);

    // Track active heading in viewport for the Outline sidebar.
    useEffect(() => {
      const container = scrollContainerRef.current;
      if (!container || !onActiveHeadingChange) return;

      const handleScroll = () => {
        const headings = container.querySelectorAll(
          ".tiptap h1, .tiptap h2, .tiptap h3, .tiptap h4, .tiptap h5, .tiptap h6",
        );
        if (headings.length === 0) return;
        const containerTop = container.getBoundingClientRect().top;
        let activeIdx = 0;
        headings.forEach((heading, idx) => {
          if (heading.getBoundingClientRect().top - containerTop <= 96) {
            activeIdx = idx;
          }
        });
        onActiveHeadingChange(activeIdx);
      };

      container.addEventListener("scroll", handleScroll, { passive: true });
      handleScroll();
      return () => container.removeEventListener("scroll", handleScroll);
    }, [onActiveHeadingChange, editor]);

    useImperativeHandle(
      ref,
      () => ({
        scrollToHeading(index: number) {
          const container = scrollContainerRef.current;
          if (!container) return;
          const headings = container.querySelectorAll(
            ".tiptap h1, .tiptap h2, .tiptap h3, .tiptap h4, .tiptap h5, .tiptap h6",
          );
          const target = headings[index];
          if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        },
        focus() {
          if (editor && !editor.isDestroyed) {
            editor.commands.focus();
          }
        },
        getHTML() {
          return editor && !editor.isDestroyed ? editor.getHTML() : "";
        },
      }),
      [editor],
    );

    return (
      <div
        className={cn(
          "relative flex h-full flex-col",
          !editable && "inkstone-reading-view",
          className,
        )}
      >
        {editor && editable && (
          <MdEditorBubbleMenu editor={editor} scrollTarget={scrollContainer} />
        )}
        {editor && editable && (
          <DragHandle editor={editor}>
            <div className="print-hide mr-1 cursor-grab rounded-md p-0.5 text-popover-foreground/40 hover:bg-accent hover:text-accent-foreground">
              <GripVertical className="size-4" />
            </div>
          </DragHandle>
        )}
        {editor && searchOpen && (
          <SearchPanel
            editor={editor}
            editable={editable}
            onClose={() => {
              setSearchOpen(false);
              if (editable) editor.commands.focus();
            }}
          />
        )}
        <div
          ref={(node) => {
            scrollContainerRef.current = node;
            if (node !== scrollContainer) {
              setScrollContainer(node);
            }
          }}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {topSlot}
          <EditorContent editor={editor} className="relative" />
        </div>
        {editor && showStats && (
          <StatsBadge editor={editor} readingMinutes={readingMinutes} />
        )}
        {lightbox && (
          <div
            className="print-hide fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-8 backdrop-blur-xs"
            onClick={() => setLightbox(null)}
          >
            <button
              type="button"
              aria-label={t("editor.closeImagePreview")}
              onClick={() => setLightbox(null)}
              className="absolute top-4 right-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            >
              <X className="size-5" />
            </button>
            <img
              src={lightbox.src}
              alt={lightbox.alt}
              className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            />
          </div>
        )}
      </div>
    );
  },
);
