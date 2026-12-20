import type { RefObject } from "react";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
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
import { Annotation, Compartment, EditorState } from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
} from "@codemirror/view";
import type {
  PasteNativeClipboardImages,
  UploadImage,
} from "@/components/md-editor/asset-image";
import { formatSourceImageMarkdown } from "@/components/source-code-decorations";
import {
  buildSourceSelectionWrapSpec,
  buildSourceUrlPasteLinkSpec,
  extractCodeMirrorSingleLineSelectionSeed,
  insertSourceLinkCommand,
  toggleSourceBoldCommand,
  toggleSourceInlineCodeCommand,
  toggleSourceItalicCommand,
  toggleSourceStrikeCommand,
} from "@/components/source-editor-commands";
import {
  inkstoneHighlightStyle,
  inkstoneSourceTheme,
  markdownCodeBlockDecorations,
} from "@/components/source-editor-theme";
import {
  extractImageFilesFromDataTransfer,
  shouldAttemptNativeClipboardImagePaste,
} from "@/lib/clipboard-images";
import type { LineEnding } from "@/lib/markdown";

export const externalSync = Annotation.define<boolean>();
export const i18nCompartment = new Compartment();
export const editableCompartment = new Compartment();

export function normalizeLf(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function openCodeMirrorSearchWithSelection(view: EditorView): boolean {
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

export interface SourceEditorStateBridge {
  viewRef: RefObject<EditorView | null>;
  docKeyRef: RefObject<string>;
  editableRef: RefObject<boolean>;
  lineEndingRef: RefObject<LineEnding>;
  uploadImageRef: RefObject<UploadImage | undefined>;
  pasteNativeClipboardRef: RefObject<PasteNativeClipboardImages | undefined>;
  onChangeRef: RefObject<(next: string) => void>;
  syncActiveHeadingFromView: (view: EditorView) => void;
}

export function createSourceEditorFreshState(options: {
  docText: string;
  isEditable: boolean;
  placeholderText: string;
  phrasesMap: Record<string, string>;
  bridge: SourceEditorStateBridge;
}): EditorState {
  const { docText, isEditable, placeholderText, phrasesMap, bridge } = options;

  const insertSourceImagePaths = (
    view: EditorView,
    targetKey: string,
    uploadedPaths: string[],
    dropPos?: number | null,
  ) => {
    const validPaths = uploadedPaths.filter(Boolean);
    if (
      bridge.viewRef.current !== view ||
      !bridge.editableRef.current ||
      bridge.docKeyRef.current !== targetKey ||
      validPaths.length === 0
    ) {
      return;
    }
    const snippet = formatSourceImageMarkdown(validPaths);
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
    const activeUpload = bridge.uploadImageRef.current;
    if (!bridge.editableRef.current || !activeUpload || images.length === 0) {
      return false;
    }

    const targetKey = bridge.docKeyRef.current;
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

  return EditorState.create({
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
            !bridge.editableRef.current ||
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
          if (!bridge.editableRef.current) return false;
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

          const nativePaste = bridge.pasteNativeClipboardRef.current;
          if (
            nativePaste &&
            shouldAttemptNativeClipboardImagePaste(event.clipboardData)
          ) {
            event.preventDefault();
            const targetKey = bridge.docKeyRef.current;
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
          bridge.syncActiveHeadingFromView(update.view);
        }
        if (
          !update.docChanged ||
          update.transactions.some((tr) => tr.annotation(externalSync))
        ) {
          return;
        }
        // Preserve the document's original CRLF/LF line endings on save.
        bridge.onChangeRef.current(
          update.state.doc.sliceString(
            0,
            undefined,
            bridge.lineEndingRef.current,
          ),
        );
      }),
    ],
  });
}
