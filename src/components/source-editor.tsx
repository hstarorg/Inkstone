import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import {
  getSearchQuery,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import {
  Annotation,
  Compartment,
  EditorState,
  Transaction,
} from "@codemirror/state";
import {
  type DecorationSet,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type {
  PasteNativeClipboardImages,
  UploadImage,
} from "@/components/md-editor/asset-image";
import {
  buildSourceCodeDecorations,
  formatSourceImageMarkdown,
} from "@/components/source-code-decorations";
import {
  buildSourceSelectionWrapSpec,
  buildSourceUrlPasteLinkSpec,
  extractCodeMirrorSingleLineSelectionSeed,
  extractSourceHeadingLocations,
  insertSourceLinkCommand,
  resolveActiveSourceHeadingIndex,
  toggleSourceBoldCommand,
  toggleSourceInlineCodeCommand,
  toggleSourceItalicCommand,
  toggleSourceStrikeCommand,
  type SourceHeadingLocation,
} from "@/components/source-editor-commands";
import {
  computeScrollRatio,
  resolveScrollTopFromRatio,
  type EditorSessionCache,
} from "@/features/editor-pane/editor-session-cache";
import {
  extractImageFilesFromDataTransfer,
  shouldAttemptNativeClipboardImagePaste,
} from "@/lib/clipboard-images";
import type { LineEnding, ReadingStats } from "@/lib/markdown";

const externalSync = Annotation.define<boolean>();
const i18nCompartment = new Compartment();
const editableCompartment = new Compartment();
let nextSourceEditorInstanceId = 1;

const markdownCodeBlockDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildSourceCodeDecorations(
        view.state,
        view.visibleRanges,
      );
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      ) {
        this.decorations = buildSourceCodeDecorations(
          update.state,
          update.view.visibleRanges,
        );
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
  },
);

const inkstoneHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading],
    fontWeight: "650",
    color: "var(--foreground)",
  },
  {
    tag: [tags.processingInstruction, tags.meta, tags.punctuation],
    color: "color-mix(in srgb, var(--muted-foreground) 78%, transparent)",
  },
  {
    tag: tags.labelName,
    color: "var(--ink-accent)",
  },
  {
    tag: tags.strong,
    fontWeight: "650",
  },
  {
    tag: tags.emphasis,
    fontStyle: "italic",
  },
  {
    tag: tags.strikethrough,
    textDecoration: "line-through",
    color: "var(--muted-foreground)",
  },
  {
    tag: [tags.link, tags.url],
    color: "var(--ink-accent)",
  },
  {
    tag: [tags.quote, tags.comment],
    color: "var(--muted-foreground)",
  },
  {
    tag: [tags.keyword, tags.atom, tags.bool],
    color: "var(--ink-accent)",
  },
  {
    tag: [tags.string, tags.number],
    color: "color-mix(in srgb, var(--foreground) 82%, var(--ink-accent))",
  },
]);

const inkstoneSourceTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "transparent",
    color: "var(--foreground)",
    fontSize: "var(--editor-font-size, 16px)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    height: "100%",
    overflow: "auto",
    justifyContent: "center",
    fontFamily:
      'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", monospace',
    lineHeight: "var(--editor-line-height, 1.75)",
  },
  ".cm-content": {
    flex: "0 1 var(--editor-max-width, 70ch)",
    width: "100%",
    maxWidth: "var(--editor-max-width, 70ch)",
    minWidth: "0",
    padding: "2rem 2rem 4rem 1rem",
    caretColor: "var(--ink-accent)",
  },
  ".cm-line": {
    padding: "0 0.5rem",
  },
  ".cm-line.cm-md-code-line": {
    backgroundColor: "var(--code-bg)",
    color: "var(--code-fg)",
    boxShadow:
      "inset 1px 0 0 var(--code-border), inset -1px 0 0 var(--code-border)",
    paddingLeft: "0.85rem",
    paddingRight: "0.85rem",
  },
  ".cm-line.cm-md-code-line-single": {
    boxShadow: "inset 0 0 0 1px var(--code-border)",
    borderRadius: "0.5rem",
  },
  ".cm-line.cm-md-code-line-first": {
    backgroundColor: "var(--code-header-bg)",
    boxShadow:
      "inset 1px 1px 0 var(--code-border), inset -1px 0 0 var(--code-border), inset 0 -1px 0 color-mix(in srgb, var(--code-border) 75%, transparent)",
    borderTopLeftRadius: "0.5rem",
    borderTopRightRadius: "0.5rem",
  },
  ".cm-line.cm-md-code-line-last": {
    boxShadow:
      "inset 1px 0 0 var(--code-border), inset -1px -1px 0 var(--code-border)",
    borderBottomLeftRadius: "0.5rem",
    borderBottomRightRadius: "0.5rem",
  },
  ".cm-md-inline-code": {
    backgroundColor: "var(--inline-code-bg)",
    borderRadius: "0.28em",
    padding: "0.1em 0.3em",
  },
  ".cm-gutters": {
    backgroundColor: "transparent",
    borderRight: "none",
    color: "color-mix(in srgb, var(--muted-foreground) 55%, transparent)",
    paddingLeft: "0.75rem",
    userSelect: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    minWidth: "2.25rem",
    paddingRight: "0.5rem",
    fontSize: "0.8em",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, currentColor 3.5%, transparent)",
    borderRadius: "0.25rem",
  },
  ".cm-activeLine.cm-md-code-line": {
    backgroundColor: "color-mix(in srgb, var(--code-fg) 6%, var(--code-bg))",
    borderRadius: "0",
  },
  ".cm-activeLine.cm-md-code-line-single": {
    borderRadius: "0.5rem",
  },
  ".cm-activeLine.cm-md-code-line-first": {
    backgroundColor:
      "color-mix(in srgb, var(--code-fg) 5%, var(--code-header-bg))",
    borderTopLeftRadius: "0.5rem",
    borderTopRightRadius: "0.5rem",
  },
  ".cm-activeLine.cm-md-code-line-last": {
    borderBottomLeftRadius: "0.5rem",
    borderBottomRightRadius: "0.5rem",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "transparent",
    color: "var(--muted-foreground)",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeft: "none",
    width: "0",
    overflow: "visible",
  },
  ".cm-cursor::after, .cm-dropCursor::after": {
    content: '""',
    position: "absolute",
    left: "0",
    top: "50%",
    height: "1.2em",
    transform: "translateY(-50%)",
    borderLeft: "1.5px solid var(--ink-accent)",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    {
      backgroundColor: "var(--selection-bg)",
    },
  ".cm-selectionMatch": {
    backgroundColor: "color-mix(in srgb, var(--ink-accent) 18%, transparent)",
    borderRadius: "0.15em",
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, #facc15 40%, transparent)",
    borderRadius: "0.15em",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, #f97316 55%, transparent)",
  },
  ".cm-placeholder": {
    color: "color-mix(in srgb, currentColor 35%, transparent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    borderColor: "var(--border)",
  },
  ".cm-panels.cm-panels-top": {
    borderBottom: "1px solid var(--border)",
  },
  ".cm-panel.cm-search": {
    padding: "0.5rem 0.75rem",
    fontSize: "12px",
    fontFamily: "var(--font-sans)",
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.35rem",
  },
  ".cm-panel.cm-search input, .cm-panel.cm-search button": {
    fontSize: "12px",
    borderRadius: "0.375rem",
    border: "1px solid var(--border)",
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    padding: "0.2rem 0.45rem",
  },
  ".cm-panel.cm-search button": {
    backgroundImage: "none",
    cursor: "pointer",
  },
  ".cm-panel.cm-search button:hover": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  ".cm-panel.cm-search button[name=close]": {
    border: "none",
    backgroundColor: "transparent",
    color: "var(--muted-foreground)",
    marginLeft: "auto",
  },
  ".cm-panel.cm-search label": {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.25rem",
    fontSize: "11px",
    color: "var(--muted-foreground)",
  },
});

