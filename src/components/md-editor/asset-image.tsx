import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import Image from "@tiptap/extension-image";

export type ResolveAssetSrc = (src: string) => string;
export type UploadImage = (file: File) => Promise<string>;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    assetImage: {
      setAssetSrcResolver: (resolveSrc: ResolveAssetSrc) => ReturnType;
    };
    imageDropPaste: {
      setImageUploadHandler: (upload: UploadImage | undefined) => ReturnType;
    };
  }
}

export interface AssetImageStorage {
  resolveSrc: ResolveAssetSrc;
}

export interface ImageDropPasteStorage {
  upload: UploadImage | undefined;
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

export function createImageDropPaste(upload: UploadImage | undefined) {
  return Extension.create<Record<string, never>, ImageDropPasteStorage>({
    name: "imageDropPaste",

    addStorage() {
      return { upload };
    },

    addCommands() {
      return {
        setImageUploadHandler: (nextUpload: UploadImage | undefined) => () => {
          this.storage.upload = nextUpload;
          return true;
        },
      };
    },

    addProseMirrorPlugins() {
      const editor = this.editor;
      const storage = this.storage;

      const insertImages = (
        files: FileList | null | undefined,
        dropPos?: number,
      ): boolean => {
        if (!editor.isEditable) return false;
        const activeUpload = storage.upload;
        if (!activeUpload) return false;
        const images = Array.from(files ?? []).filter((file) =>
          file.type.startsWith("image/"),
        );
        if (images.length === 0) return false;
        for (const file of images) {
          void activeUpload(file)
            .then((src) => {
              if (editor.isDestroyed || !editor.isEditable) return;
              if (typeof dropPos === "number") {
                const clampedPos = Math.min(
                  dropPos,
                  editor.state.doc.content.size,
                );
                editor
                  .chain()
                  .focus()
                  .insertContentAt(clampedPos, {
                    type: "image",
                    attrs: { src },
                  })
                  .run();
              } else {
                editor.chain().focus().setImage({ src }).run();
              }
            })
            .catch((err) => {
              console.error("Failed to save pasted/dropped image:", err);
            });
        }
        return true;
      };

      return [
        new Plugin({
          key: new PluginKey("imageDropPaste"),
          props: {
            handlePaste: (_view, event) => {
              const handled = insertImages(event.clipboardData?.files);
              if (handled) event.preventDefault();
              return handled;
            },
            handleDrop: (view, event) => {
              const coords = view.posAtCoords({
                left: event.clientX,
                top: event.clientY,
              });
              const handled = insertImages(
                event.dataTransfer?.files,
                coords?.pos,
              );
              if (handled) event.preventDefault();
              return handled;
            },
          },
        }),
      ];
    },
  });
}
