import { HighlightStyle, syntaxTree } from "@codemirror/language";
import {
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { buildSourceCodeDecorations } from "@/components/source-code-decorations";

export const markdownCodeBlockDecorations = ViewPlugin.fromClass(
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

export const inkstoneHighlightStyle = HighlightStyle.define([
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

export const inkstoneSourceTheme = EditorView.theme({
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
