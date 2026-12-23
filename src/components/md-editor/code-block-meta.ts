const TITLE_TOKEN_RE =
  /(^|\s)title=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s"']+))(?=\s|$)/;

function unescapeQuoted(value: string, quote: '"' | "'"): string {
  return value.replace(/\\(.)/g, (_match, ch: string) =>
    ch === quote || ch === "\\" ? ch : `\\${ch}`,
  );
}

export function sanitizeCodeBlockTitleInput(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, " ")
    .replace(/`/g, "")
    .trim();
}

export function extractCodeBlockTitle(meta: string | null | undefined): string {
  if (!meta) return "";
  const match = TITLE_TOKEN_RE.exec(meta);
  if (!match) return "";
  if (match[2] !== undefined) {
    return sanitizeCodeBlockTitleInput(unescapeQuoted(match[2], '"'));
  }
  if (match[3] !== undefined) {
    return sanitizeCodeBlockTitleInput(unescapeQuoted(match[3], "'"));
  }
  if (match[4] !== undefined) {
    return sanitizeCodeBlockTitleInput(match[4]);
  }
  return "";
}

function encodeTitleToken(sanitizedTitle: string): string {
  const escaped = sanitizedTitle.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `title="${escaped}"`;
}

export function updateCodeBlockMetaTitle(
  currentMeta: string | null | undefined,
  rawNextTitle: string,
): string | null {
  const nextTitle = sanitizeCodeBlockTitleInput(rawNextTitle);
  const base = (currentMeta ?? "").trim();
  const match = base ? TITLE_TOKEN_RE.exec(base) : null;

  if (!nextTitle) {
    if (!match) {
      return base.length > 0 ? base : null;
    }
    const prefix = base.slice(0, match.index);
    const suffix = base.slice(match.index + match[0].length);
    const joined = `${prefix} ${suffix}`.replace(/\s+/g, " ").trim();
    return joined.length > 0 ? joined : null;
  }

  const encoded = encodeTitleToken(nextTitle);
  if (!base) {
    return encoded;
  }
  if (match) {
    const tokenStart = match.index + match[1].length;
    const tokenEnd = match.index + match[0].length;
    return `${base.slice(0, tokenStart)}${encoded}${base.slice(tokenEnd)}`;
  }
  return `${encoded} ${base}`;
}
