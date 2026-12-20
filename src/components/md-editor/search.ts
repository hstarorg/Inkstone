import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  useRegex: boolean;
}

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  caseSensitive: false,
  wholeWord: false,
  useRegex: false,
};

export interface SearchMatch {
  from: number;
  to: number;
  matchedText: string;
  captures?: (string | undefined)[];
  namedGroups?: Record<string, string | undefined>;
  context?: string;
  contextIndex?: number;
}

export interface SearchPluginState {
  term: string;
  options: SearchOptions;
  regexError: boolean;
  matches: SearchMatch[];
  activeIndex: number;
  hasJumped: boolean;
  decorations: DecorationSet;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    search: {
      setSearchTerm: (term: string) => ReturnType;
      setSearchQuery: (
        term: string,
        options?: Partial<SearchOptions>,
      ) => ReturnType;
      setSearchOptions: (options: Partial<SearchOptions>) => ReturnType;
      clearSearch: () => ReturnType;
      findNext: () => ReturnType;
      findPrevious: () => ReturnType;
      replaceActive: (replacement: string) => ReturnType;
      replaceAll: (replacement: string) => ReturnType;
    };
  }
}

export const searchPluginKey = new PluginKey<SearchPluginState>("search");

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function isWordCharacter(ch: string | undefined): boolean {
  if (!ch || ch === "\uFFFC") return false;
  return WORD_CHAR_RE.test(ch);
}

function hasWholeWordBoundaries(
  haystack: string,
  start: number,
  end: number,
): boolean {
  if (end <= start) return false;
  const firstChar = haystack[start];
  const lastChar = haystack[end - 1];
  const prevChar = start > 0 ? haystack[start - 1] : undefined;
  const nextChar = end < haystack.length ? haystack[end] : undefined;

  const leftOk = !isWordCharacter(firstChar) || !isWordCharacter(prevChar);
  const rightOk = !isWordCharacter(lastChar) || !isWordCharacter(nextChar);
  return leftOk && rightOk;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileSearchPattern(
  term: string,
  options: SearchOptions,
): { regex: RegExp | null; regexError: boolean } {
  if (!term) {
    return { regex: null, regexError: false };
  }
  const source = options.useRegex ? term : escapeRegExp(term);
  const flags = options.caseSensitive ? "gu" : "giu";
  try {
    return { regex: new RegExp(source, flags), regexError: false };
  } catch {
    if (options.useRegex) {
      try {
        return {
          regex: new RegExp(source, options.caseSensitive ? "g" : "gi"),
          regexError: false,
        };
      } catch {
        return { regex: null, regexError: true };
      }
    }
    return { regex: null, regexError: true };
  }
}

export function computeSearchMatches(
  doc: PMNode,
  term: string,
  options: SearchOptions = DEFAULT_SEARCH_OPTIONS,
): { matches: SearchMatch[]; regexError: boolean } {
  if (!term) {
    return { matches: [], regexError: false };
  }
  const { regex, regexError } = compileSearchPattern(term, options);
  if (!regex) {
    return { matches: [], regexError };
  }

  const matches: SearchMatch[] = [];

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    let combined = "";
    const posMap: number[] = [];

    node.descendants((child, childOffset) => {
      if (child.isText && child.text) {
        const startPos = pos + 1 + childOffset;
        for (let i = 0; i < child.text.length; i += 1) {
          posMap.push(startPos + i);
        }
        combined += child.text;
      } else if (child.isInline) {
        posMap.push(-1);
        combined += "\uFFFC";
      }
      return false;
    });

    if (!combined) return false;

    regex.lastIndex = 0;
    let execMatch: RegExpExecArray | null;
    while ((execMatch = regex.exec(combined)) !== null) {
      const matchedText = execMatch[0];
      const start = execMatch.index;
      if (matchedText.length === 0) {
        const charLen = (combined.codePointAt(start) ?? 0) > 0xffff ? 2 : 1;
        regex.lastIndex = start + charLen;
        continue;
      }
      const end = start + matchedText.length;
      if (matchedText.includes("\uFFFC")) {
        continue;
      }
      if (options.wholeWord && !hasWholeWordBoundaries(combined, start, end)) {
        continue;
      }

      const from = posMap[start];
      const endPos = posMap[end - 1];
      if (
        from !== undefined &&
        endPos !== undefined &&
        from !== -1 &&
        endPos !== -1
      ) {
        matches.push({
          from,
          to: endPos + 1,
          matchedText,
          captures: execMatch.slice(1),
          namedGroups: execMatch.groups,
          context: combined,
          contextIndex: start,
        });
      }
    }

    return false;
  });

  return { matches, regexError: false };
}

