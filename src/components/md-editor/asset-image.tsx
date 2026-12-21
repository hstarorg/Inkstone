import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import Image from "@tiptap/extension-image";
import { i18n } from "@/i18n";
import {
  extractImageFilesFromDataTransfer,
  shouldAttemptNativeClipboardImagePaste,
} from "@/lib/clipboard-images";

export type ResolveAssetSrc = (src: string) => string;
export type UploadImage = (file: File) => Promise<string>;
export type PasteNativeClipboardImages = () => Promise<string[]>;
export type PickImages = () => Promise<string[]>;

export type ImageLoadStatus = "loading" | "loaded" | "broken";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    assetImage: {
      setAssetSrcResolver: (resolveSrc: ResolveAssetSrc) => ReturnType;
    };
    imageDropPaste: {
      setImageDropPasteDocKey: (docKey: string) => ReturnType;
      setImageUploadHandler: (upload: UploadImage | undefined) => ReturnType;
      setNativeClipboardPasteHandler: (
        handler: PasteNativeClipboardImages | undefined,
      ) => ReturnType;
      setImagePickerHandler: (handler: PickImages | undefined) => ReturnType;
      pickAndInsertImages: () => ReturnType;
    };
  }
}

export interface AssetImageStorage {
  resolveSrc: ResolveAssetSrc;
  listeners: Set<() => void>;
}

export interface ImageDropPasteStorage {
  docKey: string;
  upload: UploadImage | undefined;
  pasteNativeClipboard: PasteNativeClipboardImages | undefined;
  pickImages: PickImages | undefined;
}

export function updateSelectedImageAltCommand(
  state: EditorState,
  nextAlt: string,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { selection } = state;
  if (
    !(selection instanceof NodeSelection) ||
    selection.node.type.name !== "image"
  ) {
    return false;
  }
  const normalizedAlt = nextAlt.replace(/[\r\n]+/g, " ");
  const currentAlt = String(selection.node.attrs.alt ?? "");
  if (normalizedAlt === currentAlt) {
    return true;
  }
  if (dispatch) {
    const pos = selection.from;
    const tr = state.tr.setNodeMarkup(pos, undefined, {
      ...selection.node.attrs,
      alt: normalizedAlt,
    });
    tr.setSelection(NodeSelection.create(tr.doc, pos));
    dispatch(tr);
  }
  return true;
}

