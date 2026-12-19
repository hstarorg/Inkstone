type MermaidModule = typeof import("mermaid");

export interface MermaidRenderSuccess {
  ok: true;
  svg: string;
  diagramType: string;
}

export interface MermaidRenderFailure {
  ok: false;
  error: string;
}

export type MermaidRenderOutcome = MermaidRenderSuccess | MermaidRenderFailure;

interface CachedDiagram {
  svg: string;
  diagramType: string;
}

const MAX_CACHE_ENTRIES = 64;
const diagramCache = new Map<string, CachedDiagram>();

let mermaidPromise: Promise<MermaidModule> | null = null;
let renderSeq = 1;

export function isMermaidLanguage(
  language: string | null | undefined,
): boolean {
  const normalized = (language ?? "").trim().toLowerCase();
  return normalized === "mermaid" || normalized === "mmd";
}

export function sanitizeMermaidSvg(rawSvg: string): string {
  const trimmed = rawSvg.trim();
  if (!trimmed.startsWith("<svg")) {
    return "";
  }
  return trimmed
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<(?:iframe|object|embed)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /\s(?:href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi,
      "",
    );
}

function makeCacheKey(code: string, dark: boolean): string {
  return `${dark ? "dark" : "light"}\u0000${code}`;
}

export function getCachedMermaidDiagram(
  code: string,
  dark: boolean,
): CachedDiagram | null {
  const trimmed = code.trim();
  if (!trimmed) return null;
  return diagramCache.get(makeCacheKey(trimmed, dark)) ?? null;
}

function rememberCachedDiagram(
  key: string,
  entry: CachedDiagram,
): CachedDiagram {
  if (diagramCache.has(key)) {
    diagramCache.delete(key);
  } else if (diagramCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = diagramCache.keys().next().value;
    if (oldestKey !== undefined) {
      diagramCache.delete(oldestKey);
    }
  }
  diagramCache.set(key, entry);
  return entry;
}

function loadMermaid(): Promise<MermaidModule> {
  if (mermaidPromise) return mermaidPromise;
  mermaidPromise = import("mermaid")
    .then((mod) => {
      mod.initialize({
        startOnLoad: false,
        securityLevel: "strict",
      });
      return mod;
    })
    .catch((err) => {
      mermaidPromise = null;
      throw err;
    });
  return mermaidPromise;
}

export async function renderMermaidDiagram(
  code: string,
  options?: { id?: string; dark?: boolean },
): Promise<MermaidRenderOutcome> {
  const trimmed = code.trim();
  if (!trimmed) {
    return { ok: false, error: "" };
  }

  const dark = Boolean(options?.dark);
  const cacheKey = makeCacheKey(trimmed, dark);
  const cached = diagramCache.get(cacheKey);
  if (cached) {
    return {
      ok: true,
      svg: cached.svg,
      diagramType: cached.diagramType,
    };
  }

  const id = options?.id ?? `inkstone-mermaid-${renderSeq++}`;
  try {
    const mermaid = await loadMermaid();
    const result = await mermaid.render(id, trimmed, {
      config: {
        theme: dark ? "dark" : "neutral",
        securityLevel: "strict",
      },
    });
    const cleanSvg = sanitizeMermaidSvg(result.svg);
    if (!cleanSvg) {
      return {
        ok: false,
        error: "Mermaid produced empty or invalid SVG output.",
      };
    }
    const stored = rememberCachedDiagram(cacheKey, {
      svg: cleanSvg,
      diagramType: result.diagramType,
    });
    return {
      ok: true,
      svg: stored.svg,
      diagramType: stored.diagramType,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message.trim() : String(err).trim();
    return {
      ok: false,
      error: message || "Invalid Mermaid diagram syntax.",
    };
  }
}
