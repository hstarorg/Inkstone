import type { JSONContent } from "@tiptap/core";

export interface HeadingItem {
  id: string;
  slug: string;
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
  if (node.type === "mathInline") return String(node.attrs?.latex ?? "");
  if (node.type === "hardBreak") return " ";
  return (node.content ?? []).map(collectPlainText).join("");
}

export function slugifyHeadingBase(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
    .replace(/ /g, "-");
}

export function slugifyHeading(
  text: string,
  seenCounts: Map<string, number>,
): string {
  const base = slugifyHeadingBase(text);
  const count = seenCounts.get(base) ?? 0;
  seenCounts.set(base, count + 1);
  if (!base) return "";
  return count === 0 ? base : `${base}-${count}`;
}

export function extractOutline(doc: JSONContent): HeadingItem[] {
  const items: HeadingItem[] = [];
  const seenSlugs = new Map<string, number>();
  let index = 0;

  const visit = (node: JSONContent) => {
    if (node.type === "heading") {
      const level = Number(node.attrs?.level ?? 1);
      const text = collectPlainText(node).trim();
      if (text) {
        items.push({
          id: `heading-${index}`,
          slug: slugifyHeading(text, seenSlugs),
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

export function findOutlineHeadingByAnchor(
  outline: readonly HeadingItem[],
  rawAnchor: string,
): HeadingItem | null {
  const trimmed = rawAnchor.replace(/^#/, "").trim();
  if (!trimmed) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed;
  }
  const normalizedTarget = decoded.toLowerCase();

  const exactSlugMatch = outline.find(
    (item) => item.slug.length > 0 && item.slug === normalizedTarget,
  );
  if (exactSlugMatch) return exactSlugMatch;

  const fallbackSlug = slugifyHeadingBase(decoded);
  return (
    outline.find(
      (item) =>
        item.text.toLowerCase() === normalizedTarget ||
        item.text.toLowerCase().replace(/\s+/g, "-") === normalizedTarget ||
        (fallbackSlug.length > 0 && item.slug === fallbackSlug),
    ) ?? null
  );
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

export function resolveVaultRelativeImagePath(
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

  // Strip URL query strings and fragments (e.g. `#gh-dark-mode-only`) before resolving disk path.
  const withoutQueryOrHash = trimmed.split(/[?#]/, 1)[0];
  if (!withoutQueryOrHash) return null;

  let decoded: string;
  try {
    decoded = decodeURI(withoutQueryOrHash);
  } catch {
    decoded = withoutQueryOrHash;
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

  if (resolvedSegments.length === 0) return null;
  return resolvedSegments.join("/");
}

export function resolveVaultImagePath(
  vaultPath: string,
  docRelPath: string,
  imageSrc: string,
): string | null {
  const relPosix = resolveVaultRelativeImagePath(docRelPath, imageSrc);
  if (!relPosix) return null;

  const cleanVault = vaultPath.replace(/[\\/]+$/, "");
  const sep = cleanVault.includes("\\") ? "\\" : "/";
  return [cleanVault, ...relPosix.split("/")].join(sep);
}

export interface ResolvedMarkdownLink {
  path: string;
  anchor: string | null;
}

export function resolveVaultMarkdownLink(
  docRelPath: string,
  href: string,
): ResolvedMarkdownLink | null {
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    /^(https?:|mailto:|tel:|data:|blob:|javascript:)/i.test(trimmed)
  ) {
    return null;
  }

  const hashIdx = trimmed.indexOf("#");
  const rawPath = hashIdx === -1 ? trimmed : trimmed.slice(0, hashIdx);
  const anchor = hashIdx === -1 ? null : trimmed.slice(hashIdx + 1) || null;
  if (!rawPath) return null;

  let decoded: string;
  try {
    decoded = decodeURI(rawPath);
  } catch {
    decoded = rawPath;
  }

  if (!/\.(md|markdown)$/i.test(decoded)) {
    return null;
  }

  const isRootRelative = decoded.startsWith("/");
  const baseSegments = isRootRelative
    ? []
    : docRelPath.replace(/\\/g, "/").split("/").filter(Boolean).slice(0, -1);

  const resolvedSegments = [...baseSegments];
  for (const part of decoded.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolvedSegments.length === 0) return null;
      resolvedSegments.pop();
    } else {
      resolvedSegments.push(part);
    }
  }

  if (resolvedSegments.length === 0) return null;
  return {
    path: resolvedSegments.join("/"),
    anchor,
  };
}
