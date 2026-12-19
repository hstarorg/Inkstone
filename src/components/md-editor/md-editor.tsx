import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { InputRule } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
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
import {
  computeScrollRatio,
  resolveScrollTopFromRatio,
  type EditorSessionCache,
} from "@/features/editor-pane/editor-session-cache";
import { i18n } from "@/i18n";
import { formatModShortcut } from "@/lib/platform";
import { cn } from "@/lib/utils";
import {
  createAssetImage,
  createImageDropPaste,
  type PasteNativeClipboardImages,
  type PickImages,
  type ResolveAssetSrc,
  type UploadImage,
} from "./asset-image";
import { MdEditorBubbleMenu } from "./bubble-menu";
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
import {
  MarkdownTable,
  MarkdownTableCell,
  MarkdownTableHeader,
  MarkdownTableRow,
} from "./markdown-table";
import { MathBlock, MathInline } from "./math";
import { RawBlock, RawInline } from "./raw-markdown";
import { extractSingleLineSelectionSearchSeed, Search } from "./search";
import { SearchPanel } from "./search-panel";
import { SlashCommand } from "./slash-menu";
import { SmartInputPairs } from "./smart-input";
import "./md-editor.css";

let nextMdEditorInstanceId = 1;

const CodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      meta: { default: null },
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
  revealSearchTerm: (term: string) => void;
  focus: () => void;
}

