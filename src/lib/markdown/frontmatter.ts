import YAML from "yaml";

export type LineEnding = "\n" | "\r\n";

export interface FrontmatterSplit {
  rawFrontmatter: string | null;
  data: Record<string, unknown>;
  body: string;
  lineEnding: LineEnding;
  parseError: string | null;
}

// Line 2 must not be blank so a leading horizontal rule (`---\n\n...`) is not hijacked as frontmatter.
const FRONTMATTER_REGEX =
  /^---(\r?\n)(?![ \t]*\r?\n)([\s\S]*?)(\r?\n)---(?:\r?\n|$)(\r?\n)*/;
const EMPTY_FRONTMATTER_REGEX = /^---(\r?\n)---(?:\r?\n|$)(\r?\n)*/;
const LOOKS_LIKE_YAML_MAPPING_RE =
  /(?:^|\r?\n)[ \t]*[^#\s][^:\r\n]*:(?:[ \t]|$|\r?\n)/;

function detectLineEnding(text: string): LineEnding {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

export function splitFrontmatter(raw: string): FrontmatterSplit {
  const lineEnding = detectLineEnding(raw);

  const emptyMatch = EMPTY_FRONTMATTER_REGEX.exec(raw);
  if (emptyMatch) {
    const rawFrontmatter = emptyMatch[0];
    return {
      rawFrontmatter,
      data: {},
      body: raw.slice(rawFrontmatter.length),
      lineEnding,
      parseError: null,
    };
  }

  const match = FRONTMATTER_REGEX.exec(raw);
  if (!match) {
    return {
      rawFrontmatter: null,
      data: {},
      body: raw,
      lineEnding,
      parseError: null,
    };
  }

  const rawFrontmatter = match[0];
  const yamlSource = match[2];
  const body = raw.slice(rawFrontmatter.length);

  try {
    const parsed: unknown = YAML.parse(yamlSource);
    if (parsed === null || parsed === undefined) {
      return { rawFrontmatter, data: {}, body, lineEnding, parseError: null };
    }
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      if (!LOOKS_LIKE_YAML_MAPPING_RE.test(yamlSource)) {
        return {
          rawFrontmatter: null,
          data: {},
          body: raw,
          lineEnding,
          parseError: null,
        };
      }
      return {
        rawFrontmatter,
        data: {},
        body,
        lineEnding,
        parseError: "Frontmatter must be a YAML mapping",
      };
    }
    return {
      rawFrontmatter,
      data: parsed as Record<string, unknown>,
      body,
      lineEnding,
      parseError: null,
    };
  } catch (error) {
    if (!LOOKS_LIKE_YAML_MAPPING_RE.test(yamlSource)) {
      return {
        rawFrontmatter: null,
        data: {},
        body: raw,
        lineEnding,
        parseError: null,
      };
    }
    return {
      rawFrontmatter,
      data: {},
      body,
      lineEnding,
      parseError: error instanceof Error ? error.message : String(error),
    };
  }
}

export function serializeFrontmatter(
  data: Record<string, unknown>,
  lineEnding: LineEnding = "\n",
): string | null {
  const keys = Object.keys(data);
  if (keys.length === 0) return null;
  const dumped = YAML.stringify(data).trimEnd();
  const block = `---\n${dumped}\n---\n\n`;
  return lineEnding === "\r\n" ? block.replace(/\n/g, "\r\n") : block;
}

export function parsePropertyValue(raw: string, previous?: unknown): unknown {
  const trimmed = raw.trim();
  if (Array.isArray(previous)) {
    return trimmed
      ? trimmed
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
  }
  if (typeof previous === "boolean" || previous === undefined) {
    if (trimmed.toLowerCase() === "true") return true;
    if (trimmed.toLowerCase() === "false") return false;
  }
  if (
    (typeof previous === "number" || previous === undefined) &&
    /^-?\d+(?:\.\d+)?$/.test(trimmed)
  ) {
    return Number(trimmed);
  }
  return trimmed;
}

export function joinFrontmatter(
  rawFrontmatter: string | null,
  body: string,
  lineEnding: LineEnding = "\n",
): string {
  const normalizedBody =
    lineEnding === "\r\n"
      ? body.replace(/\r?\n/g, "\r\n")
      : body.replace(/\r\n/g, "\n");

  if (!rawFrontmatter) {
    return normalizedBody;
  }
  if (!normalizedBody) {
    return rawFrontmatter;
  }
  if (!rawFrontmatter.endsWith("\n")) {
    return `${rawFrontmatter}${lineEnding}${lineEnding}${normalizedBody}`;
  }
  return `${rawFrontmatter}${normalizedBody}`;
}
