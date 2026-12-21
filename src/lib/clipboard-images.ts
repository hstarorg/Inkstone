import { VAULT_IMAGE_EXTENSIONS } from "@/lib/tree-utils";

export const IMPORTABLE_IMAGE_EXTENSIONS = [
  ...VAULT_IMAGE_EXTENSIONS,
  "tif",
  "tiff",
] as const;

const IMAGE_EXTENSIONS = new Set<string>(IMPORTABLE_IMAGE_EXTENSIONS);

export const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/x-ms-bmp": "bmp",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "image/tiff": "tiff",
  "image/x-tiff": "tiff",
};

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  tif: "image/tiff",
  tiff: "image/tiff",
};

export function inferImageExtension(
  file: Pick<File, "type" | "name">,
): string | null {
  const normalizedMime = file.type.trim().toLowerCase();
  if (normalizedMime in EXT_BY_MIME) {
    return EXT_BY_MIME[normalizedMime];
  }
  const dotIdx = file.name.lastIndexOf(".");
  if (dotIdx >= 0 && dotIdx < file.name.length - 1) {
    const ext = file.name
      .slice(dotIdx + 1)
      .trim()
      .toLowerCase();
    if (IMAGE_EXTENSIONS.has(ext)) {
      return ext === "jpeg" ? "jpg" : ext === "tif" ? "tiff" : ext;
    }
  }
  if (normalizedMime.startsWith("image/")) {
    const sub = normalizedMime.slice("image/".length).split("+")[0].trim();
    if (IMAGE_EXTENSIONS.has(sub)) {
      return sub === "jpeg" ? "jpg" : sub === "tif" ? "tiff" : sub;
    }
    return "png";
  }
  return null;
}

export function isImageFileCandidate(
  file: Pick<File, "type" | "name">,
): boolean {
  return inferImageExtension(file) !== null;
}

function decodeDataUrlToImageFile(dataUrl: string, index: number): File | null {
  const match = /^data:(image\/[a-z0-9.+-]+)(;base64)?,([\s\S]+)$/i.exec(
    dataUrl.trim(),
  );
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const isBase64 = Boolean(match[2]);
  const payload = match[3];
  const ext = EXT_BY_MIME[mime] ?? "png";

  try {
    let bytes: Uint8Array;
    if (isBase64) {
      const cleaned = payload.replace(/\s+/g, "");
      const binary = atob(cleaned);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else {
      const decoded = decodeURIComponent(payload);
      bytes = new TextEncoder().encode(decoded);
    }
    if (bytes.byteLength === 0) return null;
    const canonicalMime = MIME_BY_EXT[ext] ?? mime;
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return new File([buffer], `clipboard-image-${index + 1}.${ext}`, {
      type: canonicalMime,
    });
  } catch {
    return null;
  }
}

function extractStandaloneHtmlDataImages(html: string): File[] {
  if (!html || !/data:image\//i.test(html)) return [];

  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const visibleText = (doc.body.textContent ?? "").trim();
    if (visibleText.length > 0) {
      return [];
    }
    const imgs = Array.from(doc.body.querySelectorAll("img[src]"));
    if (imgs.length === 0) return [];
    const files: File[] = [];
    for (let i = 0; i < imgs.length; i += 1) {
      const src = imgs[i].getAttribute("src") ?? "";
      const file = decodeDataUrlToImageFile(src, i);
      if (file) files.push(file);
    }
    return files;
  }

  const strippedText = html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, "")
    .trim();
  if (strippedText.length > 0) return [];

  const files: File[] = [];
  const imgSrcRe = /<img\b[^>]*\bsrc=["'](data:image\/[^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = imgSrcRe.exec(html)) !== null) {
    const file = decodeDataUrlToImageFile(match[1], idx);
    if (file) {
      files.push(file);
      idx += 1;
    }
  }
  return files;
}

export function extractImageFilesFromDataTransfer(
  transfer:
    Pick<DataTransfer, "files" | "items" | "getData"> | null | undefined,
): File[] {
  if (!transfer) return [];

  const collected: File[] = [];
  const seenSignatures = new Set<string>();

  const pushUnique = (file: File | null) => {
    if (!file || !isImageFileCandidate(file)) return;
    const signature = `${file.name}:${file.size}:${file.type}:${file.lastModified}`;
    if (seenSignatures.has(signature)) return;
    seenSignatures.add(signature);
    collected.push(file);
  };

  if (transfer.items) {
    for (let i = 0; i < transfer.items.length; i += 1) {
      const item = transfer.items[i];
      if (item.kind !== "file") continue;
      pushUnique(item.getAsFile());
    }
  }

  if (transfer.files) {
    for (let i = 0; i < transfer.files.length; i += 1) {
      pushUnique(transfer.files[i]);
    }
  }

  if (collected.length > 0) {
    return collected;
  }

  const plainText = transfer.getData?.("text/plain")?.trim() ?? "";
  if (plainText.length === 0) {
    const html = transfer.getData?.("text/html") ?? "";
    const htmlDataFiles = extractStandaloneHtmlDataImages(html);
    if (htmlDataFiles.length > 0) {
      return htmlDataFiles;
    }
  }

  return [];
}

export function shouldAttemptNativeClipboardImagePaste(
  transfer:
    Pick<DataTransfer, "files" | "items" | "getData"> | null | undefined,
): boolean {
  if (!transfer) return true;

  const plainText = transfer.getData?.("text/plain") ?? "";
  if (plainText.length > 0) {
    return false;
  }

  const html = transfer.getData?.("text/html") ?? "";
  if (html.trim().length > 0) {
    if (typeof DOMParser !== "undefined") {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const textContent = (doc.body.textContent ?? "").trim();
      const imgs = Array.from(doc.body.querySelectorAll("img"));
      if (
        imgs.some((img) =>
          /^https?:\/\//i.test(img.getAttribute("src")?.trim() ?? ""),
        )
      ) {
        return false;
      }
      const nonImgRichNodes = doc.body.querySelectorAll(
        "p, h1, h2, h3, h4, h5, h6, ul, ol, li, table, pre, code, blockquote, a",
      );
      if (textContent.length > 0) return false;
      if (nonImgRichNodes.length > 0 && imgs.length === 0) {
        return false;
      }
    } else if (
      /<img\b[^>]*\bsrc\s*=\s*["']https?:\/\//i.test(html) ||
      html.replace(/<[^>]+>/g, "").trim().length > 0
    ) {
      return false;
    }
  }

  return true;
}
