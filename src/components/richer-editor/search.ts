import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

interface Match {
  from: number;
  to: number;
}

interface SearchPluginState {
  term: string;
  matches: Match[];
  activeIndex: number;
  hasJumped: boolean;
  decorations: DecorationSet;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    search: {
      setSearchTerm: (term: string) => ReturnType;
      clearSearch: () => ReturnType;
      findNext: () => ReturnType;
      findPrevious: () => ReturnType;
      replaceActive: (replacement: string) => ReturnType;
      replaceAll: (replacement: string) => ReturnType;
    };
  }
}

export const searchPluginKey = new PluginKey<SearchPluginState>("search");

function findMatches(doc: PMNode, term: string): Match[] {
  const matches: Match[] = [];
  if (!term) return matches;
  const query = term.toLowerCase();

  // Search per textblock so matches spanning marks (e.g. `**bold** text`) are found.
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
        // Non-text inline atoms (image, hardBreak, rawInline) act as word boundaries.
        posMap.push(-1);
        combined += "\uFFFC";
      }
      return false;
    });

    if (!combined) return false;
    const lower = combined.toLowerCase();
    let index = lower.indexOf(query);
    while (index !== -1) {
      const from = posMap[index];
      const endPos = posMap[index + query.length - 1];
      if (from !== -1 && endPos !== -1) {
        matches.push({ from, to: endPos + 1 });
      }
      index = lower.indexOf(query, index + query.length);
    }
    return false;
  });

  return matches;
}

function buildState(
  doc: PMNode,
  term: string,
  activeIndex: number,
  hasJumped: boolean,
): SearchPluginState {
  const matches = findMatches(doc, term);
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
  return { term, matches, activeIndex: clamped, hasJumped, decorations };
}

function jumpToMatch(index: number) {
  return ({
    state,
    dispatch,
  }: {
    state: import("@tiptap/pm/state").EditorState;
    dispatch?: (tr: import("@tiptap/pm/state").Transaction) => void;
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
          if (dispatch) {
            dispatch(state.tr.insertText(replacement, match.from, match.to));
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
              tr = tr.insertText(replacement, match.from, match.to);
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
          init: (_, state) => buildState(state.doc, "", 0, false),
          apply: (tr, value, _oldState, newState) => {
            const meta = tr.getMeta(searchPluginKey) as
              | { term?: string; activeIndex?: number; hasJumped?: boolean }
              | undefined;
            if (meta?.term !== undefined) {
              return buildState(newState.doc, meta.term, 0, false);
            }
            if (meta?.activeIndex !== undefined) {
              return buildState(
                newState.doc,
                value.term,
                meta.activeIndex,
                meta.hasJumped ?? value.hasJumped,
              );
            }
            if (tr.docChanged && value.term) {
              return buildState(
                newState.doc,
                value.term,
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
