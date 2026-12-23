import {
  EditorSelection,
  type EditorState,
  type StateCommand,
  type TransactionSpec,
} from "@codemirror/state";
import type { Heading, Root, RootContent } from "mdast";
import {
  parseStandalonePasteUrl,
  PUNCTUATION_WRAP_PAIRS,
  type WrapPair,
} from "@/components/md-editor/smart-input";
import { splitFrontmatter } from "@/lib/markdown";
import { parser } from "@/lib/markdown/remark-processors";

export interface SourceHeadingLocation {
  index: number;
  level: number;
  from: number;
  to: number;
}

export function extractSourceHeadingLocations(
  rawLfText: string,
): SourceHeadingLocation[] {
  const normalized = rawLfText.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return [];

  const bomOffset = normalized.startsWith("\uFEFF") ? 1 : 0;
  const split = splitFrontmatter(normalized);
  const bodyOffset =
    bomOffset +
    (split.rawFrontmatter
      ? split.rawFrontmatter.replace(/\r\n?/g, "\n").length
      : 0);
  if (!split.body.trim()) return [];

  const root = parser.parse(split.body) as Root;
  const locations: SourceHeadingLocation[] = [];
  let index = 0;

  const visit = (node: Root | RootContent) => {
    if (node.type === "heading") {
      const heading = node as Heading;
      const start = heading.position?.start?.offset;
      const end = heading.position?.end?.offset;
      if (typeof start === "number" && typeof end === "number") {
        locations.push({
          index,
          level: heading.depth,
          from: bodyOffset + start,
          to: bodyOffset + end,
        });
      }
      index += 1;
      return;
    }
    if ("children" in node && Array.isArray(node.children)) {
      for (const child of node.children as RootContent[]) {
        visit(child);
      }
    }
  };

  visit(root);
  return locations;
}

export function resolveActiveSourceHeadingIndex(
  headings: readonly SourceHeadingLocation[],
  offset: number,
): number {
  if (headings.length === 0) return 0;
  let active = 0;
  for (const heading of headings) {
    if (heading.from <= offset) {
      active = heading.index;
    } else {
      break;
    }
  }
  return active;
}

export function extractCodeMirrorSingleLineSelectionSeed(
  state: EditorState,
): string {
  const sel = state.selection.main;
  if (sel.empty) return "";
  const raw = state.sliceDoc(sel.from, sel.to);
  if (
    raw.length === 0 ||
    raw.length > 200 ||
    raw.includes("\n") ||
    raw.includes("\r")
  ) {
    return "";
  }
  return raw;
}

function isSingleStarWrappedNotBold(
  docText: string,
  from: number,
  to: number,
  selected: string,
): boolean {
  if (
    selected.startsWith("***") &&
    selected.endsWith("***") &&
    selected.length >= 6 &&
    !selected.slice(3, -3).includes("*")
  ) {
    return true;
  }
  if (
    selected.startsWith("**") &&
    selected.endsWith("**") &&
    selected.length >= 4
  ) {
    return false;
  }
  if (
    selected.length >= 2 &&
    selected.startsWith("*") &&
    selected.endsWith("*") &&
    !selected.startsWith("**") &&
    !selected.endsWith("**") &&
    !selected.slice(1, -1).includes("*")
  ) {
    return true;
  }
  const before1 = from >= 1 ? docText.slice(from - 1, from) : "";
  const before2 = from >= 2 ? docText.slice(from - 2, from) : "";
  const after1 = docText.slice(to, to + 1);
  const after2 = docText.slice(to, to + 2);

  if (before1 === "*" && after1 === "*") {
    if (before2 === "**" && after2 === "**") {
      const before3 = from >= 3 ? docText.slice(from - 3, from) : "";
      const after3 = docText.slice(to, to + 3);
      return before3 === "***" && after3 === "***";
    }
    return true;
  }
  return false;
}

