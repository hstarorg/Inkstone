export type LineHeightPreset = "compact" | "comfortable" | "relaxed";
export type PageWidthPreset = "narrow" | "standard" | "wide" | "full";

export interface EditorPreferences {
  fontSize: number;
  lineHeight: LineHeightPreset;
  pageWidth: PageWidthPreset;
  smartTypography: boolean;
  autoCjkSpacing: boolean;
  showStats: boolean;
  enableSlashMenu: boolean;
  enableBubbleMenu: boolean;
  typewriterFocus: boolean;
  showCodeLineNumbers: boolean;
  collapsibleCodeBlocks: boolean;
  preserveUntouchedBlocks: boolean;
}

export const DEFAULT_PREFERENCES: EditorPreferences = {
  fontSize: 16,
  lineHeight: "comfortable",
  pageWidth: "standard",
  smartTypography: true,
  autoCjkSpacing: false,
  showStats: true,
  enableSlashMenu: true,
  enableBubbleMenu: false,
  typewriterFocus: false,
  showCodeLineNumbers: true,
  collapsibleCodeBlocks: true,
  preserveUntouchedBlocks: true,
};

const LINE_HEIGHT_VALUES: Record<LineHeightPreset, number> = {
  compact: 1.55,
  comfortable: 1.75,
  relaxed: 1.95,
};

const PAGE_WIDTH_VALUES: Record<PageWidthPreset, string> = {
  narrow: "60ch",
  standard: "70ch",
  wide: "84ch",
  full: "100%",
};

const STORAGE_KEY = "inkstone:preferences-v1";

function isLineHeight(value: unknown): value is LineHeightPreset {
  return value === "compact" || value === "comfortable" || value === "relaxed";
}

function isPageWidth(value: unknown): value is PageWidthPreset {
  return (
    value === "narrow" ||
    value === "standard" ||
    value === "wide" ||
    value === "full"
  );
}

export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 32;

export function clampFontSize(value: unknown): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return DEFAULT_PREFERENCES.fontSize;
  }
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(value)));
}

export function stepFontSize(current: number, delta: number): number {
  return clampFontSize(current + delta);
}

export function loadPreferences(
  storage: Pick<Storage, "getItem"> = window.localStorage,
): EditorPreferences {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<EditorPreferences>;
    return {
      fontSize: clampFontSize(parsed.fontSize),
      lineHeight: isLineHeight(parsed.lineHeight)
        ? parsed.lineHeight
        : DEFAULT_PREFERENCES.lineHeight,
      pageWidth: isPageWidth(parsed.pageWidth)
        ? parsed.pageWidth
        : DEFAULT_PREFERENCES.pageWidth,
      smartTypography:
        typeof parsed.smartTypography === "boolean"
          ? parsed.smartTypography
          : DEFAULT_PREFERENCES.smartTypography,
      autoCjkSpacing:
        typeof parsed.autoCjkSpacing === "boolean"
          ? parsed.autoCjkSpacing
          : DEFAULT_PREFERENCES.autoCjkSpacing,
      showStats:
        typeof parsed.showStats === "boolean"
          ? parsed.showStats
          : DEFAULT_PREFERENCES.showStats,
      enableSlashMenu:
        typeof parsed.enableSlashMenu === "boolean"
          ? parsed.enableSlashMenu
          : DEFAULT_PREFERENCES.enableSlashMenu,
      enableBubbleMenu:
        typeof parsed.enableBubbleMenu === "boolean"
          ? parsed.enableBubbleMenu
          : DEFAULT_PREFERENCES.enableBubbleMenu,
      typewriterFocus:
        typeof parsed.typewriterFocus === "boolean"
          ? parsed.typewriterFocus
          : DEFAULT_PREFERENCES.typewriterFocus,
      showCodeLineNumbers:
        typeof parsed.showCodeLineNumbers === "boolean"
          ? parsed.showCodeLineNumbers
          : DEFAULT_PREFERENCES.showCodeLineNumbers,
      collapsibleCodeBlocks:
        typeof parsed.collapsibleCodeBlocks === "boolean"
          ? parsed.collapsibleCodeBlocks
          : DEFAULT_PREFERENCES.collapsibleCodeBlocks,
      preserveUntouchedBlocks:
        typeof parsed.preserveUntouchedBlocks === "boolean"
          ? parsed.preserveUntouchedBlocks
          : DEFAULT_PREFERENCES.preserveUntouchedBlocks,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(
  prefs: EditorPreferences,
  storage: Pick<Storage, "setItem"> = window.localStorage,
): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private mode errors.
  }
}

export function applyTypographyPreferences(prefs: EditorPreferences): void {
  const root = document.documentElement;
  root.style.setProperty("--editor-font-size", `${prefs.fontSize}px`);
  root.style.setProperty(
    "--editor-line-height",
    String(LINE_HEIGHT_VALUES[prefs.lineHeight]),
  );
  root.style.setProperty(
    "--editor-max-width",
    PAGE_WIDTH_VALUES[prefs.pageWidth],
  );
  root.dataset.codeLineNumbers = prefs.showCodeLineNumbers ? "true" : "false";
  root.dataset.codeCollapsible = prefs.collapsibleCodeBlocks ? "true" : "false";
}