function createBrokenImageSvg(doc: Document): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "inkstone-image-broken-icon");

  const paths = [
    "M2 2l20 20",
    "M10.41 10.41a2 2 0 1 1-2.83-2.83",
    "M13.5 13.5 6 21",
    "M18 12l3 3",
    "M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.05-.22 1.41-.59",
    "M21 15V5a2 2 0 0 0-2-2H9",
  ];
  for (const d of paths) {
    const path = doc.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

class AssetImageView implements NodeView {
  node: ProseMirrorNode;
  view: EditorView;
  editor: Editor;
  getPos: () => number | undefined;
  storage: AssetImageStorage;
  dom: HTMLSpanElement;
  img: HTMLImageElement;
  private brokenLabelEl: HTMLSpanElement;
  private brokenPathEl: HTMLSpanElement;
  private lastResolvedSrc: string | null = null;
  private cleanup: () => void;

  constructor(
    node: ProseMirrorNode,
    view: EditorView,
    editor: Editor,
    getPos: () => number | undefined,
    storage: AssetImageStorage,
  ) {
    this.node = node;
    this.view = view;
    this.editor = editor;
    this.getPos = getPos;
    this.storage = storage;

    const doc = view.dom.ownerDocument;
    this.dom = doc.createElement("span");
    this.dom.className = "inkstone-image-node";
    this.dom.dataset.nodeViewWrapper = "true";
    this.dom.dataset.status = "loading";
    this.dom.contentEditable = "false";

    this.img = doc.createElement("img");
    this.img.className = "inkstone-image-el";
    this.img.addEventListener("load", () => {
      this.setStatus("loaded");
    });
    this.img.addEventListener("error", () => {
      this.setStatus("broken");
    });
    this.dom.appendChild(this.img);

    const brokenBox = doc.createElement("span");
    brokenBox.className = "inkstone-image-broken";
    brokenBox.dataset.testid = "broken-image-placeholder";
    brokenBox.appendChild(createBrokenImageSvg(doc));

    this.brokenLabelEl = doc.createElement("span");
    this.brokenLabelEl.className = "inkstone-image-broken-label";
    brokenBox.appendChild(this.brokenLabelEl);

    this.brokenPathEl = doc.createElement("span");
    this.brokenPathEl.className = "inkstone-image-broken-path";
    brokenBox.appendChild(this.brokenPathEl);

    this.dom.appendChild(brokenBox);

    this.dom.addEventListener("click", (event) => {
      if (
        !this.editor.isEditable ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const pos = this.getPos();
      if (typeof pos !== "number") return;
      const { selection } = this.view.state;
      if (!(selection instanceof NodeSelection) || selection.from !== pos) {
        event.preventDefault();
        this.view.dispatch(
          this.view.state.tr.setSelection(
            NodeSelection.create(this.view.state.doc, pos),
          ),
        );
      }
      this.view.focus();
    });

    this.syncBrokenLabel();
    this.syncAttributes();

    const onResolverChanged = () => {
      this.syncAttributes();
    };
    const onLangChanged = () => {
      this.syncBrokenLabel();
    };
    storage.listeners.add(onResolverChanged);
    i18n.on("languageChanged", onLangChanged);
    this.cleanup = () => {
      storage.listeners.delete(onResolverChanged);
      i18n.off("languageChanged", onLangChanged);
    };
  }

  private setStatus(next: ImageLoadStatus): void {
    if (this.dom.dataset.status === next) return;
    this.dom.dataset.status = next;

    const pos = this.getPos();
    const { selection } = this.view.state;
    if (
      typeof pos === "number" &&
      selection instanceof NodeSelection &&
      selection.from === pos
    ) {
      this.view.dispatch(
        this.view.state.tr
          .setMeta("inkstone:image-status", next)
          .setMeta("addToHistory", false),
      );
    }
  }

  private syncBrokenLabel(): void {
    this.brokenLabelEl.textContent = i18n.t("editor.image.brokenLabel");
  }

  private syncAttributes(): void {
    const canonicalSrc =
      typeof this.node.attrs.src === "string" ? this.node.attrs.src : "";
    const alt =
      typeof this.node.attrs.alt === "string" ? this.node.attrs.alt : "";
    const title =
      typeof this.node.attrs.title === "string" ? this.node.attrs.title : "";

    this.img.alt = alt;
    if (canonicalSrc) {
      this.img.setAttribute("data-canonical-src", canonicalSrc);
    } else {
      this.img.removeAttribute("data-canonical-src");
    }
    if (title) {
      this.img.title = title;
    } else {
      this.img.removeAttribute("title");
    }

    if (!canonicalSrc) {
      this.brokenPathEl.textContent = alt || "—";
      this.lastResolvedSrc = "";
      this.img.removeAttribute("src");
      this.setStatus("broken");
      return;
    }

    this.brokenPathEl.textContent = alt
      ? `${alt} (${canonicalSrc})`
      : canonicalSrc;

    const resolvedSrc = this.storage.resolveSrc(canonicalSrc);
    if (!resolvedSrc) {
      this.lastResolvedSrc = "";
      this.img.removeAttribute("src");
      this.setStatus("broken");
      return;
    }

    if (resolvedSrc !== this.lastResolvedSrc) {
      this.lastResolvedSrc = resolvedSrc;
      this.setStatus("loading");
      this.img.src = resolvedSrc;
      if (this.img.complete && this.img.naturalWidth > 0) {
        this.setStatus("loaded");
      }
    }
  }

  update(updatedNode: ProseMirrorNode): boolean {
    if (updatedNode.type !== this.node.type) {
      return false;
    }
    this.node = updatedNode;
    this.syncAttributes();
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.cleanup();
  }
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
      return {
        resolveSrc,
        listeners: new Set<() => void>(),
      };
    },
    addCommands() {
      return {
        ...this.parent?.(),
        setAssetSrcResolver: (nextResolver: ResolveAssetSrc) => () => {
          this.storage.resolveSrc = nextResolver;
          for (const listener of this.storage.listeners) {
            listener();
          }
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
    addNodeView() {
      if (typeof document === "undefined") {
        return null;
      }
      const storage = this.storage;
      return ({ node, view, getPos, editor }) =>
        new AssetImageView(node, view, editor, getPos, storage);
    },
  }).configure({
    inline: true,
    allowBase64: false,
  });
}

function isPosInsideCodeBlock(doc: ProseMirrorNode, pos: number): boolean {
  const clamped = Math.min(Math.max(0, pos), doc.content.size);
  return doc.resolve(clamped).parent.type.name === "codeBlock";
}

function insertUploadedImageSources(
  editor: Editor,
  sources: string[],
  dropPos?: number,
): void {
  const validSources = sources.filter(Boolean);
  if (editor.isDestroyed || !editor.isEditable || validSources.length === 0) {
    return;
  }
  if (
    typeof dropPos === "number"
      ? isPosInsideCodeBlock(editor.state.doc, dropPos)
      : editor.isActive("codeBlock")
  ) {
    return;
  }
  const nodes = validSources.flatMap((src, idx) =>
    idx === 0
      ? [{ type: "image", attrs: { src } }]
      : [
          { type: "text", text: " " },
          { type: "image", attrs: { src } },
        ],
  );
  if (typeof dropPos === "number") {
    const clampedPos = Math.min(
      Math.max(0, dropPos),
      editor.state.doc.content.size,
    );
    editor.chain().focus().insertContentAt(clampedPos, nodes).run();
  } else {
    editor.chain().focus().insertContent(nodes).run();
  }
}

export function createImageDropPaste(
  upload: UploadImage | undefined,
  pasteNativeClipboard?: PasteNativeClipboardImages,
  pickImages?: PickImages,
) {
  return Extension.create<Record<string, never>, ImageDropPasteStorage>({
    name: "imageDropPaste",
    priority: 1100,

    addStorage() {
      return {
        docKey: "__default__",
        upload,
        pasteNativeClipboard,
        pickImages,
      };
    },

    addCommands() {
      return {
        setImageDropPasteDocKey: (docKey: string) => () => {
          this.storage.docKey = docKey;
          return true;
        },
        setImageUploadHandler: (nextUpload: UploadImage | undefined) => () => {
          this.storage.upload = nextUpload;
          return true;
        },
        setNativeClipboardPasteHandler:
          (nextHandler: PasteNativeClipboardImages | undefined) => () => {
            this.storage.pasteNativeClipboard = nextHandler;
            return true;
          },
        setImagePickerHandler: (nextHandler: PickImages | undefined) => () => {
          this.storage.pickImages = nextHandler;
          return true;
        },
        pickAndInsertImages:
          () =>
          ({ editor }) => {
            if (!editor.isEditable || editor.isActive("codeBlock")) {
              return false;
            }
            const activePicker = this.storage.pickImages;
            if (!activePicker) return false;
            const targetDocKey = this.storage.docKey;
            void activePicker()
              .then((sources) => {
                if (this.storage.docKey !== targetDocKey) return;
                if (sources.length > 0) {
                  insertUploadedImageSources(editor, sources);
                } else if (!editor.isDestroyed && editor.isEditable) {
                  editor.commands.focus();
                }
              })
              .catch((err) => {
                console.error("Failed to import selected image:", err);
              });
            return true;
          },
      };
    },

    addProseMirrorPlugins() {
      const editor = this.editor;
      const storage = this.storage;

      const insertImages = (images: File[], dropPos?: number): boolean => {
        if (!editor.isEditable) return false;
        if (
          typeof dropPos === "number"
            ? isPosInsideCodeBlock(editor.state.doc, dropPos)
            : editor.isActive("codeBlock")
        ) {
          return false;
        }
        const activeUpload = storage.upload;
        if (!activeUpload || images.length === 0) return false;
        const targetDocKey = storage.docKey;
        void Promise.all(images.map((file) => activeUpload(file)))
          .then((sources) => {
            if (storage.docKey !== targetDocKey) return;
            insertUploadedImageSources(editor, sources, dropPos);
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
                const targetDocKey = storage.docKey;
                void nativePaste()
                  .then((sources) => {
                    if (storage.docKey !== targetDocKey) return;
                    insertUploadedImageSources(editor, sources);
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
              if (!editor.isEditable) {
                return false;
              }
              const coords = view.posAtCoords({
                left: event.clientX,
                top: event.clientY,
              });
              if (
                coords
                  ? isPosInsideCodeBlock(view.state.doc, coords.pos)
                  : editor.isActive("codeBlock")
              ) {
                return false;
              }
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
