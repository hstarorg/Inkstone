import { findChildren } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { createLowlight } from "lowlight";

const LOWLIGHT_REFRESH_META = "inkstone:lowlight-loaded";
const lowlightPluginKey = new PluginKey<DecorationSet>("inkstone-lowlight");

export const lowlight = createLowlight();

let grammarsLoaded = false;
let grammarsPromise: Promise<void> | null = null;

export function areCodeBlockGrammarsLoaded(): boolean {
  return grammarsLoaded;
}

export function loadCodeBlockGrammars(): Promise<void> {
  if (grammarsLoaded) return Promise.resolve();
  if (grammarsPromise) return grammarsPromise;

  grammarsPromise = import("./code-block-grammars")
    .then(({ registerCommonGrammars }) => {
      registerCommonGrammars(lowlight);
      grammarsLoaded = true;
    })
    .catch(() => {
      grammarsPromise = null;
    });
  return grammarsPromise;
}

interface HastNode {
  type?: string;
  value?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

function parseNodes(
  nodes: HastNode[],
  className: string[] = [],
): { text: string; classes: string[] }[] {
  return nodes.flatMap((node) => {
    const classes = [
      ...className,
      ...(node.properties?.className ? node.properties.className : []),
    ];
    if (node.children) {
      return parseNodes(node.children, classes);
    }
    return {
      text: node.value ?? "",
      classes,
    };
  });
}

function buildDecorations(doc: ProseMirrorNode, name: string): DecorationSet {
  if (!grammarsLoaded) return DecorationSet.empty;

  const blocks = findChildren(doc, (node) => node.type.name === name);
  if (blocks.length === 0) return DecorationSet.empty;

  const decorations: Decoration[] = [];
  for (const block of blocks) {
    let from = block.pos + 1;
    const language = (block.node.attrs.language as string | null) ?? null;
    if (!language || !lowlight.registered(language)) {
      continue;
    }
    const root = lowlight.highlight(language, block.node.textContent);

    for (const piece of parseNodes(root.children as HastNode[])) {
      const to = from + piece.text.length;
      if (piece.classes.length > 0 && to > from) {
        decorations.push(
          Decoration.inline(from, to, {
            class: piece.classes.join(" "),
          }),
        );
      }
      from = to;
    }
  }

  return DecorationSet.create(doc, decorations);
}

function docHasCodeBlock(doc: ProseMirrorNode, name: string): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found) return false;
    if (node.type.name === name) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

export function createLazyLowlightPlugin(name: string): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: lowlightPluginKey,
    state: {
      init: (_, { doc }) => buildDecorations(doc, name),
      apply: (transaction, decorationSet, oldState, newState) => {
        if (transaction.getMeta(LOWLIGHT_REFRESH_META)) {
          return buildDecorations(newState.doc, name);
        }
        if (!grammarsLoaded) return DecorationSet.empty;
        if (!transaction.docChanged) {
          return decorationSet.map(transaction.mapping, transaction.doc);
        }

        const oldNodeName = oldState.selection.$head.parent.type.name;
        const newNodeName = newState.selection.$head.parent.type.name;
        const oldNodes = findChildren(
          oldState.doc,
          (node) => node.type.name === name,
        );
        const newNodes = findChildren(
          newState.doc,
          (node) => node.type.name === name,
        );

        if (
          [oldNodeName, newNodeName].includes(name) ||
          newNodes.length !== oldNodes.length ||
          newNodes.some(
            (nextNode, idx) =>
              nextNode.node.attrs.language !==
                oldNodes[idx]?.node.attrs.language ||
              nextNode.node.textContent !== oldNodes[idx]?.node.textContent,
          ) ||
          transaction.steps.some((step) => {
            const rangeStep = step as unknown as {
              from?: number;
              to?: number;
            };
            return (
              rangeStep.from !== undefined &&
              rangeStep.to !== undefined &&
              oldNodes.some(
                (node) =>
                  node.pos >= rangeStep.from! &&
                  node.pos + node.node.nodeSize <= rangeStep.to!,
              )
            );
          })
        ) {
          return buildDecorations(transaction.doc, name);
        }

        return decorationSet.map(transaction.mapping, transaction.doc);
      },
    },
    view: (editorView) => {
      let destroyed = false;
      const triggerIfNeeded = (doc: ProseMirrorNode) => {
        if (grammarsLoaded || !docHasCodeBlock(doc, name)) return;
        void loadCodeBlockGrammars().then(() => {
          if (destroyed || !grammarsLoaded) return;
          // Meta-only transaction refreshes syntax decorations without marking the document dirty.
          editorView.dispatch(
            editorView.state.tr
              .setMeta(LOWLIGHT_REFRESH_META, true)
              .setMeta("addToHistory", false),
          );
        });
      };

      triggerIfNeeded(editorView.state.doc);

      return {
        update: (view, prevState) => {
          if (view.state.doc !== prevState.doc) {
            triggerIfNeeded(view.state.doc);
          }
        },
        destroy: () => {
          destroyed = true;
        },
      };
    },
    props: {
      decorations(state) {
        return lowlightPluginKey.getState(state);
      },
    },
  });
}
