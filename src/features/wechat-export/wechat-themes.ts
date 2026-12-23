import type { CalloutVariant } from "@/components/md-editor/callout-variants";

export const WECHAT_THEME_IDS = [
  "focused",
  "pure",
  "digest",
  "gorgeous",
  "letterpress",
  "report",
] as const;

export type WeChatThemeId = (typeof WECHAT_THEME_IDS)[number];

export const WECHAT_ACCENT_IDS = [
  "vermilion",
  "ochre",
  "gold",
  "jade",
  "teal",
  "indigo",
  "violet",
  "charcoal",
] as const;

export type WeChatAccentId = (typeof WECHAT_ACCENT_IDS)[number];

export const WECHAT_FONT_SIZES = [14, 15, 16] as const;
export type WeChatFontSize = (typeof WECHAT_FONT_SIZES)[number];

export interface WeChatAccentPalette {
  id: WeChatAccentId;
  primary: string;
  darkInk: string;
  softBg: string;
  softBorder: string;
  softBorderStrong: string;
  markerHighlight: string;
}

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

export type WeChatH2Variant =
  | "focus-frame"
  | "left-pillar"
  | "tinted-band"
  | "marker-underline"
  | "editorial-rules"
  | "numbered-pill";

export type WeChatH3Variant =
  "accent-bar" | "plain" | "accent-text" | "underline";

export interface WeChatThemePreset {
  id: WeChatThemeId;
  defaultAccent: WeChatAccentId;
  h2Variant: WeChatH2Variant;
  h3Variant: WeChatH3Variant;
  boldUsesAccent: boolean;
  inlineCodeTinted: boolean;
  warmPaperSurface: boolean;
}

