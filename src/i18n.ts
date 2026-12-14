import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import zhCN from "./locales/zh-CN.json";

export const locales = [
  { code: "en", label: "English", translation: en },
  { code: "zh-CN", label: "简体中文", translation: zhCN },
] as const satisfies readonly {
  code: string;
  label: string;
  translation: typeof en;
}[];

export type Language = (typeof locales)[number]["code"];

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: {
      translation: typeof en;
    };
  }
}

export const LANGUAGE_STORAGE_KEY = "inkstone:language-v1";
const FALLBACK: Language = "en";

const resources = Object.fromEntries(
  locales.map(({ code, translation }) => [code, { translation }]),
);

function readSaved(storage?: Pick<Storage, "getItem">): string | null {
  try {
    const target =
      storage ??
      (typeof window !== "undefined" ? window.localStorage : undefined);
    return target?.getItem(LANGUAGE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function readNavigatorLanguages(): string[] {
  if (typeof navigator === "undefined") return [];
  const list: string[] = [];
  if (Array.isArray(navigator.languages)) {
    list.push(...navigator.languages);
  }
  if (typeof navigator.language === "string") {
    list.push(navigator.language);
  }
  return list;
}

export function resolveLanguage(
  candidates: readonly (string | null | undefined)[],
): Language {
  for (const pref of candidates) {
    if (!pref) continue;
    const req = pref.trim().toLowerCase();
    if (!req) continue;
    const base = req.split("-")[0];
    const match =
      locales.find(({ code }) => code.toLowerCase() === req) ??
      locales.find(({ code }) => code.toLowerCase().split("-")[0] === base);
    if (match) return match.code;
  }
  return FALLBACK;
}

export function getInitialLanguage(
  storage?: Pick<Storage, "getItem">,
  browserLanguages: readonly string[] = readNavigatorLanguages(),
): Language {
  return resolveLanguage([readSaved(storage), ...browserLanguages]);
}

function syncDocumentLang(lng: string): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = lng;
  }
}

export const i18n = createInstance();
i18n.on("languageChanged", syncDocumentLang);

void i18n.use(initReactI18next).init({
  lng: getInitialLanguage(),
  fallbackLng: FALLBACK,
  supportedLngs: locales.map(({ code }) => code),
  resources,
  initAsync: false,
  interpolation: { escapeValue: false },
});

export async function changeLanguage(
  language: Language,
  storage?: Pick<Storage, "setItem">,
): Promise<void> {
  await i18n.changeLanguage(language);
  try {
    const target =
      storage ??
      (typeof window !== "undefined" ? window.localStorage : undefined);
    target?.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Ignore storage quota or private mode errors.
  }
}
