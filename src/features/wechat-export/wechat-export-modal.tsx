import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Check, Copy, Share, Smartphone, X } from "lucide-react";
import { InkSwitch } from "@/components/form-controls";
import {
  areCodeBlockGrammarsLoaded,
  loadCodeBlockGrammars,
} from "@/components/md-editor/code-block-highlight";
import {
  AppTabs,
  PillTabsList,
  PillTabsTrigger,
} from "@/components/navigation-tabs";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { resolveVaultImagePath } from "@/lib/markdown";
import { noteDisplayName } from "@/lib/tree-utils";
import {
  copyWeChatHtmlToClipboard,
  loadWeChatExportPrefs,
  saveWeChatExportPrefs,
  type WeChatExportPrefs,
} from "./wechat-clipboard";
import {
  compileMarkdownToWeChat,
  type WeChatExportLabels,
  type WeChatResolvedPreviewImage,
} from "./wechat-compiler";
import { WECHAT_THEMES, type WeChatThemeId } from "./wechat-themes";

export interface WeChatExportModalProps {
  vaultPath: string;
  docPath: string;
  markdown: string;
  onToast?: (message: string) => void;
  onClose: () => void;
}

function extractFileBaseName(rawSrc: string): string {
  const clean = rawSrc.trim().split(/[?#]/, 1)[0] ?? "";
  const base = clean.replace(/\\/g, "/").split("/").filter(Boolean).pop();
  if (!base) return "image";
  try {
    return decodeURIComponent(base);
  } catch {
    return base;
  }
}

export function WeChatExportModal({
  vaultPath,
  docPath,
  markdown,
  onToast,
  onClose,
}: WeChatExportModalProps) {
  const { t } = useTranslation();
  const [prefs, setPrefs] = useState<WeChatExportPrefs>(() =>
    loadWeChatExportPrefs(),
  );
  const [grammarsReady, setGrammarsReady] = useState(() =>
    areCodeBlockGrammarsLoaded(),
  );
  const [copied, setCopied] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (grammarsReady) return;
    let cancelled = false;
    void loadCodeBlockGrammars().then(() => {
      if (!cancelled && areCodeBlockGrammarsLoaded()) {
        setGrammarsReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [grammarsReady]);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  const updatePrefs = useCallback((patch: Partial<WeChatExportPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveWeChatExportPrefs(next);
      return next;
    });
  }, []);

  const resolveImage = useCallback(
    (rawSrc: string): WeChatResolvedPreviewImage => {
      const trimmed = rawSrc.trim();
      const fileName = extractFileBaseName(trimmed);
      if (/^https?:\/\/\S+/i.test(trimmed)) {
        return {
          previewSrc: trimmed,
          isLocal: false,
          fileName,
        };
      }
      const absPath = resolveVaultImagePath(vaultPath, docPath, trimmed);
      return {
        previewSrc: absPath ? convertFileSrc(absPath) : null,
        isLocal: true,
        fileName,
      };
    },
    [docPath, vaultPath],
  );

  const labels: WeChatExportLabels = useMemo(
    () => ({
      referencesHeading: t("wechatExport.output.referencesHeading"),
      calloutTitles: {
        note: t("editor.callout.variants.note"),
        tip: t("editor.callout.variants.tip"),
        important: t("editor.callout.variants.important"),
        warning: t("editor.callout.variants.warning"),
        caution: t("editor.callout.variants.caution"),
      },
      formatLocalImagePlaceholder: (index, fileName) =>
        t("wechatExport.output.localImagePlaceholder", { index, fileName }),
      formatLocalImagePreviewCaption: (index, fileName) =>
        t("wechatExport.output.localImagePreviewCaption", { index, fileName }),
      formatMermaidPlaceholder: (index) =>
        t("wechatExport.output.mermaidPlaceholder", { index }),
      formatMermaidPreviewCaption: (index) =>
        t("wechatExport.output.mermaidPreviewCaption", { index }),
    }),
    [t],
  );

  const compiled = useMemo(() => {
    void grammarsReady;
    return compileMarkdownToWeChat({
      markdown,
      theme: prefs.theme,
      footnotesEnabled: prefs.footnotesEnabled,
      hideLeadingH1: prefs.hideLeadingH1,
      labels,
      resolveImage,
    });
  }, [
    grammarsReady,
    labels,
    markdown,
    prefs.footnotesEnabled,
    prefs.hideLeadingH1,
    prefs.theme,
    resolveImage,
  ]);

  useEffect(() => {
    const container = previewContainerRef.current;
    if (!container || compiled.mermaidBlocks.length === 0) return;

    let cancelled = false;
    void import("@/components/md-editor/mermaid-renderer").then(
      async ({ renderMermaidDiagram }) => {
        for (const block of compiled.mermaidBlocks) {
          if (cancelled) return;
          const outcome = await renderMermaidDiagram(block.code, {
            dark: false,
          });
          if (cancelled || !outcome.ok) continue;
          const slot = container.querySelector<HTMLElement>(
            `[data-wechat-mermaid-slot="${block.index}"]`,
          );
          if (slot) {
            slot.style.textAlign = "center";
            slot.style.whiteSpace = "normal";
            slot.innerHTML = outcome.svg;
          }
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [compiled.mermaidBlocks, compiled.previewHtml]);

  const isEmpty =
    compiled.plainText.trim().length === 0 &&
    compiled.localAssets.length === 0 &&
    !/<img\b/i.test(compiled.previewHtml);

  const handleCopy = useCallback(async () => {
    try {
      await copyWeChatHtmlToClipboard(
        compiled.clipboardHtml,
        compiled.plainText,
      );
      setCopied(true);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyResetTimerRef.current = null;
      }, 2000);
      onToast?.(t("wechatExport.copiedToast"));
    } catch {
      onToast?.(t("wechatExport.copyFailedToast"));
    }
  }, [compiled.clipboardHtml, compiled.plainText, onToast, t]);

  const themeTokens = WECHAT_THEMES[prefs.theme];

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-testid="wechat-export-modal"
        className="print-hide flex h-[min(760px,88vh)] w-full max-w-[760px] flex-col gap-0 overflow-hidden rounded-2xl border p-0 shadow-2xl sm:max-w-[760px]"
      >
        <div className="flex h-13 shrink-0 items-center justify-between gap-3 border-b px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Share className="size-4 shrink-0 text-primary" />
            <DialogTitle className="truncate text-sm font-semibold tracking-tight text-foreground">
              {t("wechatExport.title")}
              {` · ${noteDisplayName(docPath)}`}
            </DialogTitle>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <AppTabs
              value={prefs.theme}
              onValueChange={(next) => {
                if (next === "xuan" || next === "porcelain") {
                  updatePrefs({ theme: next as WeChatThemeId });
                }
              }}
              className="gap-0"
            >
              <PillTabsList size="sm" aria-label={t("wechatExport.themeLabel")}>
                <PillTabsTrigger size="sm" value="xuan">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: "#2f5577" }}
                  />
                  <span>{t("theme.presets.xuan.name")}</span>
                </PillTabsTrigger>
                <PillTabsTrigger size="sm" value="porcelain">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: "#1d5b4c" }}
                  />
                  <span>{t("theme.presets.porcelain.name")}</span>
                </PillTabsTrigger>
              </PillTabsList>
            </AppTabs>

            <Button
              size="sm"
              className="h-8 gap-1.5 px-3 text-xs"
              disabled={isEmpty}
              data-testid="wechat-export-copy-btn"
              onClick={() => void handleCopy()}
            >
              {copied ? (
                <>
                  <Check className="size-3.5" />
                  <span>{t("wechatExport.copiedAction")}</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5" />
                  <span>{t("wechatExport.copyAction")}</span>
                </>
              )}
            </Button>

            <DialogClose
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label={t("wechatExport.closeAriaLabel")}
                />
              }
            >
              <X className="size-4" />
            </DialogClose>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b bg-muted/25 px-5 py-2">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground transition-colors select-none hover:text-foreground">
              <InkSwitch
                size="sm"
                checked={prefs.footnotesEnabled}
                onCheckedChange={(checked) =>
                  updatePrefs({ footnotesEnabled: Boolean(checked) })
                }
                aria-label={t("wechatExport.footnotesToggle")}
              />
              <span>
                {t("wechatExport.footnotesToggle")}
                {prefs.footnotesEnabled && compiled.footnotes.length > 0
                  ? ` (${compiled.footnotes.length})`
                  : ""}
              </span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground transition-colors select-none hover:text-foreground">
              <InkSwitch
                size="sm"
                checked={prefs.hideLeadingH1}
                onCheckedChange={(checked) =>
                  updatePrefs({ hideLeadingH1: Boolean(checked) })
                }
                aria-label={t("wechatExport.hideH1Toggle")}
              />
              <span>{t("wechatExport.hideH1Toggle")}</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Smartphone className="size-3.5 shrink-0 opacity-70" />
            <span>
              {compiled.localAssets.length > 0
                ? t("wechatExport.localAssetsHint", {
                    count: compiled.localAssets.length,
                  })
                : t("wechatExport.viewportLabel")}
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-muted/35 px-4 py-6">
          <div
            data-testid="wechat-export-preview-sheet"
            className="mx-auto min-h-full w-[375px] max-w-full rounded-xl border border-black/[0.08] px-4 py-6 shadow-sm transition-colors dark:border-white/[0.08]"
            style={{ backgroundColor: themeTokens.previewPaperBg }}
          >
            {isEmpty ? (
              <div
                className="flex min-h-[320px] items-center justify-center text-center text-xs"
                style={{ color: themeTokens.mutedInk }}
              >
                {t("wechatExport.emptyNote")}
              </div>
            ) : (
              <div
                ref={previewContainerRef}
                dangerouslySetInnerHTML={{ __html: compiled.previewHtml }}
              />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
