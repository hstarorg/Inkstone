import type { SearchHit } from "@/lib/vault";

export interface SearchCreateTarget {
  parentDir: string;
  fileName: string;
  displayPath: string;
}

const INVALID_CREATE_SEGMENT_RE = /[<>:"|?*]/;
const WINDOWS_RESERVED_STEM_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function parseSearchCreateTarget(
  rawQuery: string,
): SearchCreateTarget | null {
  const normalized = rawQuery
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!normalized || normalized.length > 160) return null;

  const segments = normalized.split("/");
  for (const seg of segments) {
    const cleanSeg = seg.trim();
    if (
      !cleanSeg ||
      cleanSeg === "." ||
      cleanSeg === ".." ||
      cleanSeg.startsWith(".") ||
      INVALID_CREATE_SEGMENT_RE.test(cleanSeg)
    ) {
      return null;
    }
    const stem = cleanSeg.replace(/\.(md|markdown)$/i, "");
    if (!stem || WINDOWS_RESERVED_STEM_RE.test(stem)) {
      return null;
    }
  }

  const normalizedSegments = segments.map((s) => s.trim());
  const rawLast = normalizedSegments[normalizedSegments.length - 1];
  const fileName = /\.(md|markdown)$/i.test(rawLast)
    ? rawLast
    : `${rawLast}.md`;
  const parentDir = normalizedSegments.slice(0, -1).join("/");
  const displayPath = parentDir ? `${parentDir}/${fileName}` : fileName;

  return { parentDir, fileName, displayPath };
}

export function resolveHitHighlightTerm(
  hit: SearchHit,
  rawQuery: string,
): string | undefined {
  if (hit.matchKind !== "content") return undefined;
  const candidate = (hit.snippetMatch || rawQuery).trim();
  return candidate.length > 0 ? candidate : undefined;
}
