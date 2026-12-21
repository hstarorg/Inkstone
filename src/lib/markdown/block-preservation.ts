import type { JSONContent } from "@tiptap/core";
import { serializeMarkdownBody, serializeSingleBlock } from "./doc-to-mdast";
import type { BlockPreservationMap } from "./mdast-to-doc";
import {
  altBulletSerializer,
  altOrderedSerializer,
  serializer,
} from "./remark-processors";

function isUnorderedListType(type?: string): boolean {
  return type === "bulletList" || type === "taskList";
}

function detectUnorderedListMarker(markdown: string): "-" | "*" | "+" | null {
  const match = /^[ \t]*([-*+])(?:[ \t]|\r?\n|$)/.exec(markdown);
  if (!match) return null;
  return match[1] as "-" | "*" | "+";
}

function detectOrderedListMarker(markdown: string): "." | ")" | null {
  const match = /^[ \t]*\d+([.)])(?:[ \t]|\r?\n|$)/.exec(markdown);
  if (!match) return null;
  return match[1] as "." | ")";
}

function matchBlocksWithLcs(
  origKeys: string[],
  currKeys: string[],
): (number | null)[] {
  const m = origKeys.length;
  const n = currKeys.length;
  const matched: (number | null)[] = new Array<number | null>(n).fill(null);

  // Fast-path common prefix and suffix so small edits in large documents stay O(1) in LCS size.
  let prefix = 0;
  while (prefix < m && prefix < n && origKeys[prefix] === currKeys[prefix]) {
    matched[prefix] = prefix;
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < m - prefix &&
    suffix < n - prefix &&
    origKeys[m - 1 - suffix] === currKeys[n - 1 - suffix]
  ) {
    matched[n - 1 - suffix] = m - 1 - suffix;
    suffix += 1;
  }

  const midM = m - prefix - suffix;
  const midN = n - prefix - suffix;

  if (midM > 0 && midN > 0 && midM * midN <= 250_000) {
    const dp = new Int32Array((midM + 1) * (midN + 1));
    const stride = midN + 1;
    for (let i = midM - 1; i >= 0; i -= 1) {
      for (let j = midN - 1; j >= 0; j -= 1) {
        if (origKeys[prefix + i] === currKeys[prefix + j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < midM && j < midN) {
      if (origKeys[prefix + i] === currKeys[prefix + j]) {
        matched[prefix + j] = prefix + i;
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        i += 1;
      } else {
        j += 1;
      }
    }
  }

  // Second pass: preserve reordered untouched blocks (e.g. dragged via DragHandle).
  const usedOrig = new Set<number>();
  for (const idx of matched) {
    if (idx !== null) usedOrig.add(idx);
  }
  const availableByKey = new Map<string, number[]>();
  for (let i = 0; i < m; i += 1) {
    if (usedOrig.has(i)) continue;
    const key = origKeys[i];
    const bucket = availableByKey.get(key);
    if (bucket) {
      bucket.push(i);
    } else {
      availableByKey.set(key, [i]);
    }
  }
  for (let j = 0; j < n; j += 1) {
    if (matched[j] !== null) continue;
    const bucket = availableByKey.get(currKeys[j]);
    if (bucket && bucket.length > 0) {
      matched[j] = bucket.shift() ?? null;
    }
  }

  return matched;
}

export function serializeMarkdownBodyWithPreservation(
  doc: JSONContent,
  blockMap?: BlockPreservationMap | null,
): string {
  if (!blockMap || blockMap.blocks.length === 0) {
    return serializeMarkdownBody(doc);
  }

  const pmBlocks = doc.content ?? [];
  if (
    pmBlocks.length === 0 ||
    (pmBlocks.length === 1 &&
      pmBlocks[0].type === "paragraph" &&
      (!pmBlocks[0].content || pmBlocks[0].content.length === 0))
  ) {
    return "";
  }

  const activeEntries: { block: JSONContent; canonical: string }[] = [];
  for (const block of pmBlocks) {
    const canonical = serializeSingleBlock(block);
    if (canonical.length > 0) {
      activeEntries.push({ block, canonical });
    }
  }
  if (activeEntries.length === 0) {
    return "";
  }

  const origKeys = blockMap.blocks.map((b) => b.canonical);
  const currKeys = activeEntries.map((e) => e.canonical);
  const matched = matchBlocksWithLcs(origKeys, currKeys);

  let out = matched[0] === 0 ? blockMap.leadingWhitespace : "";
  let prevEmitted = "";
  for (let j = 0; j < activeEntries.length; j += 1) {
    const currOrig = matched[j];
    let text =
      currOrig !== null
        ? blockMap.blocks[currOrig].raw
        : activeEntries[j].canonical;

    if (j > 0) {
      const prevOrig = matched[j - 1];
      const prevType = activeEntries[j - 1].block.type;
      const currType = activeEntries[j].block.type;

      // Prevent CommonMark from merging two adjacent lists that share a marker.
      if (isUnorderedListType(prevType) && isUnorderedListType(currType)) {
        const prevMarker = detectUnorderedListMarker(prevEmitted);
        const currMarker = detectUnorderedListMarker(text);
        if (prevMarker && currMarker && prevMarker === currMarker) {
          text = serializeSingleBlock(
            activeEntries[j].block,
            prevMarker === "-" ? altBulletSerializer : serializer,
          );
        }
      } else if (prevType === "orderedList" && currType === "orderedList") {
        const prevMarker = detectOrderedListMarker(prevEmitted);
        const currMarker = detectOrderedListMarker(text);
        if (prevMarker && currMarker && prevMarker === currMarker) {
          text = serializeSingleBlock(
            activeEntries[j].block,
            prevMarker === "." ? altOrderedSerializer : serializer,
          );
        }
      }

      if (prevOrig !== null && currOrig !== null && currOrig === prevOrig + 1) {
        out += blockMap.blocks[currOrig].separatorBefore || "\n\n";
      } else {
        out += "\n\n";
      }
    }
    out += text;
    prevEmitted = text;
  }

  const lastOrig = matched[activeEntries.length - 1];
  if (
    lastOrig === blockMap.blocks.length - 1 &&
    blockMap.trailingWhitespace.length > 0
  ) {
    out += blockMap.trailingWhitespace;
  } else {
    out += "\n";
  }

  return out;
}
