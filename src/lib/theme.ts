export type LightThemeId = "xuan" | "porcelain";
export type DarkThemeId = "slate" | "sumi";
export type ThemeId = LightThemeId | DarkThemeId;
export type ThemeAppearance = "light" | "dark";

export interface ThemePreset {
  id: ThemeId;
  name: string;
  subtitle: string;
  appearance: ThemeAppearance;
  swatches: {
    paper: string;
    sidebar: string;
    ink: string;
    accent: string;
  };
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: "xuan",
    name: "Xuan Paper",
    subtitle: "Warm rice paper & mineral indigo",
    appearance: "light",
    swatches: {
      paper: "#F7F4EC",
      sidebar: "#EFECE2",
      ink: "#26231F",
      accent: "#2F5577",
    },
  },
  {
    id: "porcelain",
    name: "Porcelain",
    subtitle: "Crisp daylight white & celadon",
    appearance: "light",
    swatches: {
      paper: "#FCFCFA",
      sidebar: "#F4F5F3",
      ink: "#181A1B",
      accent: "#1D5B4C",
    },
  },
  {
    id: "slate",
    name: "Inkstone",
    subtitle: "Carved dark slate & moonlit ink",
    appearance: "dark",
    swatches: {
      paper: "#181A1D",
      sidebar: "#131518",
      ink: "#E3E5E8",
      accent: "#6BA3BE",
    },
  },
  {
    id: "sumi",
    name: "Sumi Night",
    subtitle: "Warm pine-soot dark & aged brass",
    appearance: "dark",
    swatches: {
      paper: "#1B1917",
      sidebar: "#151311",
      ink: "#E8E2D7",
      accent: "#C99A5B",
    },
  },
] as const;

export interface ThemePreference {
  followSystem: boolean;
  activeTheme: ThemeId;
  lightTheme: LightThemeId;
  darkTheme: DarkThemeId;
}

const STORAGE_KEY = "inkstone:theme-v2";
const LEGACY_KEY = "inkstone:theme";

const DEFAULT_PREFERENCE: ThemePreference = {
  followSystem: true,
  activeTheme: "xuan",
  lightTheme: "xuan",
  darkTheme: "slate",
};

function isLightTheme(id: unknown): id is LightThemeId {
  return id === "xuan" || id === "porcelain";
}

function isDarkTheme(id: unknown): id is DarkThemeId {
  return id === "slate" || id === "sumi";
}

export function isThemeId(id: unknown): id is ThemeId {
  return isLightTheme(id) || isDarkTheme(id);
}

export function getThemePreset(id: ThemeId): ThemePreset {
  return THEME_PRESETS.find((t) => t.id === id) ?? THEME_PRESETS[0];
}

export function loadThemePreference(
  storage: Pick<Storage, "getItem"> = window.localStorage,
): ThemePreference {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ThemePreference>;
      return {
        followSystem:
          typeof parsed.followSystem === "boolean"
            ? parsed.followSystem
            : DEFAULT_PREFERENCE.followSystem,
        activeTheme: isThemeId(parsed.activeTheme)
          ? parsed.activeTheme
          : DEFAULT_PREFERENCE.activeTheme,
        lightTheme: isLightTheme(parsed.lightTheme)
          ? parsed.lightTheme
          : DEFAULT_PREFERENCE.lightTheme,
        darkTheme: isDarkTheme(parsed.darkTheme)
          ? parsed.darkTheme
          : DEFAULT_PREFERENCE.darkTheme,
      };
    }

    const legacy = storage.getItem(LEGACY_KEY);
    if (legacy === "dark") {
      return {
        ...DEFAULT_PREFERENCE,
        followSystem: false,
        activeTheme: "slate",
      };
    }
    if (legacy === "light") {
      return {
        ...DEFAULT_PREFERENCE,
        followSystem: false,
        activeTheme: "xuan",
      };
    }
  } catch {
    return DEFAULT_PREFERENCE;
  }
  return DEFAULT_PREFERENCE;
}

export function saveThemePreference(
  pref: ThemePreference,
  storage: Pick<Storage, "setItem"> = window.localStorage,
): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(pref));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function selectTheme(
  pref: ThemePreference,
  themeId: ThemeId,
): ThemePreference {
  const preset = getThemePreset(themeId);
  return {
    ...pref,
    followSystem: false,
    activeTheme: themeId,
    lightTheme:
      preset.appearance === "light"
        ? (themeId as LightThemeId)
        : pref.lightTheme,
    darkTheme:
      preset.appearance === "dark" ? (themeId as DarkThemeId) : pref.darkTheme,
  };
}

export function setFollowSystem(
  pref: ThemePreference,
  followSystem: boolean,
  systemDark: boolean,
): ThemePreference {
  if (followSystem) {
    return {
      ...pref,
      followSystem: true,
      activeTheme: systemDark ? pref.darkTheme : pref.lightTheme,
    };
  }
  const resolved = resolveTheme(pref, systemDark);
  return {
    ...pref,
    followSystem: false,
    activeTheme: resolved.id,
  };
}

export function resolveTheme(
  pref: ThemePreference,
  systemDark: boolean,
): ThemePreset {
  const id = pref.followSystem
    ? systemDark
      ? pref.darkTheme
      : pref.lightTheme
    : pref.activeTheme;
  return getThemePreset(id);
}

export function applyThemeToDocument(preset: ThemePreset): void {
  const root = document.documentElement;
  root.dataset.theme = preset.id;
  root.classList.toggle("dark", preset.appearance === "dark");
}

export function initTheme(): void {
  const pref = loadThemePreference();
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  applyThemeToDocument(resolveTheme(pref, systemDark));
}
