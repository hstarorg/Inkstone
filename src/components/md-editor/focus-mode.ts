import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

interface FocusModeState {
  enabled: boolean;
  focused: boolean;
  decorations: DecorationSet;
}

interface FocusModeMeta {
  enabled?: boolean;
  focused?: boolean;
}

const focusModePluginKey = new PluginKey<FocusModeState>("focusMode");

const CONTAINER_BLOCK_TYPES = new Set([
  "bulletList",
  "orderedList",
  "taskList",
  "listItem",
  "taskItem",
  "blockquote",
  "callout",
  "table",
]);

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    focusMode: {
      setFocusMode: (enabled: boolean) => ReturnType;
    };
  }
}

function selectionOverlapsNode(
  from: number,
  to: number,
  nodeFrom: number,
  nodeTo: number,
): boolean {
  if (from === to) {
    return from > nodeFrom && from < nodeTo;
  }
  return from < nodeTo && to > nodeFrom;
}

export function buildFocusDecorations(state: EditorState): DecorationSet {
  const { from, to } = state.selection;
  const decorations: Decoration[] = [];

  const visitChildren = (parent: ProseMirrorNode, contentStart: number) => {
    parent.forEach((node, offset) => {
      if (!node.isBlock) return;
      const nodeFrom = contentStart + offset;
      const nodeTo = nodeFrom + node.nodeSize;

      if (!selectionOverlapsNode(from, to, nodeFrom, nodeTo)) {
        decorations.push(
          Decoration.node(nodeFrom, nodeTo, { class: "focus-dim" }),
        );
        return;
      }

      if (CONTAINER_BLOCK_TYPES.has(node.type.name)) {
        visitChildren(node, nodeFrom + 1);
      }
    });
  };

  visitChildren(state.doc, 0);
  return DecorationSet.create(state.doc, decorations);
}

function getMountedEditorDom(editor: {
  isDestroyed?: boolean;
  editorView?: { dom?: HTMLElement } | null;
}): HTMLElement | null {
  if (editor.isDestroyed) return null;
  return editor.editorView?.dom ?? null;
}

export const FocusMode = Extension.create<
  Record<string, never>,
  { enabled: boolean }
>({
  name: "focusMode",

  addStorage() {
    return {
      enabled: false,
    };
  },

  addCommands() {
    return {
      setFocusMode:
        (enabled) =>
        ({ tr, editor, dispatch }) => {
          this.storage.enabled = enabled;
          if (dispatch) {
            const dom = getMountedEditorDom(
              editor as unknown as {
                isDestroyed?: boolean;
                editorView?: { dom?: HTMLElement } | null;
              },
            );
            const hasDomFocus = Boolean(
              dom &&
              (editor.isFocused ||
                dom.contains(dom.ownerDocument.activeElement)),
            );
            tr.setMeta(focusModePluginKey, {
              enabled,
              focused: hasDomFocus,
            } satisfies FocusModeMeta);
            tr.setMeta("addToHistory", false);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<FocusModeState>({
        key: focusModePluginKey,
        state: {
          init: (_, state) => {
            const enabled = this.storage.enabled;
            const dom = getMountedEditorDom(
              this.editor as unknown as {
                isDestroyed?: boolean;
                editorView?: { dom?: HTMLElement } | null;
              },
            );
            const focused = Boolean(
              dom &&
              (this.editor.isFocused ||
                dom.contains(dom.ownerDocument.activeElement)),
            );
            return {
              enabled,
              focused,
              decorations:
                enabled && focused
                  ? buildFocusDecorations(state)
                  : DecorationSet.empty,
            };
          },
          apply(tr, value, _oldState, newState) {
            const meta = tr.getMeta(focusModePluginKey) as
              FocusModeMeta | undefined;
            const focusMeta = Boolean(tr.getMeta("focus"));
            const blurMeta = Boolean(tr.getMeta("blur"));

            const enabled = meta?.enabled ?? value.enabled;
            const focused =
              meta?.focused !== undefined
                ? meta.focused
                : blurMeta
                  ? false
                  : focusMeta
                    ? true
                    : value.focused;

            if (!enabled || !focused) {
              if (
                value.enabled === enabled &&
                value.focused === focused &&
                value.decorations === DecorationSet.empty
              ) {
                return value;
              }
              return { enabled, focused, decorations: DecorationSet.empty };
            }

            if (
              !meta &&
              !focusMeta &&
              !blurMeta &&
              !tr.docChanged &&
              !tr.selectionSet
            ) {
              return value;
            }
            return {
              enabled,
              focused,
              decorations: buildFocusDecorations(newState),
            };
          },
        },
        props: {
          decorations(state) {
            return focusModePluginKey.getState(state)?.decorations;
          },
        },
      }),
    ];
  },
});
