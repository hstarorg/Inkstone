import type { JSONContent } from "@tiptap/core";

const CJK = "[\\u4e00-\\u9fff\\u3400-\\u4dbf\\uf900-\\ufaff]";
const LATIN_OR_DIGIT = "[A-Za-z0-9]";
const CJK_THEN_LATIN = new RegExp(`(${CJK})(${LATIN_OR_DIGIT})`, "g");
const LATIN_THEN_CJK = new RegExp(`(${LATIN_OR_DIGIT})(${CJK})`, "g");
// Stop URL tokens before whitespace, quotes, angle brackets, or CJK/full-width characters.
const URL_TOKEN_RE =
  /(https?:\/\/[^\s<>"'`\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+)/g;

export function spaceCjkLatin(text: string): string {
  if (!text) return text;
  // Leave raw URL substrings untouched when formatting plain text.
  return text
    .split(URL_TOKEN_RE)
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      return segment
        .replace(CJK_THEN_LATIN, "$1 $2")
        .replace(LATIN_THEN_CJK, "$1 $2");
    })
    .join("");
}

const SKIP_NODE_TYPES = new Set([
  "codeBlock",
  "rawBlock",
  "rawInline",
  "mathBlock",
  "mathInline",
]);

export function applyCjkSpacingToDoc(doc: JSONContent): {
  doc: JSONContent;
  changed: boolean;
} {
  let changed = false;

  const visit = (node: JSONContent): JSONContent => {
    if (node.type && SKIP_NODE_TYPES.has(node.type)) {
      return node;
    }

    if (node.type === "text" && typeof node.text === "string") {
      const hasProtectedMark = (node.marks ?? []).some(
        (m) => m.type === "code" || m.type === "link",
      );
      if (hasProtectedMark) return node;

      const spaced = spaceCjkLatin(node.text);
      if (spaced !== node.text) {
        changed = true;
        return { ...node, text: spaced };
      }
      return node;
    }

    if (!node.content || node.content.length === 0) {
      return node;
    }

    const nextChildren = node.content.map(visit);
    return { ...node, content: nextChildren };
  };

  const nextDoc = visit(doc);
  return { doc: nextDoc, changed };
}