export interface WeChatThemeTokens {
  themeId: WeChatThemeId;
  accentId: WeChatAccentId;
  previewPaperBg: string;
  fontFamily: string;
  ink: string;
  headingInk: string;
  mutedInk: string;
  accent: string;
  accentSoftBg: string;
  accentSoftBorder: string;
  accentSoftBorderStrong: string;
  markerHighlight: string;
  h2Variant: WeChatH2Variant;
  h3Variant: WeChatH3Variant;
  boldColor: string;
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

export const WECHAT_FONT_SERIF =
  'Optima, Georgia, "Songti SC", "Noto Serif SC", "SimSun", "PingFang SC", serif';

export const WECHAT_FONT_MONO =
  'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

export const WECHAT_ACCENTS: Record<WeChatAccentId, WeChatAccentPalette> = {
  vermilion: {
    id: "vermilion",
    primary: "#b43c32",
    darkInk: "#8a2920",
    softBg: "#fbf2f1",
    softBorder: "#efd4d1",
    softBorderStrong: "#d99791",
    markerHighlight: "#f5d3cf",
  },
  ochre: {
    id: "ochre",
    primary: "#9c531b",
    darkInk: "#783d10",
    softBg: "#fbf5ef",
    softBorder: "#eddac9",
    softBorderStrong: "#cfa37e",
    markerHighlight: "#f3dcc6",
  },
  gold: {
    id: "gold",
    primary: "#85681a",
    darkInk: "#664e10",
    softBg: "#faf7ee",
    softBorder: "#e9dfc4",
    softBorderStrong: "#c4b078",
    markerHighlight: "#efe4c2",
  },
  jade: {
    id: "jade",
    primary: "#1b7f5a",
    darkInk: "#135e42",
    softBg: "#eef7f3",
    softBorder: "#cde6da",
    softBorderStrong: "#7ebea5",
    markerHighlight: "#c6eadb",
  },
  teal: {
    id: "teal",
    primary: "#16697a",
    darkInk: "#0f4e5c",
    softBg: "#eef6f8",
    softBorder: "#cbe1e6",
    softBorderStrong: "#7bb2be",
    markerHighlight: "#c5e3ea",
  },
  indigo: {
    id: "indigo",
    primary: "#2f5577",
    darkInk: "#213f5c",
    softBg: "#f0f4f8",
    softBorder: "#d0dce7",
    softBorderStrong: "#89a4bd",
    markerHighlight: "#cdddec",
  },
  violet: {
    id: "violet",
    primary: "#6b4c8c",
    darkInk: "#51376e",
    softBg: "#f5f2f9",
    softBorder: "#dfd6ea",
    softBorderStrong: "#a892c0",
    markerHighlight: "#dfd4ed",
  },
  charcoal: {
    id: "charcoal",
    primary: "#374151",
    darkInk: "#1f2937",
    softBg: "#f3f4f6",
    softBorder: "#d8dce2",
    softBorderStrong: "#9ca3af",
    markerHighlight: "#dde1e7",
  },
};

export const WECHAT_THEME_PRESETS: Record<WeChatThemeId, WeChatThemePreset> = {
  focused: {
    id: "focused",
    defaultAccent: "jade",
    h2Variant: "focus-frame",
    h3Variant: "accent-bar",
    boldUsesAccent: true,
    inlineCodeTinted: false,
    warmPaperSurface: false,
  },
  pure: {
    id: "pure",
    defaultAccent: "indigo",
    h2Variant: "left-pillar",
    h3Variant: "plain",
    boldUsesAccent: false,
    inlineCodeTinted: true,
    warmPaperSurface: true,
  },
  digest: {
    id: "digest",
    defaultAccent: "teal",
    h2Variant: "tinted-band",
    h3Variant: "accent-text",
    boldUsesAccent: false,
    inlineCodeTinted: true,
    warmPaperSurface: false,
  },
  gorgeous: {
    id: "gorgeous",
    defaultAccent: "jade",
    h2Variant: "marker-underline",
    h3Variant: "underline",
    boldUsesAccent: true,
    inlineCodeTinted: false,
    warmPaperSurface: false,
  },
  letterpress: {
    id: "letterpress",
    defaultAccent: "vermilion",
    h2Variant: "editorial-rules",
    h3Variant: "plain",
    boldUsesAccent: false,
    inlineCodeTinted: false,
    warmPaperSurface: true,
  },
  report: {
    id: "report",
    defaultAccent: "indigo",
    h2Variant: "numbered-pill",
    h3Variant: "accent-bar",
    boldUsesAccent: false,
    inlineCodeTinted: true,
    warmPaperSurface: false,
  },
};

const WARM_SYNTAX: WeChatSyntaxPalette = {
  comment: "#857d72",
  keyword: "#7c3a6d",
  number: "#9c531b",
  string: "#2d6a3e",
  title: "#245782",
  type: "#8a5a14",
  symbol: "#a6382e",
};

const STUDIO_SYNTAX: WeChatSyntaxPalette = {
  comment: "#6e7781",
  keyword: "#6f42c1",
  number: "#953800",
  string: "#116329",
  title: "#0550ae",
  type: "#7d4e00",
  symbol: "#cf222e",
};

export function isWeChatThemeId(value: unknown): value is WeChatThemeId {
  return (
    typeof value === "string" &&
    (WECHAT_THEME_IDS as readonly string[]).includes(value)
  );
}

export function isWeChatAccentId(value: unknown): value is WeChatAccentId {
  return (
    typeof value === "string" &&
    (WECHAT_ACCENT_IDS as readonly string[]).includes(value)
  );
}

export function isWeChatFontSize(value: unknown): value is WeChatFontSize {
  return value === 14 || value === 15 || value === 16;
}

export function normalizeLegacyThemeId(raw: unknown): WeChatThemeId {
  if (isWeChatThemeId(raw)) return raw;
  if (raw === "xuan") return "pure";
  if (raw === "porcelain") return "digest";
  return "focused";
}

export function resolveWeChatThemeTokens(
  themeId: WeChatThemeId,
  accentId?: WeChatAccentId,
): WeChatThemeTokens {
  const preset = WECHAT_THEME_PRESETS[themeId];
  const accent = WECHAT_ACCENTS[accentId ?? preset.defaultAccent];
  const warm = preset.warmPaperSurface;

  const ink = warm ? "#26231f" : "#1f2328";
  const headingInk = warm ? "#1a1714" : "#121518";
  const mutedInk = warm ? "#6e685f" : "#61686e";

  const callouts: Record<CalloutVariant, WeChatCalloutStyle> = {
    note: {
      border: accent.primary,
      bg: accent.softBg,
      titleColor: accent.darkInk,
    },
    tip: {
      border: "#1f7a5c",
      bg: "#eff7f4",
      titleColor: "#165c44",
    },
    important: {
      border: "#6b4c8c",
      bg: "#f5f2f9",
      titleColor: "#523870",
    },
    warning: {
      border: "#b36b00",
      bg: "#fbf6ed",
      titleColor: "#8c5300",
    },
    caution: {
      border: "#c43d33",
      bg: "#fbf1f0",
      titleColor: "#9c2b22",
    },
  };

  return {
    themeId,
    accentId: accent.id,
    previewPaperBg: warm ? "#fbf9f3" : "#ffffff",
    fontFamily:
      themeId === "letterpress" ? WECHAT_FONT_SERIF : WECHAT_FONT_SANS,
    ink,
    headingInk,
    mutedInk,
    accent: accent.primary,
    accentSoftBg: accent.softBg,
    accentSoftBorder: accent.softBorder,
    accentSoftBorderStrong: accent.softBorderStrong,
    markerHighlight: accent.markerHighlight,
    h2Variant: preset.h2Variant,
    h3Variant: preset.h3Variant,
    boldColor: preset.boldUsesAccent ? accent.primary : headingInk,
    quoteBg: warm
      ? "#f6f2e8"
      : themeId === "focused"
        ? accent.softBg
        : "#f5f7f8",
    quoteBorder:
      themeId === "focused" || themeId === "letterpress"
        ? accent.softBorderStrong
        : warm
          ? "#bfb6a4"
          : "#c5ced4",
    quoteInk: warm ? "#575047" : "#4b5358",
    codeBg: warm ? "#f4efe4" : "#f5f7f8",
    codeHeaderBg: warm ? "#ebe4d5" : "#eaeef1",
    codeBorder: warm ? "#e0d9c8" : "#dde3e7",
    codeFg: warm ? "#2b2722" : "#1f2328",
    codeMuted: warm ? "#736b60" : "#60686f",
    inlineCodeBg: preset.inlineCodeTinted
      ? accent.softBg
      : warm
        ? "#efeae0"
        : "#f0f2f4",
    inlineCodeFg: preset.inlineCodeTinted
      ? accent.darkInk
      : warm
        ? "#7d382d"
        : "#24292f",
    inlineCodeBorder: preset.inlineCodeTinted
      ? accent.softBorder
      : warm
        ? "#dfd8c8"
        : "#e1e5e8",
    tableBorder: warm ? "#ded7c7" : "#dce2e6",
    tableHeaderBg: warm ? "#efeae0" : "#f1f4f6",
    tableStripeBg: warm ? "#f9f6ee" : "#f9fafb",
    dividerColor: warm ? "#dfd8c8" : "#e3e7ea",
    placeholderBg: warm ? "#f5f0e5" : "#f4f6f8",
    placeholderBorder: warm ? "#cfc6b4" : "#c7cfd6",
    syntax: warm ? WARM_SYNTAX : STUDIO_SYNTAX,
    callouts,
  };
}
