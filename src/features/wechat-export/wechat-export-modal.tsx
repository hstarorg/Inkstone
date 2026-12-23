import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Check, Copy, ImageIcon, Share, Smartphone, X } from "lucide-react";
import { InkSwitch } from "@/components/form-controls";
import {
  areCodeBlockGrammarsLoaded,
  loadCodeBlockGrammars,
} from "@/components/md-editor/code-block-highlight";
import {
  SegmentedControl,
  type SegmentedControlOption,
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
import { cn } from "@/lib/utils";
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
import {
  resolveWeChatThemeTokens,
  WECHAT_ACCENT_IDS,
  WECHAT_ACCENTS,
  WECHAT_FONT_SERIF,
  WECHAT_FONT_SIZES,
  WECHAT_THEME_IDS,
  WECHAT_THEME_PRESETS,
  type WeChatAccentId,
  type WeChatFontSize,
  type WeChatThemeId,
} from "./wechat-themes";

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

function ThemeCardMotif({
  themeId,
  title,
  accentHex,
  softBgHex,
  markerHex,
}: {
  themeId: WeChatThemeId;
  title: string;
  accentHex: string;
  softBgHex: string;
  markerHex: string;
}) {
  switch (themeId) {
    case "focused":
      return (
        <div
          className="relative px-2 py-1 text-center"
          style={{ backgroundColor: softBgHex }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 h-2 w-2.5 border-t-[1.5px] border-l-[1.5px]"
            style={{ borderColor: accentHex }}
          />
          <span
            className="block truncate text-[13px] font-bold tracking-tight"
            style={{ color: accentHex }}
          >
            {title}
          </span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-0 bottom-0 h-2 w-2.5 border-r-[1.5px] border-b-[1.5px]"
            style={{ borderColor: accentHex }}
          />
        </div>
      );

    case "pure":
      return (
        <div className="flex items-center">
          <span
            aria-hidden="true"
            className="mr-2 h-3.5 w-[3px] shrink-0 rounded-xs"
            style={{ backgroundColor: accentHex }}
          />
          <span className="truncate text-[13px] font-bold tracking-tight text-foreground">
            {title}
          </span>
        </div>
      );

    case "digest":
      return (
        <div
          className="flex items-center rounded-r-sm py-1 pr-2 pl-2"
          style={{
            backgroundColor: softBgHex,
            borderLeft: `3px solid ${accentHex}`,
          }}
        >
          <span className="truncate text-[13px] font-bold tracking-tight text-foreground">
            {title}
          </span>
        </div>
      );

    case "gorgeous":
      return (
        <div className="flex items-center">
          <span
            aria-hidden="true"
            className="mr-1.5 size-2 shrink-0 rounded-[1.5px]"
            style={{ backgroundColor: accentHex }}
          />
          <span
            className="truncate px-0.5 text-[13px] font-bold tracking-tight text-foreground"
            style={{
              backgroundImage: `linear-gradient(to top, ${markerHex} 45%, transparent 45%)`,
            }}
          >
            {title}
          </span>
        </div>
      );

    case "letterpress":
      return (
        <div className="border-y border-foreground/25 py-1 text-center">
          <span
            className="block truncate text-[12.5px] font-bold tracking-[0.06em] text-foreground"
            style={{ fontFamily: WECHAT_FONT_SERIF }}
          >
            {title}
          </span>
        </div>
      );

    case "report":
      return (
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="shrink-0 rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] leading-none font-bold text-white"
            style={{ backgroundColor: accentHex }}
          >
            01
          </span>
          <span className="truncate text-[13px] font-bold tracking-tight text-foreground">
            {title}
          </span>
        </div>
      );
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

  const handleSelectTheme = useCallback(
    (themeId: WeChatThemeId) => {
      updatePrefs({
        theme: themeId,
        accent: WECHAT_THEME_PRESETS[themeId].defaultAccent,
      });
    },
    [updatePrefs],
  );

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
      accent: prefs.accent,
      fontSize: prefs.fontSize,
      footnotesEnabled: prefs.footnotesEnabled,
      hideLeadingH1: prefs.hideLeadingH1,
      labels,
      resolveImage,
    });
  }, [
    grammarsReady,
    labels,
    markdown,
    prefs.accent,
    prefs.fontSize,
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

  const themeTokens = useMemo(
    () => resolveWeChatThemeTokens(prefs.theme, prefs.accent),
    [prefs.accent, prefs.theme],
  );

  const fontSizeOptions: SegmentedControlOption<`${WeChatFontSize}`>[] =
    useMemo(
      () =>
        WECHAT_FONT_SIZES.map((size) => ({
          value: `${size}`,
          label: `${size}px`,
          ariaLabel: `${size}px`,
        })),
      [],
    );

  const activeThemeName = t(`wechatExport.themes.${prefs.theme}.name`);
  const activeThemeSubtitle = t(`wechatExport.themes.${prefs.theme}.subtitle`);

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
        className="print-hide flex h-[min(740px,88vh)] w-full max-w-[940px] flex-col gap-0 overflow-hidden rounded-2xl border p-0 shadow-2xl sm:max-w-[940px]"
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Share className="size-4 shrink-0 text-primary" />
            <DialogTitle className="truncate text-sm font-semibold tracking-tight text-foreground">
              {t("wechatExport.title")}
              {` · ${noteDisplayName(docPath)}`}
            </DialogTitle>
          </div>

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

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Left Settings Column */}
          <aside className="flex w-full shrink-0 flex-col justify-between gap-5 overflow-y-auto border-b bg-background/60 p-5 md:w-[416px] md:border-r md:border-b-0">
            <div className="space-y-5">
              {/* 1. Theme Grid */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t("wechatExport.themeLabel")}
                </h3>
                <div
                  role="radiogroup"
                  aria-label={t("wechatExport.themeLabel")}
                  className="grid grid-cols-3 gap-2"
                >
                  {WECHAT_THEME_IDS.map((themeId) => {
                    const isSelected = prefs.theme === themeId;
                    const preset = WECHAT_THEME_PRESETS[themeId];
                    const cardAccent =
                      WECHAT_ACCENTS[
                        isSelected ? prefs.accent : preset.defaultAccent
                      ];
                    return (
                      <button
                        key={themeId}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        data-testid={`wechat-theme-${themeId}`}
                        onClick={() => handleSelectTheme(themeId)}
                        className={cn(
                          "flex flex-col justify-between gap-2 rounded-xl border px-2.5 py-2.5 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          preset.warmPaperSurface
                            ? "bg-[#fbf9f3] dark:bg-muted/25"
                            : "bg-card",
                          isSelected
                            ? "border-primary ring-2 ring-primary/35"
                            : "border-border/80 hover:border-foreground/25",
                        )}
                      >
                        <ThemeCardMotif
                          themeId={themeId}
                          title={t(`wechatExport.themes.${themeId}.badge`)}
                          accentHex={cardAccent.primary}
                          softBgHex={cardAccent.softBg}
                          markerHex={cardAccent.markerHighlight}
                        />
                        <span className="truncate text-[11px] text-muted-foreground">
                          {t(`wechatExport.themes.${themeId}.name`)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 2. Accent Color Swatches */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    {t("wechatExport.accentLabel")}
                  </h3>
                  <span className="text-[11px] text-muted-foreground">
                    {t(`wechatExport.accents.${prefs.accent}`)}
                  </span>
                </div>
                <div
                  role="radiogroup"
                  aria-label={t("wechatExport.accentLabel")}
                  className="flex flex-wrap items-center gap-2.5"
                >
                  {WECHAT_ACCENT_IDS.map((accentId: WeChatAccentId) => {
                    const swatch = WECHAT_ACCENTS[accentId];
                    const isSelected = prefs.accent === accentId;
                    return (
                      <button
                        key={accentId}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        aria-label={t(`wechatExport.accents.${accentId}`)}
                        title={t(`wechatExport.accents.${accentId}`)}
                        data-testid={`wechat-accent-${accentId}`}
                        onClick={() => updatePrefs({ accent: accentId })}
                        className={cn(
                          "flex size-7 items-center justify-center rounded-full ring-1 ring-black/10 transition-transform outline-none focus-visible:ring-2 focus-visible:ring-ring dark:ring-white/15",
                          isSelected
                            ? "scale-105 ring-2 ring-foreground ring-offset-2 ring-offset-background"
                            : "hover:scale-105",
                        )}
                        style={{ backgroundColor: swatch.primary }}
                      >
                        {isSelected && (
                          <Check className="size-3.5 stroke-[2.5] text-white" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 3. Font Size */}
              <section className="flex items-center justify-between gap-3 pt-0.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("wechatExport.fontSizeLabel")}
                </span>
                <SegmentedControl
                  aria-label={t("wechatExport.fontSizeLabel")}
                  value={`${prefs.fontSize}`}
                  options={fontSizeOptions}
                  onChange={(next) =>
                    updatePrefs({ fontSize: Number(next) as WeChatFontSize })
                  }
                />
              </section>

              {/* 4. Formatting Switches */}
              <section className="space-y-3 border-t pt-4">
                <label className="flex cursor-pointer items-center justify-between gap-3 select-none">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground">
                      {t("wechatExport.footnotesToggle")}
                      {prefs.footnotesEnabled && compiled.footnotes.length > 0
                        ? ` (${compiled.footnotes.length})`
                        : ""}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("wechatExport.footnotesDesc")}
                    </div>
                  </div>
                  <InkSwitch
                    size="sm"
                    checked={prefs.footnotesEnabled}
                    onCheckedChange={(checked) =>
                      updatePrefs({ footnotesEnabled: Boolean(checked) })
                    }
                    aria-label={t("wechatExport.footnotesToggle")}
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3 select-none">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground">
                      {t("wechatExport.hideH1Toggle")}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("wechatExport.hideH1Desc")}
                    </div>
                  </div>
                  <InkSwitch
                    size="sm"
                    checked={prefs.hideLeadingH1}
                    onCheckedChange={(checked) =>
                      updatePrefs({ hideLeadingH1: Boolean(checked) })
                    }
                    aria-label={t("wechatExport.hideH1Toggle")}
                  />
                </label>
              </section>
            </div>

            {compiled.localAssets.length > 0 && (
              <div className="flex items-start gap-2 rounded-xl border bg-muted/40 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
                <ImageIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <span>
                  {t("wechatExport.localAssetsHint", {
                    count: compiled.localAssets.length,
                  })}
                </span>
              </div>
            )}
          </aside>

          {/* Right 375px Live Preview Column */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/35">
            <div className="flex h-9 shrink-0 items-center justify-between px-5 text-[11px] text-muted-foreground">
              <span>{`${activeThemeName} · ${activeThemeSubtitle}`}</span>
              <span className="inline-flex items-center gap-1">
                <Smartphone className="size-3 opacity-70" />
                <span>{t("wechatExport.viewportLabel")}</span>
              </span>
            </div>

            <div className="flex-1 overflow-y-auto px-5 pt-0.5 pb-5">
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

            <div className="flex h-13 shrink-0 items-center justify-between gap-3 border-t bg-background/85 px-5 backdrop-blur-xs">
              <span className="truncate text-xs text-muted-foreground">
                {compiled.extractedTitle
                  ? compiled.extractedTitle
                  : noteDisplayName(docPath)}
              </span>

              <Button
                size="sm"
                className="h-8 shrink-0 gap-1.5 px-4 text-xs"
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
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
