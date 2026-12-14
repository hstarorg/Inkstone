import { useEffect, useRef } from "react";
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
  highlightSelectionMatches,
  search,
  searchKeymap,
} from "@codemirror/search";
import {
  Annotation,
  Compartment,
  EditorState,
  RangeSetBuilder,
  Transaction,
} from "@codemirror/state";
import {
  Decoration,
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
import type { LineEnding } from "@/lib/markdown";

const externalSync = Annotation.define<boolean>();
const i18nCompartment = new Compartment();
const editableCompartment = new Compartment();

const codeLineSingleDeco = Decoration.line({
  class: "cm-md-code-line cm-md-code-line-single",
});
const codeLineFirstDeco = Decoration.line({
  class: "cm-md-code-line cm-md-code-line-first",
});
const codeLineMiddleDeco = Decoration.line({
  class: "cm-md-code-line cm-md-code-line-middle",
});
const codeLineLastDeco = Decoration.line({
  class: "cm-md-code-line cm-md-code-line-last",
});
const inlineCodeMarkDeco = Decoration.mark({
  class: "cm-md-inline-code",
});

export function buildSourceCodeDecorations(
  state: EditorState,
  ranges?: readonly { from: number; to: number }[],
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = state;
  const activeRanges = ranges ?? [{ from: 0, to: doc.length }];
  const tree = syntaxTree(state);
  let lastAddedFrom = -1;

  for (const { from, to } of activeRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === "FencedCode" || node.name === "CodeBlock") {
          const startLine = doc.lineAt(node.from).number;
          const endPos = node.to > node.from ? node.to - 1 : node.from;
          const endLine = doc.lineAt(endPos).number;

          for (let lineNo = startLine; lineNo <= endLine; lineNo += 1) {
            const line = doc.line(lineNo);
            if (line.from <= lastAddedFrom) continue;
            const deco =
              startLine === endLine
                ? codeLineSingleDeco
                : lineNo === startLine
                  ? codeLineFirstDeco
                  : lineNo === endLine
                    ? codeLineLastDeco
                    : codeLineMiddleDeco;
            builder.add(line.from, line.from, deco);
            lastAddedFrom = line.from;
          }
          return false;
        }

        if (node.name === "InlineCode" && node.to > node.from) {
          if (node.from >= lastAddedFrom) {
            builder.add(node.from, node.to, inlineCodeMarkDeco);
            lastAddedFrom = node.from;
          }
          return false;
        }
        return true;
      },
    });
  }

  return builder.finish();
}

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

export function SourceEditor({
  value,
  lineEnding,
  typographyKey,
  editable = true,
  onChange,
}: {
  value: string;
  lineEnding?: LineEnding;
  typographyKey?: string;
  editable?: boolean;
  onChange: (next: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const initialValueRef = useRef(value);
  const initialEditableRef = useRef(editable);
  const initialPlaceholderRef = useRef(t("sourceEditor.placeholder"));
  const initialPhrasesRef = useRef(
    t("sourceEditor.phrases", { returnObjects: true }) as Record<
      string,
      string
    >,
  );
  const lineEndingRef = useRef<LineEnding>(
    lineEnding ?? (value.includes("\r\n") ? "\r\n" : "\n"),
  );

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    lineEndingRef.current =
      lineEnding ?? (value.includes("\r\n") ? "\r\n" : "\n");
  }, [lineEnding, value]);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const state = EditorState.create({
      doc: initialValueRef.current,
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
          EditorState.readOnly.of(!initialEditableRef.current),
          EditorView.editable.of(initialEditableRef.current),
        ]),
        i18nCompartment.of([
          placeholder(initialPlaceholderRef.current),
          EditorState.phrases.of(initialPhrasesRef.current),
        ]),
        markdown({ base: markdownLanguage }),
        markdownCodeBlockDecorations,
        syntaxHighlighting(inkstoneHighlightStyle),
        search({ top: true }),
        keymap.of([
          indentWithTab,
          ...searchKeymap,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        inkstoneSourceTheme,
        EditorView.updateListener.of((update) => {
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

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Sync external document reloads or formatting transforms without marking the tab dirty.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentLf = view.state.doc.sliceString(0, undefined, "\n");
    if (normalizeLf(value) === currentLf) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: [externalSync.of(true), Transaction.addToHistory.of(false)],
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

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden" />
    </div>
  );
}
