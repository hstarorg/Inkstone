interface TopLevelTitleToken {
  start: number;
  end: number;
  value: string;
}

function unescapeQuoted(value: string, quote: '"' | "'"): string {
  return value.replace(/\\(.)/g, (_match, ch: string) =>
    ch === quote || ch === "\\" ? ch : `\\${ch}`,
  );
}

// Returns the index right after the closing quote, or -1 if unclosed.
function findClosedQuoteEnd(source: string, openQuoteIndex: number): number {
  const quote = source[openQuoteIndex];
  let idx = openQuoteIndex + 1;
  while (idx < source.length) {
    const ch = source[idx];
    if (ch === "\\" && idx + 1 < source.length) {
      idx += 2;
      continue;
    }
    if (ch === quote) {
      return idx + 1;
    }
    idx += 1;
  }
  return -1;
}

function findTopLevelTitleTokens(meta: string): TopLevelTitleToken[] {
  const tokens: TopLevelTitleToken[] = [];
  const len = meta.length;
  let idx = 0;

  while (idx < len) {
    while (idx < len && /\s/.test(meta[idx])) {
      idx += 1;
    }
    if (idx >= len) break;

    const tokenStart = idx;
    let hasUnclosedQuote = false;
    while (idx < len && !/\s/.test(meta[idx])) {
      const ch = meta[idx];
      if (ch === '"' || ch === "'") {
        const closedEnd = findClosedQuoteEnd(meta, idx);
        if (closedEnd === -1) {
          hasUnclosedQuote = true;
          idx = len;
          break;
        }
        idx = closedEnd;
      } else {
        idx += 1;
      }
    }

    if (hasUnclosedQuote) {
      break;
    }

    const tokenEnd = idx;
    const token = meta.slice(tokenStart, tokenEnd);
    if (!token.startsWith("title=") || token.length <= 6) {
      continue;
    }

    const rawValue = token.slice(6);
    const first = rawValue[0];
    if (first === '"' || first === "'") {
      if (findClosedQuoteEnd(rawValue, 0) === rawValue.length) {
        tokens.push({
          start: tokenStart,
          end: tokenEnd,
          value: unescapeQuoted(rawValue.slice(1, -1), first),
        });
      }
    } else if (!rawValue.includes('"') && !rawValue.includes("'")) {
      tokens.push({
        start: tokenStart,
        end: tokenEnd,
        value: rawValue,
      });
    }
  }

  return tokens;
}

function removeSpanAtSeam(source: string, start: number, end: number): string {
  const left = source.slice(0, start).replace(/\s+$/, "");
  const right = source.slice(end).replace(/^\s+/, "");
  if (left && right) {
    return `${left} ${right}`;
  }
  return left || right;
}

export function sanitizeCodeBlockTitleInput(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, " ")
    .replace(/`/g, "")
    .trim();
}

export function extractCodeBlockTitle(meta: string | null | undefined): string {
  if (!meta) return "";
  const tokens = findTopLevelTitleTokens(meta);
  if (tokens.length === 0) return "";
  return sanitizeCodeBlockTitleInput(tokens[0].value);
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
  const matches = base ? findTopLevelTitleTokens(base) : [];

  if (!nextTitle) {
    if (matches.length === 0) {
      return base.length > 0 ? base : null;
    }
    let out = base;
    for (let idx = matches.length - 1; idx >= 0; idx -= 1) {
      out = removeSpanAtSeam(out, matches[idx].start, matches[idx].end);
    }
    return out.length > 0 ? out : null;
  }

  const encoded = encodeTitleToken(nextTitle);
  if (!base) {
    return encoded;
  }
  if (matches.length > 0) {
    let out = base;
    for (let idx = matches.length - 1; idx >= 1; idx -= 1) {
      out = removeSpanAtSeam(out, matches[idx].start, matches[idx].end);
    }
    return `${out.slice(0, matches[0].start)}${encoded}${out.slice(matches[0].end)}`;
  }
  return `${encoded} ${base}`;
}
