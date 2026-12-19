import { useEffect, useRef, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import {
  Archive,
  Check,
  Code2,
  DownloadCloud,
  ExternalLink,
  FolderOpen,
  Info,
  Loader2,
  Minus,
  Palette,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SettingsSectionId } from "@/features/settings/settings-controller";
import { useBackdropDismiss } from "@/hooks/use-backdrop-dismiss";
import { changeLanguage, locales, type Language } from "@/i18n";
import {
  areDefaultExcludePatterns,
  BACKUP_INTERVAL_OPTIONS,
  formatArchiveSize,
  formatExcludePatternsInput,
  parseExcludePatternsInput,
  RETENTION_COUNT_OPTIONS,
  type BackupInterval,
  type BackupSettings,
  type BackupState,
  type RetentionCount,
} from "@/lib/backup";
import type { HistoryStorageStats } from "@/lib/history";
import {
  DEFAULT_PREFERENCES,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  stepFontSize,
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

const SETTINGS_SECTIONS: readonly {
  id: SettingsSectionId;
  labelKey:
    | "settings.general.section"
    | "settings.typography.section"
    | "settings.writing.section"
    | "settings.codeAndMarkdown.section"
    | "settings.backup.section"
    | "settings.updates.section";
  icon: ComponentType<{ className?: string }>;
}[] = [
  { id: "general", labelKey: "settings.general.section", icon: Palette },
  { id: "typography", labelKey: "settings.typography.section", icon: Type },
  { id: "writing", labelKey: "settings.writing.section", icon: PenLine },
  {
    id: "codeAndMarkdown",
    labelKey: "settings.codeAndMarkdown.section",
    icon: Code2,
  },
  { id: "backup", labelKey: "settings.backup.section", icon: Archive },
  { id: "updates", labelKey: "settings.updates.section", icon: DownloadCloud },
];

function SwitchThumb({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        "flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 transition-colors",
        checked
          ? "border-primary bg-primary"
          : "border-border bg-muted-foreground/25",
      )}
    >
      <span
        className={cn(
          "size-3.5 rounded-full bg-background shadow-xs transition-transform",
          checked && "translate-x-4",
        )}
      />
    </span>
  );
}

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
      className="flex w-full items-center justify-between gap-6 px-4 py-3.5 text-left transition-colors hover:bg-accent/40"
    >
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-sm font-medium text-foreground">
          {label}
        </span>
        <span className="block text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </span>
      <SwitchThumb checked={checked} />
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
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <span className="text-sm font-medium text-foreground">{label}</span>
      <div className="flex items-center rounded-lg border bg-muted/50 p-0.5 text-xs">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "rounded-md px-3 py-1.5 transition-colors",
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
        "group relative flex flex-col gap-2.5 rounded-xl border p-3 text-left transition-colors",
        selected
          ? "border-primary bg-accent/60 ring-1 ring-primary/25"
          : "border-border/80 bg-card/35 hover:border-foreground/25 hover:bg-accent/35",
      )}
    >
      <div
        className="flex h-16 w-full overflow-hidden rounded-lg border border-black/10 dark:border-white/10"
        style={{ backgroundColor: preset.swatches.paper }}
      >
        <div
          className="w-8 shrink-0 border-r border-black/8 dark:border-white/8"
          style={{ backgroundColor: preset.swatches.sidebar }}
        />
        <div className="flex flex-1 flex-col justify-center gap-1.5 px-3">
          <div
            className="h-1.5 w-11 rounded-full"
            style={{ backgroundColor: preset.swatches.accent }}
          />
          <div
            className="h-1.5 w-16 rounded-full opacity-75"
            style={{ backgroundColor: preset.swatches.ink }}
          />
          <div
            className="h-1.5 w-12 rounded-full opacity-35"
            style={{ backgroundColor: preset.swatches.ink }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground">
            {name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {subtitle}
          </span>
        </div>
        {selected && (
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
            <Check className="size-3.5" />
          </span>
        )}
      </div>
    </button>
  );
}

