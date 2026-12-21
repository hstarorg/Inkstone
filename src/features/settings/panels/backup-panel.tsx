import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Archive,
  FolderOpen,
  Info,
  Loader2,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { CompactTextarea } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import type { HistoryStorageStats } from "@/features/history/history-controller";
import {
  areDefaultExcludePatterns,
  BACKUP_INTERVAL_OPTIONS,
  formatExcludePatternsInput,
  parseExcludePatternsInput,
  RETENTION_COUNT_OPTIONS,
  type BackupInterval,
  type BackupSettings,
  type BackupState,
  type RetentionCount,
} from "@/features/settings/backup-controller";
import { SegmentedRow } from "@/features/settings/settings-primitives";
import { formatArchiveSize } from "@/lib/workspace-safety";

export function BackupSectionPanel({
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
  const pendingDraftRef = useRef<string | null>(null);

  const commitExcludes = async (rawText: string): Promise<boolean> => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    pendingDraftRef.current = null;
    const parsed = parseExcludePatternsInput(rawText);
    if (
      JSON.stringify(parsed) !== JSON.stringify(backup.settings.excludePatterns)
    ) {
      return onUpdateBackupSettings({ excludePatterns: parsed });
    }
    return true;
  };

  const commitExcludesRef = useRef(commitExcludes);
  useEffect(() => {
    commitExcludesRef.current = commitExcludes;
  });

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        if (pendingDraftRef.current !== null) {
          void commitExcludesRef.current(pendingDraftRef.current);
        }
      }
    };
  }, []);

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
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (debounceTimerRef.current) {
                clearTimeout(debounceTimerRef.current);
                debounceTimerRef.current = null;
              }
              pendingDraftRef.current = null;
              setExcludeDraft(null);
              onResetBackupExcludes();
            }}
            className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            <span>{t("settings.backup.restoreDefaultExcludes")}</span>
          </Button>
        </div>

        <CompactTextarea
          value={excludeDraft ?? committedText}
          aria-label={t("settings.backup.excludesAriaLabel")}
          spellCheck={false}
          rows={6}
          onFocus={() => setExcludeDraft((curr) => curr ?? committedText)}
          onChange={(event) => {
            const nextText = event.target.value;
            setExcludeDraft(nextText);
            pendingDraftRef.current = nextText;
            if (debounceTimerRef.current) {
              clearTimeout(debounceTimerRef.current);
            }
            debounceTimerRef.current = setTimeout(() => {
              debounceTimerRef.current = null;
              void commitExcludes(nextText);
            }, 400);
          }}
          onBlur={(event) => {
            const blurredText = event.target.value;
            void commitExcludes(blurredText).then((ok) => {
              if (ok) {
                setExcludeDraft((curr) => (curr === blurredText ? null : curr));
              }
            });
          }}
          className="resize-y px-3 py-2 font-mono leading-relaxed"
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