function normalizeLf(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

function openCodeMirrorSearchWithSelection(view: EditorView): boolean {
  const seed = extractCodeMirrorSingleLineSelectionSeed(view.state);
  if (seed) {
    const existing = getSearchQuery(view.state);
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          search: seed,
          caseSensitive: existing.caseSensitive,
          literal: existing.literal,
          regexp: existing.regexp,
          wholeWord: existing.wholeWord,
          replace: existing.replace,
        }),
      ),
    });
  }
  return openSearchPanel(view);
}

export interface SourceEditorHandle {
  scrollToHeading: (index: number) => void;
  focus: () => void;
}

export interface SourceEditorProps {
  docKey?: string;
  value: string;
  lineEnding?: LineEnding;
  typographyKey?: string;
  editable?: boolean;
  showStats?: boolean;
  readingStats?: ReadingStats;
  uploadImage?: UploadImage;
  pasteNativeClipboardImages?: PasteNativeClipboardImages;
  sessionCache?: EditorSessionCache<unknown, EditorState>;
  pendingHighlight?: { term: string; seq: number } | null;
  onConsumeHighlight?: (seq: number) => void;
  onActiveHeadingChange?: (index: number) => void;
  onChange: (next: string) => void;
}

export const SourceEditor = forwardRef<SourceEditorHandle, SourceEditorProps>(
  function SourceEditor(
    {
      docKey = "__default__",
      value,
      lineEnding,
      typographyKey,
      editable = true,
      showStats = true,
      readingStats,
      uploadImage,
      pasteNativeClipboardImages,
      sessionCache,
      pendingHighlight,
      onConsumeHighlight,
      onActiveHeadingChange,
      onChange,
    },
    ref,
  ) {
    const { t, i18n } = useTranslation();
    const [instanceId] = useState(() => nextSourceEditorInstanceId++);
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    const onActiveHeadingChangeRef = useRef(onActiveHeadingChange);
    const uploadImageRef = useRef(uploadImage);
    const pasteNativeClipboardRef = useRef(pasteNativeClipboardImages);
    const docKeyRef = useRef(docKey);
    const lastDocKeyRef = useRef(docKey);
    const valueRef = useRef(value);
    const editableRef = useRef(editable);
    const sessionCacheRef = useRef(sessionCache);
    const headingLocationsRef = useRef<{
      lfText: string;
      locations: SourceHeadingLocation[];
    }>({ lfText: "", locations: [] });
    const lineEndingRef = useRef<LineEnding>(
      lineEnding ?? (value.includes("\r\n") ? "\r\n" : "\n"),
    );

    const getHeadingLocations = (lfText: string): SourceHeadingLocation[] => {
      if (headingLocationsRef.current.lfText === lfText) {
        return headingLocationsRef.current.locations;
      }
      const locations = extractSourceHeadingLocations(lfText);
      headingLocationsRef.current = { lfText, locations };
      return locations;
    };

    const syncActiveHeadingFromView = (view: EditorView) => {
      const notify = onActiveHeadingChangeRef.current;
      if (!notify) return;
      const lfText = view.state.doc.sliceString(0, undefined, "\n");
      const locations = getHeadingLocations(lfText);
      if (locations.length === 0) return;

      const scroller = view.scrollDOM;
      if (view.hasFocus) {
        notify(
          resolveActiveSourceHeadingIndex(
            locations,
            view.state.selection.main.head,
          ),
        );
        return;
      }

      const thresholdY = scroller.scrollTop + 96;
      const topBlock = view.lineBlockAtHeight(thresholdY);
      notify(resolveActiveSourceHeadingIndex(locations, topBlock.to));
    };

    useEffect(() => {
      docKeyRef.current = docKey;
      valueRef.current = value;
      editableRef.current = editable;
      uploadImageRef.current = uploadImage;
      pasteNativeClipboardRef.current = pasteNativeClipboardImages;
      sessionCacheRef.current = sessionCache;
      onActiveHeadingChangeRef.current = onActiveHeadingChange;
      onChangeRef.current = onChange;
    }, [
      docKey,
      editable,
      onActiveHeadingChange,
      onChange,
      pasteNativeClipboardImages,
      sessionCache,
      uploadImage,
      value,
    ]);

    useEffect(() => {
      lineEndingRef.current =
        lineEnding ?? (value.includes("\r\n") ? "\r\n" : "\n");
    }, [lineEnding, value]);

    const insertSourceImagePaths = (
      view: EditorView,
      targetKey: string,
      uploadedPaths: string[],
      dropPos?: number | null,
    ) => {
      if (
        viewRef.current !== view ||
        !editableRef.current ||
        docKeyRef.current !== targetKey ||
        uploadedPaths.length === 0
      ) {
        return;
      }
      const snippet = formatSourceImageMarkdown(uploadedPaths);
      if (typeof dropPos === "number") {
        const clamped = Math.max(0, Math.min(dropPos, view.state.doc.length));
        view.dispatch({
          changes: { from: clamped, to: clamped, insert: snippet },
          selection: { anchor: clamped + snippet.length },
        });
      } else {
        const sel = view.state.selection.main;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: snippet },
          selection: { anchor: sel.from + snippet.length },
        });
      }
      view.focus();
    };

    const handleSourceImageFiles = (
      view: EditorView,
      images: File[],
      dropPos?: number | null,
    ): boolean => {
      const activeUpload = uploadImageRef.current;
      if (!editableRef.current || !activeUpload || images.length === 0) {
        return false;
      }

      const targetKey = docKeyRef.current;
      void Promise.all(images.map((file) => activeUpload(file)))
        .then((uploadedPaths) => {
          insertSourceImagePaths(view, targetKey, uploadedPaths, dropPos);
        })
        .catch((err) => {
          console.error(
            "Failed to save pasted/dropped image in Source mode:",
            err,
          );
        });
      return true;
    };

    const buildFreshState = (
      docText: string,
      isEditable: boolean,
      placeholderText: string,
      phrasesMap: Record<string, string>,
    ) =>
      EditorState.create({
        doc: docText,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          // Custom-drawn selection/caret avoids WebKit's oversized CJK caret bug in native controls.
          drawSelection(),
          dropCursor(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          EditorView.lineWrapping,
          editableCompartment.of([
            EditorState.readOnly.of(!isEditable),
            EditorView.editable.of(isEditable),
          ]),
          i18nCompartment.of([
            placeholder(placeholderText),
            EditorState.phrases.of(phrasesMap),
          ]),
          markdown({ base: markdownLanguage }),
          markdownCodeBlockDecorations,
          syntaxHighlighting(inkstoneHighlightStyle),
          search({ top: true }),
          keymap.of([
            {
              key: "Mod-f",
              run: (view) => openCodeMirrorSearchWithSelection(view),
            },
            {
              key: "Mod-b",
              run: toggleSourceBoldCommand,
            },
            {
              key: "Mod-i",
              run: toggleSourceItalicCommand,
            },
            {
              key: "Mod-e",
              run: toggleSourceInlineCodeCommand,
            },
            {
              key: "Mod-Shift-x",
              run: toggleSourceStrikeCommand,
            },
            {
              key: "Mod-Shift-k",
              run: insertSourceLinkCommand,
            },
            indentWithTab,
            ...searchKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          inkstoneSourceTheme,
          EditorView.domEventHandlers({
            keydown(event, view) {
              if (
                !editableRef.current ||
                event.isComposing ||
                event.keyCode === 229 ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey
              ) {
                return false;
              }
              const spec = buildSourceSelectionWrapSpec(view.state, event.key);
              if (spec) {
                event.preventDefault();
                view.dispatch(spec);
                return true;
              }
              return false;
            },
            paste(event, view) {
              if (!editableRef.current) return false;
              const plain = event.clipboardData?.getData("text/plain") ?? "";
              if (plain) {
                const linkSpec = buildSourceUrlPasteLinkSpec(view.state, plain);
                if (linkSpec) {
                  event.preventDefault();
                  view.dispatch(linkSpec);
                  return true;
                }
              }

              const clipboardImages = extractImageFilesFromDataTransfer(
                event.clipboardData,
              );
              if (clipboardImages.length > 0) {
                const handled = handleSourceImageFiles(view, clipboardImages);
                if (handled) {
                  event.preventDefault();
                }
                return handled;
              }

              const nativePaste = pasteNativeClipboardRef.current;
              if (
                nativePaste &&
                shouldAttemptNativeClipboardImagePaste(event.clipboardData)
              ) {
                event.preventDefault();
                const targetKey = docKeyRef.current;
                void nativePaste()
                  .then((uploadedPaths) => {
                    insertSourceImagePaths(view, targetKey, uploadedPaths);
                  })
                  .catch((err) => {
                    console.error(
                      "Failed to paste native clipboard image in Source mode:",
                      err,
                    );
                  });
                return true;
              }

              return false;
            },
            drop(event, view) {
              const pos = view.posAtCoords({
                x: event.clientX,
                y: event.clientY,
              });
              const droppedImages = extractImageFilesFromDataTransfer(
                event.dataTransfer,
              );
              const handled = handleSourceImageFiles(view, droppedImages, pos);
              if (handled) {
                event.preventDefault();
              }
              return handled;
            },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.selectionSet) {
              syncActiveHeadingFromView(update.view);
            }
            if (
              !update.docChanged ||
              update.transactions.some((tr) => tr.annotation(externalSync))
            ) {
              return;
            }
            // Preserve the document's original CRLF/LF line endings on save.
            onChangeRef.current(
              update.state.doc.sliceString(0, undefined, lineEndingRef.current),
            );
          }),
        ],
      });

    useEffect(() => {
      const parent = containerRef.current;
      if (!parent) return;

      const cache = sessionCacheRef.current;
      const initialKey = docKeyRef.current;
      const initialValue = valueRef.current;
      const initialEditable = editableRef.current;
      const placeholderText = t("sourceEditor.placeholder");
      const phrasesMap = t("sourceEditor.phrases", {
        returnObjects: true,
      }) as Record<string, string>;

      const cached = cache?.getSourceSnapshot(initialKey);
      const canReuseCachedState = Boolean(
        cached && cached.ownerInstanceId === instanceId,
      );
      const crossViewRatio =
        cache?.consumePendingCrossViewRatio(initialKey, "source") ?? null;

      const initialState =
        canReuseCachedState && cached
          ? cached.state
          : buildFreshState(
              initialValue,
              initialEditable,
              placeholderText,
              phrasesMap,
            );

      const view = new EditorView({ state: initialState, parent });
      viewRef.current = view;
      lastDocKeyRef.current = initialKey;

      if (canReuseCachedState) {
        const currentLf = view.state.doc.sliceString(0, undefined, "\n");
        if (normalizeLf(initialValue) !== currentLf) {
          view.dispatch({
            changes: {
              from: 0,
              to: view.state.doc.length,
              insert: initialValue,
            },
            annotations: [
              externalSync.of(true),
              Transaction.addToHistory.of(false),
            ],
          });
        }
        view.dispatch({
          effects: [
            editableCompartment.reconfigure([
              EditorState.readOnly.of(!initialEditable),
              EditorView.editable.of(initialEditable),
            ]),
            i18nCompartment.reconfigure([
              placeholder(placeholderText),
              EditorState.phrases.of(phrasesMap),
            ]),
          ],
        });
      } else if (cached) {
        const sel = cached.state.selection.main;
        const maxLen = view.state.doc.length;
        view.dispatch({
          selection: {
            anchor: Math.min(sel.anchor, maxLen),
            head: Math.min(sel.head, maxLen),
          },
        });
      }

      const applyInitialScroll = () => {
        const scroller = view.scrollDOM;
        if (crossViewRatio !== null) {
          scroller.scrollTop = resolveScrollTopFromRatio(
            crossViewRatio,
            scroller.scrollHeight,
            scroller.clientHeight,
          );
        } else if (cached) {
          scroller.scrollTop = cached.scrollTop;
        }
      };
      applyInitialScroll();
      const rafId = requestAnimationFrame(applyInitialScroll);

      const onScroll = () => {
        const scroller = view.scrollDOM;
        const top = scroller.scrollTop;
        const activeCache = sessionCacheRef.current;
        if (activeCache) {
          const ratio = computeScrollRatio(
            top,
            scroller.scrollHeight,
            scroller.clientHeight,
          );
          activeCache.updateLiveScroll(docKeyRef.current, "source", top, ratio);
        }
        if (onActiveHeadingChangeRef.current) {
          const lfText = view.state.doc.sliceString(0, undefined, "\n");
          const locations = getHeadingLocations(lfText);
          if (locations.length > 0) {
            const topBlock = view.lineBlockAtHeight(top + 96);
            onActiveHeadingChangeRef.current(
              resolveActiveSourceHeadingIndex(locations, topBlock.to),
            );
          }
        }
      };
      view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
      syncActiveHeadingFromView(view);

      const onOpenFind = () => {
        openCodeMirrorSearchWithSelection(view);
      };
      window.addEventListener("inkstone:open-find-in-note", onOpenFind);

      return () => {
        cancelAnimationFrame(rafId);
        view.scrollDOM.removeEventListener("scroll", onScroll);
        window.removeEventListener("inkstone:open-find-in-note", onOpenFind);

        const activeCache = sessionCacheRef.current;
        if (activeCache) {
          const scroller = view.scrollDOM;
          const top = scroller.scrollTop;
          const ratio = computeScrollRatio(
            top,
            scroller.scrollHeight,
            scroller.clientHeight,
          );
          activeCache.saveSourceSnapshot(lastDocKeyRef.current, {
            state: view.state,
            rawMarkdown: view.state.doc.sliceString(
              0,
              undefined,
              lineEndingRef.current,
            ),
            scrollTop: top,
            scrollRatio: ratio,
            ownerInstanceId: instanceId,
          });
        }

        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Swap tabs in place inside the existing CodeMirror instance, preserving per-tab undo stack, selection & scroll.
    useEffect(() => {
      const view = viewRef.current;
      if (!view || lastDocKeyRef.current === docKey) return;

      const cache = sessionCacheRef.current;
      const scroller = view.scrollDOM;
      if (cache) {
        const prevTop = scroller.scrollTop;
        const prevRatio = computeScrollRatio(
          prevTop,
          scroller.scrollHeight,
          scroller.clientHeight,
        );
        cache.saveSourceSnapshot(lastDocKeyRef.current, {
          state: view.state,
          rawMarkdown: view.state.doc.sliceString(
            0,
            undefined,
            lineEndingRef.current,
          ),
          scrollTop: prevTop,
          scrollRatio: prevRatio,
          ownerInstanceId: instanceId,
        });
      }

      lastDocKeyRef.current = docKey;
      lineEndingRef.current =
        lineEnding ?? (value.includes("\r\n") ? "\r\n" : "\n");

      const placeholderText = t("sourceEditor.placeholder");
      const phrasesMap = t("sourceEditor.phrases", {
        returnObjects: true,
      }) as Record<string, string>;

      const cached = cache?.getSourceSnapshot(docKey);
      const canReuseCachedState = Boolean(
        cached && cached.ownerInstanceId === instanceId,
      );
      const crossViewRatio =
        cache?.consumePendingCrossViewRatio(docKey, "source") ?? null;

      if (canReuseCachedState && cached) {
        view.setState(cached.state);
        const currentLf = view.state.doc.sliceString(0, undefined, "\n");
        if (normalizeLf(value) !== currentLf) {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: value },
            annotations: [
              externalSync.of(true),
              Transaction.addToHistory.of(false),
            ],
          });
        }
        view.dispatch({
          effects: [
            editableCompartment.reconfigure([
              EditorState.readOnly.of(!editable),
              EditorView.editable.of(editable),
            ]),
            i18nCompartment.reconfigure([
              placeholder(placeholderText),
              EditorState.phrases.of(phrasesMap),
            ]),
          ],
        });
      } else {
        view.setState(
          buildFreshState(value, editable, placeholderText, phrasesMap),
        );
        if (cached) {
          const sel = cached.state.selection.main;
          const maxLen = view.state.doc.length;
          view.dispatch({
            selection: {
              anchor: Math.min(sel.anchor, maxLen),
              head: Math.min(sel.head, maxLen),
            },
          });
        }
      }

      if (crossViewRatio !== null) {
        scroller.scrollTop = resolveScrollTopFromRatio(
          crossViewRatio,
          scroller.scrollHeight,
          scroller.clientHeight,
        );
      } else if (cached) {
        scroller.scrollTop = cached.scrollTop;
      } else {
        scroller.scrollTop = 0;
      }
      syncActiveHeadingFromView(view);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey]);

    // Sync external document reloads or formatting transforms without marking the tab dirty.
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const currentLf = view.state.doc.sliceString(0, undefined, "\n");
      if (normalizeLf(value) === currentLf) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        annotations: [
          externalSync.of(true),
          Transaction.addToHistory.of(false),
        ],
      });
    }, [value]);

    // Re-measure custom cursor, selection rects, and gutter alignment after CSS typography changes.
    useEffect(() => {
      viewRef.current?.requestMeasure();
    }, [typographyKey]);

    // Synchronize read-only lock state in place without losing scroll or selection.
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: editableCompartment.reconfigure([
          EditorState.readOnly.of(!editable),
          EditorView.editable.of(editable),
        ]),
      });
    }, [editable]);

    // Update CodeMirror placeholder and built-in search panel labels when UI language changes.
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const phrases = t("sourceEditor.phrases", {
        returnObjects: true,
      }) as Record<string, string>;
      view.dispatch({
        effects: i18nCompartment.reconfigure([
          placeholder(t("sourceEditor.placeholder")),
          EditorState.phrases.of(phrases),
        ]),
      });
    }, [i18n.language, t]);

    // Reveal and scroll to full-text search matches opened from SearchPalette.
    useEffect(() => {
      const view = viewRef.current;
      if (!view || !pendingHighlight) return;
      const needle = pendingHighlight.term.trim().toLowerCase();
      if (needle) {
        const hay = view.state.doc.toString().toLowerCase();
        const idx = hay.indexOf(needle);
        if (idx !== -1) {
          view.dispatch({
            selection: { anchor: idx, head: idx + needle.length },
            effects: EditorView.scrollIntoView(idx, { y: "center" }),
          });
        }
      }
      onConsumeHighlight?.(pendingHighlight.seq);
    }, [docKey, onConsumeHighlight, pendingHighlight]);

    useImperativeHandle(
      ref,
      () => ({
        scrollToHeading(index: number) {
          const view = viewRef.current;
          if (!view) return;
          const lfText = view.state.doc.sliceString(0, undefined, "\n");
          const locations = getHeadingLocations(lfText);
          const target = locations.find((loc) => loc.index === index);
          if (!target) return;
          const clamped = Math.max(
            0,
            Math.min(target.from, view.state.doc.length),
          );
          const line = view.state.doc.lineAt(clamped);
          view.dispatch({
            selection: { anchor: line.to },
            effects: EditorView.scrollIntoView(line.from, {
              y: "start",
              yMargin: 24,
            }),
          });
          view.focus();
          onActiveHeadingChangeRef.current?.(index);
        },
        focus() {
          viewRef.current?.focus();
        },
      }),
      [],
    );

    return (
      <div className="relative flex h-full flex-col overflow-hidden">
        <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden" />
        {showStats && readingStats && (
          <div
            data-testid="source-stats-badge"
            className="print-hide pointer-events-none absolute right-4 bottom-2.5 z-20 flex items-center gap-2 rounded-md bg-background/85 px-2 py-0.5 text-[11px] text-muted-foreground backdrop-blur-xs"
          >
            <span>
              {t("editor.stats.words", { count: readingStats.words })}
            </span>
            <span className="opacity-40">·</span>
            <span>
              {t("editor.stats.chars", { count: readingStats.characters })}
            </span>
            {readingStats.readingMinutes > 0 && (
              <>
                <span className="opacity-40">·</span>
                <span>
                  {t("editor.stats.minRead", {
                    count: readingStats.readingMinutes,
                  })}
                </span>
              </>
            )}
          </div>
        )}
      </div>
    );
  },
);
