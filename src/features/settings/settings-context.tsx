import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { SettingsModal } from "@/features/settings/settings-modal";
import type { SettingsController } from "@/features/settings/settings-controller";
import { SettingsContext } from "@/features/settings/use-settings";
import { useStore } from "@/hooks/use-store";
import { i18n } from "@/i18n";
import { formatArchiveSize } from "@/lib/backup";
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

  const modalSlice = useStore(controller, (state) => ({
    settingsOpen: state.settingsOpen,
    settingsSection: state.settingsSection,
    preferences: state.preferences,
    themePreference: state.themePreference,
    activeTheme: state.activeTheme,
    updater: state.updater,
    backup: state.backup,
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
          onClose={() => controller.setSettingsOpen(false)}
        />
      )}
    </SettingsContext.Provider>
  );
}
