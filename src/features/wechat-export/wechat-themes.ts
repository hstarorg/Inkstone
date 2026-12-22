import type { CalloutVariant } from "@/components/md-editor/callout-variants";

export type WeChatThemeId = "xuan" | "porcelain";

export interface WeChatSyntaxPalette {
  comment: string;
  keyword: string;
  number: string;
  string: string;
  title: string;
  type: string;
  symbol: string;
}

export interface WeChatCalloutStyle {
  border: string;
  bg: string;
  titleColor: string;
}

export interface WeChatThemeTokens {
  id: WeChatThemeId;
  previewPaperBg: string;
  ink: string;
  headingInk: string;
  mutedInk: string;
  accent: string;
  accentSoftBorder: string;
  h2Style: "pillar" | "celadon-band";
  h2BandBg: string;
  quoteBg: string;
  quoteBorder: string;
  quoteInk: string;
  codeBg: string;
  codeHeaderBg: string;
  codeBorder: string;
  codeFg: string;
  codeMuted: string;
  inlineCodeBg: string;
  inlineCodeFg: string;
  inlineCodeBorder: string;
  tableBorder: string;
  tableHeaderBg: string;
  tableStripeBg: string;
  dividerColor: string;
  placeholderBg: string;
  placeholderBorder: string;
  syntax: WeChatSyntaxPalette;
  callouts: Record<CalloutVariant, WeChatCalloutStyle>;
}

export const WECHAT_FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';

export const WECHAT_FONT_MONO =
  'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

export const WECHAT_THEMES: Record<WeChatThemeId, WeChatThemeTokens> = {
  xuan: {
    id: "xuan",
    previewPaperBg: "#fbf9f3",
    ink: "#26231f",
    headingInk: "#1d1a16",
    mutedInk: "#6e685f",
    accent: "#2f5577",
    accentSoftBorder: "rgba(47, 85, 119, 0.35)",
    h2Style: "pillar",
    h2BandBg: "transparent",
    quoteBg: "#f6f2e8",
    quoteBorder: "#bfb6a4",
    quoteInk: "#575047",
    codeBg: "#f4efe4",
    codeHeaderBg: "#ebe4d5",
    codeBorder: "#e0d9c8",
    codeFg: "#2b2722",
    codeMuted: "#736b60",
    inlineCodeBg: "#efeae0",
    inlineCodeFg: "#84392d",
    inlineCodeBorder: "#dfd8c8",
    tableBorder: "#ded7c7",
    tableHeaderBg: "#efeae0",
    tableStripeBg: "#f9f6ee",
    dividerColor: "#dfd8c8",
    placeholderBg: "#f5f0e5",
    placeholderBorder: "#cfc6b4",
    syntax: {
      comment: "#857d72",
      keyword: "#7c3a6d",
      number: "#9c531b",
      string: "#2d6a3e",
      title: "#245782",
      type: "#8a5a14",
      symbol: "#a6382e",
    },
    callouts: {
      note: {
        border: "#2f5577",
        bg: "#f2f5f8",
        titleColor: "#244664",
      },
      tip: {
        border: "#2d6a4f",
        bg: "#f1f6f3",
        titleColor: "#21543d",
      },
      important: {
        border: "#6b4c8c",
        bg: "#f5f2f8",
        titleColor: "#563a73",
      },
      warning: {
        border: "#b06d1e",
        bg: "#faf5ec",
        titleColor: "#8f5614",
      },
      caution: {
        border: "#b43c32",
        bg: "#faf1f0",
        titleColor: "#962d24",
      },
    },
  },
  porcelain: {
    id: "porcelain",
    previewPaperBg: "#ffffff",
    ink: "#1c2022",
    headingInk: "#121517",
    mutedInk: "#61686c",
    accent: "#1d5b4c",
    accentSoftBorder: "rgba(29, 91, 76, 0.32)",
    h2Style: "celadon-band",
    h2BandBg: "#f2f6f4",
    quoteBg: "#f4f7f5",
    quoteBorder: "#8caaa0",
    quoteInk: "#4d5659",
    codeBg: "#f4f6f5",
    codeHeaderBg: "#e9eeeb",
    codeBorder: "#dce3df",
    codeFg: "#1c2022",
    codeMuted: "#5f686c",
    inlineCodeBg: "#ebf0ed",
    inlineCodeFg: "#174f41",
    inlineCodeBorder: "#d7e0db",
    tableBorder: "#dce2de",
    tableHeaderBg: "#eef2f0",
    tableStripeBg: "#f8faf9",
    dividerColor: "#dfe5e1",
    placeholderBg: "#f3f6f4",
    placeholderBorder: "#c4d0ca",
    syntax: {
      comment: "#6e7781",
      keyword: "#6f42c1",
      number: "#953800",
      string: "#116329",
      title: "#0550ae",
      type: "#7d4e00",
      symbol: "#cf222e",
    },
    callouts: {
      note: {
        border: "#1d5b4c",
        bg: "#f1f6f4",
        titleColor: "#16493c",
      },
      tip: {
        border: "#1f7a5c",
        bg: "#eff7f4",
        titleColor: "#175e46",
      },
      important: {
        border: "#5e4696",
        bg: "#f4f2f9",
        titleColor: "#4a357a",
      },
      warning: {
        border: "#b36b00",
        bg: "#fbf6ed",
        titleColor: "#8c5300",
      },
      caution: {
        border: "#c43d33",
        bg: "#fbf1f0",
        titleColor: "#9e2b22",
      },
    },
  },
};
