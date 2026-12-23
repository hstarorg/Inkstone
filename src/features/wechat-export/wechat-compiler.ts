import type { JSONContent } from "@tiptap/core";
import {
  isCalloutVariant,
  type CalloutVariant,
} from "@/components/md-editor/callout-variants";
import {
  areCodeBlockGrammarsLoaded,
  lowlight,
} from "@/components/md-editor/code-block-highlight";
import { COMMON_LANGUAGE_ALIASES } from "@/components/md-editor/code-block-languages";
import { extractCodeBlockTitle } from "@/components/md-editor/code-block-meta";
import { isMermaidLanguage } from "@/components/md-editor/mermaid-renderer";
import { parseMarkdownDocument } from "@/lib/markdown";
import {
  resolveWeChatThemeTokens,
  WECHAT_FONT_MONO,
  type WeChatAccentId,
  type WeChatFontSize,
  type WeChatSyntaxPalette,
  type WeChatThemeId,
  type WeChatThemeTokens,
} from "./wechat-themes";

export interface WeChatExportLabels {
  referencesHeading: string;
  calloutTitles: Record<CalloutVariant, string>;
  formatLocalImagePlaceholder: (index: number, fileName: string) => string;
  formatLocalImagePreviewCaption: (index: number, fileName: string) => string;
  formatMermaidPlaceholder: (index: number) => string;
  formatMermaidPreviewCaption: (index: number) => string;
}

export interface WeChatResolvedPreviewImage {
  previewSrc: string | null;
  isLocal: boolean;
  fileName: string;
}

export interface WeChatCompileOptions {
  markdown: string;
  theme: WeChatThemeId;
  accent?: WeChatAccentId;
  fontSize?: WeChatFontSize;
  footnotesEnabled: boolean;
  hideLeadingH1: boolean;
  labels: WeChatExportLabels;
  resolveImage?: (rawSrc: string) => WeChatResolvedPreviewImage;
}

export interface WeChatFootnoteItem {
  index: number;
  label: string;
  url: string;
}

export type WeChatLocalAssetItem =
  | {
      kind: "image";
      index: number;
      rawSrc: string;
      fileName: string;
      alt: string;
      previewSrc: string | null;
    }
  | {
      kind: "mermaid";
      index: number;
      code: string;
    };

export interface WeChatCompileResult {
  previewHtml: string;
  clipboardHtml: string;
  plainText: string;
  extractedTitle: string | null;
  footnotes: WeChatFootnoteItem[];
  localAssets: WeChatLocalAssetItem[];
  mermaidBlocks: { index: number; code: string }[];
}

interface DualHtml {
  preview: string;
  clipboard: string;
}

interface InlineRenderContext {
  inHeading?: boolean;
  inTintedHeading?: boolean;
}