export function createToggleMarkdownMarkerCommand(
  marker: "**" | "*" | "`" | "~~",
): StateCommand {
  const mLen = marker.length;

  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const docText = state.doc.toString();

    const transaction = state.changeByRange((range) => {
      const { from, to } = range;
      const selected = docText.slice(from, to);

      if (marker === "*") {
        if (isSingleStarWrappedNotBold(docText, from, to, selected)) {
          if (
            selected.length >= 2 &&
            selected.startsWith("*") &&
            selected.endsWith("*") &&
            (!selected.startsWith("**") || selected.startsWith("***"))
          ) {
            const inner = selected.slice(1, -1);
            return {
              changes: { from, to, insert: inner },
              range: EditorSelection.range(from, from + inner.length),
            };
          }
          return {
            changes: [
              { from: from - 1, to: from, insert: "" },
              { from: to, to: to + 1, insert: "" },
            ],
            range: EditorSelection.range(from - 1, to - 1),
          };
        }
      } else {
        if (
          selected.length >= mLen * 2 &&
          selected.startsWith(marker) &&
          selected.endsWith(marker) &&
          !selected.slice(mLen, selected.length - mLen).includes(marker)
        ) {
          const inner = selected.slice(mLen, selected.length - mLen);
          return {
            changes: { from, to, insert: inner },
            range: EditorSelection.range(from, from + inner.length),
          };
        }
        const before = from >= mLen ? docText.slice(from - mLen, from) : "";
        const after = docText.slice(to, to + mLen);
        if (before === marker && after === marker) {
          return {
            changes: [
              { from: from - mLen, to: from, insert: "" },
              { from: to, to: to + mLen, insert: "" },
            ],
            range: EditorSelection.range(from - mLen, to - mLen),
          };
        }
      }

      const wrapped = `${marker}${selected}${marker}`;
      return {
        changes: { from, to, insert: wrapped },
        range:
          from === to
            ? EditorSelection.cursor(from + mLen)
            : EditorSelection.range(from + mLen, to + mLen),
      };
    });

    if (dispatch) {
      dispatch(
        state.update(transaction, { scrollIntoView: true, userEvent: "input" }),
      );
    }
    return true;
  };
}

export const toggleSourceBoldCommand = createToggleMarkdownMarkerCommand("**");
export const toggleSourceItalicCommand = createToggleMarkdownMarkerCommand("*");
export const toggleSourceInlineCodeCommand =
  createToggleMarkdownMarkerCommand("`");
export const toggleSourceStrikeCommand =
  createToggleMarkdownMarkerCommand("~~");

export const insertSourceLinkCommand: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const transaction = state.changeByRange((range) => {
    const selected = state.sliceDoc(range.from, range.to);
    if (selected.length > 0 && !selected.includes("\n")) {
      const insert = `[${selected}]()`;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.cursor(range.from + selected.length + 3),
      };
    }
    return {
      changes: { from: range.from, to: range.to, insert: "[]()" },
      range: EditorSelection.cursor(range.from + 1),
    };
  });
  if (dispatch) {
    dispatch(
      state.update(transaction, { scrollIntoView: true, userEvent: "input" }),
    );
  }
  return true;
};

const SOURCE_WRAP_PAIRS: Readonly<Record<string, WrapPair>> = {
  ...PUNCTUATION_WRAP_PAIRS,
  "`": { open: "`", close: "`" },
  "*": { open: "*", close: "*" },
  "~": { open: "~", close: "~" },
};

export function buildSourceSelectionWrapSpec(
  state: EditorState,
  key: string,
): TransactionSpec | null {
  if (state.readOnly) return null;
  const pair = SOURCE_WRAP_PAIRS[key];
  if (!pair) return null;
  const main = state.selection.main;
  if (main.empty) return null;
  const selected = state.sliceDoc(main.from, main.to);
  if (!selected || selected.includes("\n") || selected.includes("\r")) {
    return null;
  }

  const transaction = state.changeByRange((range) => {
    if (range.empty) return { range };
    const text = state.sliceDoc(range.from, range.to);
    if (text.includes("\n") || text.includes("\r")) return { range };
    const wrapped = `${pair.open}${text}${pair.close}`;
    return {
      changes: { from: range.from, to: range.to, insert: wrapped },
      range: EditorSelection.range(
        range.from + pair.open.length,
        range.to + pair.open.length,
      ),
    };
  });

  return {
    ...transaction,
    scrollIntoView: true,
    userEvent: "input",
  };
}

export function buildSourceUrlPasteLinkSpec(
  state: EditorState,
  pastedPlainText: string,
): TransactionSpec | null {
  if (state.readOnly) return null;
  const url = parseStandalonePasteUrl(pastedPlainText);
  if (!url) return null;

  const sel = state.selection.main;
  if (sel.empty) return null;
  const selected = state.sliceDoc(sel.from, sel.to);
  if (
    !selected.trim() ||
    selected.includes("\n") ||
    selected.includes("\r") ||
    parseStandalonePasteUrl(selected) !== null
  ) {
    return null;
  }

  const before = sel.from >= 2 ? state.sliceDoc(sel.from - 2, sel.from) : "";
  const after = state.sliceDoc(sel.to, sel.to + 1);
  if (before === "](" || after === ")") {
    return null;
  }

  const markdownLink = `[${selected}](${url})`;
  return {
    changes: { from: sel.from, to: sel.to, insert: markdownLink },
    selection: EditorSelection.cursor(sel.from + markdownLink.length),
    scrollIntoView: true,
    userEvent: "input.paste",
  };
}

export function formatSourceImageMarkdown(paths: readonly string[]): string {
  return paths.map((src) => `![](${src})`).join("\n");
}
