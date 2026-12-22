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
import { isMermaidLanguage } from "@/components/md-editor/mermaid-renderer";
import { parseMarkdownDocument } from "@/lib/markdown";
import {
  WECHAT_FONT_MONO,
  WECHAT_FONT_SANS,
  WECHAT_THEMES,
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

interface HastNode {
  type?: string;
  value?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function formatWeChatCodeSegment(text: string): string {
  // Expand tabs and encode spaces as &nbsp; so WeChat's secondary Save sanitizer cannot collapse indentation.
  return escapeHtml(text.replace(/\t/g, "  ")).replace(/ /g, "&nbsp;");
}

function renderCodeLinesHtml(
  rawCode: string,
  rawLanguage: string | null | undefined,
  theme: WeChatThemeTokens,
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
      const formatted = formatWeChatCodeSegment(part);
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

export function compileMarkdownToWeChat(
  options: WeChatCompileOptions,
): WeChatCompileResult {
  const theme = WECHAT_THEMES[options.theme];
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

  const renderNonLinkInlineNode = (node: JSONContent): DualHtml => {
    switch (node.type) {
      case "text": {
        let html = escapeHtml(node.text ?? "");
        const marks = node.marks ?? [];
        const hasCode = marks.some((m) => m.type === "code");
        if (hasCode) {
          html = `<code style="font-family: ${WECHAT_FONT_MONO}; font-size: 13.5px; padding: 2px 5px; margin: 0 2px; border-radius: 4px; background-color: ${theme.inlineCodeBg}; color: ${theme.inlineCodeFg}; border: 1px solid ${theme.inlineCodeBorder}; word-break: break-word;">${html}</code>`;
        }
        for (const mark of marks) {
          if (mark.type === "bold") {
            html = `<strong style="font-weight: 600; color: ${theme.headingInk};">${html}</strong>`;
          } else if (mark.type === "italic") {
            html = `<em style="font-style: italic;">${html}</em>`;
          } else if (mark.type === "strike") {
            html = `<del style="text-decoration: line-through; color: ${theme.mutedInk};">${html}</del>`;
          }
        }
        return { preview: html, clipboard: html };
      }

      case "hardBreak":
        return { preview: "<br />", clipboard: "<br />" };

      case "mathInline": {
        const latex = escapeHtml(String(node.attrs?.latex ?? "").trim());
        const html = `<span style="font-family: 'Cambria Math', 'Times New Roman', Georgia, serif; font-style: italic; padding: 0 2px; color: ${theme.headingInk};">${latex}</span>`;
        return { preview: html, clipboard: html };
      }

      case "rawInline": {
        const raw = String(node.attrs?.markdown ?? "");
        if (/^\s*<!--[\s\S]*?-->\s*$/.test(raw)) {
          return { preview: "", clipboard: "" };
        }
        if (/^\s*<br\s*\/?>\s*$/i.test(raw)) {
          return { preview: "<br />", clipboard: "<br />" };
        }
        const escaped = escapeHtml(raw);
        return { preview: escaped, clipboard: escaped };
      }

      case "image":
        return renderImageNode(node);

      default:
        return { preview: "", clipboard: "" };
    }
  };

  const renderImageNode = (node: JSONContent): DualHtml => {
    const rawSrc = String(node.attrs?.src ?? "").trim();
    const alt = String(node.attrs?.alt ?? "").trim();
    if (!rawSrc) return { preview: "", clipboard: "" };

    const resolved = resolveImage(rawSrc);
    if (!resolved.isLocal && isPublicHttpUrl(rawSrc)) {
      const escapedSrc = escapeHtml(rawSrc);
      const escapedAlt = escapeHtml(alt);
      const captionHtml = alt
        ? `<figcaption style="margin-top: 8px; text-align: center; font-size: 12.5px; line-height: 1.5; color: ${theme.mutedInk};">${escapedAlt}</figcaption>`
        : "";
      const figHtml = `<figure style="margin: 18px 0; text-align: center;"><img src="${escapedSrc}" alt="${escapedAlt}" style="display: block; max-width: 100%; height: auto; margin: 0 auto; border-radius: 6px;" />${captionHtml}</figure>`;
      return { preview: figHtml, clipboard: figHtml };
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

    const placeholderText = escapeHtml(
      options.labels.formatLocalImagePlaceholder(index, resolved.fileName),
    );
    const clipboardBox = `<section style="margin: 16px 0; padding: 12px 14px; border: 1px dashed ${theme.placeholderBorder}; border-radius: 6px; background-color: ${theme.placeholderBg}; text-align: center; font-size: 13px; line-height: 1.6; color: ${theme.mutedInk};">${placeholderText}</section>`;

    if (!safePreviewSrc) {
      return { preview: clipboardBox, clipboard: clipboardBox };
    }

    const previewCaption = escapeHtml(
      options.labels.formatLocalImagePreviewCaption(index, resolved.fileName),
    );
    const previewBox = `<figure style="margin: 18px 0; text-align: center;"><img src="${escapeHtml(safePreviewSrc)}" alt="${escapeHtml(alt)}" style="display: block; max-width: 100%; height: auto; margin: 0 auto; border-radius: 6px;" /><figcaption style="margin-top: 8px; display: inline-block; padding: 2px 8px; border-radius: 999px; background-color: ${theme.placeholderBg}; border: 1px solid ${theme.placeholderBorder}; font-size: 11.5px; line-height: 1.5; color: ${theme.mutedInk};">${previewCaption}</figcaption></figure>`;
    return { preview: previewBox, clipboard: clipboardBox };
  };

  const renderInlines = (
    nodes: readonly JSONContent[] | undefined,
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
        const rendered = renderNonLinkInlineNode(nodes[i]);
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
        const rendered = renderNonLinkInlineNode(item);
        innerPreview.push(rendered.preview);
        innerClipboard.push(rendered.clipboard);
        plainParts.push(collectPlainText(item));
      }
      const innerPreviewHtml = innerPreview.join("");
      const innerClipboardHtml = innerClipboard.join("");
      const linkLabel = plainParts.join("").trim();

      if (isWeChatMpUrl(href)) {
        const escapedHref = escapeHtml(href);
        const linkStyle = `color: ${theme.accent}; text-decoration: none; border-bottom: 1px solid ${theme.accentSoftBorder};`;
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
          const spanStyle = `color: ${theme.accent}; border-bottom: 1px solid ${theme.accentSoftBorder};`;
          const supHtml = `<sup style="font-size: 11px; line-height: 0; color: ${theme.accent}; margin-left: 2px; font-weight: 600;">[${fnIdx}]</sup>`;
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
  ): DualHtml => {
    if (!blocks || blocks.length === 0) {
      return { preview: "", clipboard: "" };
    }
    const previewParts: string[] = [];
    const clipboardParts: string[] = [];

    blocks.forEach((block, idx) => {
      const isLast = idx === blocks.length - 1;
      const rendered = renderBlock(block, context, isLast);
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
    const inlines = renderInlines(node.content);

    const wrap = (tag: string, style: string): DualHtml => ({
      preview: `<${tag} style="${style}">${inlines.preview}</${tag}>`,
      clipboard: `<${tag} style="${style}">${inlines.clipboard}</${tag}>`,
    });

    if (level === 1) {
      return wrap(
        "h1",
        `margin: 6px 0 22px; padding-bottom: 12px; border-bottom: 1px solid ${theme.dividerColor}; font-size: 21px; font-weight: 700; line-height: 1.4; letter-spacing: 0.01em; color: ${theme.headingInk};`,
      );
    }
    if (level === 2) {
      const h2Style =
        theme.h2Style === "celadon-band"
          ? `margin: 28px 0 14px; padding: 6px 12px; border-left: 3.5px solid ${theme.accent}; background-color: ${theme.h2BandBg}; border-radius: 0 6px 6px 0; font-size: 17.5px; font-weight: 700; line-height: 1.45; letter-spacing: 0.01em; color: ${theme.headingInk};`
          : `margin: 28px 0 14px; padding-left: 11px; border-left: 3.5px solid ${theme.accent}; font-size: 18px; font-weight: 700; line-height: 1.45; letter-spacing: 0.01em; color: ${theme.headingInk};`;
      return wrap("h2", h2Style);
    }
    if (level === 3) {
      return wrap(
        "h3",
        `margin: 22px 0 10px; font-size: 16px; font-weight: 600; line-height: 1.5; color: ${theme.headingInk};`,
      );
    }
    return wrap(
      `h${level}`,
      `margin: 18px 0 8px; font-size: 15px; font-weight: 600; line-height: 1.55; color: ${theme.headingInk};`,
    );
  };

  const renderListItems = (
    items: readonly JSONContent[] | undefined,
  ): DualHtml => {
    if (!items || items.length === 0) return { preview: "", clipboard: "" };
    const previewParts: string[] = [];
    const clipboardParts: string[] = [];

    for (const item of items) {
      const children = item.content ?? [];
      const itemPreview: string[] = [];
      const itemClipboard: string[] = [];

      children.forEach((child, childIdx) => {
        if (child.type === "paragraph") {
          const inlines = renderInlines(child.content);
          if (childIdx === 0) {
            itemPreview.push(`<span>${inlines.preview}</span>`);
            itemClipboard.push(`<span>${inlines.clipboard}</span>`);
          } else {
            const pStyle = `margin: 6px 0 0; line-height: 1.75;`;
            itemPreview.push(
              `<section style="${pStyle}">${inlines.preview}</section>`,
            );
            itemClipboard.push(
              `<section style="${pStyle}">${inlines.clipboard}</section>`,
            );
          }
        } else {
          const sub = renderBlock(
            child,
            "list",
            childIdx === children.length - 1,
          );
          itemPreview.push(sub.preview);
          itemClipboard.push(sub.clipboard);
        }
      });

      const liStyle = `margin: 6px 0; font-size: 15px; line-height: 1.75; color: ${theme.ink};`;
      previewParts.push(`<li style="${liStyle}">${itemPreview.join("")}</li>`);
      clipboardParts.push(
        `<li style="${liStyle}">${itemClipboard.join("")}</li>`,
      );
    }

    return {
      preview: previewParts.join(""),
      clipboard: clipboardParts.join(""),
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
            rowPreview.push(
              `${badgeHtml}<span style="${textStyle}">${inlines.preview}</span>`,
            );
            rowClipboard.push(
              `${badgeHtml}<span style="${textStyle}">${inlines.clipboard}</span>`,
            );
          } else {
            const subStyle = `margin: 4px 0 0 23px; ${textStyle}`;
            rowPreview.push(
              `<section style="${subStyle}">${inlines.preview}</section>`,
            );
            rowClipboard.push(
              `<section style="${subStyle}">${inlines.clipboard}</section>`,
            );
          }
        } else if (child.type === "taskList") {
          const nestedRendered = renderTaskList(child.content, true);
          rowPreview.push(nestedRendered.preview);
          rowClipboard.push(nestedRendered.clipboard);
        } else {
          const sub = renderBlock(child, "list", idx === children.length - 1);
          rowPreview.push(
            `<section style="margin-left: 23px;">${sub.preview}</section>`,
          );
          rowClipboard.push(
            `<section style="margin-left: 23px;">${sub.clipboard}</section>`,
          );
        }
      });

      const rowStyle = `margin: 6px 0; font-size: 15px; line-height: 1.75;`;
      previewRows.push(
        `<section style="${rowStyle}">${rowPreview.join("")}</section>`,
      );
      clipboardRows.push(
        `<section style="${rowStyle}">${rowClipboard.join("")}</section>`,
      );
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

      const placeholderText = escapeHtml(
        options.labels.formatMermaidPlaceholder(index),
      );
      const clipboardBox = `<section style="margin: 16px 0; padding: 12px 14px; border: 1px dashed ${theme.placeholderBorder}; border-radius: 6px; background-color: ${theme.placeholderBg}; text-align: center; font-size: 13px; line-height: 1.6; color: ${theme.mutedInk};">${placeholderText}</section>`;

      const previewCaption = escapeHtml(
        options.labels.formatMermaidPreviewCaption(index),
      );
      const fallbackCode = renderCodeLinesHtml(rawCode, null, theme);
      const previewBox = `<figure data-wechat-mermaid-index="${index}" style="margin: 18px 0; padding: 14px 12px; border-radius: 8px; border: 1px solid ${theme.codeBorder}; background-color: ${theme.codeBg}; text-align: center;"><div data-wechat-mermaid-slot="${index}" style="overflow-x: auto; text-align: left; font-family: ${WECHAT_FONT_MONO}; font-size: 12.5px; line-height: 1.6; color: ${theme.codeFg}; white-space: nowrap;">${fallbackCode}</div><figcaption style="margin-top: 10px; display: inline-block; padding: 2px 8px; border-radius: 999px; background-color: ${theme.placeholderBg}; border: 1px solid ${theme.placeholderBorder}; font-size: 11.5px; line-height: 1.5; color: ${theme.mutedInk};">${previewCaption}</figcaption></figure>`;
      return { preview: previewBox, clipboard: clipboardBox };
    }

    const langLabel = (rawLanguage ?? "").trim();
    const headerHtml =
      langLabel && langLabel.toLowerCase() !== "plaintext"
        ? `<section style="padding: 6px 14px; background-color: ${theme.codeHeaderBg}; border-bottom: 1px solid ${theme.codeBorder}; border-radius: 7px 7px 0 0; font-family: ${WECHAT_FONT_MONO}; font-size: 11.5px; line-height: 1.4; color: ${theme.codeMuted}; text-align: right;">${escapeHtml(langLabel)}</section>`
        : "";
    const codeLinesHtml = renderCodeLinesHtml(rawCode, rawLanguage, theme);
    const blockHtml = `<section style="margin: 16px 0; border: 1px solid ${theme.codeBorder}; border-radius: 8px; background-color: ${theme.codeBg}; overflow: hidden;">${headerHtml}<pre style="margin: 0; padding: 13px 15px; overflow-x: auto; -webkit-overflow-scrolling: touch; background-color: ${theme.codeBg}; color: ${theme.codeFg}; font-family: ${WECHAT_FONT_MONO}; font-size: 13px; line-height: 1.65;"><code style="display: inline-block; min-width: 100%; font-family: ${WECHAT_FONT_MONO}; font-size: 13px; line-height: 1.65; color: ${theme.codeFg}; white-space: nowrap; word-break: normal; word-wrap: normal;">${codeLinesHtml}</code></pre></section>`;
    return { preview: blockHtml, clipboard: blockHtml };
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
        const cellStyle = `padding: 8px 12px; border: 1px solid ${theme.tableBorder}; text-align: ${align}; ${weight} font-size: 13.5px; line-height: 1.6; color: ${isHeader ? theme.headingInk : theme.ink}; background-color: ${bg};`;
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
      return `<section style="margin: 18px 0; overflow-x: auto; -webkit-overflow-scrolling: touch;"><table style="width: 100%; border-collapse: collapse; border-spacing: 0; font-size: 13.5px; line-height: 1.6;">${thead}${tbody}</table></section>`;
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
        const fontSize = context === "quote" ? "14.5px" : "15px";
        const pStyle = `margin: 0 0 ${bottomMargin}; font-size: ${fontSize}; line-height: 1.8; letter-spacing: 0.02em; color: ${textColor}; word-break: break-word;`;
        return {
          preview: `<p style="${pStyle}">${inlines.preview}</p>`,
          clipboard: `<p style="${pStyle}">${inlines.clipboard}</p>`,
        };
      }

      case "bulletList": {
        const items = renderListItems(node.content);
        const ulStyle =
          context === "list"
            ? `margin: 6px 0; padding-left: 1.35em; list-style-type: circle;`
            : `margin: 14px 0; padding-left: 1.45em; list-style-type: disc;`;
        return {
          preview: `<ul style="${ulStyle}">${items.preview}</ul>`,
          clipboard: `<ul style="${ulStyle}">${items.clipboard}</ul>`,
        };
      }

      case "orderedList": {
        const start = Number(node.attrs?.start ?? 1);
        const startAttr = start !== 1 ? ` start="${start}"` : "";
        const items = renderListItems(node.content);
        const olStyle =
          context === "list"
            ? `margin: 6px 0; padding-left: 1.45em; list-style-type: decimal;`
            : `margin: 14px 0; padding-left: 1.55em; list-style-type: decimal;`;
        return {
          preview: `<ol${startAttr} style="${olStyle}">${items.preview}</ol>`,
          clipboard: `<ol${startAttr} style="${olStyle}">${items.clipboard}</ol>`,
        };
      }

      case "taskList":
        return renderTaskList(node.content, context === "list");

      case "blockquote": {
        const inner = renderBlocks(node.content, "quote");
        const quoteStyle = `margin: 18px 0; padding: 12px 16px; background-color: ${theme.quoteBg}; border-left: 3px solid ${theme.quoteBorder}; border-radius: 0 6px 6px 0; color: ${theme.quoteInk};`;
        return {
          preview: `<blockquote style="${quoteStyle}">${inner.preview}</blockquote>`,
          clipboard: `<blockquote style="${quoteStyle}">${inner.clipboard}</blockquote>`,
        };
      }

      case "callout": {
        const rawVariant = String(node.attrs?.variant ?? "note").toLowerCase();
        const variant: CalloutVariant = isCalloutVariant(rawVariant)
          ? rawVariant
          : "note";
        const cStyle = theme.callouts[variant];
        const title = escapeHtml(options.labels.calloutTitles[variant]);
        const inner = renderBlocks(node.content, "callout");
        const boxStyle = `margin: 18px 0; padding: 13px 16px; background-color: ${cStyle.bg}; border-left: 3.5px solid ${cStyle.border}; border-radius: 0 8px 8px 0;`;
        const headerHtml = `<p style="margin: 0 0 8px; font-size: 13.5px; font-weight: 700; line-height: 1.4; color: ${cStyle.titleColor};">${title}</p>`;
        return {
          preview: `<section style="${boxStyle}">${headerHtml}${inner.preview}</section>`,
          clipboard: `<section style="${boxStyle}">${headerHtml}${inner.clipboard}</section>`,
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
        const latex = escapeHtml(String(node.attrs?.latex ?? "").trim());
        const mathHtml = `<section style="margin: 16px 0; padding: 12px 16px; border-radius: 6px; background-color: ${theme.quoteBg}; text-align: center; overflow-x: auto; font-family: 'Cambria Math', 'Times New Roman', Georgia, serif; font-style: italic; font-size: 15px; line-height: 1.65; color: ${theme.headingInk};">${latex}</section>`;
        return { preview: mathHtml, clipboard: mathHtml };
      }

      case "rawBlock": {
        const raw = String(node.attrs?.markdown ?? "");
        if (/^\s*<!--[\s\S]*?-->\s*$/.test(raw)) {
          return { preview: "", clipboard: "" };
        }
        const linesHtml = renderCodeLinesHtml(raw, null, theme);
        const rawHtml = `<section style="margin: 14px 0; padding: 10px 14px; border-radius: 6px; background-color: ${theme.codeBg}; font-family: ${WECHAT_FONT_MONO}; font-size: 12.5px; line-height: 1.6; color: ${theme.codeMuted}; overflow-x: auto; white-space: nowrap;">${linesHtml}</section>`;
        return { preview: rawHtml, clipboard: rawHtml };
      }

      case "image":
        return renderImageNode(node);

      default:
        return { preview: "", clipboard: "" };
    }
  };

  const bodyRendered = renderBlocks(rawBlocks, "root");

  let footnotesHtml = "";
  if (options.footnotesEnabled && footnotes.length > 0) {
    const heading = escapeHtml(options.labels.referencesHeading);
    const itemsHtml = footnotes
      .map(
        (fn) =>
          `<p style="margin: 0 0 6px; font-size: 12.5px; line-height: 1.6; color: ${theme.mutedInk}; word-break: break-all;"><span style="color: ${theme.accent}; font-weight: 600;">[${fn.index}]</span> ${escapeHtml(fn.label)}: <span>${escapeHtml(fn.url)}</span></p>`,
      )
      .join("");
    footnotesHtml = `<section style="margin-top: 30px; padding-top: 16px; border-top: 1px solid ${theme.dividerColor};"><h4 style="margin: 0 0 10px; font-size: 13.5px; font-weight: 600; line-height: 1.4; color: ${theme.headingInk};">${heading}</h4>${itemsHtml}</section>`;
  }

  const rootStyle = `font-family: ${WECHAT_FONT_SANS}; font-size: 15px; line-height: 1.8; letter-spacing: 0.02em; color: ${theme.ink}; word-break: break-word;`;

  const previewHtml = `<section style="${rootStyle}">${bodyRendered.preview}${footnotesHtml}</section>`;
  const clipboardHtml = `<section style="${rootStyle}">${bodyRendered.clipboard}${footnotesHtml}</section>`;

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

  return {
    previewHtml,
    clipboardHtml,
    plainText: plainTextBlocks.join("\n\n"),
    extractedTitle,
    footnotes,
    localAssets,
    mermaidBlocks,
  };
}
