import {
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { DragHandle } from "@tiptap/extension-drag-handle-react";
import type { EditorState } from "@tiptap/pm/state";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { GripVertical } from "lucide-react";
import { LazyOverlayBoundary } from "@/components/error-boundary";
import type { EditorSessionCache } from "@/features/editor-pane/editor-session-cache";
import { i18n } from "@/i18n";
import type { ReadingStats } from "@/lib/markdown";
import { formatModShortcut } from "@/lib/platform";
import { cn } from "@/lib/utils";
import type {
  PasteNativeClipboardImages,
  PickImages,
  ResolveAssetSrc,
  UploadImage,
} from "./asset-image";
import { MdEditorBubbleMenu } from "./bubble-menu";
import { createMdEditorExtensions } from "./md-editor-extensions";
import { extractSingleLineSelectionSearchSeed } from "./search";
import { StatsBadge } from "./stats-badge";
import { useMdEditorSession } from "./use-md-editor-session";
import { useTypewriterScroll } from "./use-typewriter-scroll";
import "./md-editor.css";

const SearchPanel = lazy(() =>
  import("./search-panel").then((mod) => ({
    default: mod.SearchPanel,
  })),
);
const ImageLightboxDialog = lazy(() =>
  import("@/components/image-lightbox-dialog").then((mod) => ({
    default: mod.ImageLightboxDialog,
  })),
);

let nextMdEditorInstanceId = 1;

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
  readingStats?: ReadingStats;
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
      readingStats,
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
    const { i18n: activeI18n } = useTranslation();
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
      extensions: createMdEditorExtensions({
        resolveAssetSrc,
        uploadImage,
        pasteNativeClipboardImages,
        pickImages,
        autoCjkSpacing,
        enableSlashMenu,
        placeholder,
      }),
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
          const target =
            event.target instanceof Element
              ? (event.target as HTMLElement)
              : null;
          if (!target) return false;

          const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
          if (
            anchor &&
            (!editableRef.current || event.metaKey || event.ctrlKey)
          ) {
            event.preventDefault();
            const href = anchor.getAttribute("href")?.trim() ?? "";
            if (!href) {
              return true;
            }
            if (/^(https?:|mailto:)/i.test(href)) {
              void openUrl(href);
              return true;
            }
            if (onOpenLinkRef.current) {
              onOpenLinkRef.current(href);
              return true;
            }
            return true;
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
          const target =
            event.target instanceof Element
              ? (event.target as HTMLElement)
              : null;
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

    const handleScrollContainerRef = useCallback(
      (node: HTMLDivElement | null) => {
        scrollContainerRef.current = node;
        setScrollContainer(node);
      },
      [],
    );

    useLayoutEffect(() => {
      if (!editor || editor.isDestroyed) return;
      editor.commands.setAssetSrcResolver(resolveAssetSrc);
      editor.commands.setImageDropPasteDocKey(docKey);
      editor.commands.setImageUploadHandler(uploadImage);
      editor.commands.setNativeClipboardPasteHandler(
        pasteNativeClipboardImages,
      );
      editor.commands.setImagePickerHandler(pickImages);
    }, [
      docKey,
      editor,
      pasteNativeClipboardImages,
      pickImages,
      resolveAssetSrc,
      uploadImage,
    ]);

    useMdEditorSession({
      editor,
      instanceId,
      docKey,
      docKeyRef,
      defaultValue,
      externalRevision,
      externalValue,
      editable,
      focusMode,
      searchOpen,
      sessionCacheRef,
      scrollContainer,
      scrollContainerRef,
      suppressingUpdateRef,
    });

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
      if (!editable) {
        editor.commands.dismissSlashMenu();
      }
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

    // Global keyboard listener so Cmd/Ctrl+F works even when focus is on body in Read mode.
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
    }, [docKey, editor]);

    useTypewriterScroll({
      editor,
      editable,
      focusMode,
      scrollContainer,
      scrollContainerRef,
      suppressingUpdateRef,
    });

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
    // Never mutate `<a>` attributes inside ProseMirror's DOM (`DOMObserver` parses `<a title>` into `link.attrs.title`).
    useEffect(() => {
      const rootEl = rootWrapperRef.current;
      if (!rootEl || !editable) {
        rootEl?.classList.remove("inkstone-mod-pressed");
        rootEl?.removeAttribute("title");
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
      const clearRootTitle = () => {
        rootEl.removeAttribute("title");
      };
      const onPointerOver = (event: PointerEvent) => {
        syncModifierState(event.metaKey || event.ctrlKey);
        const target =
          event.target instanceof Element
            ? (event.target as HTMLElement)
            : null;
        const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
        if (!anchor || anchor.getAttribute("title")) {
          clearRootTitle();
          return;
        }
        const hint = i18n.t("editor.followLinkHint", {
          shortcut: formatModShortcut("Click"),
        });
        if (rootEl.getAttribute("title") !== hint) {
          rootEl.setAttribute("title", hint);
        }
      };
      const onPointerOut = (event: PointerEvent) => {
        const target =
          event.target instanceof Element
            ? (event.target as HTMLElement)
            : null;
        const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
        if (!anchor) return;
        const next =
          event.relatedTarget instanceof Node ? event.relatedTarget : null;
        if (!next || !anchor.contains(next)) {
          clearRootTitle();
        }
      };

      clearRootTitle();
      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("keyup", onKeyUp);
      window.addEventListener("blur", onBlur);
      rootEl.addEventListener("pointerover", onPointerOver);
      rootEl.addEventListener("pointerout", onPointerOut);
      rootEl.addEventListener("pointerleave", clearRootTitle);
      rootEl.addEventListener("wheel", clearRootTitle, { passive: true });
      rootEl.addEventListener("scroll", clearRootTitle, {
        capture: true,
        passive: true,
      });
      return () => {
        syncModifierState(false);
        clearRootTitle();
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("keyup", onKeyUp);
        window.removeEventListener("blur", onBlur);
        rootEl.removeEventListener("pointerover", onPointerOver);
        rootEl.removeEventListener("pointerout", onPointerOut);
        rootEl.removeEventListener("pointerleave", clearRootTitle);
        rootEl.removeEventListener("wheel", clearRootTitle);
        rootEl.removeEventListener("scroll", clearRootTitle, true);
      };
    }, [activeI18n.language, docKey, editable]);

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
          <LazyOverlayBoundary
            resetKey={`${searchPanelState.docKey}:${searchPanelState.seedSeq}`}
            onClose={() => {
              setSearchPanelState(null);
              if (editable) editor.commands.focus();
            }}
          >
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
          </LazyOverlayBoundary>
        )}
        <div
          ref={handleScrollContainerRef}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {topSlot}
          <EditorContent editor={editor} className="relative" />
        </div>
        {showStats && readingStats && <StatsBadge stats={readingStats} />}
        {activeLightbox !== null && (
          <LazyOverlayBoundary
            resetKey={activeLightbox.src}
            onClose={() => setLightbox(null)}
          >
            <ImageLightboxDialog
              open
              src={activeLightbox.src}
              alt={activeLightbox.alt}
              caption={activeLightbox.alt || undefined}
              onClose={() => setLightbox(null)}
            />
          </LazyOverlayBoundary>
        )}
      </div>
    );
  },
);
