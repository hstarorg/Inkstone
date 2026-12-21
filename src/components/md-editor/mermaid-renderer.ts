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

const FORBIDDEN_SVG_TAGS =
  "script, iframe, object, embed, animate, animateMotion, animateTransform, set, base, meta, link";
const URI_ATTR_NAMES = new Set([
  "href",
  "xlink:href",
  "src",
  "action",
  "formaction",
]);

function decodeNumericHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    })
    .replace(/&#([0-9]+);?/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    });
}

function isDangerousSvgUri(rawValue: string): boolean {
  const decoded = decodeNumericHtmlEntities(rawValue);
  let compact = "";
  for (let i = 0; i < decoded.length; i += 1) {
    if (decoded.charCodeAt(i) > 0x20) {
      compact += decoded[i];
    }
  }
  const normalized = compact.toLowerCase();
  return (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:")
  );
}

export function sanitizeMermaidSvg(rawSvg: string): string {
  const trimmed = rawSvg.trim();
  if (!/^<svg(?=[\s/>])/i.test(trimmed)) {
    return "";
  }

  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(trimmed, "text/html");
    const svgEl = doc.body.firstElementChild;
    if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") {
      return "";
    }
    svgEl.querySelectorAll(FORBIDDEN_SVG_TAGS).forEach((el) => el.remove());
    for (const el of [svgEl, ...Array.from(svgEl.querySelectorAll("*"))]) {
      for (const attr of Array.from(el.attributes)) {
        const lower = attr.name.toLowerCase();
        if (
          lower.startsWith("on") ||
          (URI_ATTR_NAMES.has(lower) && isDangerousSvgUri(attr.value))
        ) {
          el.removeAttribute(attr.name);
        }
      }
    }
    return svgEl.outerHTML;
  }

  return trimmed
    .replace(
      /<(script|iframe|object|embed|animate|animateMotion|animateTransform|set|base|meta|link)\b[\s\S]*?<\/\1>/gi,
      "",
    )
    .replace(
      /<\/?(?:script|iframe|object|embed|animate|animateMotion|animateTransform|set|base|meta|link)\b[^>]*\/?>/gi,
      "",
    )
    .replace(
      /([\s/"'])on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
      (_, sep: string) => (sep === '"' || sep === "'" ? sep : " "),
    )
    .replace(
      /([\s/"'])(?:href|xlink:href|src|action|formaction)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
      (full, sep: string, rawVal: string) => {
        const unquoted =
          (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
          (rawVal.startsWith("'") && rawVal.endsWith("'"))
            ? rawVal.slice(1, -1)
            : rawVal;
        if (!isDangerousSvgUri(unquoted)) return full;
        return sep === '"' || sep === "'" ? sep : " ";
      },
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
