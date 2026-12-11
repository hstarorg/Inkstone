import { describe, expect, it } from "vitest";
import {
  THEME_PRESETS,
  loadThemePreference,
  resolveTheme,
  selectTheme,
  setFollowSystem,
  type ThemePreference,
} from "./theme";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("Paper-and-ink theme system", () => {
  it("provides 4 curated presets (2 light, 2 dark)", () => {
    expect(THEME_PRESETS).toHaveLength(4);
    expect(THEME_PRESETS.filter((t) => t.appearance === "light")).toHaveLength(
      2,
    );
    expect(THEME_PRESETS.filter((t) => t.appearance === "dark")).toHaveLength(
      2,
    );
  });

  it("defaults to following system appearance with Xuan Paper / Inkstone", () => {
    const pref = loadThemePreference(createMemoryStorage());
    expect(pref.followSystem).toBe(true);
    expect(resolveTheme(pref, false).id).toBe("xuan");
    expect(resolveTheme(pref, true).id).toBe("slate");
  });

  it("migrates legacy light/dark preference cleanly", () => {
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

  it("remembers preferred light and dark themes when returning to followSystem", () => {
    let pref: ThemePreference = loadThemePreference(createMemoryStorage());
    pref = selectTheme(pref, "porcelain");
    expect(pref.followSystem).toBe(false);
    expect(pref.lightTheme).toBe("porcelain");

    pref = selectTheme(pref, "sumi");
    expect(pref.darkTheme).toBe("sumi");
    expect(resolveTheme(pref, false).id).toBe("sumi");

    pref = setFollowSystem(pref, true, false);
    expect(resolveTheme(pref, false).id).toBe("porcelain");
    expect(resolveTheme(pref, true).id).toBe("sumi");
  });
});
