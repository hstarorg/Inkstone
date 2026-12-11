import type { JSONContent } from "@tiptap/core";

export interface HeadingItem {
  id: string;
  level: number;
  text: string;
  index: number;
}

export interface ReadingStats {
  words: number;
  characters: number;
  readingMinutes: number;
}

function collectPlainText(node?: JSONContent): string {
  if (!node) return "";
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return " ";
  return (node.content ?? []).map(collectPlainText).join("");
}

export function extractOutline(doc: JSONContent): HeadingItem[] {
  const items: HeadingItem[] = [];
  let index = 0;

  const visit = (node: JSONContent) => {
    if (node.type === "heading") {
      const level = Number(node.attrs?.level ?? 1);
      const text = collectPlainText(node).trim();
      if (text) {
        items.push({
          id: `heading-${index}`,
          level,
          text,
          index,
        });
      }
      index += 1;
      return;
    }
    if (node.content) {
      for (const child of node.content) {
        visit(child);
      }
    }
  };

  visit(doc);
  return items;
}

export function computeReadingStats(markdown: string): ReadingStats {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return { words: 0, characters: 0, readingMinutes: 0 };
  }
  const cjkChars = (
    trimmed.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) ?? []
  ).length;
  const nonCjkText = trimmed.replace(
    /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g,
    " ",
  );
  const latinWords = nonCjkText.split(/\s+/).filter(Boolean).length;
  const words = cjkChars + latinWords;
  const characters = trimmed.replace(/\s/g, "").length;
  const readingMinutes = words > 0 ? Math.max(1, Math.ceil(words / 240)) : 0;
  return { words, characters, readingMinutes };
}

export function resolveVaultImagePath(
  vaultPath: string,
  docRelPath: string,
  imageSrc: string,
): string | null {
  const trimmed = imageSrc.trim();
  if (
    !trimmed ||
    /^(https?:|data:|blob:|asset:|mailto:|#)/i.test(trimmed) ||
    trimmed.startsWith("/")
  ) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURI(trimmed);
  } catch {
    decoded = trimmed;
  }

  const docSegments = docRelPath.replace(/\\/g, "/").split("/").filter(Boolean);
  docSegments.pop();

  const resolvedSegments = [...docSegments];
  for (const part of decoded.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolvedSegments.length === 0) {
        // Refuse paths escaping the vault root.
        return null;
      }
      resolvedSegments.pop();
    } else {
      resolvedSegments.push(part);
    }
  }

  const cleanVault = vaultPath.replace(/[\\/]+$/, "");
  const sep = cleanVault.includes("\\") ? "\\" : "/";
  return [cleanVault, ...resolvedSegments].join(sep);
}
