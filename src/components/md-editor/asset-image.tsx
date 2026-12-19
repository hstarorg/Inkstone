import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import Image from "@tiptap/extension-image";
import {
  extractImageFilesFromDataTransfer,
  shouldAttemptNativeClipboardImagePaste,
} from "@/lib/clipboard-images";

export type ResolveAssetSrc = (src: string) => string;
export type UploadImage = (file: File) => Promise<string>;
export type PasteNativeClipboardImages = () => Promise<string[]>;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    assetImage: {
      setAssetSrcResolver: (resolveSrc: ResolveAssetSrc) => ReturnType;
    };
    imageDropPaste: {
      setImageUploadHandler: (upload: UploadImage | undefined) => ReturnType;
      setNativeClipboardPasteHandler: (
        handler: PasteNativeClipboardImages | undefined,
      ) => ReturnType;
    };
  }
}

export interface AssetImageStorage {
  resolveSrc: ResolveAssetSrc;
}

export interface ImageDropPasteStorage {
  upload: UploadImage | undefined;
  pasteNativeClipboard: PasteNativeClipboardImages | undefined;
}

export function createAssetImage(resolveSrc: ResolveAssetSrc) {
  return Image.extend<
    {
      inline: boolean;
      allowBase64: boolean;
      HTMLAttributes: Record<string, unknown>;
    },
    AssetImageStorage
  >({
    addStorage() {
      return { resolveSrc };
    },
    addCommands() {
      return {
        ...this.parent?.(),
        setAssetSrcResolver: (nextResolver: ResolveAssetSrc) => () => {
          this.storage.resolveSrc = nextResolver;
          return true;
        },
      };
    },
    addAttributes() {
      const storage = this.storage;
      return {
        ...this.parent?.(),
        src: {
          default: null,
          parseHTML: (element) =>
            element.getAttribute("data-canonical-src") ??
            element.getAttribute("src"),
          renderHTML: (attributes) =>
            attributes.src
              ? {
                  src: storage.resolveSrc(attributes.src as string),
                  "data-canonical-src": attributes.src,
                }
              : {},
        },
      };
    },
  }).configure({
    inline: true,
    allowBase64: false,
  });
}

export function createImageDropPaste(
  upload: UploadImage | undefined,
  pasteNativeClipboard?: PasteNativeClipboardImages,
) {
  return Extension.create<Record<string, never>, ImageDropPasteStorage>({
    name: "imageDropPaste",

    addStorage() {
      return { upload, pasteNativeClipboard };
    },

    addCommands() {
      return {
        setImageUploadHandler: (nextUpload: UploadImage | undefined) => () => {
          this.storage.upload = nextUpload;
          return true;
        },
        setNativeClipboardPasteHandler:
          (nextHandler: PasteNativeClipboardImages | undefined) => () => {
            this.storage.pasteNativeClipboard = nextHandler;
            return true;
          },
      };
    },

    addProseMirrorPlugins() {
      const editor = this.editor;
      const storage = this.storage;

      const insertUploadedSources = (sources: string[], dropPos?: number) => {
        if (
          editor.isDestroyed ||
          !editor.isEditable ||
          sources.length === 0 ||
          editor.isActive("codeBlock")
        ) {
          return;
        }
        const nodes = sources.flatMap((src, idx) =>
          idx === 0
            ? [{ type: "image", attrs: { src } }]
            : [
                { type: "text", text: " " },
                { type: "image", attrs: { src } },
              ],
        );
        if (typeof dropPos === "number") {
          const clampedPos = Math.min(dropPos, editor.state.doc.content.size);
          editor.chain().focus().insertContentAt(clampedPos, nodes).run();
        } else {
          editor.chain().focus().insertContent(nodes).run();
        }
      };

      const insertImages = (images: File[], dropPos?: number): boolean => {
        if (!editor.isEditable || editor.isActive("codeBlock")) return false;
        const activeUpload = storage.upload;
        if (!activeUpload || images.length === 0) return false;
        void Promise.all(images.map((file) => activeUpload(file)))
          .then((sources) => {
            insertUploadedSources(sources, dropPos);
          })
          .catch((err) => {
            console.error("Failed to save pasted/dropped image:", err);
          });
        return true;
      };

      return [
        new Plugin({
          key: new PluginKey("imageDropPaste"),
          props: {
            handlePaste: (_view, event) => {
              if (!editor.isEditable || editor.isActive("codeBlock")) {
                return false;
              }
              const clipboardImages = extractImageFilesFromDataTransfer(
                event.clipboardData,
              );
              if (clipboardImages.length > 0) {
                const handled = insertImages(clipboardImages);
                if (handled) event.preventDefault();
                return handled;
              }

              const nativePaste = storage.pasteNativeClipboard;
              if (
                nativePaste &&
                shouldAttemptNativeClipboardImagePaste(event.clipboardData)
              ) {
                event.preventDefault();
                void nativePaste()
                  .then((sources) => {
                    insertUploadedSources(sources);
                  })
                  .catch((err) => {
                    console.error(
                      "Failed to paste native clipboard image:",
                      err,
                    );
                  });
                return true;
              }

              return false;
            },
            handleDrop: (view, event) => {
              if (!editor.isEditable || editor.isActive("codeBlock")) {
                return false;
              }
              const coords = view.posAtCoords({
                left: event.clientX,
                top: event.clientY,
              });
              const droppedImages = extractImageFilesFromDataTransfer(
                event.dataTransfer,
              );
              const handled = insertImages(droppedImages, coords?.pos);
              if (handled) event.preventDefault();
              return handled;
            },
          },
        }),
      ];
    },
  });
}