interface HastNode {
  type?: string;
  value?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

const LEADING_H2_ORDINAL_RE =
  /^\s*([一二三四五六七八九十百]+|\d{1,2})[、.．]\s*/;

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Insert 0px zero-width spaces into literal Markdown meta-syntax so WeChat's
 * paste-time Markdown sniffer never prompts "检测到Markdown语法 / 转换格式".
 */
export function defuseWeChatMarkdownTriggers(raw: string): string {
  if (!raw) return raw;
  return raw
    .replace(/`/g, "`\u200B")
    .replace(/([*_~#=-])(?=\1)/g, "$1\u200B")
    .replace(/([#\-*+>])(?=[ \t\u00A0])/g, "$1\u200B")
    .replace(/(\d+)\.(?=[ \t\u00A0])/g, "$1.\u200B")
    .replace(/!\[/g, "!\u200B[")
    .replace(/\]\(/g, "]\u200B(")
    .replace(/\[!/g, "[\u200B!")
    .replace(/\[\[/g, "[\u200B[")
    .replace(/\]\]/g, "]\u200B]")
    .replace(/\|/g, "|\u200B");
}

function escapeClipboardText(raw: string): string {
  return escapeHtml(defuseWeChatMarkdownTriggers(raw));
}

function isPublicHttpUrl(rawUrl: string): boolean {
  return /^https?:\/\/\S+/i.test(rawUrl.trim());
}

function isWeChatMpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.hostname.toLowerCase() === "mp.weixin.qq.com"
    );
  } catch {
    return false;
  }
}

function isSafePreviewSrc(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  return /^(?:https?:|asset:|http:\/\/asset\.localhost\/|https:\/\/asset\.localhost\/|tauri:)/i.test(
    trimmed,
  );
}

function extractImageFileName(rawSrc: string): string {
  const withoutQuery = rawSrc.trim().split(/[?#]/, 1)[0] ?? "";
  const normalized = withoutQuery.replace(/\\/g, "/");
  const base = normalized.split("/").filter(Boolean).pop() ?? "image";
  try {
    return decodeURIComponent(base);
  } catch {
    return base;
  }
}

function defaultResolveImage(rawSrc: string): WeChatResolvedPreviewImage {
  const trimmed = rawSrc.trim();
  const isRemote = isPublicHttpUrl(trimmed);
  return {
    previewSrc: isRemote ? trimmed : null,
    isLocal: !isRemote,
    fileName: extractImageFileName(trimmed),
  };
}

function collectPlainText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.text ?? "";
  if (node.type === "mathInline" || node.type === "mathBlock") {
    return String(node.attrs?.latex ?? "");
  }
  if (node.type === "rawInline" || node.type === "rawBlock") {
    const raw = String(node.attrs?.markdown ?? "");
    return /^\s*<!--[\s\S]*?-->\s*$/.test(raw) ? "" : raw;
  }
  if (node.type === "hardBreak") return "\n";
  if (node.type === "image") return String(node.attrs?.alt ?? "");
  return (node.content ?? []).map(collectPlainText).join("");
}

function normalizeUrlForComparison(value: string): string {
  return value.trim().replace(/\/+$/, "").toLowerCase();
}

function resolveLowlightLanguage(
  rawLang: string | null | undefined,
): string | null {
  const normalized = (rawLang ?? "").trim().toLowerCase();
  if (!normalized || !areCodeBlockGrammarsLoaded()) return null;
  if (lowlight.registered(normalized)) return normalized;
  for (const [canonical, aliases] of Object.entries(COMMON_LANGUAGE_ALIASES)) {
    if (
      aliases.some((alias) => alias.toLowerCase() === normalized) &&
      lowlight.registered(canonical)
    ) {
      return canonical;
    }
  }
  return null;
}

function resolveSyntaxColor(
  classes: readonly string[],
  palette: WeChatSyntaxPalette,
): string | null {
  for (let i = classes.length - 1; i >= 0; i -= 1) {
    const cls = classes[i];
    switch (cls) {
      case "hljs-comment":
      case "hljs-quote":
      case "hljs-meta":
        return palette.comment;
      case "hljs-keyword":
      case "hljs-selector-tag":
      case "hljs-doctag":
      case "hljs-deletion":
        return palette.keyword;
      case "hljs-number":
      case "hljs-literal":
      case "hljs-variable":
      case "hljs-params":
        return palette.number;
      case "hljs-string":
      case "hljs-regexp":
      case "hljs-addition":
      case "hljs-template-variable":
        return palette.string;
      case "hljs-title":
      case "hljs-section":
      case "hljs-function":
      case "hljs-built_in":
        return palette.title;
      case "hljs-type":
      case "hljs-class":
      case "hljs-attr":
      case "hljs-attribute":
      case "hljs-property":
        return palette.type;
      case "hljs-symbol":
      case "hljs-bullet":
      case "hljs-link":
      case "hljs-name":
      case "hljs-tag":
        return palette.symbol;
      default:
        break;
    }
  }
  return null;
}

function flattenHastTokens(
  nodes: readonly HastNode[],
  inheritedClasses: readonly string[] = [],
): { text: string; classes: readonly string[] }[] {
  const tokens: { text: string; classes: readonly string[] }[] = [];
  for (const node of nodes) {
    const nextClasses = node.properties?.className
      ? [...inheritedClasses, ...node.properties.className]
      : inheritedClasses;
    if (node.children) {
      tokens.push(...flattenHastTokens(node.children, nextClasses));
    } else if (node.value) {
      tokens.push({ text: node.value, classes: nextClasses });
    }
  }
  return tokens;
}

function formatWeChatCodeSegment(text: string, forClipboard: boolean): string {
  const expanded = text.replace(/\t/g, "  ");
  const safeText = forClipboard
    ? defuseWeChatMarkdownTriggers(expanded)
    : expanded;
  // Encode spaces as &nbsp; so WeChat's secondary Save sanitizer cannot collapse indentation.
  return escapeHtml(safeText).replace(/ /g, "&nbsp;");
}

function renderCodeLinesHtml(
  rawCode: string,
  rawLanguage: string | null | undefined,
  theme: WeChatThemeTokens,
  forClipboard: boolean,
): string {
  const normalizedCode = rawCode.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const resolvedLang = resolveLowlightLanguage(rawLanguage);

  const tokens: { text: string; color: string | null }[] = resolvedLang
    ? flattenHastTokens(
        lowlight.highlight(resolvedLang, normalizedCode).children as HastNode[],
      ).map((token) => ({
        text: token.text,
        color: resolveSyntaxColor(token.classes, theme.syntax),
      }))
    : [{ text: normalizedCode, color: null }];

  const lines: string[][] = [[]];
  for (const token of tokens) {
    const parts = token.text.split("\n");
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) {
        lines.push([]);
      }
      const part = parts[i];
      if (!part) continue;
      const formatted = formatWeChatCodeSegment(part, forClipboard);
      if (token.color) {
        lines[lines.length - 1].push(
          `<span style="color: ${token.color};">${formatted}</span>`,
        );
      } else {
        lines[lines.length - 1].push(formatted);
      }
    }
  }

  return lines
    .map((segments) => (segments.length > 0 ? segments.join("") : "&nbsp;"))
    .join("<br />");
}

function extractLinkHref(node: JSONContent): string | null {
  if (!Array.isArray(node.marks)) return null;
  const linkMark = node.marks.find((mark) => mark.type === "link");
  if (!linkMark) return null;
  const href = String(linkMark.attrs?.href ?? "").trim();
  return href.length > 0 ? href : null;
}

function splitLeadingH2Ordinal(
  nodes: readonly JSONContent[] | undefined,
): { ordinal: string; restNodes: readonly JSONContent[] } | null {
  if (!nodes || nodes.length === 0) return null;
  const first = nodes[0];
  if (first.type !== "text" || !first.text) return null;
  const match = LEADING_H2_ORDINAL_RE.exec(first.text);
  if (!match) return null;
  const remainder = first.text.slice(match[0].length);
  const restNodes: JSONContent[] = remainder
    ? [{ ...first, text: remainder }, ...nodes.slice(1)]
    : [...nodes.slice(1)];
  if (restNodes.length === 0) return null;
  const rawOrdinal = match[1];
  const ordinal = /^\d+$/.test(rawOrdinal)
    ? rawOrdinal.padStart(2, "0")
    : rawOrdinal;
  return { ordinal, restNodes };
}

export function compileMarkdownToWeChat(
  options: WeChatCompileOptions,
): WeChatCompileResult {
  const theme = resolveWeChatThemeTokens(options.theme, options.accent);
  const bodyPx = options.fontSize ?? 15;
  const h1Px = bodyPx + 6;
  const h2Px = bodyPx + 3;
  const h3Px = bodyPx + 1;
  const quotePx = bodyPx - 0.5;
  const nestedListPx = bodyPx - 0.5;
  const inlineCodePx = bodyPx - 1.5;
  const codePx = bodyPx - 2;
  const tablePx = bodyPx - 1.5;

  const resolveImage = options.resolveImage ?? defaultResolveImage;
  const parsed = parseMarkdownDocument(options.markdown);
  const rawBlocks = [...(parsed.doc.content ?? [])];

  let extractedTitle: string | null = null;
  if (
    rawBlocks.length > 0 &&
    rawBlocks[0].type === "heading" &&
    Number(rawBlocks[0].attrs?.level ?? 1) === 1
  ) {
    extractedTitle = collectPlainText(rawBlocks[0]).trim() || null;
    if (options.hideLeadingH1) {
      rawBlocks.shift();
    }
  }

  const footnotes: WeChatFootnoteItem[] = [];
  const footnoteIndexByUrl = new Map<string, number>();
  const localAssets: WeChatLocalAssetItem[] = [];
  const mermaidBlocks: { index: number; code: string }[] = [];
  let localImageCounter = 0;
  let mermaidCounter = 0;
  let h2Counter = 0;

  const registerFootnote = (url: string, label: string): number => {
    const trimmedUrl = url.trim();
    const existing = footnoteIndexByUrl.get(trimmedUrl);
    if (existing !== undefined) return existing;
    const nextIndex = footnotes.length + 1;
    footnoteIndexByUrl.set(trimmedUrl, nextIndex);
    footnotes.push({
      index: nextIndex,
      label: label.trim() || trimmedUrl,
      url: trimmedUrl,
    });
    return nextIndex;
  };

  const applyInlineMarks = (
    escapedHtml: string,
    marks: NonNullable<JSONContent["marks"]>,
    ctx?: InlineRenderContext,
  ): string => {
    let html = escapedHtml;
    const hasCode = marks.some((m) => m.type === "code");
    if (hasCode) {
      const bg = ctx?.inTintedHeading
        ? theme.accentSoftBorder
        : theme.inlineCodeBg;
      const fg = ctx?.inTintedHeading ? theme.headingInk : theme.inlineCodeFg;
      const border = ctx?.inTintedHeading
        ? theme.accentSoftBorder
        : theme.inlineCodeBorder;
      const sizeRule = ctx?.inHeading
        ? "font-size: 0.88em;"
        : `font-size: ${inlineCodePx}px;`;
      // WeChat ProseMirror strips background/border/padding from inline `<code>`; use `<span style="...">` instead.
      html = `<span style="font-family: ${WECHAT_FONT_MONO}; ${sizeRule} padding: 2px 5px; margin: 0 2px; border-radius: 4px; background-color: ${bg}; color: ${fg}; border: 1px solid ${border}; word-break: break-word;">${html}</span>`;
    }
    for (const mark of marks) {
      if (mark.type === "bold") {
        const boldStyle = ctx?.inHeading
          ? "display: inline; font-weight: 700;"
          : `display: inline; font-weight: 600; color: ${theme.boldColor};`;
        html = `<strong style="${boldStyle}">${html}</strong>`;
      } else if (mark.type === "italic") {
        html = `<em style="display: inline; font-style: italic;">${html}</em>`;
      } else if (mark.type === "strike") {
        html = `<span style="text-decoration: line-through; color: ${theme.mutedInk};"><del style="text-decoration: line-through; color: ${theme.mutedInk};">${html}</del></span>`;
      }
    }
    return html;
  };

  const renderNonLinkInlineNode = (
    node: JSONContent,
    ctx?: InlineRenderContext,
  ): DualHtml => {
    switch (node.type) {
      case "text": {
        const rawText = (node.text ?? "").replace(/\r\n?/g, "\n");
        const marks = node.marks ?? [];
        const previewHtml = rawText
          .split("\n")
          .map((part) =>
            part ? applyInlineMarks(escapeHtml(part), marks, ctx) : "",
          )
          .join("<br />");
        const clipboardHtml = rawText
          .split("\n")
          .map((part) =>
            part ? applyInlineMarks(escapeClipboardText(part), marks, ctx) : "",
          )
          .join("<br />");
        return {
          preview: previewHtml,
          clipboard: clipboardHtml,
        };
      }

      case "hardBreak":
        return { preview: "<br />", clipboard: "<br />" };

      case "mathInline": {
        const rawLatex = String(node.attrs?.latex ?? "").trim();
        const style = `font-family: 'Cambria Math', 'Times New Roman', Georgia, serif; font-style: italic; padding: 0 2px; color: ${theme.headingInk};`;
        return {
          preview: `<span style="${style}">${escapeHtml(rawLatex)}</span>`,
          clipboard: `<span style="${style}">${escapeClipboardText(rawLatex)}</span>`,
        };
      }

      case "rawInline": {
        const raw = String(node.attrs?.markdown ?? "");
        if (/^\s*<!--[\s\S]*?-->\s*$/.test(raw)) {
          return { preview: "", clipboard: "" };
        }
        if (/^\s*<br\s*\/?>\s*$/i.test(raw)) {
          return { preview: "<br />", clipboard: "<br />" };
        }
        return {
          preview: escapeHtml(raw),
          clipboard: escapeClipboardText(raw),
        };
      }

      case "image":
        return renderImageNode(node);

      default:
        return { preview: "", clipboard: "" };
    }
  };

  const renderPlaceholderCard = (text: string): DualHtml => {
    const boxStyle = `margin: 16px 0; padding: 12px 14px; border: 1px dashed ${theme.placeholderBorder}; border-radius: 6px; background-color: ${theme.placeholderBg}; text-align: center;`;
    const pStyle = `margin: 0; font-size: 13px; line-height: 1.6; color: ${theme.mutedInk}; text-align: center;`;
    return {
      preview: `<section style="${boxStyle}"><p style="${pStyle}">${escapeHtml(text)}</p></section>`,
      clipboard: `<section style="${boxStyle}"><p style="${pStyle}">${escapeClipboardText(text)}</p></section>`,
    };
  };

  const renderImageNode = (node: JSONContent): DualHtml => {
    const rawSrc = String(node.attrs?.src ?? "").trim();
    const alt = String(node.attrs?.alt ?? "").trim();
    if (!rawSrc) return { preview: "", clipboard: "" };

    const resolved = resolveImage(rawSrc);
    if (!resolved.isLocal && isPublicHttpUrl(rawSrc)) {
      const escapedSrc = escapeHtml(rawSrc);
      const previewAlt = escapeHtml(alt);
      const clipAlt = escapeClipboardText(alt);
      const makeFig = (captionText: string) => {
        const captionHtml = alt
          ? `<figcaption style="margin-top: 8px; text-align: center; font-size: 12.5px; line-height: 1.5; color: ${theme.mutedInk};">${captionText}</figcaption>`
          : "";
        return `<figure style="margin: 18px 0; text-align: center;"><img src="${escapedSrc}" alt="${previewAlt}" style="display: block; max-width: 100%; height: auto; margin: 0 auto; border-radius: 6px;" />${captionHtml}</figure>`;
      };
      return {
        preview: makeFig(previewAlt),
        clipboard: makeFig(clipAlt),
      };
    }

    localImageCounter += 1;
    const index = localImageCounter;
    const safePreviewSrc =
      resolved.previewSrc && isSafePreviewSrc(resolved.previewSrc)
        ? resolved.previewSrc
        : null;

    localAssets.push({
      kind: "image",
      index,
      rawSrc,
      fileName: resolved.fileName,
      alt,
      previewSrc: safePreviewSrc,
    });

    const placeholder = renderPlaceholderCard(
      options.labels.formatLocalImagePlaceholder(index, resolved.fileName),
    );

    if (!safePreviewSrc) {
      return placeholder;
    }

    const previewCaption = escapeHtml(
      options.labels.formatLocalImagePreviewCaption(index, resolved.fileName),
    );
    const previewBox = `<figure style="margin: 18px 0; text-align: center;"><img src="${escapeHtml(safePreviewSrc)}" alt="${escapeHtml(alt)}" style="display: block; max-width: 100%; height: auto; margin: 0 auto; border-radius: 6px;" /><figcaption style="margin-top: 8px; display: inline-block; padding: 2px 8px; border-radius: 999px; background-color: ${theme.placeholderBg}; border: 1px solid ${theme.placeholderBorder}; font-size: 11.5px; line-height: 1.5; color: ${theme.mutedInk};">${previewCaption}</figcaption></figure>`;
    return { preview: previewBox, clipboard: placeholder.clipboard };
  };

  const renderInlines = (
    nodes: readonly JSONContent[] | undefined,
    ctx?: InlineRenderContext,
  ): DualHtml => {
    if (!nodes || nodes.length === 0) {
      return { preview: "", clipboard: "" };
    }

    const previewParts: string[] = [];
    const clipboardParts: string[] = [];
    let i = 0;

    while (i < nodes.length) {
      const href = extractLinkHref(nodes[i]);
      if (!href) {
        const rendered = renderNonLinkInlineNode(nodes[i], ctx);
        previewParts.push(rendered.preview);
        clipboardParts.push(rendered.clipboard);
        i += 1;
        continue;
      }

      const runNodes: JSONContent[] = [];
      while (i < nodes.length && extractLinkHref(nodes[i]) === href) {
        runNodes.push(nodes[i]);
        i += 1;
      }

      const innerPreview: string[] = [];
      const innerClipboard: string[] = [];
      const plainParts: string[] = [];
      for (const item of runNodes) {
        const rendered = renderNonLinkInlineNode(item, ctx);
        innerPreview.push(rendered.preview);
        innerClipboard.push(rendered.clipboard);
        plainParts.push(collectPlainText(item));
      }
      const innerPreviewHtml = innerPreview.join("");
      const innerClipboardHtml = innerClipboard.join("");
      const linkLabel = plainParts.join("").trim();

      if (isWeChatMpUrl(href)) {
        const escapedHref = escapeHtml(href);
        const linkStyle = `color: ${theme.accent}; text-decoration: none; border-bottom: 1px solid ${theme.accentSoftBorderStrong};`;
        previewParts.push(
          `<a href="${escapedHref}" style="${linkStyle}">${innerPreviewHtml}</a>`,
        );
        clipboardParts.push(
          `<a href="${escapedHref}" style="${linkStyle}">${innerClipboardHtml}</a>`,
        );
      } else if (isPublicHttpUrl(href)) {
        const isLiteralUrl =
          normalizeUrlForComparison(linkLabel) ===
          normalizeUrlForComparison(href);
        if (options.footnotesEnabled && !isLiteralUrl) {
          const fnIdx = registerFootnote(href, linkLabel);
          const spanStyle = `color: ${theme.accent}; border-bottom: 1px solid ${theme.accentSoftBorderStrong};`;
          const supHtml = `<sup style="font-size: 11px; line-height: 1; vertical-align: super; color: ${theme.accent}; margin-left: 2px; font-weight: 600;">[${fnIdx}]</sup>`;
          previewParts.push(
            `<span style="${spanStyle}">${innerPreviewHtml}</span>${supHtml}`,
          );
          clipboardParts.push(
            `<span style="${spanStyle}">${innerClipboardHtml}</span>${supHtml}`,
          );
        } else {
          const urlStyle = `color: ${theme.accent}; word-break: break-all;`;
          previewParts.push(
            `<span style="${urlStyle}">${innerPreviewHtml}</span>`,
          );
          clipboardParts.push(
            `<span style="${urlStyle}">${innerClipboardHtml}</span>`,
          );
        }
      } else {
        const internalStyle = `color: ${theme.accent};`;
        previewParts.push(
          `<span style="${internalStyle}">${innerPreviewHtml}</span>`,
        );
        clipboardParts.push(
          `<span style="${internalStyle}">${innerClipboardHtml}</span>`,
        );
      }
    }

    return {
      preview: previewParts.join(""),
      clipboard: clipboardParts.join(""),
    };
  };

  const renderBlocks = (
    blocks: readonly JSONContent[] | undefined,
    context: "root" | "quote" | "callout" | "list" = "root",
    listDepth = 0,
  ): DualHtml => {
    if (!blocks || blocks.length === 0) {
      return { preview: "", clipboard: "" };
    }
    const previewParts: string[] = [];
    const clipboardParts: string[] = [];

    blocks.forEach((block, idx) => {
      const isLast = idx === blocks.length - 1;
      const rendered = renderBlock(block, context, isLast, listDepth);
      if (rendered.preview) previewParts.push(rendered.preview);
      if (rendered.clipboard) clipboardParts.push(rendered.clipboard);
    });

    return {
      preview: previewParts.join(""),
      clipboard: clipboardParts.join(""),
    };
  };

  const renderHeading = (node: JSONContent): DualHtml => {
    const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 2)));
    const isTintedH2 =
      level === 2 &&
      (theme.h2Variant === "focus-frame" || theme.h2Variant === "tinted-band");

    const wrapTag = (
      tag: string,
      style: string,
      inner: DualHtml,
    ): DualHtml => ({
      preview: `<${tag} style="${style}">${inner.preview}</${tag}>`,
      clipboard: `<${tag} style="${style}">${inner.clipboard}</${tag}>`,
    });

    if (level === 1) {
      const inlines = renderInlines(node.content, { inHeading: true });
      return wrapTag(
        "h1",
        `margin: 6px 0 22px; padding-bottom: 12px; border-bottom: 1px solid ${theme.dividerColor}; font-size: ${h1Px}px; font-weight: 700; line-height: 1.4; letter-spacing: 0.01em; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;`,
        inlines,
      );
    }

    if (level === 2) {
      h2Counter += 1;

      if (theme.h2Variant === "focus-frame") {
        const inlines = renderInlines(node.content, {
          inHeading: true,
          inTintedHeading: true,
        });
        const buildFocusFrame = (innerHtml: string) => {
          const outerStyle = `margin: 28px 0 18px; background-color: ${theme.accentSoftBg}; border-radius: 2px; box-sizing: border-box;`;
          const topCorner = `<section style="width: 14px; height: 10px; margin: 0 auto 0 0; border-top: 2px solid ${theme.accent}; border-left: 2px solid ${theme.accent}; box-sizing: border-box; font-size: 1px; line-height: 1; overflow: hidden;">&nbsp;</section>`;
          const h2Html = `<h2 style="margin: 0; padding: 2px 18px 5px; font-size: ${h2Px}px; font-weight: 700; line-height: 1.5; letter-spacing: 0.02em; color: ${theme.accent}; text-align: center; box-sizing: border-box;">${innerHtml}</h2>`;
          const bottomCorner = `<section style="width: 14px; height: 10px; margin: 0 0 0 auto; border-bottom: 2px solid ${theme.accent}; border-right: 2px solid ${theme.accent}; box-sizing: border-box; font-size: 1px; line-height: 1; overflow: hidden;">&nbsp;</section>`;
          return `<section style="${outerStyle}">${topCorner}${h2Html}${bottomCorner}</section>`;
        };
        return {
          preview: buildFocusFrame(inlines.preview),
          clipboard: buildFocusFrame(inlines.clipboard),
        };
      }

      if (theme.h2Variant === "tinted-band") {
        const inlines = renderInlines(node.content, {
          inHeading: true,
          inTintedHeading: true,
        });
        return wrapTag(
          "h2",
          `margin: 28px 0 14px; padding: 7px 13px; border-left: 4px solid ${theme.accent}; background-color: ${theme.accentSoftBg}; border-radius: 0 6px 6px 0; font-size: ${h2Px - 0.5}px; font-weight: 700; line-height: 1.45; letter-spacing: 0.01em; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;`,
          inlines,
        );
      }

      if (theme.h2Variant === "marker-underline") {
        const inlines = renderInlines(node.content, { inHeading: true });
        const buildMarkerH2 = (innerHtml: string) => {
          const square = `<span style="display: inline-block; width: 9px; height: 9px; margin-right: 9px; border-radius: 2px; background-color: ${theme.accent}; vertical-align: 2px; font-size: 1px; line-height: 1; overflow: hidden;">&nbsp;</span>`;
          const highlight = `<span style="padding: 0 3px 2px; background-image: linear-gradient(to top, ${theme.markerHighlight} 42%, transparent 42%);">${innerHtml}</span>`;
          return `<h2 style="margin: 28px 0 14px; font-size: ${h2Px}px; font-weight: 700; line-height: 1.55; letter-spacing: 0.01em; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;">${square}${highlight}</h2>`;
        };
        return {
          preview: buildMarkerH2(inlines.preview),
          clipboard: buildMarkerH2(inlines.clipboard),
        };
      }

      if (theme.h2Variant === "editorial-rules") {
        const inlines = renderInlines(node.content, { inHeading: true });
        const buildEditorialH2 = (innerHtml: string) => {
          const outerStyle = `margin: 30px 0 16px; padding: 10px 8px 9px; border-top: 1.5px solid ${theme.headingInk}; border-bottom: 1px solid ${theme.dividerColor}; text-align: center; box-sizing: border-box;`;
          const accentBar = `<section style="width: 26px; height: 2px; margin: 0 auto 7px; background-color: ${theme.accent}; font-size: 1px; line-height: 1; overflow: hidden;">&nbsp;</section>`;
          const h2Html = `<h2 style="margin: 0; font-size: ${h2Px}px; font-weight: 700; line-height: 1.45; letter-spacing: 0.04em; color: ${theme.headingInk}; text-align: center; box-sizing: border-box;">${innerHtml}</h2>`;
          return `<section style="${outerStyle}">${accentBar}${h2Html}</section>`;
        };
        return {
          preview: buildEditorialH2(inlines.preview),
          clipboard: buildEditorialH2(inlines.clipboard),
        };
      }

      if (theme.h2Variant === "numbered-pill") {
        const splitOrdinal = splitLeadingH2Ordinal(node.content);
        const badgeLabel =
          splitOrdinal?.ordinal ?? String(h2Counter).padStart(2, "0");
        const contentNodes = splitOrdinal?.restNodes ?? node.content;
        const inlines = renderInlines(contentNodes, { inHeading: true });
        const buildReportH2 = (badge: string, innerHtml: string) => {
          const pill = `<span style="display: inline-block; padding: 2px 8px; margin-right: 9px; border-radius: 5px; background-color: ${theme.accent}; color: #ffffff; font-family: ${WECHAT_FONT_MONO}; font-size: 12.5px; font-weight: 700; line-height: 1.4; vertical-align: 1px;">${badge}</span>`;
          return `<h2 style="margin: 28px 0 14px; padding-bottom: 8px; border-bottom: 1px solid ${theme.dividerColor}; font-size: ${h2Px}px; font-weight: 700; line-height: 1.45; letter-spacing: 0.01em; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;">${pill}<span>${innerHtml}</span></h2>`;
        };
        return {
          preview: buildReportH2(escapeHtml(badgeLabel), inlines.preview),
          clipboard: buildReportH2(
            escapeClipboardText(badgeLabel),
            inlines.clipboard,
          ),
        };
      }

      const inlines = renderInlines(node.content, {
        inHeading: true,
        inTintedHeading: isTintedH2,
      });
      return wrapTag(
        "h2",
        `margin: 28px 0 14px; padding-left: 11px; border-left: 3.5px solid ${theme.accent}; font-size: ${h2Px}px; font-weight: 700; line-height: 1.45; letter-spacing: 0.01em; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;`,
        inlines,
      );
    }

    const inlines = renderInlines(node.content, { inHeading: true });
    if (level === 3) {
      if (theme.h3Variant === "accent-bar") {
        return wrapTag(
          "h3",
          `margin: 22px 0 10px; padding-left: 9px; border-left: 2.5px solid ${theme.accent}; font-size: ${h3Px}px; font-weight: 600; line-height: 1.5; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;`,
          inlines,
        );
      }
      if (theme.h3Variant === "accent-text") {
        return wrapTag(
          "h3",
          `margin: 22px 0 10px; font-size: ${h3Px}px; font-weight: 600; line-height: 1.5; color: ${theme.accent}; text-align: left; box-sizing: border-box;`,
          inlines,
        );
      }
      if (theme.h3Variant === "underline") {
        const spanStyle = `padding-bottom: 2px; border-bottom: 2px solid ${theme.accentSoftBorderStrong};`;
        return wrapTag(
          "h3",
          `margin: 22px 0 10px; font-size: ${h3Px}px; font-weight: 600; line-height: 1.55; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;`,
          {
            preview: `<span style="${spanStyle}">${inlines.preview}</span>`,
            clipboard: `<span style="${spanStyle}">${inlines.clipboard}</span>`,
          },
        );
      }
      return wrapTag(
        "h3",
        `margin: 22px 0 10px; font-size: ${h3Px}px; font-weight: 600; line-height: 1.5; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;`,
        inlines,
      );
    }

    return wrapTag(
      `h${level}`,
      `margin: 18px 0 8px; font-size: ${bodyPx}px; font-weight: 600; line-height: 1.55; color: ${theme.headingInk}; text-align: left; box-sizing: border-box;`,
      inlines,
    );
  };

  /**
   * Top-level lists emit `<ul>/<ol>` where every `<li>` contains explicit `<p>`
   * textblocks (so WeChat's ProseMirror `list_item` never splits leading `<strong>`
   * from following punctuation). Nested lists (`listDepth >= 1`) flatten into
   * indented `<section><p>` rows because WeChat mangles `<ul>/<ol>` inside `<li>`.
   */
  const renderList = (
    node: JSONContent,
    ordered: boolean,
    listDepth: number,
    inCard: boolean,
    isLast: boolean,
  ): DualHtml => {
    const items = node.content ?? [];
    if (items.length === 0) return { preview: "", clipboard: "" };
    const start = ordered ? Number(node.attrs?.start ?? 1) : 1;

    if (listDepth === 0) {
      const previewItems: string[] = [];
      const clipboardItems: string[] = [];

      for (const item of items) {
        const children = item.content ?? [];
        const itemPreview: string[] = [];
        const itemClipboard: string[] = [];

        children.forEach((child, childIdx) => {
          if (child.type === "paragraph") {
            const inlines = renderInlines(child.content);
            const pStyle =
              childIdx === 0
                ? `margin: 0; padding: 0; font-size: ${bodyPx}px; line-height: 1.8; letter-spacing: 0.02em; color: ${theme.ink}; word-break: break-word;`
                : `margin: 6px 0 0; padding: 0; font-size: ${bodyPx}px; line-height: 1.8; letter-spacing: 0.02em; color: ${theme.ink}; word-break: break-word;`;
            itemPreview.push(`<p style="${pStyle}">${inlines.preview}</p>`);
            itemClipboard.push(`<p style="${pStyle}">${inlines.clipboard}</p>`);
          } else {
            const sub = renderBlock(
              child,
              "list",
              childIdx === children.length - 1,
              listDepth + 1,
            );
            if (sub.preview) itemPreview.push(sub.preview);
            if (sub.clipboard) itemClipboard.push(sub.clipboard);
          }
        });

        const liStyle = `margin: 6px 0; font-size: ${bodyPx}px; line-height: 1.8; color: ${theme.ink};`;
        previewItems.push(
          `<li style="${liStyle}"><section style="margin: 0;">${itemPreview.join("")}</section></li>`,
        );
        clipboardItems.push(
          `<li style="${liStyle}"><section style="margin: 0;">${itemClipboard.join("")}</section></li>`,
        );
      }

      const outerMargin = inCard ? `8px 0 ${isLast ? "0" : "8px"}` : "14px 0";

      if (ordered) {
        const startAttr = start !== 1 ? ` start="${start}"` : "";
        const olStyle = `margin: ${outerMargin}; padding-left: 1.55em; list-style-type: decimal; color: ${theme.ink};`;
        return {
          preview: `<ol${startAttr} style="${olStyle}">${previewItems.join("")}</ol>`,
          clipboard: `<ol${startAttr} style="${olStyle}">${clipboardItems.join("")}</ol>`,
        };
      }

      const ulStyle = `margin: ${outerMargin}; padding-left: 1.45em; list-style-type: disc; color: ${theme.ink};`;
      return {
        preview: `<ul style="${ulStyle}">${previewItems.join("")}</ul>`,
        clipboard: `<ul style="${ulStyle}">${clipboardItems.join("")}</ul>`,
      };
    }

    const nestedPreviewRows: string[] = [];
    const nestedClipboardRows: string[] = [];
    const bulletChar = listDepth === 1 ? "•" : "▪";

    items.forEach((item, itemIdx) => {
      const markerPreview = ordered
        ? `<span style="color: ${theme.mutedInk}; margin-right: 6px; font-weight: 500;">${start + itemIdx}.</span>`
        : `<span style="color: ${theme.mutedInk}; margin-right: 6px;">${bulletChar}</span>`;
      const markerClipboard = ordered
        ? `<span style="color: ${theme.mutedInk}; margin-right: 6px; font-weight: 500;">${start + itemIdx}.\u200B</span>`
        : `<span style="color: ${theme.mutedInk}; margin-right: 6px;">${bulletChar}</span>`;

      const children = item.content ?? [];
      const rowPreview: string[] = [];
      const rowClipboard: string[] = [];

      children.forEach((child, childIdx) => {
        if (child.type === "paragraph") {
          const inlines = renderInlines(child.content);
          if (childIdx === 0) {
            const pStyle = `margin: 5px 0; padding: 0; font-size: ${nestedListPx}px; line-height: 1.78; letter-spacing: 0.02em; color: ${theme.ink}; word-break: break-word;`;
            rowPreview.push(
              `<p style="${pStyle}">${markerPreview}${inlines.preview}</p>`,
            );
            rowClipboard.push(
              `<p style="${pStyle}">${markerClipboard}${inlines.clipboard}</p>`,
            );
          } else {
            const pStyle = `margin: 4px 0 4px 1.1em; padding: 0; font-size: ${nestedListPx}px; line-height: 1.78; letter-spacing: 0.02em; color: ${theme.ink}; word-break: break-word;`;
            rowPreview.push(`<p style="${pStyle}">${inlines.preview}</p>`);
            rowClipboard.push(`<p style="${pStyle}">${inlines.clipboard}</p>`);
          }
        } else {
          const sub = renderBlock(
            child,
            "list",
            childIdx === children.length - 1,
            listDepth + 1,
          );
          if (sub.preview) rowPreview.push(sub.preview);
          if (sub.clipboard) rowClipboard.push(sub.clipboard);
        }
      });

      nestedPreviewRows.push(rowPreview.join(""));
      nestedClipboardRows.push(rowClipboard.join(""));
    });

    const wrapperStyle = `margin: 6px 0 4px 1.1em;`;
    return {
      preview: `<section style="${wrapperStyle}">${nestedPreviewRows.join("")}</section>`,
      clipboard: `<section style="${wrapperStyle}">${nestedClipboardRows.join("")}</section>`,
    };
  };

  const renderTaskList = (
    items: readonly JSONContent[] | undefined,
    nested: boolean,
  ): DualHtml => {
    if (!items || items.length === 0) return { preview: "", clipboard: "" };
    const previewRows: string[] = [];
    const clipboardRows: string[] = [];

    for (const item of items) {
      const checked = Boolean(item.attrs?.checked);
      const badgeHtml = checked
        ? `<span style="display: inline-block; width: 15px; height: 15px; line-height: 15px; margin-right: 8px; border-radius: 3px; background-color: ${theme.accent}; color: #ffffff; text-align: center; font-size: 11px; font-weight: 700; vertical-align: -1px;">&#10003;</span>`
        : `<span style="display: inline-block; width: 13px; height: 13px; line-height: 13px; margin-right: 8px; border-radius: 3px; border: 1.5px solid ${theme.mutedInk}; vertical-align: -2px;">&nbsp;</span>`;

      const children = item.content ?? [];
      const rowPreview: string[] = [];
      const rowClipboard: string[] = [];

      children.forEach((child, idx) => {
        if (child.type === "paragraph") {
          const inlines = renderInlines(child.content);
          const textStyle = checked
            ? `color: ${theme.mutedInk}; text-decoration: line-through;`
            : `color: ${theme.ink};`;
          if (idx === 0) {
            const pStyle = `margin: 6px 0; padding: 0; font-size: ${bodyPx}px; line-height: 1.78; color: ${theme.ink}; word-break: break-word;`;
            rowPreview.push(
              `<p style="${pStyle}">${badgeHtml}<span style="${textStyle}">${inlines.preview}</span></p>`,
            );
            rowClipboard.push(
              `<p style="${pStyle}">${badgeHtml}<span style="${textStyle}">${inlines.clipboard}</span></p>`,
            );
          } else {
            const subPStyle = `margin: 4px 0 4px 23px; padding: 0; font-size: ${bodyPx}px; line-height: 1.78; ${textStyle} word-break: break-word;`;
            rowPreview.push(`<p style="${subPStyle}">${inlines.preview}</p>`);
            rowClipboard.push(
              `<p style="${subPStyle}">${inlines.clipboard}</p>`,
            );
          }
        } else if (child.type === "taskList") {
          const nestedRendered = renderTaskList(child.content, true);
          rowPreview.push(nestedRendered.preview);
          rowClipboard.push(nestedRendered.clipboard);
        } else {
          const sub = renderBlock(
            child,
            "list",
            idx === children.length - 1,
            1,
          );
          rowPreview.push(
            `<section style="margin-left: 23px;">${sub.preview}</section>`,
          );
          rowClipboard.push(
            `<section style="margin-left: 23px;">${sub.clipboard}</section>`,
          );
        }
      });

      previewRows.push(rowPreview.join(""));
      clipboardRows.push(rowClipboard.join(""));
    }

    const containerStyle = nested
      ? `margin: 6px 0 6px 20px;`
      : `margin: 14px 0;`;
    return {
      preview: `<section style="${containerStyle}">${previewRows.join("")}</section>`,
      clipboard: `<section style="${containerStyle}">${clipboardRows.join("")}</section>`,
    };
  };

  const renderCodeBlock = (node: JSONContent): DualHtml => {
    const rawLanguage = (node.attrs?.language as string | null) ?? null;
    const rawCode = collectPlainText(node);

    if (isMermaidLanguage(rawLanguage)) {
      mermaidCounter += 1;
      const index = mermaidCounter;
      mermaidBlocks.push({ index, code: rawCode });
      localAssets.push({ kind: "mermaid", index, code: rawCode });

      const placeholder = renderPlaceholderCard(
        options.labels.formatMermaidPlaceholder(index),
      );

      const previewCaption = escapeHtml(
        options.labels.formatMermaidPreviewCaption(index),
      );
      const fallbackCode = renderCodeLinesHtml(rawCode, null, theme, false);
      const previewBox = `<figure data-wechat-mermaid-index="${index}" style="margin: 18px 0; padding: 14px 12px; border-radius: 8px; border: 1px solid ${theme.codeBorder}; background-color: ${theme.codeBg}; text-align: center;"><div data-wechat-mermaid-slot="${index}" style="overflow-x: auto; text-align: left; font-family: ${WECHAT_FONT_MONO}; font-size: 12.5px; line-height: 1.6; color: ${theme.codeFg}; white-space: nowrap;">${fallbackCode}</div><figcaption style="margin-top: 10px; display: inline-block; padding: 2px 8px; border-radius: 999px; background-color: ${theme.placeholderBg}; border: 1px solid ${theme.placeholderBorder}; font-size: 11.5px; line-height: 1.5; color: ${theme.mutedInk};">${previewCaption}</figcaption></figure>`;
      return { preview: previewBox, clipboard: placeholder.clipboard };
    }

    const langLabel = (rawLanguage ?? "").trim();
    const codeTitle = extractCodeBlockTitle(
      (node.attrs?.meta as string | null) ?? null,
    );
    const showLang = Boolean(
      langLabel &&
      langLabel.toLowerCase() !== "plaintext" &&
      !(codeTitle && langLabel.toLowerCase() === "text"),
    );
    const buildBlock = (forClipboard: boolean) => {
      const escapeText = forClipboard ? escapeClipboardText : escapeHtml;
      let headerHtml = "";
      if (codeTitle) {
        const langBadge = showLang
          ? `<span style="margin-left: 8px; font-family: ${WECHAT_FONT_MONO}; font-size: 11px; color: ${theme.codeMuted};">${escapeText(langLabel)}</span>`
          : "";
        headerHtml = `<section style="padding: 6px 14px; background-color: ${theme.codeHeaderBg}; border-bottom: 1px solid ${theme.codeBorder}; border-radius: 7px 7px 0 0; text-align: left;"><p style="margin: 0; font-family: ${WECHAT_FONT_MONO}; font-size: 12px; line-height: 1.45; color: ${theme.codeFg}; text-align: left;"><span style="font-weight: 600;">${escapeText(codeTitle)}</span>${langBadge}</p></section>`;
      } else if (showLang) {
        headerHtml = `<section style="padding: 6px 14px; background-color: ${theme.codeHeaderBg}; border-bottom: 1px solid ${theme.codeBorder}; border-radius: 7px 7px 0 0; text-align: right;"><p style="margin: 0; font-family: ${WECHAT_FONT_MONO}; font-size: 11.5px; line-height: 1.4; color: ${theme.codeMuted}; text-align: right;">${escapeText(langLabel)}</p></section>`;
      }
      const codeLinesHtml = renderCodeLinesHtml(
        rawCode,
        rawLanguage,
        theme,
        forClipboard,
      );
      return `<section data-ignore-width="" style="margin: 16px 0; border: 1px solid ${theme.codeBorder}; border-radius: 8px; background-color: ${theme.codeBg}; overflow: hidden;">${headerHtml}<pre data-ignore-width="" style="margin: 0; padding: 13px 15px; overflow-x: auto; -webkit-overflow-scrolling: touch; background-color: ${theme.codeBg}; color: ${theme.codeFg}; font-family: ${WECHAT_FONT_MONO}; font-size: ${codePx}px; line-height: 1.65;"><code style="display: -webkit-box; padding: 0; margin: 0; overflow-x: auto; font-family: ${WECHAT_FONT_MONO}; font-size: ${codePx}px; line-height: 1.65; color: ${theme.codeFg}; background: none; white-space: nowrap; word-break: normal; word-wrap: normal;"><span style="display: block;">${codeLinesHtml}</span></code></pre></section>`;
    };

    return {
      preview: buildBlock(false),
      clipboard: buildBlock(true),
    };
  };

  const renderTable = (node: JSONContent): DualHtml => {
    const rows = node.content ?? [];
    if (rows.length === 0) return { preview: "", clipboard: "" };

    const headerRows: JSONContent[] = [];
    const bodyRows: JSONContent[] = [];
    rows.forEach((row, idx) => {
      const cells = row.content ?? [];
      const isHeader =
        idx === 0 && cells.some((cell) => cell.type === "tableHeader");
      if (isHeader) {
        headerRows.push(row);
      } else {
        bodyRows.push(row);
      }
    });

    const renderRowCells = (
      row: JSONContent,
      isHeader: boolean,
      rowIdx: number,
    ): DualHtml => {
      const cells = row.content ?? [];
      const previewCells: string[] = [];
      const clipboardCells: string[] = [];

      for (const cell of cells) {
        const alignRaw = cell.attrs?.align;
        const align =
          alignRaw === "center" || alignRaw === "right" ? alignRaw : "left";
        const inlines = renderInlines(cell.content);
        const tag = isHeader ? "th" : "td";
        const bg = isHeader
          ? theme.tableHeaderBg
          : rowIdx % 2 === 1
            ? theme.tableStripeBg
            : "transparent";
        const weight = isHeader ? "font-weight: 600;" : "font-weight: 400;";
        const cellStyle = `padding: 8px 12px; border: 1px solid ${theme.tableBorder}; text-align: ${align}; vertical-align: top; ${weight} font-size: ${tablePx}px; line-height: 1.6; color: ${isHeader ? theme.headingInk : theme.ink}; background-color: ${bg}; box-sizing: border-box;`;
        previewCells.push(
          `<${tag} style="${cellStyle}">${inlines.preview || "&nbsp;"}</${tag}>`,
        );
        clipboardCells.push(
          `<${tag} style="${cellStyle}">${inlines.clipboard || "&nbsp;"}</${tag}>`,
        );
      }

      return {
        preview: `<tr>${previewCells.join("")}</tr>`,
        clipboard: `<tr>${clipboardCells.join("")}</tr>`,
      };
    };

    const headRendered = headerRows.map((row, idx) =>
      renderRowCells(row, true, idx),
    );
    const bodyRendered = bodyRows.map((row, idx) =>
      renderRowCells(row, false, idx),
    );

    const wrapTable = (key: "preview" | "clipboard") => {
      const thead =
        headRendered.length > 0
          ? `<thead>${headRendered.map((r) => r[key]).join("")}</thead>`
          : "";
      const tbody =
        bodyRendered.length > 0
          ? `<tbody>${bodyRendered.map((r) => r[key]).join("")}</tbody>`
          : "";
      return `<section data-ignore-width="" style="margin: 18px 0; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch;"><table data-ignore-width="" style="min-width: 100%; border-collapse: collapse; border-spacing: 0; font-size: ${tablePx}px; line-height: 1.6;">${thead}${tbody}</table></section>`;
    };

    return {
      preview: wrapTable("preview"),
      clipboard: wrapTable("clipboard"),
    };
  };

  const renderBlock = (
    node: JSONContent,
    context: "root" | "quote" | "callout" | "list",
    isLast: boolean,
    listDepth = 0,
  ): DualHtml => {
    switch (node.type) {
      case "heading":
        return renderHeading(node);

      case "paragraph": {
        const children = node.content ?? [];
        if (
          children.length === 1 &&
          children[0].type === "image" &&
          context === "root"
        ) {
          return renderImageNode(children[0]);
        }
        const inlines = renderInlines(children);
        if (!inlines.preview && !inlines.clipboard) {
          return { preview: "", clipboard: "" };
        }
        const bottomMargin =
          (context === "quote" || context === "callout") && isLast
            ? "0"
            : "15px";
        const textColor = context === "quote" ? theme.quoteInk : theme.ink;
        const fontSize = context === "quote" ? `${quotePx}px` : `${bodyPx}px`;
        const pStyle = `margin: 0 0 ${bottomMargin}; font-size: ${fontSize}; line-height: 1.8; letter-spacing: 0.02em; color: ${textColor}; word-break: break-word;`;
        return {
          preview: `<p style="${pStyle}">${inlines.preview}</p>`,
          clipboard: `<p style="${pStyle}">${inlines.clipboard}</p>`,
        };
      }

      case "bulletList":
        return renderList(
          node,
          false,
          listDepth,
          context === "quote" || context === "callout",
          isLast,
        );

      case "orderedList":
        return renderList(
          node,
          true,
          listDepth,
          context === "quote" || context === "callout",
          isLast,
        );

      case "taskList":
        return renderTaskList(node.content, context === "list");

      case "blockquote": {
        const inner = renderBlocks(node.content, "quote", listDepth);
        const quoteStyle = `margin: 18px 0; padding: 12px 16px; background-color: ${theme.quoteBg}; border-left: 3px solid ${theme.quoteBorder}; border-radius: 0 6px 6px 0; color: ${theme.quoteInk};`;
        return {
          preview: `<section style="${quoteStyle}">${inner.preview}</section>`,
          clipboard: `<section style="${quoteStyle}">${inner.clipboard}</section>`,
        };
      }

      case "callout": {
        const rawVariant = String(node.attrs?.variant ?? "note").toLowerCase();
        const variant: CalloutVariant = isCalloutVariant(rawVariant)
          ? rawVariant
          : "note";
        const cStyle = theme.callouts[variant];
        const rawTitle = options.labels.calloutTitles[variant];
        const inner = renderBlocks(node.content, "callout", listDepth);
        const boxStyle = `margin: 18px 0; padding: 13px 16px; background-color: ${cStyle.bg}; border-left: 3.5px solid ${cStyle.border}; border-radius: 0 8px 8px 0;`;
        const titleStyle = `margin: 0 0 8px; font-size: 13.5px; font-weight: 700; line-height: 1.4; color: ${cStyle.titleColor};`;
        return {
          preview: `<section style="${boxStyle}"><p style="${titleStyle}">${escapeHtml(rawTitle)}</p>${inner.preview}</section>`,
          clipboard: `<section style="${boxStyle}"><p style="${titleStyle}">${escapeClipboardText(rawTitle)}</p>${inner.clipboard}</section>`,
        };
      }

      case "codeBlock":
        return renderCodeBlock(node);

      case "table":
        return renderTable(node);

      case "horizontalRule": {
        const hrHtml = `<hr style="margin: 26px auto; border: 0; border-top: 1px solid ${theme.dividerColor}; width: 100%;" />`;
        return { preview: hrHtml, clipboard: hrHtml };
      }

      case "mathBlock": {
        const rawLatex = String(node.attrs?.latex ?? "").trim();
        const boxStyle = `margin: 16px 0; padding: 12px 16px; border-radius: 6px; background-color: ${theme.quoteBg}; text-align: center; overflow-x: auto;`;
        const pStyle = `margin: 0; font-family: 'Cambria Math', 'Times New Roman', Georgia, serif; font-style: italic; font-size: ${bodyPx}px; line-height: 1.65; color: ${theme.headingInk}; text-align: center;`;
        return {
          preview: `<section style="${boxStyle}"><p style="${pStyle}">${escapeHtml(rawLatex)}</p></section>`,
          clipboard: `<section style="${boxStyle}"><p style="${pStyle}">${escapeClipboardText(rawLatex)}</p></section>`,
        };
      }

      case "rawBlock": {
        const raw = String(node.attrs?.markdown ?? "");
        if (/^\s*<!--[\s\S]*?-->\s*$/.test(raw)) {
          return { preview: "", clipboard: "" };
        }
        const wrapRaw = (linesHtml: string) =>
          `<section data-ignore-width="" style="margin: 14px 0; padding: 10px 14px; border-radius: 6px; background-color: ${theme.codeBg}; overflow-x: auto;"><p style="margin: 0; font-family: ${WECHAT_FONT_MONO}; font-size: 12.5px; line-height: 1.6; color: ${theme.codeMuted}; white-space: nowrap;">${linesHtml}</p></section>`;
        return {
          preview: wrapRaw(renderCodeLinesHtml(raw, null, theme, false)),
          clipboard: wrapRaw(renderCodeLinesHtml(raw, null, theme, true)),
        };
      }

      case "image":
        return renderImageNode(node);

      default:
        return { preview: "", clipboard: "" };
    }
  };

  const bodyRendered = renderBlocks(rawBlocks, "root", 0);

  let footnotesPreviewHtml = "";
  let footnotesClipboardHtml = "";
  if (options.footnotesEnabled && footnotes.length > 0) {
    const buildFootnotesSection = (forClipboard: boolean) => {
      const encode = forClipboard ? escapeClipboardText : escapeHtml;
      const heading = encode(options.labels.referencesHeading);
      const itemsHtml = footnotes
        .map(
          (fn) =>
            `<p style="margin: 0 0 6px; font-size: 12.5px; line-height: 1.6; color: ${theme.mutedInk}; word-break: break-all;"><span style="color: ${theme.accent}; font-weight: 600;">[${fn.index}]</span> ${encode(fn.label)}: <span>${encode(fn.url)}</span></p>`,
        )
        .join("");
      return `<section style="margin-top: 30px; padding-top: 16px; border-top: 1px solid ${theme.dividerColor};"><h4 style="margin: 0 0 10px; font-size: 13.5px; font-weight: 600; line-height: 1.4; color: ${theme.headingInk}; text-align: left;">${heading}</h4>${itemsHtml}</section>`;
    };
    footnotesPreviewHtml = buildFootnotesSection(false);
    footnotesClipboardHtml = buildFootnotesSection(true);
  }

  const rootStyle = `font-family: ${theme.fontFamily}; font-size: ${bodyPx}px; line-height: 1.8; letter-spacing: 0.02em; color: ${theme.ink}; text-align: left; word-break: break-word;`;
  const trailingCursorGuard =
    bodyRendered.clipboard || footnotesClipboardHtml
      ? `<p style="margin: 0; font-size: ${bodyPx}px; line-height: 1.8;">&nbsp;</p>`
      : "";

  const previewHtml = `<section style="${rootStyle}">${bodyRendered.preview}${footnotesPreviewHtml}</section>`;
  const clipboardHtml = `<section style="${rootStyle}">${bodyRendered.clipboard}${footnotesClipboardHtml}${trailingCursorGuard}</section>`;

  const plainTextBlocks = rawBlocks
    .map((block) => collectPlainText(block).trim())
    .filter(Boolean);
  if (options.footnotesEnabled && footnotes.length > 0) {
    plainTextBlocks.push(
      [
        options.labels.referencesHeading,
        ...footnotes.map((fn) => `[${fn.index}] ${fn.label}: ${fn.url}`),
      ].join("\n"),
    );
  }
  const plainText = defuseWeChatMarkdownTriggers(plainTextBlocks.join("\n\n"));

  return {
    previewHtml,
    clipboardHtml,
    plainText,
    extractedTitle,
    footnotes,
    localAssets,
    mermaidBlocks,
  };
}
