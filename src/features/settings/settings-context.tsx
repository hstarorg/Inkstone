import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { confirm as confirmDialog } from "@tauri-apps/plugin-dialog";
import { SettingsModal } from "@/features/settings/settings-modal";
import type { SettingsController } from "@/features/settings/settings-controller";
import { SettingsContext } from "@/features/settings/use-settings";
import { useStore } from "@/hooks/use-store";
import { i18n } from "@/i18n";
import { formatArchiveSize } from "@/lib/backup";
import { IS_TAURI } from "@/lib/platform";
import type { InstallSafetyGate } from "@/lib/updater";

export function SettingsProvider({
  controller,
  getInstallSafetyGate,
  onToast,
  children,
}: {
  controller: SettingsController;
  getInstallSafetyGate: () => InstallSafetyGate;
  onToast?: (message: string) => void;
  children: ReactNode;
}) {
  const gateRef = useRef(getInstallSafetyGate);
  const toastRef = useRef(onToast);
  useEffect(() => {
    gateRef.current = getInstallSafetyGate;
  }, [getInstallSafetyGate]);
  useEffect(() => {
    toastRef.current = onToast;
  }, [onToast]);

  useEffect(() => {
    return controller.start();
  }, [controller]);

  const installUpdate = useCallback(() => {
    controller.installUpdate(gateRef.current());
  }, [controller]);

  const runManualBackup = useCallback(() => {
    controller.runManualBackup(gateRef.current(), (record) => {
      toastRef.current?.(
        i18n.t("settings.backup.completedToast", {
          size: formatArchiveSize(record.lastSizeBytes),
        }),
      );
    });
  }, [controller]);

  const clearVaultHistory = useCallback(async () => {
    const promptMessage = i18n.t("settings.backup.confirmClearHistory");
    const approved = IS_TAURI
      ? await confirmDialog(promptMessage, { kind: "warning" })
      : typeof window !== "undefined"
        ? window.confirm(promptMessage)
        : true;
    if (!approved) {
      return;
    }
    void controller.clearVaultHistory(() => {
      toastRef.current?.(i18n.t("settings.backup.historyClearedToast"));
    });
  }, [controller]);

  const modalSlice = useStore(controller, (state) => ({
    settingsOpen: state.settingsOpen,
    settingsSection: state.settingsSection,
    preferences: state.preferences,
    themePreference: state.themePreference,
    activeTheme: state.activeTheme,
    updater: state.updater,
    backup: state.backup,
    historyStats: state.historyStats,
    clearingHistory: state.clearingHistory,
  }));

  return (
    <SettingsContext.Provider value={{ controller, installUpdate }}>
      {children}
      {modalSlice.settingsOpen && (
        <SettingsModal
          activeSection={modalSlice.settingsSection}
          preferences={modalSlice.preferences}
          themePreference={modalSlice.themePreference}
          activeTheme={modalSlice.activeTheme}
          updater={modalSlice.updater}
          backup={modalSlice.backup}
          historyStats={modalSlice.historyStats}
          clearingHistory={modalSlice.clearingHistory}
          onSelectSection={controller.setSettingsSection}
          onUpdate={controller.updatePreferences}
          onSelectTheme={controller.selectTheme}
          onToggleFollowSystem={controller.setFollowSystem}
          onReset={controller.resetPreferences}
          onCheckForUpdates={() =>
            controller.checkForUpdates({ silent: false })
          }
          onInstallUpdate={installUpdate}
          onOpenReleasePage={controller.openReleasePage}
          onRunManualBackup={runManualBackup}
          onUpdateBackupSettings={controller.updateBackupSettings}
          onPickBackupDirectory={controller.pickBackupDirectory}
          onResetBackupDirectory={controller.resetBackupDirectory}
          onResetBackupExcludes={controller.resetBackupExcludes}
          onRevealBackupDirectory={controller.revealBackupDirectory}
          onClearVaultHistory={clearVaultHistory}
          onClose={() => controller.setSettingsOpen(false)}
        />
      )}
    </SettingsContext.Provider>
  );
}
