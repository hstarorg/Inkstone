type KatexModule = typeof import("katex");

export interface KatexRenderSuccess {
  ok: true;
  html: string;
}

export interface KatexRenderFailure {
  ok: false;
  error: string;
}

export type KatexRenderOutcome = KatexRenderSuccess | KatexRenderFailure;

const MAX_CACHE_ENTRIES = 256;
const katexCache = new Map<string, string>();

let katexPromise: Promise<KatexModule["default"]> | null = null;

function makeCacheKey(latex: string, displayMode: boolean): string {
  return `${displayMode ? "block" : "inline"}\u0000${latex}`;
}

export function getCachedKatexHtml(
  latex: string,
  displayMode: boolean,
): string | null {
  const trimmed = latex.trim();
  if (!trimmed) return null;
  return katexCache.get(makeCacheKey(trimmed, displayMode)) ?? null;
}

function rememberCachedHtml(key: string, html: string): string {
  if (katexCache.has(key)) {
    katexCache.delete(key);
  } else if (katexCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = katexCache.keys().next().value;
    if (oldest !== undefined) {
      katexCache.delete(oldest);
    }
  }
  katexCache.set(key, html);
  return html;
}

function loadKatex(): Promise<KatexModule["default"]> {
  if (katexPromise) return katexPromise;
  katexPromise = (async () => {
    if (typeof document !== "undefined") {
      await import("katex/dist/katex.min.css");
    }
    const mod = await import("katex");
    return mod.default ?? (mod as unknown as KatexModule["default"]);
  })().catch((err) => {
    katexPromise = null;
    throw err;
  });
  return katexPromise;
}

export async function renderKatexHtml(
  latex: string,
  displayMode: boolean,
): Promise<KatexRenderOutcome> {
  const trimmed = latex.trim();
  if (!trimmed) {
    return { ok: false, error: "" };
  }

  const cacheKey = makeCacheKey(trimmed, displayMode);
  const cached = katexCache.get(cacheKey);
  if (cached !== undefined) {
    return { ok: true, html: cached };
  }

  try {
    const katex = await loadKatex();
    const html = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: true,
      strict: "ignore",
      trust: false,
    });
    return {
      ok: true,
      html: rememberCachedHtml(cacheKey, html),
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message.trim() : String(err).trim();
    return {
      ok: false,
      error: message || "Invalid LaTeX syntax.",
    };
  }
}