function expandRegexReplacement(
  matchedText: string,
  replacement: string,
  captures: readonly (string | undefined)[],
  namedGroups?: Record<string, string | undefined>,
  context = matchedText,
  contextIndex = 0,
): string {
  return replacement.replace(
    /\$(?:\$|&|`|'|<([^>]+)>|(\d{1,2}))/g,
    (token, groupName?: string, digits?: string) => {
      if (token === "$$") return "$";
      if (token === "$&") return matchedText;
      if (token === "$`") return context.slice(0, contextIndex);
      if (token === "$'") {
        return context.slice(contextIndex + matchedText.length);
      }
      if (groupName !== undefined) {
        return namedGroups ? (namedGroups[groupName] ?? "") : "";
      }
      if (digits !== undefined) {
        const n = Number.parseInt(digits, 10);
        if (n >= 1 && n <= captures.length) {
          return captures[n - 1] ?? "";
        }
        if (digits.length === 2) {
          const first = Number.parseInt(digits[0], 10);
          if (first >= 1 && first <= captures.length) {
            return `${captures[first - 1] ?? ""}${digits[1]}`;
          }
        }
      }
      return token;
    },
  );
}

export function computeMatchReplacement(
  matchedText: string,
  replacement: string,
  term: string,
  options: SearchOptions,
  match?: SearchMatch,
): string {
  if (!options.useRegex) {
    return replacement;
  }
  if (match?.captures) {
    return expandRegexReplacement(
      matchedText,
      replacement,
      match.captures,
      match.namedGroups,
      match.context,
      match.contextIndex,
    );
  }
  const flags = options.caseSensitive ? "u" : "iu";
  try {
    return matchedText.replace(new RegExp(term, flags), replacement);
  } catch {
    try {
      return matchedText.replace(
        new RegExp(term, options.caseSensitive ? "" : "i"),
        replacement,
      );
    } catch {
      return replacement;
    }
  }
}

export function extractSingleLineSelectionSearchSeed(
  state: EditorState,
  domSelectionText?: string,
): string {
  const { selection, doc } = state;
  if (!selection.empty) {
    const raw = doc.textBetween(selection.from, selection.to, "\n", "\uFFFC");
    if (
      raw.length > 0 &&
      raw.length <= 200 &&
      !raw.includes("\n") &&
      !raw.includes("\r") &&
      !raw.includes("\uFFFC")
    ) {
      return raw;
    }
  }
  if (domSelectionText) {
    if (
      domSelectionText.length > 0 &&
      domSelectionText.length <= 200 &&
      !domSelectionText.includes("\n") &&
      !domSelectionText.includes("\r")
    ) {
      return domSelectionText;
    }
  }
  return "";
}

function buildState(
  doc: PMNode,
  term: string,
  options: SearchOptions,
  activeIndex: number,
  hasJumped: boolean,
): SearchPluginState {
  const { matches, regexError } = computeSearchMatches(doc, term, options);
  const clamped = matches.length
    ? Math.min(Math.max(activeIndex, 0), matches.length - 1)
    : 0;
  const decorations = DecorationSet.create(
    doc,
    matches.map((match, index) =>
      Decoration.inline(match.from, match.to, {
        class:
          index === clamped
            ? "search-match search-match-active"
            : "search-match",
      }),
    ),
  );
  return {
    term,
    options,
    regexError,
    matches,
    activeIndex: clamped,
    hasJumped,
    decorations,
  };
}

function jumpToMatch(index: number) {
  return ({
    state,
    dispatch,
  }: {
    state: EditorState;
    dispatch?: (tr: Transaction) => void;
  }) => {
    const pluginState = searchPluginKey.getState(state);
    if (!pluginState || pluginState.matches.length === 0) return false;
    const count = pluginState.matches.length;
    const target = ((index % count) + count) % count;
    const match = pluginState.matches[target];
    if (dispatch) {
      const tr = state.tr
        .setMeta(searchPluginKey, { activeIndex: target, hasJumped: true })
        .setSelection(TextSelection.create(state.doc, match.from, match.to))
        .scrollIntoView();
      dispatch(tr);
    }
    return true;
  };
}

