import type { JSONContent } from "@tiptap/core";
import { splitFrontmatter } from "./frontmatter";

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
  const trimmed = splitFrontmatter(markdown).body.trim();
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

function decodeUriSegment(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.includes("/") || decoded.includes("\\") ? null : decoded;
  } catch {
    return segment;
  }
}

function decodeAndResolveVaultSegments(
  baseSegments: readonly string[],
  rawRelPath: string,
): string | null {
  const resolvedSegments = [...baseSegments];
  for (const rawPart of rawRelPath.replace(/\\/g, "/").split("/")) {
    if (!rawPart) continue;
    const part = decodeUriSegment(rawPart);
    if (part === null) return null;
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolvedSegments.length === 0) {
        return null;
      }
      resolvedSegments.pop();
    } else {
      resolvedSegments.push(part);
    }
  }
  return resolvedSegments.length > 0 ? resolvedSegments.join("/") : null;
}

export function joinVaultDiskPath(vaultPath: string, relPosix: string): string {
  const cleanVault = vaultPath.replace(/[\\/]+$/, "");
  const sep = cleanVault.includes("\\") ? "\\" : "/";
  const segments = relPosix.replace(/\\/g, "/").split("/").filter(Boolean);
  return [cleanVault, ...segments].join(sep);
}

export function resolveVaultRelativeImagePath(
  docRelPath: string,
  imageSrc: string,
): string | null {
  const trimmed = imageSrc.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/") ||
    /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|\\\\)/.test(trimmed)
  ) {
    return null;
  }

  // Strip URL query strings and fragments (e.g. `#gh-dark-mode-only`) before resolving disk path.
  const withoutQueryOrHash = trimmed.split(/[?#]/, 1)[0];
  if (!withoutQueryOrHash) return null;

  const baseSegments = docRelPath
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .slice(0, -1);
  return decodeAndResolveVaultSegments(baseSegments, withoutQueryOrHash);
}

export function resolveVaultImagePath(
  vaultPath: string,
  docRelPath: string,
  imageSrc: string,
): string | null {
  const relPosix = resolveVaultRelativeImagePath(docRelPath, imageSrc);
  return relPosix ? joinVaultDiskPath(vaultPath, relPosix) : null;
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
    /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|\\\\)/.test(trimmed)
  ) {
    return null;
  }

  const hashIdx = trimmed.indexOf("#");
  const rawPath = hashIdx === -1 ? trimmed : trimmed.slice(0, hashIdx);
  const anchor = hashIdx === -1 ? null : trimmed.slice(hashIdx + 1) || null;
  if (!rawPath) return null;

  const isRootRelative = rawPath.startsWith("/");
  const baseSegments = isRootRelative
    ? []
    : docRelPath.replace(/\\/g, "/").split("/").filter(Boolean).slice(0, -1);
  const resolved = decodeAndResolveVaultSegments(baseSegments, rawPath);
  if (!resolved || !/\.(md|markdown)$/i.test(resolved)) {
    return null;
  }
  return {
    path: resolved,
    anchor,
  };
}
