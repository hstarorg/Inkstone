import { defuseWeChatMarkdownTriggers } from "./wechat-compiler";
import {
  isWeChatAccentId,
  isWeChatFontSize,
  normalizeLegacyThemeId,
  WECHAT_THEME_PRESETS,
  type WeChatAccentId,
  type WeChatFontSize,
  type WeChatThemeId,
} from "./wechat-themes";

export const WECHAT_EXPORT_PREFS_KEY = "inkstone:wechat-export-prefs";

export interface WeChatExportPrefs {
  theme: WeChatThemeId;
  accent: WeChatAccentId;
  fontSize: WeChatFontSize;
  footnotesEnabled: boolean;
  hideLeadingH1: boolean;
}

export const DEFAULT_WECHAT_EXPORT_PREFS: WeChatExportPrefs = {
  theme: "focused",
  accent: "jade",
  fontSize: 15,
  footnotesEnabled: true,
  hideLeadingH1: true,
};

export function loadWeChatExportPrefs(
  storage?: Pick<Storage, "getItem"> | null,
): WeChatExportPrefs {
  try {
    const target =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    const raw = target?.getItem(WECHAT_EXPORT_PREFS_KEY);
    if (!raw) return DEFAULT_WECHAT_EXPORT_PREFS;
    const parsed = JSON.parse(raw) as Partial<WeChatExportPrefs> & {
      theme?: unknown;
    };
    const theme = normalizeLegacyThemeId(parsed.theme);
    const accent = isWeChatAccentId(parsed.accent)
      ? parsed.accent
      : WECHAT_THEME_PRESETS[theme].defaultAccent;
    const fontSize = isWeChatFontSize(parsed.fontSize) ? parsed.fontSize : 15;
    return {
      theme,
      accent,
      fontSize,
      footnotesEnabled:
        typeof parsed.footnotesEnabled === "boolean"
          ? parsed.footnotesEnabled
          : true,
      hideLeadingH1:
        typeof parsed.hideLeadingH1 === "boolean" ? parsed.hideLeadingH1 : true,
    };
  } catch {
    return DEFAULT_WECHAT_EXPORT_PREFS;
  }
}

export function saveWeChatExportPrefs(
  prefs: WeChatExportPrefs,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const target =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    target?.setItem(WECHAT_EXPORT_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage write errors.
  }
}

function tryExecCommandHtmlCopy(html: string, plainText: string): boolean {
  if (
    typeof document === "undefined" ||
    typeof document.execCommand !== "function"
  ) {
    return false;
  }
  let copied = false;
  const listener = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/html", html);
    event.clipboardData.setData("text/plain", plainText);
    event.preventDefault();
    copied = true;
  };

  const probe = document.createElement("span");
  probe.textContent = "\u200b";
  probe.setAttribute("aria-hidden", "true");
  probe.style.position = "fixed";
  probe.style.left = "-9999px";
  probe.style.top = "0";
  probe.style.opacity = "0";
  probe.style.pointerEvents = "none";

  const host =
    (document.activeElement instanceof Element
      ? document.activeElement.closest('[role="dialog"]')
      : null) ?? document.body;

  const selection = window.getSelection();
  const savedRanges: Range[] = [];
  if (selection) {
    for (let i = 0; i < selection.rangeCount; i += 1) {
      savedRanges.push(selection.getRangeAt(i).cloneRange());
    }
  }

  host.appendChild(probe);
  document.addEventListener("copy", listener, { capture: true });
  try {
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(probe);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    document.removeEventListener("copy", listener, { capture: true });
    probe.remove();
    if (selection) {
      selection.removeAllRanges();
      for (const range of savedRanges) {
        selection.addRange(range);
      }
    }
  }

  return copied;
}

export async function copyWeChatHtmlToClipboard(
  html: string,
  plainText: string,
): Promise<void> {
  const safePlain = defuseWeChatMarkdownTriggers(plainText);

  if (tryExecCommandHtmlCopy(html, safePlain)) {
    return;
  }

  if (
    typeof ClipboardItem !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.write === "function"
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([safePlain], { type: "text/plain" }),
        }),
      ]);
      return;
    } catch {
      // Fall back to plain-text write below.
    }
  }

  if (
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.writeText === "function"
  ) {
    await navigator.clipboard.writeText(safePlain || html);
    return;
  }

  throw new Error("Clipboard API unavailable");
}
