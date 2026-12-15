import { afterEach, describe, expect, it } from "vitest";
import {
  changeLanguage,
  getInitialLanguage,
  i18n,
  LANGUAGE_STORAGE_KEY,
  locales,
  resolveLanguage,
} from "@/i18n";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function flattenStrings(
  obj: Record<string, unknown>,
  prefix = "",
): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      result.set(fullKey, value);
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [nestedKey, nestedValue] of flattenStrings(
        value as Record<string, unknown>,
        fullKey,
      )) {
        result.set(nestedKey, nestedValue);
      }
    }
  }
  return result;
}

function extractPlaceholders(text: string): string[] {
  return Array.from(text.matchAll(/\{\{(\w+)\}\}/g), (m) => m[1]).sort();
}

describe("i18n language resolution, persistence, and dictionary parity", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("resolves exact matches case-insensitively and falls back to base prefix or en", () => {
    expect(resolveLanguage(["en"])).toBe("en");
    expect(resolveLanguage(["ZH-cn"])).toBe("zh-CN");
    expect(resolveLanguage(["zh-TW"])).toBe("zh-CN");
    expect(resolveLanguage(["zh-HK"])).toBe("zh-CN");
    expect(resolveLanguage(["en-GB"])).toBe("en");
    expect(resolveLanguage(["fr-FR", "zh-TW", "en-US"])).toBe("zh-CN");
    expect(resolveLanguage(["", null, undefined, "ja-JP", "de-DE"])).toBe("en");
    expect(resolveLanguage([])).toBe("en");
  });

  it("prioritizes saved storage over browser languages and survives storage errors", () => {
    const savedZh = createMemoryStorage({ [LANGUAGE_STORAGE_KEY]: "zh-CN" });
    expect(getInitialLanguage(savedZh, ["en-US"])).toBe("zh-CN");

    const invalidSaved = createMemoryStorage({
      [LANGUAGE_STORAGE_KEY]: "fr-FR",
    });
    expect(getInitialLanguage(invalidSaved, ["zh-SG", "en-US"])).toBe("zh-CN");

    const throwingStorage = {
      getItem: () => {
        throw new Error("storage blocked");
      },
    };
    expect(getInitialLanguage(throwingStorage, ["zh-CN"])).toBe("zh-CN");
  });

  it("switches active language, syncs document lang, and persists safely", async () => {
    const prevDocument = globalThis.document;
    const mockRoot = { lang: "en" };
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { documentElement: mockRoot },
    });

    try {
      const storage = createMemoryStorage();
      await changeLanguage("zh-CN", storage);
      expect(i18n.language).toBe("zh-CN");
      expect(i18n.t("settings.title")).toBe("偏好设置");
      expect(mockRoot.lang).toBe("zh-CN");
      expect(storage.dump()[LANGUAGE_STORAGE_KEY]).toBe("zh-CN");

      const throwingWrite = {
        setItem: () => {
          throw new Error("quota exceeded");
        },
      };
      await expect(
        changeLanguage("en", throwingWrite),
      ).resolves.toBeUndefined();
      expect(i18n.language).toBe("en");
      expect(i18n.t("settings.title")).toBe("Preferences");
      expect(mockRoot.lang).toBe("en");
    } finally {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: prevDocument,
      });
    }
  });

  it("keeps all locale dictionaries aligned in keys, non-empty values, and interpolation variables", () => {
    const baseline = locales.find((locale) => locale.code === "en");
    expect(baseline).toBeDefined();
    const baselineEntries = flattenStrings(
      baseline!.translation as unknown as Record<string, unknown>,
    );
    const baselineKeys = Array.from(baselineEntries.keys()).sort();
    expect(baselineKeys.length).toBeGreaterThan(50);

    for (const locale of locales) {
      const entries = flattenStrings(
        locale.translation as unknown as Record<string, unknown>,
      );
      expect(Array.from(entries.keys()).sort()).toEqual(baselineKeys);

      for (const [key, value] of entries) {
        expect(value.trim().length, `${locale.code}:${key}`).toBeGreaterThan(0);
        const expectedVars = extractPlaceholders(baselineEntries.get(key)!);
        const actualVars = extractPlaceholders(value);
        expect(actualVars, `${locale.code}:${key}`).toEqual(expectedVars);
      }
    }
  });
});