export interface MdEditorProps {
  /** Stable document identity key; changing it swaps the document in place with a fresh undo history. */
  docKey?: string;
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
  pasteNativeClipboardImages?: PasteNativeClipboardImages;
  pickImages?: PickImages;
  resolveAssetSrc?: ResolveAssetSrc;
  canRevealImage?: (src: string) => boolean;
  onRevealImage?: (src: string) => void;
  onOpenLink?: (href: string) => void;
  sessionCache?: EditorSessionCache<EditorState, unknown>;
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
      docKey = "__default__",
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
      pasteNativeClipboardImages,
      pickImages,
      resolveAssetSrc = (src) => src,
      canRevealImage,
      onRevealImage,
      onOpenLink,
      sessionCache,
      topSlot,
      className,
      contentClassName,
    },
    ref,
  ) {
    const { t, i18n: activeI18n } = useTranslation();
    const [instanceId] = useState(() => nextMdEditorInstanceId++);
    const [searchPanelState, setSearchPanelState] = useState<{
      docKey: string;
      initialTerm: string;
      autoFocusInput: boolean;
      seedSeq: number;
    } | null>(null);
    const [lightbox, setLightbox] = useState<{
      docKey: string;
      src: string;
      alt: string;
    } | null>(null);
    const searchOpen = searchPanelState?.docKey === docKey;
    const activeLightbox =
      lightbox && lightbox.docKey === docKey ? lightbox : null;
    const [scrollContainer, setScrollContainer] =
      useState<HTMLDivElement | null>(null);
    const rootWrapperRef = useRef<HTMLDivElement | null>(null);
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const lastDocKeyRef = useRef(docKey);
    const lastExternalRevisionRef = useRef(externalRevision);
    const suppressingUpdateRef = useRef(false);
    const onChangeRef = useRef(onChange);
    const editableRef = useRef(editable);
    const onOpenLinkRef = useRef(onOpenLink);
    const docKeyRef = useRef(docKey);
    const sessionCacheRef = useRef(sessionCache);
    useLayoutEffect(() => {
      sessionCacheRef.current = sessionCache;
    }, [sessionCache]);

    useLayoutEffect(() => {
      docKeyRef.current = docKey;
    }, [docKey]);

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
      immediatelyRender: true,
      extensions: [
        createAssetImage(resolveAssetSrc),
        createImageDropPaste(
          uploadImage,
          pasteNativeClipboardImages,
          pickImages,
        ),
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
        MathBlock,
        MathInline,
        RawBlock,
        RawInline,
        SlashCommand.configure({ enabled: enableSlashMenu }),
        NodeRange,
        SmartInputPairs,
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
            const wrapper = target.closest<HTMLElement>(".inkstone-image-node");
            if (wrapper?.dataset.status === "broken") {
              return false;
            }
            const img = target as HTMLImageElement;
            if (img.src) {
              setLightbox({
                docKey: docKeyRef.current,
                src: img.src,
                alt: img.alt ?? "",
              });
              return true;
            }
          }
          return false;
        },
        handleDoubleClick: (_view, _pos, event) => {
          const target = event.target as HTMLElement | null;
          if (!target || !editableRef.current || target.tagName !== "IMG") {
            return false;
          }
          const wrapper = target.closest<HTMLElement>(".inkstone-image-node");
          if (wrapper?.dataset.status === "broken") {
            return false;
          }
          const img = target as HTMLImageElement;
          if (img.src) {
            event.preventDefault();
            setLightbox({
              docKey: docKeyRef.current,
              src: img.src,
              alt: img.alt ?? "",
            });
            return true;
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

    useLayoutEffect(() => {
      if (!editor || editor.isDestroyed) return;
      editor.commands.setAssetSrcResolver(resolveAssetSrc);
      editor.commands.setImageUploadHandler(uploadImage);
      editor.commands.setNativeClipboardPasteHandler(
        pasteNativeClipboardImages,
      );
    }, [editor, pasteNativeClipboardImages, resolveAssetSrc, uploadImage]);

    const restoreCachedEditState = (
      cached: NonNullable<
        ReturnType<EditorSessionCache<EditorState, unknown>["getEditSnapshot"]>
      >,
    ) => {
      if (cached.ownerInstanceId === instanceId) {
        const reboundState = cached.state.reconfigure({
          plugins: editor!.state.plugins,
        });
        editor!.view.updateState(reboundState);
        return;
      }

      // When MdEditor remounted (e.g. returning from Source mode or EmptyEditorState),
      // build a fresh EditorState from the current live instance's schema & plugins so
      // no node or plugin state references a destroyed Editor instance.
      const shouldUseFreshPropDoc =
        cached.externalRevision !== lastExternalRevisionRef.current &&
        Boolean(defaultValue);
      const rawDocJson = shouldUseFreshPropDoc
        ? defaultValue!
        : (defaultValue ?? cached.state.doc.toJSON());
      const doc = editor!.schema.nodeFromJSON(rawDocJson);
      const maxPos = doc.content.size;
      const clampedFrom = Math.max(
        0,
        Math.min(cached.state.selection.from, maxPos),
      );
      const clampedTo = Math.max(
        clampedFrom,
        Math.min(cached.state.selection.to, maxPos),
      );
      let selection: TextSelection | undefined;
      try {
        selection = TextSelection.between(
          doc.resolve(clampedFrom),
          doc.resolve(clampedTo),
        ) as TextSelection;
      } catch {
        selection = undefined;
      }
      const freshState = EditorState.create({
        doc,
        selection,
        plugins: editor!.state.plugins,
      });
      editor!.view.updateState(freshState);
    };

    // Persist the outgoing tab's ProseMirror EditorState (including cursor selection & undo stack)
    // and scroll offset, and restore cached state on returning to an already-open tab.
    useLayoutEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const cache = sessionCacheRef.current;
      const container = scrollContainerRef.current;

      const prevDocKey = lastDocKeyRef.current;
      if (prevDocKey !== docKey) {
        if (cache) {
          const prevScrollTop = container?.scrollTop ?? 0;
          const prevRatio = container
            ? computeScrollRatio(
                prevScrollTop,
                container.scrollHeight,
                container.clientHeight,
              )
            : 0;
          cache.saveEditSnapshot(prevDocKey, {
            state: editor.state,
            externalRevision: lastExternalRevisionRef.current,
            scrollTop: prevScrollTop,
            scrollRatio: prevRatio,
            ownerInstanceId: instanceId,
          });
        }

        lastDocKeyRef.current = docKey;
        lastExternalRevisionRef.current = externalRevision;
        editor.commands.setAssetSrcResolver(resolveAssetSrc);
        editor.commands.setImageUploadHandler(uploadImage);
        editor.commands.setNativeClipboardPasteHandler(
          pasteNativeClipboardImages,
        );
        editor.commands.setImagePickerHandler(pickImages);

        const cached = cache?.getEditSnapshot(docKey);
        const crossViewRatio = cache?.consumePendingCrossViewRatio(
          docKey,
          "edit",
        );

        suppressingUpdateRef.current = true;
        try {
          if (cached) {
            restoreCachedEditState(cached);
            if (
              cached.ownerInstanceId === instanceId &&
              cached.externalRevision !== externalRevision &&
              defaultValue
            ) {
              const nextDoc = editor.schema.nodeFromJSON(defaultValue);
              editor.view.dispatch(
                editor.state.tr
                  .replaceWith(
                    0,
                    editor.state.doc.content.size,
                    nextDoc.content,
                  )
                  .setMeta("externalReload", true)
                  .setMeta("addToHistory", false),
              );
            } else {
              editor.view.dispatch(
                editor.state.tr
                  .setMeta("externalReload", true)
                  .setMeta("addToHistory", false),
              );
            }
          } else {
            const content = defaultValue ?? {
              type: "doc",
              content: [{ type: "paragraph" }],
            };
            const nextDoc = editor.schema.nodeFromJSON(content);
            const freshState = EditorState.create({
              doc: nextDoc,
              plugins: editor.state.plugins,
            });
            editor.view.updateState(freshState);
            editor.view.dispatch(
              editor.state.tr
                .setMeta("externalReload", true)
                .setMeta("addToHistory", false),
            );
          }

          const activeFocus = editable && focusMode;
          editor.commands.setFocusMode(activeFocus);
          editor.view.dom.classList.toggle("focus-typewriter", activeFocus);
        } finally {
          suppressingUpdateRef.current = false;
        }

        if (container) {
          if (crossViewRatio !== null && crossViewRatio !== undefined) {
            container.scrollTop = resolveScrollTopFromRatio(
              crossViewRatio,
              container.scrollHeight,
              container.clientHeight,
            );
          } else if (cached) {
            container.scrollTop = cached.scrollTop;
          } else {
            container.scrollTop = 0;
          }
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      defaultValue,
      docKey,
      editable,
      editor,
      externalRevision,
      focusMode,
      resolveAssetSrc,
      uploadImage,
    ]);

    // When `MdEditor` mounts (e.g. switching back from Source view to Edit view on the active tab),
    // restore any cached Edit state & apply cross-view scroll synchronization, and save state on unmount.
    useLayoutEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const cache = sessionCacheRef.current;
      const initialKey = docKeyRef.current;
      const container = scrollContainerRef.current;

      if (cache) {
        const cached = cache.getEditSnapshot(initialKey);
        const crossViewRatio = cache.consumePendingCrossViewRatio(
          initialKey,
          "edit",
        );

        if (cached) {
          suppressingUpdateRef.current = true;
          try {
            restoreCachedEditState(cached);
            if (
              cached.ownerInstanceId === instanceId &&
              cached.externalRevision !== lastExternalRevisionRef.current &&
              defaultValue
            ) {
              const nextDoc = editor.schema.nodeFromJSON(defaultValue);
              editor.view.dispatch(
                editor.state.tr
                  .replaceWith(
                    0,
                    editor.state.doc.content.size,
                    nextDoc.content,
                  )
                  .setMeta("externalReload", true)
                  .setMeta("addToHistory", false),
              );
            } else {
              editor.view.dispatch(
                editor.state.tr
                  .setMeta("externalReload", true)
                  .setMeta("addToHistory", false),
              );
            }
          } finally {
            suppressingUpdateRef.current = false;
          }
        }

        if (container) {
          if (crossViewRatio !== null) {
            container.scrollTop = resolveScrollTopFromRatio(
              crossViewRatio,
              container.scrollHeight,
              container.clientHeight,
            );
          } else if (cached) {
            container.scrollTop = cached.scrollTop;
          }
        }
      }

      return () => {
        const activeCache = sessionCacheRef.current;
        if (!activeCache || editor.isDestroyed) return;
        const scroller = scrollContainerRef.current;
        const top = scroller?.scrollTop ?? 0;
        const ratio = scroller
          ? computeScrollRatio(
              top,
              scroller.scrollHeight,
              scroller.clientHeight,
            )
          : 0;
        activeCache.saveEditSnapshot(docKeyRef.current, {
          state: editor.state,
          externalRevision: lastExternalRevisionRef.current,
          scrollTop: top,
          scrollRatio: ratio,
          ownerInstanceId: instanceId,
        });
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor]);

    // Track live scroll ratio in the session cache so switching Edit -> Source lands at the matching position.
    useEffect(() => {
      if (!scrollContainer) return;
      const onScroll = () => {
        const cache = sessionCacheRef.current;
        if (!cache) return;
        const top = scrollContainer.scrollTop;
        const ratio = computeScrollRatio(
          top,
          scrollContainer.scrollHeight,
          scrollContainer.clientHeight,
        );
        cache.updateLiveScroll(docKeyRef.current, "edit", top, ratio);
      };
      scrollContainer.addEventListener("scroll", onScroll, { passive: true });
      return () => scrollContainer.removeEventListener("scroll", onScroll);
    }, [scrollContainer]);

    // Only autofocus when explicitly requested and no other input owns focus.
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

    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      editor.commands.setAssetSrcResolver(resolveAssetSrc);
      editor.commands.setImageUploadHandler(uploadImage);
      editor.commands.setNativeClipboardPasteHandler(
        pasteNativeClipboardImages,
      );
      editor.commands.setImagePickerHandler(pickImages);
    }, [
      editor,
      pasteNativeClipboardImages,
      pickImages,
      resolveAssetSrc,
      uploadImage,
    ]);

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
      const openFindWithSelection = () => {
        let selectedSeed = "";
        if (editor && !editor.isDestroyed) {
          let domSelectedText = "";
          const winSel = window.getSelection();
          if (
            winSel &&
            !winSel.isCollapsed &&
            winSel.anchorNode &&
            editor.view.dom.contains(winSel.anchorNode)
          ) {
            domSelectedText = winSel.toString();
          }
          selectedSeed = extractSingleLineSelectionSearchSeed(
            editor.state,
            domSelectedText,
          );
        }
        setSearchPanelState((prev) => ({
          docKey,
          initialTerm:
            selectedSeed || (prev?.docKey === docKey ? prev.initialTerm : ""),
          autoFocusInput: true,
          seedSeq: (prev?.seedSeq ?? 0) + 1,
        }));
      };

      const onWindowKeyDown = (event: KeyboardEvent) => {
        if (event.isComposing) return;
        if (
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === "f"
        ) {
          event.preventDefault();
          openFindWithSelection();
        } else if (event.key === "Escape" && activeLightbox) {
          event.preventDefault();
          setLightbox(null);
        }
      };
      const onOpenFind = () => {
        openFindWithSelection();
      };
      window.addEventListener("keydown", onWindowKeyDown);
      window.addEventListener("inkstone:open-find-in-note", onOpenFind);
      return () => {
        window.removeEventListener("keydown", onWindowKeyDown);
        window.removeEventListener("inkstone:open-find-in-note", onOpenFind);
      };
    }, [activeLightbox, docKey, editor]);

    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const active = editable && focusMode;
      editor.commands.setFocusMode(active);
      editor.view.dom.classList.toggle("focus-typewriter", active);
    }, [editor, editable, focusMode]);

    useEffect(() => {
      if (!editor || editor.isDestroyed || !editable || !focusMode) return;
      const container = scrollContainer;
      const dom = editor.view.dom;
      const pointerTarget = container ?? dom;
      let rafId: number | null = null;
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let targetScrollTop = 0;
      let lastStepAt = 0;
      let pointerDown = false;
      let keyboardIntentUntil = 0;

      const stopGlide = () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
      };

      const scheduleNextStep = () => {
        if (rafId !== null || fallbackTimer !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          if (fallbackTimer !== null) {
            clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          stepGlide();
        });
        // Fallback if the OS suspends rAF while the window is occluded (e.g. background E2E runs).
        fallbackTimer = setTimeout(() => {
          fallbackTimer = null;
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
          stepGlide();
        }, 24);
      };

      const stepGlide = (initialKick = false) => {
        const el = scrollContainerRef.current;
        if (!el || !el.isConnected || pointerDown) {
          stopGlide();
          return;
        }
        const now = performance.now();
        const dt = initialKick ? 16 : Math.max(8, now - lastStepAt);
        lastStepAt = now;
        const diff = targetScrollTop - el.scrollTop;
        if (Math.abs(diff) <= 0.75) {
          el.scrollTop = targetScrollTop;
          stopGlide();
          return;
        }
        const alpha = Math.min(1, 1 - Math.exp(-dt / 45));
        el.scrollTop += diff * alpha;
        if (Math.abs(targetScrollTop - el.scrollTop) <= 0.75) {
          el.scrollTop = targetScrollTop;
          stopGlide();
          return;
        }
        scheduleNextStep();
      };

      const onPointerDown = (event: MouseEvent | PointerEvent) => {
        if (event.button === 0) {
          pointerDown = true;
        }
        keyboardIntentUntil = 0;
        stopGlide();
      };

      const onPointerMove = (event: MouseEvent | PointerEvent) => {
        if (pointerDown && event.buttons === 0) {
          pointerDown = false;
        }
      };

      const onPointerRelease = () => {
        pointerDown = false;
      };

      const onManualScroll = () => {
        keyboardIntentUntil = 0;
        stopGlide();
      };

      const onKeyDown = (event: KeyboardEvent) => {
        if (pointerDown) return;
        if (
          event.key === "Shift" ||
          event.key === "Meta" ||
          event.key === "Control" ||
          event.key === "Alt"
        ) {
          return;
        }
        if (
          (event.metaKey || event.ctrlKey) &&
          (event.key.toLowerCase() === "a" || event.key.toLowerCase() === "c")
        ) {
          return;
        }
        keyboardIntentUntil = performance.now() + 250;
      };

      const onTextInput = () => {
        if (!pointerDown) {
          keyboardIntentUntil = performance.now() + 250;
        }
      };

      const onTransaction = ({
        transaction,
      }: {
        transaction: {
          docChanged: boolean;
          selectionSet: boolean;
          scrolledIntoView: boolean;
          getMeta: (key: string) => unknown;
        };
      }) => {
        if (
          editor.isDestroyed ||
          suppressingUpdateRef.current ||
          pointerDown ||
          Boolean(transaction.getMeta("pointer")) ||
          Boolean(transaction.getMeta("externalReload"))
        ) {
          return;
        }
        const isKeyboardMove =
          transaction.selectionSet &&
          (transaction.scrolledIntoView ||
            performance.now() <= keyboardIntentUntil);
        if (!transaction.docChanged && !isKeyboardMove) {
          return;
        }
        if (
          !(
            editor.isFocused || dom.contains(dom.ownerDocument.activeElement)
          ) ||
          !editor.state.selection.empty
        ) {
          return;
        }
        const el = scrollContainerRef.current;
        if (!el) return;
        const cursorRect = editor.view.coordsAtPos(editor.state.selection.head);
        const containerRect = el.getBoundingClientRect();
        const anchorY = containerRect.top + containerRect.height * 0.4;
        const rawDelta = cursorRect.top - anchorY;
        const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
        const desired = Math.max(
          0,
          Math.min(maxScrollTop, el.scrollTop + rawDelta),
        );
        if (Math.abs(desired - el.scrollTop) < 2) {
          stopGlide();
          return;
        }
        const wasIdle = rafId === null && fallbackTimer === null;
        targetScrollTop = desired;
        if (wasIdle) {
          stepGlide(true);
        } else {
          scheduleNextStep();
        }
      };

      pointerTarget.addEventListener("pointerdown", onPointerDown, {
        capture: true,
      });
      pointerTarget.addEventListener("mousedown", onPointerDown, {
        capture: true,
      });
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("pointerup", onPointerRelease, { capture: true });
      window.addEventListener("pointercancel", onPointerRelease, {
        capture: true,
      });
      window.addEventListener("mouseup", onPointerRelease, { capture: true });
      window.addEventListener("blur", onPointerRelease);
      window.addEventListener("contextmenu", onPointerRelease, {
        capture: true,
      });
      dom.addEventListener("keydown", onKeyDown, { capture: true });
      dom.addEventListener("beforeinput", onTextInput);
      dom.addEventListener("compositionend", onTextInput);
      container?.addEventListener("wheel", onManualScroll, { passive: true });
      container?.addEventListener("touchmove", onManualScroll, {
        passive: true,
      });
      editor.on("transaction", onTransaction);

      return () => {
        stopGlide();
        pointerTarget.removeEventListener("pointerdown", onPointerDown, {
          capture: true,
        });
        pointerTarget.removeEventListener("mousedown", onPointerDown, {
          capture: true,
        });
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerRelease, {
          capture: true,
        });
        window.removeEventListener("pointercancel", onPointerRelease, {
          capture: true,
        });
        window.removeEventListener("mouseup", onPointerRelease, {
          capture: true,
        });
        window.removeEventListener("blur", onPointerRelease);
        window.removeEventListener("contextmenu", onPointerRelease, {
          capture: true,
        });
        dom.removeEventListener("keydown", onKeyDown, { capture: true });
        dom.removeEventListener("beforeinput", onTextInput);
        dom.removeEventListener("compositionend", onTextInput);
        container?.removeEventListener("wheel", onManualScroll);
        container?.removeEventListener("touchmove", onManualScroll);
        editor.off("transaction", onTransaction);
      };
    }, [editor, editable, focusMode, scrollContainer]);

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
    }, [onActiveHeadingChange, editor, docKey]);

    // Highlight links with pointer cursor & tooltip hint when holding Cmd/Ctrl in Edit mode.
    useEffect(() => {
      const rootEl = rootWrapperRef.current;
      if (!rootEl || !editable) {
        rootEl?.classList.remove("inkstone-mod-pressed");
        return;
      }

      const syncModifierState = (pressed: boolean) => {
        rootEl.classList.toggle("inkstone-mod-pressed", pressed);
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.metaKey || event.ctrlKey) {
          syncModifierState(true);
        }
      };
      const onKeyUp = (event: KeyboardEvent) => {
        syncModifierState(event.metaKey || event.ctrlKey);
      };
      const onBlur = () => syncModifierState(false);
      const onPointerOver = (event: PointerEvent) => {
        syncModifierState(event.metaKey || event.ctrlKey);
        const target = event.target as HTMLElement | null;
        const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
        if (!anchor) return;
        const hint = i18n.t("editor.followLinkHint", {
          shortcut: formatModShortcut("Click"),
        });
        if (anchor.getAttribute("title") !== hint) {
          anchor.setAttribute("title", hint);
        }
      };

      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("keyup", onKeyUp);
      window.addEventListener("blur", onBlur);
      rootEl.addEventListener("pointerover", onPointerOver);
      return () => {
        syncModifierState(false);
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("keyup", onKeyUp);
        window.removeEventListener("blur", onBlur);
        rootEl.removeEventListener("pointerover", onPointerOver);
      };
    }, [activeI18n.language, editable]);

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
        revealSearchTerm(term: string) {
          const clean = term.trim();
          if (!clean || !editor || editor.isDestroyed) return;
          const currentKey = docKeyRef.current;
          setSearchPanelState((prev) => ({
            docKey: currentKey,
            initialTerm: clean,
            autoFocusInput: false,
            seedSeq: (prev?.seedSeq ?? 0) + 1,
          }));
          editor.commands.setSearchTerm(clean);
          editor.commands.findNext();
          requestAnimationFrame(() => {
            const container = scrollContainerRef.current;
            const activeMark = container?.querySelector<HTMLElement>(
              ".search-match-active",
            );
            activeMark?.scrollIntoView({ block: "center" });
          });
        },
        focus() {
          if (editor && !editor.isDestroyed) {
            editor.commands.focus();
          }
        },
      }),
      [editor],
    );

    return (
      <div
        ref={rootWrapperRef}
        className={cn(
          "relative flex h-full flex-col",
          !editable && "inkstone-reading-view",
          className,
        )}
      >
        {editor && editable && (
          <MdEditorBubbleMenu
            editor={editor}
            scrollTarget={scrollContainer}
            onPreviewImage={(canonicalSrc, alt) => {
              const resolved = resolveAssetSrc(canonicalSrc);
              if (!resolved) return;
              setLightbox({
                docKey: docKeyRef.current,
                src: resolved,
                alt,
              });
            }}
            canRevealImage={canRevealImage}
            onRevealImage={onRevealImage}
          />
        )}
        {editor && editable && (
          <DragHandle editor={editor}>
            <div className="print-hide mr-1 cursor-grab rounded-md p-0.5 text-popover-foreground/40 hover:bg-accent hover:text-accent-foreground">
              <GripVertical className="size-4" />
            </div>
          </DragHandle>
        )}
        {editor && searchOpen && searchPanelState && (
          <SearchPanel
            key={`${searchPanelState.docKey}:${searchPanelState.seedSeq}`}
            editor={editor}
            editable={editable}
            initialTerm={searchPanelState.initialTerm}
            autoFocusInput={searchPanelState.autoFocusInput}
            onClose={() => {
              setSearchPanelState(null);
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
        {activeLightbox && (
          <div
            data-slot="editor-image-lightbox"
            className="print-hide fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black/80 p-8 backdrop-blur-xs"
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
              src={activeLightbox.src}
              alt={activeLightbox.alt}
              className="max-h-full min-h-0 max-w-full rounded-lg object-contain shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            />
            {activeLightbox.alt && (
              <p
                className="mt-3 max-w-2xl shrink-0 text-center text-xs text-white/80"
                onClick={(event) => event.stopPropagation()}
              >
                {activeLightbox.alt}
              </p>
            )}
          </div>
        )}
      </div>
    );
  },
);
