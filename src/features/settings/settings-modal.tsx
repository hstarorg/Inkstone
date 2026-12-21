import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";
import {
  Archive,
  Code2,
  DownloadCloud,
  Palette,
  PenLine,
  RotateCcw,
  Type,
  X,
} from "lucide-react";
import {
  AppTabs,
  AppTabsContent,
  SidebarTabsList,
  SidebarTabsTrigger,
} from "@/components/navigation-tabs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import type { HistoryStorageStats } from "@/features/history/history-controller";
import type {
  BackupSettings,
  BackupState,
} from "@/features/settings/backup-controller";
import { AppearanceSectionPanel } from "@/features/settings/panels/appearance-panel";
import { BackupSectionPanel } from "@/features/settings/panels/backup-panel";
import {
  CodeAndMarkdownSectionPanel,
  TypographySectionPanel,
  WritingSectionPanel,
} from "@/features/settings/panels/typography-writing-panels";
import { UpdatesSectionPanel } from "@/features/settings/panels/updates-panel";
import type { SettingsSectionId } from "@/features/settings/settings-controller";
import type { UpdaterState } from "@/features/settings/updater-controller";
import { DEFAULT_PREFERENCES, type EditorPreferences } from "@/lib/preferences";
import type { ThemeId, ThemePreference, ThemePreset } from "@/lib/theme";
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
  const { t } = useTranslation();

  const isDefault =
    JSON.stringify(preferences) === JSON.stringify(DEFAULT_PREFERENCES);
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
        <AppTabs
          orientation="vertical"
          value={activeSection}
          onValueChange={(next) => {
            if (next) {
              onSelectSection(next as SettingsSectionId);
            }
          }}
          className="min-h-0 flex-1 flex-row gap-0"
        >
          <aside className="flex w-52 shrink-0 flex-col justify-between border-r bg-sidebar/65 p-3 select-none">
            <div className="space-y-3">
              <div className="px-2.5 pt-1.5 pb-0.5">
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  {t("settings.title")}
                </h2>
              </div>

              <SidebarTabsList aria-label={t("settings.title")}>
                {SETTINGS_SECTIONS.map((section) => {
                  const Icon = section.icon;
                  const selected = activeSection === section.id;
                  return (
                    <SidebarTabsTrigger key={section.id} value={section.id}>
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
                    </SidebarTabsTrigger>
                  );
                })}
              </SidebarTabsList>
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
              <AppTabsContent value="general">
                <AppearanceSectionPanel
                  themePreference={themePreference}
                  activeTheme={activeTheme}
                  onSelectTheme={onSelectTheme}
                  onToggleFollowSystem={onToggleFollowSystem}
                />
              </AppTabsContent>

              <AppTabsContent value="typography">
                <TypographySectionPanel
                  preferences={preferences}
                  onUpdate={onUpdate}
                />
              </AppTabsContent>

              <AppTabsContent value="writing">
                <WritingSectionPanel
                  preferences={preferences}
                  onUpdate={onUpdate}
                />
              </AppTabsContent>

              <AppTabsContent value="codeAndMarkdown">
                <CodeAndMarkdownSectionPanel
                  preferences={preferences}
                  onUpdate={onUpdate}
                />
              </AppTabsContent>

              <AppTabsContent value="backup">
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
              </AppTabsContent>

              <AppTabsContent value="updates">
                <UpdatesSectionPanel
                  updater={updater}
                  onCheckForUpdates={onCheckForUpdates}
                  onInstallUpdate={onInstallUpdate}
                  onOpenReleasePage={onOpenReleasePage}
                />
              </AppTabsContent>
            </div>
          </div>
        </AppTabs>
      </DialogContent>
    </Dialog>
  );
}
