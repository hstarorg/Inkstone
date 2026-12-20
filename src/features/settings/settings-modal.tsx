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
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { SettingsSectionId } from "@/features/settings/settings-controller";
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
    <label className="flex w-full cursor-pointer items-center justify-between gap-6 px-4 py-3.5 text-left transition-colors select-none hover:bg-accent/40">
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-sm font-medium text-foreground">
          {label}
        </span>
        <span className="block text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </span>
      <Switch
        aria-label={label}
        checked={checked}
        onCheckedChange={onChange}
        className="data-unchecked:bg-muted-foreground/25 dark:data-unchecked:bg-white/20 **:data-[slot=switch-thumb]:shadow-xs"
      />
    </label>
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
      <ToggleGroup
        aria-label={label}
        spacing={0.5}
        value={[value]}
        onValueChange={(vals) => {
          const next = vals[0] as T | undefined;
          if (next && next !== value) {
            onChange(next);
          }
        }}
        className="gap-0.5 rounded-lg border bg-muted/50 p-0.5"
      >
        {options.map((opt) => (
          <ToggleGroupItem
            key={opt.value}
            value={opt.value}
            className="h-7 min-w-0 rounded-md px-3 py-1 text-xs font-normal text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-xs data-[state=on]:bg-background data-pressed:bg-background data-pressed:font-medium data-pressed:text-foreground data-pressed:shadow-xs"
          >
            {opt.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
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

        <Textarea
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
          className="field-sizing-fixed resize-y bg-background/70 px-3 py-2 font-mono text-xs leading-relaxed md:text-xs dark:bg-background/70"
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
        aria-label={t("settings.title")}
        className="print-hide flex h-[min(560px,84vh)] w-full max-w-[760px] gap-0 overflow-hidden rounded-2xl border p-0 shadow-2xl sm:max-w-[760px]"
      >
        <Tabs
          orientation="vertical"
          value={activeSection}
          onValueChange={(next) => {
            if (next) {
              onSelectSection(next as SettingsSectionId);
            }
          }}
          className="flex min-h-0 min-w-0 flex-1 flex-row gap-0"
        >
          <aside className="flex w-52 shrink-0 flex-col justify-between border-r bg-sidebar/65 p-3 select-none">
            <div className="space-y-3">
              <div className="px-2.5 pt-1.5 pb-0.5">
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  {t("settings.title")}
                </h2>
              </div>

              <TabsList
                aria-orientation="vertical"
                aria-label={t("settings.title")}
                className="flex w-full flex-col items-stretch gap-0.5 bg-transparent p-0"
              >
                {SETTINGS_SECTIONS.map((section) => {
                  const Icon = section.icon;
                  const selected = activeSection === section.id;
                  return (
                    <TabsTrigger
                      key={section.id}
                      value={section.id}
                      className="h-auto w-full flex-none justify-start gap-2.5 rounded-lg border-0 px-2.5 py-2.5 text-left text-[13px] font-normal text-sidebar-foreground/75 hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground active:bg-sidebar-accent/80 data-active:bg-sidebar-accent data-active:font-medium data-active:text-sidebar-accent-foreground group-data-[variant=default]/tabs-list:data-active:shadow-2xs dark:text-sidebar-foreground/75 dark:hover:text-sidebar-accent-foreground dark:data-active:border-transparent dark:data-active:bg-sidebar-accent dark:data-active:text-sidebar-accent-foreground"
                    >
                      <Icon
                        className={cn(
                          "size-4 shrink-0",
                          selected ? "text-primary" : "text-muted-foreground",
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {t(section.labelKey)}
                      </span>
                      {section.id === "updates" && hasUpdateBadge && (
                        <span className="size-2 shrink-0 rounded-full bg-primary" />
                      )}
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </div>

            <div className="space-y-2 border-t pt-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isDefault}
                onClick={onReset}
                className="w-full justify-start gap-2 rounded-lg px-2.5 text-xs font-normal text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                <RotateCcw className="size-3.5 shrink-0" />
                <span className="truncate">{t("settings.resetDefaults")}</span>
              </Button>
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
              <DialogClose
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground hover:text-foreground"
                    aria-label={t("settings.closeAriaLabel")}
                  />
                }
              >
                <X className="size-4" />
              </DialogClose>
            </div>

            <div className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
              <TabsContent value="general" className="space-y-5">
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
                    <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors select-none hover:bg-accent/50 hover:text-foreground">
                      <span>{t("theme.followSystem")}</span>
                      <Switch
                        size="sm"
                        aria-label={t("theme.followSystem")}
                        checked={themePreference.followSystem}
                        onCheckedChange={onToggleFollowSystem}
                        className="data-unchecked:bg-muted-foreground/25 dark:data-unchecked:bg-white/20 **:data-[slot=switch-thumb]:shadow-xs"
                      />
                    </label>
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
              </TabsContent>

              <TabsContent value="typography">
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
                      <Slider
                        min={MIN_FONT_SIZE}
                        max={MAX_FONT_SIZE}
                        step={1}
                        value={[preferences.fontSize]}
                        onValueChange={(val) => {
                          const next = Array.isArray(val) ? val[0] : val;
                          if (typeof next === "number") {
                            onUpdate({ fontSize: next });
                          }
                        }}
                        aria-label={t("settings.typography.fontSize")}
                        className="w-36 shrink-0 data-horizontal:w-36 **:data-[slot=slider-track]:bg-foreground/15 **:data-[slot=slider-track]:data-horizontal:h-1.5 **:data-[slot=slider-thumb]:size-3.5 **:data-[slot=slider-thumb]:shadow-xs"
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
              </TabsContent>

              <TabsContent value="writing">
                <div className="divide-y overflow-hidden rounded-xl border bg-card/40">
                  <ToggleRow
                    label={t("settings.writing.smartTypography")}
                    description={t("settings.writing.smartTypographyDesc")}
                    checked={preferences.smartTypography}
                    onChange={(smartTypography) =>
                      onUpdate({ smartTypography })
                    }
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
                    onChange={(enableSlashMenu) =>
                      onUpdate({ enableSlashMenu })
                    }
                  />
                  <ToggleRow
                    label={t("settings.writing.typewriterFocus")}
                    description={t("settings.writing.typewriterFocusDesc")}
                    checked={preferences.typewriterFocus}
                    onChange={(typewriterFocus) =>
                      onUpdate({ typewriterFocus })
                    }
                  />
                  <ToggleRow
                    label={t("settings.writing.showStats")}
                    description={t("settings.writing.showStatsDesc")}
                    checked={preferences.showStats}
                    onChange={(showStats) => onUpdate({ showStats })}
                  />
                </div>
              </TabsContent>

              <TabsContent value="codeAndMarkdown">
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
                    label={t(
                      "settings.codeAndMarkdown.preserveUntouchedBlocks",
                    )}
                    description={t(
                      "settings.codeAndMarkdown.preserveUntouchedBlocksDesc",
                    )}
                    checked={preferences.preserveUntouchedBlocks}
                    onChange={(preserveUntouchedBlocks) =>
                      onUpdate({ preserveUntouchedBlocks })
                    }
                  />
                </div>
              </TabsContent>

              <TabsContent value="backup">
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
              </TabsContent>

              <TabsContent value="updates" className="space-y-3">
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
              </TabsContent>
            </div>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