function BackupSectionPanel({
  backup,
  historyStats,
  clearingHistory,
  onRunManualBackup,
  onUpdateBackupSettings,
  onPickBackupDirectory,
  onResetBackupDirectory,
  onResetBackupExcludes,
  onRevealBackupDirectory,
  onClearVaultHistory,
}: {
  backup: BackupState;
  historyStats: HistoryStorageStats | null;
  clearingHistory: boolean;
  onRunManualBackup: () => void;
  onUpdateBackupSettings: (patch: Partial<BackupSettings>) => Promise<boolean>;
  onPickBackupDirectory: () => void;
  onResetBackupDirectory: () => void;
  onResetBackupExcludes: () => void;
  onRevealBackupDirectory: () => void;
  onClearVaultHistory: () => void;
}) {
  const { t, i18n } = useTranslation();
  const committedText = formatExcludePatternsInput(
    backup.settings.excludePatterns,
  );
  const [excludeDraft, setExcludeDraft] = useState<string | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const commitExcludes = (rawText: string) => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const parsed = parseExcludePatternsInput(rawText);
    if (
      JSON.stringify(parsed) !== JSON.stringify(backup.settings.excludePatterns)
    ) {
      void onUpdateBackupSettings({ excludePatterns: parsed });
    }
  };

  const intervalOptions = BACKUP_INTERVAL_OPTIONS.map((value) => ({
    value,
    label: t(`settings.backup.intervals.${value}`),
  }));

  const retentionOptions = RETENTION_COUNT_OPTIONS.map((count) => ({
    value: String(count) as `${RetentionCount}`,
    label: t("settings.backup.retentionOption", { count }),
  }));

  const lastRecord = backup.vaultStatus?.lastRecord ?? null;
  const formattedLastTime = lastRecord
    ? new Intl.DateTimeFormat(i18n.resolvedLanguage || i18n.language || "en", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(lastRecord.lastBackupAtMs))
    : null;

  const isDefaultExcludes = areDefaultExcludePatterns(
    backup.settings.excludePatterns,
  );
  const hasCustomDir = Boolean(backup.settings.customDirectory);
  const displayDirectory =
    backup.vaultStatus?.resolvedDirectory ??
    backup.settings.customDirectory ??
    null;

  const backupErrorText = backup.errorKey
    ? t(`settings.backup.errors.${backup.errorKey}`)
    : backup.error;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4 rounded-xl border bg-card/40 px-4 py-3.5">
        <div className="min-w-0 flex-1 space-y-0.5">
          <span className="block text-sm font-medium text-foreground">
            {t("settings.backup.statusHeading")}
          </span>
          <span className="block text-xs leading-relaxed text-muted-foreground">
            {backup.running
              ? t("settings.backup.backingUp")
              : !backup.activeVaultPath
                ? t("settings.backup.noVaultOpen")
                : lastRecord && formattedLastTime
                  ? t("settings.backup.lastBackupMeta", {
                      time: formattedLastTime,
                      size: formatArchiveSize(lastRecord.lastSizeBytes),
                      count: backup.vaultStatus?.archiveCount ?? 1,
                    })
                  : t("settings.backup.neverBackedUp")}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 px-2.5 text-xs"
            onClick={onRevealBackupDirectory}
          >
            <FolderOpen className="size-3.5" />
            <span>{t("settings.backup.openFolder")}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 gap-1.5 px-3 text-xs"
            disabled={!backup.activeVaultPath || backup.running}
            onClick={onRunManualBackup}
          >
            {backup.running ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Archive className="size-3.5" />
            )}
            <span>{t("settings.backup.backUpNow")}</span>
          </Button>
        </div>
      </div>

      {backupErrorText && (
        <p className="rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-xs break-words text-destructive">
          {backupErrorText}
        </p>
      )}

      <div className="divide-y overflow-hidden rounded-xl border bg-card/40">
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1 space-y-0.5">
            <span className="block text-sm font-medium text-foreground">
              {t("settings.backup.locationLabel")}
            </span>
            <span className="block text-xs text-muted-foreground">
              {hasCustomDir
                ? t("settings.backup.customLocationHint")
                : t("settings.backup.defaultLocationHint")}
            </span>
            {displayDirectory && (
              <span
                title={displayDirectory}
                className="block truncate pt-0.5 font-mono text-[11px] text-muted-foreground/90"
              >
                {displayDirectory}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasCustomDir && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={onResetBackupDirectory}
              >
                {t("settings.backup.useDefaultFolder")}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 px-2.5 text-xs"
              onClick={onPickBackupDirectory}
            >
              {t("settings.backup.changeFolder")}
            </Button>
          </div>
        </div>

        <SegmentedRow<BackupInterval>
          label={t("settings.backup.autoSchedule")}
          value={backup.settings.interval}
          options={intervalOptions}
          onChange={(interval) => void onUpdateBackupSettings({ interval })}
        />

        <SegmentedRow<`${RetentionCount}`>
          label={t("settings.backup.retentionCount")}
          value={String(backup.settings.retentionCount) as `${RetentionCount}`}
          options={retentionOptions}
          onChange={(raw) =>
            void onUpdateBackupSettings({
              retentionCount: Number(raw) as RetentionCount,
            })
          }
        />

        <div className="flex items-start gap-2.5 bg-muted/30 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0 text-primary/80" />
          <p>{t("settings.backup.runtimeReminder")}</p>
        </div>
      </div>

      <div className="space-y-2.5 rounded-xl border bg-card/40 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <span className="block text-sm font-medium text-foreground">
              {t("settings.backup.excludesHeading")}
            </span>
            <span className="block text-xs leading-relaxed text-muted-foreground">
              {t("settings.backup.excludesDesc")}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isDefaultExcludes}
            onClick={() => {
              setExcludeDraft(null);
              onResetBackupExcludes();
            }}
            className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            <span>{t("settings.backup.restoreDefaultExcludes")}</span>
          </Button>
        </div>

        <textarea
          value={excludeDraft ?? committedText}
          aria-label={t("settings.backup.excludesAriaLabel")}
          spellCheck={false}
          rows={6}
          onFocus={() => setExcludeDraft(committedText)}
          onChange={(event) => {
            const nextText = event.target.value;
            setExcludeDraft(nextText);
            if (debounceTimerRef.current) {
              clearTimeout(debounceTimerRef.current);
            }
            debounceTimerRef.current = setTimeout(() => {
              debounceTimerRef.current = null;
              commitExcludes(nextText);
            }, 400);
          }}
          onBlur={(event) => {
            commitExcludes(event.target.value);
            setExcludeDraft(null);
          }}
          className="w-full resize-y rounded-lg border bg-background/70 px-3 py-2 font-mono text-xs leading-relaxed text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl border bg-card/40 px-4 py-3.5">
        <div className="min-w-0 flex-1 space-y-0.5">
          <span className="block text-sm font-medium text-foreground">
            {t("settings.backup.historyStorageHeading")}
          </span>
          <span className="block text-xs leading-relaxed text-muted-foreground">
            {!backup.activeVaultPath
              ? t("settings.backup.noVaultOpen")
              : historyStats && historyStats.vaultSnapshotCount > 0
                ? t("settings.backup.historyStorageMeta", {
                    snapshots: historyStats.vaultSnapshotCount,
                    notes: historyStats.vaultStreamCount,
                    size: formatArchiveSize(historyStats.vaultSizeBytes),
                  })
                : t("settings.backup.historyStorageEmpty")}
          </span>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={
            !backup.activeVaultPath ||
            clearingHistory ||
            !historyStats ||
            historyStats.vaultSnapshotCount === 0
          }
          onClick={onClearVaultHistory}
          className="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
        >
          {clearingHistory ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Trash2 className="size-3.5" />
          )}
          <span>{t("settings.backup.clearHistory")}</span>
        </Button>
      </div>
    </div>
  );
}