interface SearchPluginMeta {
  term?: string;
  options?: Partial<SearchOptions>;
  activeIndex?: number;
  hasJumped?: boolean;
}

export const Search = Extension.create({
  name: "search",

  addCommands() {
    return {
      setSearchTerm:
        (term) =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(state.tr.setMeta(searchPluginKey, { term }));
          }
          return true;
        },
      setSearchQuery:
        (term, options) =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(state.tr.setMeta(searchPluginKey, { term, options }));
          }
          return true;
        },
      setSearchOptions:
        (options) =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(state.tr.setMeta(searchPluginKey, { options }));
          }
          return true;
        },
      clearSearch:
        () =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(state.tr.setMeta(searchPluginKey, { term: "" }));
          }
          return true;
        },
      findNext:
        () =>
        ({ state, dispatch }) => {
          const pluginState = searchPluginKey.getState(state);
          if (!pluginState) return false;
          const nextIdx = pluginState.hasJumped
            ? pluginState.activeIndex + 1
            : pluginState.activeIndex;
          return jumpToMatch(nextIdx)({ state, dispatch });
        },
      findPrevious:
        () =>
        ({ state, dispatch }) => {
          const pluginState = searchPluginKey.getState(state);
          if (!pluginState) return false;
          return jumpToMatch(pluginState.activeIndex - 1)({ state, dispatch });
        },
      replaceActive:
        (replacement) =>
        ({ state, dispatch }) => {
          if (!this.editor.isEditable) return false;
          const pluginState = searchPluginKey.getState(state);
          if (!pluginState || pluginState.matches.length === 0) return false;
          const match = pluginState.matches[pluginState.activeIndex];
          const computed = computeMatchReplacement(
            match.matchedText,
            replacement,
            pluginState.term,
            pluginState.options,
            match,
          );
          if (dispatch) {
            const tr = state.tr.insertText(computed, match.from, match.to);
            const afterPos = match.from + computed.length;
            const { matches: nextMatches } = computeSearchMatches(
              tr.doc,
              pluginState.term,
              pluginState.options,
            );
            if (nextMatches.length > 0) {
              let nextIdx = nextMatches.findIndex((m) => m.from >= afterPos);
              if (nextIdx === -1) nextIdx = 0;
              const nextMatch = nextMatches[nextIdx];
              tr.setMeta(searchPluginKey, {
                activeIndex: nextIdx,
                hasJumped: true,
              })
                .setSelection(
                  TextSelection.create(tr.doc, nextMatch.from, nextMatch.to),
                )
                .scrollIntoView();
            }
            dispatch(tr);
          }
          return true;
        },
      replaceAll:
        (replacement) =>
        ({ state, dispatch }) => {
          if (!this.editor.isEditable) return false;
          const pluginState = searchPluginKey.getState(state);
          if (!pluginState || pluginState.matches.length === 0) return false;
          if (dispatch) {
            let tr = state.tr;
            [...pluginState.matches].reverse().forEach((match) => {
              const computed = computeMatchReplacement(
                match.matchedText,
                replacement,
                pluginState.term,
                pluginState.options,
                match,
              );
              tr = tr.insertText(computed, match.from, match.to);
            });
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchPluginState>({
        key: searchPluginKey,
        state: {
          init: (_, state) =>
            buildState(state.doc, "", DEFAULT_SEARCH_OPTIONS, 0, false),
          apply: (tr, value, _oldState, newState) => {
            const meta = tr.getMeta(searchPluginKey) as
              SearchPluginMeta | undefined;
            if (meta?.term !== undefined || meta?.options !== undefined) {
              const nextTerm = meta.term ?? value.term;
              const nextOptions: SearchOptions = meta.options
                ? { ...value.options, ...meta.options }
                : value.options;
              return buildState(newState.doc, nextTerm, nextOptions, 0, false);
            }
            if (meta?.activeIndex !== undefined) {
              return buildState(
                newState.doc,
                value.term,
                value.options,
                meta.activeIndex,
                meta.hasJumped ?? value.hasJumped,
              );
            }
            if (tr.docChanged && value.term) {
              return buildState(
                newState.doc,
                value.term,
                value.options,
                value.activeIndex,
                value.hasJumped,
              );
            }
            return value;
          },
        },
        props: {
          decorations(state) {
            return searchPluginKey.getState(state)?.decorations;
          },
        },
      }),
    ];
  },
});
