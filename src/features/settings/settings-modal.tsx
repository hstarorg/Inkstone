import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { changeLanguage, locales, type Language } from "@/i18n";
import {
  DEFAULT_PREFERENCES,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  type EditorPreferences,
  type LineHeightPreset,
  type PageWidthPreset,
} from "@/lib/preferences";
import {
  THEME_PRESETS,
  type ThemeId,
  type ThemePreference,
  type ThemePreset,
} from "@/lib/theme";
import type { UpdaterState } from "@/lib/updater";
import { cn } from "@/lib/utils";

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent/50"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-foreground">
          {label}
        </span>
        <span className="block text-[11px] text-muted-foreground">
          {description}
        </span>
      </span>
      <span
        className={cn(
          "flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 transition-colors",
          checked
            ? "border-primary bg-primary"
            : "border-border bg-muted-foreground/25",
        )}
      >
        <span
          className={cn(
            "size-3 rounded-full bg-background shadow-xs transition-transform",
            checked && "translate-x-3",
          )}
        />
      </span>
    </button>
  );
}

function SegmentedRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-2 py-1.5">
      <span className="text-xs font-medium text-foreground">{label}</span>
      <div className="flex items-center rounded-lg border bg-muted/50 p-0.5 text-[11px]">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "rounded-md px-2 py-1 transition-colors",
              value === opt.value
                ? "bg-background font-medium text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const LINE_HEIGHT_PRESETS: readonly LineHeightPreset[] = [
  "compact",
  "comfortable",
  "relaxed",
];

const PAGE_WIDTH_PRESETS: readonly PageWidthPreset[] = [
  "narrow",
  "standard",
  "wide",
  "full",
];

function ThemeSwatchCard({
  preset,
  name,
  subtitle,
  selected,
  onSelect,
}: {
  preset: ThemePreset;
  name: string;
  subtitle: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "group relative flex flex-col gap-1.5 rounded-lg border p-2 text-left transition-colors",
        selected
          ? "border-primary bg-accent/65"
          : "border-border/80 hover:border-foreground/25 hover:bg-accent/40",
      )}
    >
      <div
        className="flex h-10 w-full overflow-hidden rounded-md border border-black/10 dark:border-white/10"
        style={{ backgroundColor: preset.swatches.paper }}
      >
        <div
          className="w-5 shrink-0 border-r border-black/8 dark:border-white/8"
          style={{ backgroundColor: preset.swatches.sidebar }}
        />
        <div className="flex flex-1 flex-col justify-center gap-1 px-2">
          <div
            className="h-1 w-9 rounded-full"
            style={{ backgroundColor: preset.swatches.ink }}
          />
          <div
            className="h-1 w-12 rounded-full opacity-40"
            style={{ backgroundColor: preset.swatches.ink }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-1 px-0.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">
            {name}
          </span>
          <span className="truncate text-[10px] text-muted-foreground">
            {subtitle}
          </span>
        </div>
        {selected && <Check className="size-3.5 shrink-0 text-primary" />}
      </div>
    </button>
  );
}