export function SettingsModal({
  activeSection,
  preferences,
  themePreference,
  activeTheme,
  updater,
  backup,
  historyStats,
  clearingHistory,
  onSelectSection,
  onUpdate,
  onSelectTheme,
  onToggleFollowSystem,
  onReset,
  onCheckForUpdates,
  onInstallUpdate,
  onOpenReleasePage,
  onRunManualBackup,
  onUpdateBackupSettings,
  onPickBackupDirectory,
  onResetBackupDirectory,
  onResetBackupExcludes,
  onRevealBackupDirectory,
  onClearVaultHistory,
  onClose,
}: {
  activeSection: SettingsSectionId;
  preferences: EditorPreferences;
  themePreference: ThemePreference;
  activeTheme: ThemePreset;
  updater: UpdaterState;
  backup: BackupState;
  historyStats: HistoryStorageStats | null;
  clearingHistory: boolean;
  onSelectSection: (section: SettingsSectionId) => void;
  onUpdate: (patch: Partial<EditorPreferences>) => void;
  onSelectTheme: (id: ThemeId) => void;
  onToggleFollowSystem: (follow: boolean) => void;
  onReset: () => void;
  onCheckForUpdates: () => void;
  onInstallUpdate: () => void;
  onOpenReleasePage: () => void;
  onRunManualBackup: () => void;
  onUpdateBackupSettings: (patch: Partial<BackupSettings>) => Promise<boolean>;
  onPickBackupDirectory: () => void;
  onResetBackupDirectory: () => void;
  onResetBackupExcludes: () => void;
  onRevealBackupDirectory: () => void;
  onClearVaultHistory: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const backdropDismiss = useBackdropDismiss(onClose);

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
  const hasUpdateBadge = Boolean(
    updater.status === "available" && updater.available,
  );
  const activeSectionMeta =
    SETTINGS_SECTIONS.find((s) => s.id === activeSection) ??
    SETTINGS_SECTIONS[0];

  return (
    <div
      className="print-hide fixed inset-0 z-[60] flex items-center justify-center bg-black/35 p-6"
      onPointerDown={backdropDismiss.onPointerDown}
      onClick={backdropDismiss.onClick}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
        className="flex h-[min(560px,84vh)] w-full max-w-[760px] overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-2xl"
      >
        <aside className="flex w-52 shrink-0 flex-col justify-between border-r bg-sidebar/65 p-3 select-none">
          <div className="space-y-3">
            <div className="px-2.5 pt-1.5 pb-0.5">
              <h2 className="text-sm font-semibold tracking-tight text-foreground">
                {t("settings.title")}
              </h2>
            </div>

            <nav
              role="tablist"
              aria-orientation="vertical"
              aria-label={t("settings.title")}
              className="flex flex-col gap-0.5"
            >
              {SETTINGS_SECTIONS.map((section, index) => {
                const Icon = section.icon;
                const selected = activeSection === section.id;
                return (
                  <button
                    key={section.id}
                    ref={(el) => {
                      tabRefs.current[index] = el;
                    }}
                    type="button"
                    role="tab"
                    tabIndex={selected ? 0 : -1}
                    aria-selected={selected}
                    onPointerDown={(event) => {
                      if (event.button === 0) {
                        onSelectSection(section.id);
                      }
                    }}
                    onClick={() => onSelectSection(section.id)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "ArrowDown" ||
                        event.key === "ArrowRight"
                      ) {
                        event.preventDefault();
                        const next = (index + 1) % SETTINGS_SECTIONS.length;
                        tabRefs.current[next]?.focus();
                        onSelectSection(SETTINGS_SECTIONS[next].id);
                      } else if (
                        event.key === "ArrowUp" ||
                        event.key === "ArrowLeft"
                      ) {
                        event.preventDefault();
                        const prev =
                          (index - 1 + SETTINGS_SECTIONS.length) %
                          SETTINGS_SECTIONS.length;
                        tabRefs.current[prev]?.focus();
                        onSelectSection(SETTINGS_SECTIONS[prev].id);
                      }
                    }}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
                      selected
                        ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-2xs"
                        : "text-sidebar-foreground/75 hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground active:bg-sidebar-accent/80",
                    )}
                  >
                    <Icon
                      className={cn(
                        "pointer-events-none size-4 shrink-0",
                        selected ? "text-primary" : "text-muted-foreground",
                      )}
                    />
                    <span className="pointer-events-none min-w-0 flex-1 truncate">
                      {t(section.labelKey)}
                    </span>
                    {section.id === "updates" && hasUpdateBadge && (
                      <span className="pointer-events-none size-2 shrink-0 rounded-full bg-primary" />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="space-y-2 border-t pt-3">
            <button
              type="button"
              disabled={isDefault}
              onClick={onReset}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-40"
            >
              <RotateCcw className="size-3.5 shrink-0" />
              <span className="truncate">{t("settings.resetDefaults")}</span>
            </button>
            <p className="px-2.5 text-[11px] text-muted-foreground/80">
              {t("settings.savedAutomatically")}
            </p>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col bg-popover">
          <div className="flex h-14 shrink-0 items-center justify-between border-b px-6">
            <h3 className="text-[15px] font-semibold tracking-tight text-foreground">
              {t(activeSectionMeta.labelKey)}
            </h3>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground hover:text-foreground"
              aria-label={t("settings.closeAriaLabel")}
              onClick={onClose}
            >
              <X className="size-4" />
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5">
            {activeSection === "general" && (
              <div className="space-y-5">
                <div className="overflow-hidden rounded-xl border bg-card/40">
                  <SegmentedRow
                    label={t("settings.general.language")}
                    value={currentLanguage}
                    options={languageOptions}
                    onChange={(language) => void changeLanguage(language)}
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-4 px-1">
                    <span className="text-sm font-medium text-foreground">
                      {t("theme.heading")}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={themePreference.followSystem}
                      onClick={() =>
                        onToggleFollowSystem(!themePreference.followSystem)
                      }
                      className="inline-flex items-center gap-2.5 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                    >
                      <span>{t("theme.followSystem")}</span>
                      <SwitchThumb checked={themePreference.followSystem} />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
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
              </div>
            )}

            {activeSection === "typography" && (
              <div className="divide-y overflow-hidden rounded-xl border bg-card/40">
                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <span className="text-sm font-medium text-foreground">
                    {t("settings.typography.fontSize")}
                  </span>
                  <div className="flex items-center gap-2.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-7"
                      disabled={preferences.fontSize <= MIN_FONT_SIZE}
                      onClick={() =>
                        onUpdate({
                          fontSize: stepFontSize(preferences.fontSize, -1),
                        })
                      }
                    >
                      <Minus className="size-3.5" />
                    </Button>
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
                      className="w-36 accent-primary"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-7"
                      disabled={preferences.fontSize >= MAX_FONT_SIZE}
                      onClick={() =>
                        onUpdate({
                          fontSize: stepFontSize(preferences.fontSize, 1),
                        })
                      }
                    >
                      <Plus className="size-3.5" />
                    </Button>
                    <span className="w-11 text-right font-mono text-sm font-medium text-foreground">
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
              </div>
            )}

            {activeSection === "writing" && (
              <div className="divide-y overflow-hidden rounded-xl border bg-card/40">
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
              </div>
            )}

            {activeSection === "codeAndMarkdown" && (
              <div className="divide-y overflow-hidden rounded-xl border bg-card/40">
                <ToggleRow
                  label={t("settings.codeAndMarkdown.codeLineNumbers")}
                  description={t(
                    "settings.codeAndMarkdown.codeLineNumbersDesc",
                  )}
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
              </div>
            )}

            {activeSection === "backup" && (
              <BackupSectionPanel
                backup={backup}
                historyStats={historyStats}
                clearingHistory={clearingHistory}
                onRunManualBackup={onRunManualBackup}
                onUpdateBackupSettings={onUpdateBackupSettings}
                onPickBackupDirectory={onPickBackupDirectory}
                onResetBackupDirectory={onResetBackupDirectory}
                onResetBackupExcludes={onResetBackupExcludes}
                onRevealBackupDirectory={onRevealBackupDirectory}
                onClearVaultHistory={onClearVaultHistory}
              />
            )}

            {activeSection === "updates" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-4 rounded-xl border bg-card/40 px-4 py-4">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-sm font-medium text-foreground">
                      {t("app.brand")}
                      {updater.currentVersion
                        ? ` v${updater.currentVersion}`
                        : ""}
                    </span>
                    <span className="block text-xs leading-relaxed text-muted-foreground">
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
                              : updater.status === "available" &&
                                  updater.available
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

                  <div className="flex shrink-0 items-center gap-2">
                    {updater.status === "available" &&
                    updater.available &&
                    updater.available.mode === "install" &&
                    !updater.fallbackToDownload ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-8 px-3 text-xs"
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
                            className="h-8 px-3 text-xs"
                            onClick={onInstallUpdate}
                          >
                            {t("common.retry")}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-8 gap-1.5 px-3 text-xs"
                          onClick={onOpenReleasePage}
                        >
                          <span>{t("common.download")}</span>
                          <ExternalLink className="size-3.5" />
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 px-3 text-xs"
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
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="size-3.5" />
                        )}
                        <span>{t("settings.updates.checkForUpdates")}</span>
                      </Button>
                    )}
                  </div>
                </div>

                {updaterErrorText && (
                  <p className="rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-xs break-words text-destructive">
                    {updaterErrorText}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
