import { HighlightStyle } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const inkstoneHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading],
    color: "var(--hljs-title)",
  },
  {
    tag: tags.strong,
    color: "var(--hljs-keyword)",
  },
  {
    tag: tags.emphasis,
    color: "var(--hljs-type)",
  },
  {
    tag: tags.strikethrough,
    color: "var(--muted-foreground)",
  },
  {
    tag: tags.monospace,
    color: "var(--hljs-string)",
  },
  {
    tag: tags.link,
    color: "var(--ink-accent)",
  },
  {
    tag: tags.url,
    color: "var(--hljs-number)",
  },
  {
    tag: tags.labelName,
    color: "var(--hljs-type)",
  },
  {
    tag: [tags.keyword, tags.atom, tags.bool],
    color: "var(--hljs-keyword)",
  },
  {
    tag: tags.string,
    color: "var(--hljs-string)",
  },
  {
    tag: tags.number,
    color: "var(--hljs-number)",
  },
  {
    tag: [
      tags.quote,
      tags.comment,
      tags.processingInstruction,
      tags.meta,
      tags.punctuation,
    ],
    color: "var(--hljs-comment)",
  },
]);

export const inkstoneSourceTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "transparent",
    color: "var(--foreground)",
    fontSize: "max(12px, calc(var(--editor-font-size, 16px) - 2px))",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    height: "100%",
    overflow: "auto",
    fontFamily:
      'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", monospace',
    lineHeight: "calc(var(--editor-line-height, 1.75) - 0.1)",
    fontVariantLigatures: "none",
  },
  ".cm-content": {
    flex: "1 1 auto",
    width: "100%",
    minWidth: "0",
    padding: "1rem 0 4rem 0",
    caretColor: "var(--ink-accent)",
  },
  ".cm-line": {
    padding: "0 1.5rem 0 1.25rem",
  },
  ".cm-gutters": {
    backgroundColor: "color-mix(in srgb, var(--muted) 35%, var(--background))",
    borderRight: "1px solid color-mix(in srgb, var(--border) 70%, transparent)",
    color: "color-mix(in srgb, var(--muted-foreground) 65%, transparent)",
    paddingLeft: "0.25rem",
    userSelect: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    minWidth: "2.75rem",
    padding: "0 0.75rem 0 0.5rem",
    fontSize: "0.85em",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, currentColor 3.5%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, currentColor 3.5%, transparent)",
    color: "var(--foreground)",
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
