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
