import { describe, expect, it } from "vitest";
import {
  applyTypographyPreferences,
  DEFAULT_PREFERENCES,
  loadPreferences,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  savePreferences,
  stepFontSize,
} from "@/lib/preferences";
import {
  applyThemeToDocument,
  loadThemePreference,
  resolveTheme,
  saveThemePreference,
  selectTheme,
  setFollowSystem,
  THEME_PRESETS,
  type ThemePreference,
} from "@/lib/theme";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

function withMockDocumentRoot(
  run: (state: {
    dataset: Record<string, string>;
    classes: Set<string>;
    cssVars: Map<string, string>;
  }) => void,
) {
  const dataset: Record<string, string> = {};
  const classes = new Set<string>();
  const cssVars = new Map<string, string>();

  const prevDocument = globalThis.document;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      documentElement: {
        dataset,
        classList: {
          toggle: (cls: string, force?: boolean) => {
            const shouldAdd = force ?? !classes.has(cls);
            if (shouldAdd) classes.add(cls);
            else classes.delete(cls);
            return shouldAdd;
          },
        },
        style: {
          setProperty: (prop: string, val: string) => {
            cssVars.set(prop, val);
          },
        },
      },
    },
  });

  try {
    run({ dataset, classes, cssVars });
  } finally {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: prevDocument,
    });
  }
}

describe("Paper-and-ink theme workflow", () => {
  it("provides 4 curated presets (2 light, 2 dark) and defaults to system appearance", () => {
    expect(THEME_PRESETS).toHaveLength(4);
    expect(THEME_PRESETS.filter((t) => t.appearance === "light")).toHaveLength(
      2,
    );
    expect(THEME_PRESETS.filter((t) => t.appearance === "dark")).toHaveLength(
      2,
    );

    const pref = loadThemePreference(createMemoryStorage());
    expect(pref.followSystem).toBe(true);
    expect(resolveTheme(pref, false).id).toBe("xuan");
    expect(resolveTheme(pref, true).id).toBe("slate");
  });

  it("migrates legacy light/dark preference keys without data loss", () => {
    const darkPref = loadThemePreference(
      createMemoryStorage({ "inkstone:theme": "dark" }),
    );
    expect(darkPref.followSystem).toBe(false);
    expect(resolveTheme(darkPref, false).id).toBe("slate");

    const lightPref = loadThemePreference(
      createMemoryStorage({ "inkstone:theme": "light" }),
    );
    expect(lightPref.followSystem).toBe(false);
    expect(resolveTheme(lightPref, true).id).toBe("xuan");
  });

  it("persists manual light/dark selections, restores followSystem, and applies DOM theme attributes", () => {
    const storage = createMemoryStorage();
    let pref: ThemePreference = loadThemePreference(storage);

    pref = selectTheme(pref, "porcelain");
    saveThemePreference(pref, storage);
    expect(pref.followSystem).toBe(false);
    expect(pref.lightTheme).toBe("porcelain");

    pref = selectTheme(loadThemePreference(storage), "sumi");
    saveThemePreference(pref, storage);
    expect(pref.darkTheme).toBe("sumi");

    withMockDocumentRoot(({ dataset, classes }) => {
      applyThemeToDocument(resolveTheme(pref, false));
      expect(dataset.theme).toBe("sumi");
      expect(classes.has("dark")).toBe(true);

      pref = setFollowSystem(pref, true, false);
      saveThemePreference(pref, storage);
      applyThemeToDocument(resolveTheme(loadThemePreference(storage), false));
      expect(dataset.theme).toBe("porcelain");
      expect(classes.has("dark")).toBe(false);

      applyThemeToDocument(resolveTheme(loadThemePreference(storage), true));
      expect(dataset.theme).toBe("sumi");
      expect(classes.has("dark")).toBe(true);
    });
  });
});

describe("Editor preferences persistence & typography application", () => {
  it("loads defaults when storage is empty or corrupted and clamps out-of-range values", () => {
    const storage = createMemoryStorage();
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);

    storage.setItem("inkstone:preferences-v1", "{ malformed json");
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);

    storage.setItem(
      "inkstone:preferences-v1",
      JSON.stringify({
        fontSize: 99,
        lineHeight: "invalid",
        pageWidth: "unknown",
        autoCjkSpacing: true,
        showCodeLineNumbers: false,
      }),
    );

    const loaded = loadPreferences(storage);
    expect(loaded.fontSize).toBe(MAX_FONT_SIZE);
    expect(loaded.lineHeight).toBe("comfortable");
    expect(loaded.pageWidth).toBe("standard");
    expect(loaded.autoCjkSpacing).toBe(true);
    expect(loaded.showCodeLineNumbers).toBe(false);

    storage.setItem("inkstone:preferences-v1", JSON.stringify({ fontSize: 4 }));
    expect(loadPreferences(storage).fontSize).toBe(MIN_FONT_SIZE);

    expect(stepFontSize(16, 1)).toBe(17);
    expect(stepFontSize(16, -1)).toBe(15);
    expect(stepFontSize(MAX_FONT_SIZE, 1)).toBe(MAX_FONT_SIZE);
    expect(stepFontSize(MIN_FONT_SIZE, -1)).toBe(MIN_FONT_SIZE);
  });

  it("persists customized preferences and applies CSS typography variables to document root", () => {
    const storage = createMemoryStorage();
    const custom = {
      ...DEFAULT_PREFERENCES,
      fontSize: 18,
      lineHeight: "relaxed" as const,
      pageWidth: "wide" as const,
      smartTypography: false,
      autoCjkSpacing: true,
      typewriterFocus: true,
      showCodeLineNumbers: false,
      collapsibleCodeBlocks: false,
    };

    savePreferences(custom, storage);
    const reloaded = loadPreferences(storage);
    expect(reloaded).toEqual(custom);

    withMockDocumentRoot(({ dataset, cssVars }) => {
      applyTypographyPreferences(reloaded);
      expect(cssVars.get("--editor-font-size")).toBe("18px");
      expect(cssVars.get("--editor-line-height")).toBe("1.95");
      expect(cssVars.get("--editor-max-width")).toBe("84ch");
      expect(dataset.codeLineNumbers).toBe("false");
      expect(dataset.codeCollapsible).toBe("false");
    });
  });
});
