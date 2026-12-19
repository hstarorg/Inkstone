import {
  EditorSelection,
  type EditorState,
  type StateCommand,
} from "@codemirror/state";
import type { Heading, Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { splitFrontmatter } from "@/lib/markdown";

const headingParser = unified().use(remarkParse).use(remarkGfm);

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

  const split = splitFrontmatter(normalized);
  const bodyOffset = split.rawFrontmatter
    ? split.rawFrontmatter.replace(/\r\n?/g, "\n").length
    : 0;
  if (!split.body.trim()) return [];

  const root = headingParser.parse(split.body) as Root;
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
    !selected.endsWith("**")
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
  marker: "**" | "*" | "`",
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
            !selected.startsWith("**")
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
          selected.endsWith(marker)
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