export function SettingsModal({
  preferences,
  themePreference,
  activeTheme,
  updater,
  onUpdate,
  onSelectTheme,
  onToggleFollowSystem,
  onReset,
  onCheckForUpdates,
  onInstallUpdate,
  onOpenReleasePage,
  onClose,
}: {
  preferences: EditorPreferences;
  themePreference: ThemePreference;
  activeTheme: ThemePreset;
  updater: UpdaterState;
  onUpdate: (patch: Partial<EditorPreferences>) => void;
  onSelectTheme: (id: ThemeId) => void;
  onToggleFollowSystem: (follow: boolean) => void;
  onReset: () => void;
  onCheckForUpdates: () => void;
  onInstallUpdate: () => void;
  onOpenReleasePage: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const isDefault =
    JSON.stringify(preferences) === JSON.stringify(DEFAULT_PREFERENCES);
  const currentLanguage = (locales.find(
    ({ code }) => code === i18n.resolvedLanguage || code === i18n.language,
  )?.code ?? locales[0].code) as Language;
  const languageOptions = locales.map(({ code, label }) => ({
    value: code,
    label,
  }));
  const lineHeightOptions = LINE_HEIGHT_PRESETS.map((value) => ({
    value,
    label: t(`settings.typography.lineHeight.${value}`),
  }));
  const pageWidthOptions = PAGE_WIDTH_PRESETS.map((value) => ({
    value,
    label: t(`settings.typography.pageWidthOptions.${value}`),
  }));
  const updaterErrorText = updater.errorKey
    ? t(`updater.errors.${updater.errorKey}`)
    : updater.error;

  return (
    <div
      className="print-hide fixed inset-0 z-[60] flex items-center justify-center bg-black/25 p-4"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-label={t("settings.title")}
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="text-sm font-semibold">{t("settings.title")}</h2>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("settings.closeAriaLabel")}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
          <section className="space-y-2">
            <h3 className="px-2 pb-0.5 text-[11px] font-medium text-muted-foreground">
              {t("settings.general.section")}
            </h3>
            <SegmentedRow
              label={t("settings.general.language")}
              value={currentLanguage}
              options={languageOptions}
              onChange={(language) => void changeLanguage(language)}
            />

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-3 px-2 py-0.5">
                <span className="text-xs font-medium text-foreground">
                  {t("theme.heading")}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={themePreference.followSystem}
                  onClick={() =>
                    onToggleFollowSystem(!themePreference.followSystem)
                  }
                  className="inline-flex items-center gap-2 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                >
                  <span>{t("theme.followSystem")}</span>
                  <span
                    className={cn(
                      "flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 transition-colors",
                      themePreference.followSystem
                        ? "border-primary bg-primary"
                        : "border-border bg-muted-foreground/25",
                    )}
                  >
                    <span
                      className={cn(
                        "size-3 rounded-full bg-background shadow-xs transition-transform",
                        themePreference.followSystem && "translate-x-3",
                      )}
                    />
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 px-1">
                {THEME_PRESETS.map((preset) => (
                  <ThemeSwatchCard
                    key={preset.id}
                    preset={preset}
                    name={t(`theme.presets.${preset.id}.name`)}
                    subtitle={t(`theme.presets.${preset.id}.subtitle`)}
                    selected={activeTheme.id === preset.id}
                    onSelect={() => onSelectTheme(preset.id)}
                  />
                ))}
              </div>
            </div>
          </section>

          <section className="space-y-1 border-t pt-4">
            <h3 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              {t("settings.typography.section")}
            </h3>
            <div className="flex items-center justify-between gap-3 px-2 py-1.5">
              <span className="text-xs font-medium text-foreground">
                {t("settings.typography.fontSize")}
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={MIN_FONT_SIZE}
                  max={MAX_FONT_SIZE}
                  step={1}
                  value={preferences.fontSize}
                  onChange={(event) =>
                    onUpdate({ fontSize: Number(event.target.value) })
                  }
                  aria-label={t("settings.typography.fontSize")}
                  className="w-28 accent-primary"
                />
                <span className="w-9 text-right font-mono text-xs text-muted-foreground">
                  {preferences.fontSize}px
                </span>
              </div>
            </div>

            <SegmentedRow
              label={t("settings.typography.lineSpacing")}
              value={preferences.lineHeight}
              options={lineHeightOptions}
              onChange={(lineHeight) => onUpdate({ lineHeight })}
            />

            <SegmentedRow
              label={t("settings.typography.pageWidth")}
              value={preferences.pageWidth}
              options={pageWidthOptions}
              onChange={(pageWidth) => onUpdate({ pageWidth })}
            />
          </section>

          <section className="space-y-0.5 border-t pt-4">
            <h3 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              {t("settings.writing.section")}
            </h3>
            <ToggleRow
              label={t("settings.writing.smartTypography")}
              description={t("settings.writing.smartTypographyDesc")}
              checked={preferences.smartTypography}
              onChange={(smartTypography) => onUpdate({ smartTypography })}
            />
            <ToggleRow
              label={t("settings.writing.autoCjkSpacing")}
              description={t("settings.writing.autoCjkSpacingDesc")}
              checked={preferences.autoCjkSpacing}
              onChange={(autoCjkSpacing) => onUpdate({ autoCjkSpacing })}
            />
            <ToggleRow
              label={t("settings.writing.slashMenu")}
              description={t("settings.writing.slashMenuDesc")}
              checked={preferences.enableSlashMenu}
              onChange={(enableSlashMenu) => onUpdate({ enableSlashMenu })}
            />
            <ToggleRow
              label={t("settings.writing.typewriterFocus")}
              description={t("settings.writing.typewriterFocusDesc")}
              checked={preferences.typewriterFocus}
              onChange={(typewriterFocus) => onUpdate({ typewriterFocus })}
            />
            <ToggleRow
              label={t("settings.writing.showStats")}
              description={t("settings.writing.showStatsDesc")}
              checked={preferences.showStats}
              onChange={(showStats) => onUpdate({ showStats })}
            />
          </section>

          <section className="space-y-0.5 border-t pt-4">
            <h3 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              {t("settings.codeAndMarkdown.section")}
            </h3>
            <ToggleRow
              label={t("settings.codeAndMarkdown.codeLineNumbers")}
              description={t("settings.codeAndMarkdown.codeLineNumbersDesc")}
              checked={preferences.showCodeLineNumbers}
              onChange={(showCodeLineNumbers) =>
                onUpdate({ showCodeLineNumbers })
              }
            />
            <ToggleRow
              label={t("settings.codeAndMarkdown.collapsibleCodeBlocks")}
              description={t(
                "settings.codeAndMarkdown.collapsibleCodeBlocksDesc",
              )}
              checked={preferences.collapsibleCodeBlocks}
              onChange={(collapsibleCodeBlocks) =>
                onUpdate({ collapsibleCodeBlocks })
              }
            />
            <ToggleRow
              label={t("settings.codeAndMarkdown.preserveUntouchedBlocks")}
              description={t(
                "settings.codeAndMarkdown.preserveUntouchedBlocksDesc",
              )}
              checked={preferences.preserveUntouchedBlocks}
              onChange={(preserveUntouchedBlocks) =>
                onUpdate({ preserveUntouchedBlocks })
              }
            />
          </section>

          <section className="space-y-2 border-t pt-4">
            <h3 className="px-2 text-[11px] font-medium text-muted-foreground">
              {t("settings.updates.section")}
            </h3>
            <div className="flex items-center justify-between gap-3 px-2 py-1">
              <div className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-foreground">
                  {t("app.brand")}
                  {updater.currentVersion ? ` v${updater.currentVersion}` : ""}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {updater.status === "checking"
                    ? t("settings.updates.checking")
                    : updater.status === "downloading"
                      ? t("settings.updates.downloading", {
                          version: updater.available?.version ?? "",
                        })
                      : updater.status === "installing"
                        ? t("settings.updates.installing")
                        : updater.status === "up-to-date"
                          ? t("settings.updates.upToDate")
                          : updater.status === "available" && updater.available
                            ? updater.available.mode === "install"
                              ? t("settings.updates.readyToInstall", {
                                  version: updater.available.version,
                                })
                              : t("settings.updates.availableDownload", {
                                  version: updater.available.version,
                                })
                            : updater.status === "error"
                              ? t("settings.updates.checkError")
                              : t("settings.updates.idle")}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {updater.status === "available" &&
                updater.available &&
                updater.available.mode === "install" &&
                !updater.fallbackToDownload ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                    onClick={onInstallUpdate}
                  >
                    {t("settings.updates.updateAndRestart")}
                  </Button>
                ) : updater.status === "available" && updater.available ? (
                  <>
                    {updater.available.mode === "install" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={onInstallUpdate}
                      >
                        {t("common.retry")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-7 gap-1 px-2.5 text-xs"
                      onClick={onOpenReleasePage}
                    >
                      <span>{t("common.download")}</span>
                      <ExternalLink className="size-3" />
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1.5 px-2.5 text-xs"
                    disabled={
                      updater.status === "checking" ||
                      updater.status === "downloading" ||
                      updater.status === "installing"
                    }
                    onClick={onCheckForUpdates}
                  >
                    {updater.status === "checking" ||
                    updater.status === "downloading" ||
                    updater.status === "installing" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3" />
                    )}
                    <span>{t("settings.updates.checkForUpdates")}</span>
                  </Button>
                )}
              </div>
            </div>
            {updaterErrorText && (
              <p className="px-2 text-[11px] break-words text-destructive">
                {updaterErrorText}
              </p>
            )}
          </section>
        </div>

        <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs">
          <button
            type="button"
            disabled={isDefault}
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            <RotateCcw className="size-3.5" />
            {t("settings.resetDefaults")}
          </button>
          <span className="text-[11px] text-muted-foreground">
            {t("settings.savedAutomatically")}
          </span>
        </div>
      </div>
    </div>
  );
}
