export function resolvePlatformKind(
  platformString?: string,
): "mac" | "windows" | "other" {
  const raw =
    platformString ??
    (typeof navigator !== "undefined"
      ? navigator.platform || navigator.userAgent
      : "");
  if (/mac|iphone|ipad|ipod/i.test(raw)) return "mac";
  if (/win/i.test(raw)) return "windows";
  return "other";
}

export const IS_MAC = resolvePlatformKind() === "mac";

export const IS_TAURI =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const IS_MAC_OVERLAY = IS_MAC && IS_TAURI;

export function formatModShortcut(key: string, isMac = IS_MAC): string {
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}

export function hasPrimaryModifier(
  event: Pick<KeyboardEvent | MouseEvent | PointerEvent, "metaKey" | "ctrlKey">,
  isMac = IS_MAC,
): boolean {
  return isMac
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

export function isPrimaryModifierEvent(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  isMac = IS_MAC,
): boolean {
  return hasPrimaryModifier(event, isMac) && !event.altKey && !event.shiftKey;
}

export function revealInFileManagerKey<
  TPrefix extends "fileTree" | "vault" = "fileTree",
>(
  prefix: TPrefix = "fileTree" as TPrefix,
):
  | `${TPrefix}.revealInFinder`
  | `${TPrefix}.revealInExplorer`
  | `${TPrefix}.revealInFileManager` {
  const kind = resolvePlatformKind();
  if (kind === "mac") return `${prefix}.revealInFinder`;
  if (kind === "windows") return `${prefix}.revealInExplorer`;
  return `${prefix}.revealInFileManager`;
}
