import {
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useConfirmDialog } from "@/components/confirm-dialog-controller";
import { LazyOverlayBoundary } from "@/components/error-boundary";
import type { SettingsController } from "@/features/settings/settings-controller";
import { SettingsContext } from "@/features/settings/use-settings";
import { useStore } from "@/hooks/use-store";
import { i18n } from "@/i18n";
import {
  formatArchiveSize,
  type InstallSafetyGate,
} from "@/lib/workspace-safety";

const SettingsModal = lazy(() =>
  import("@/features/settings/settings-modal").then((mod) => ({
    default: mod.SettingsModal,
  })),
);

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
  const confirm = useConfirmDialog();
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
    const approved = await confirm({
      title: i18n.t("dialogs.confirm.clearHistoryTitle"),
      description: i18n.t("settings.backup.confirmClearHistory"),
      confirmLabel: i18n.t("settings.backup.clearHistory"),
      variant: "destructive",
    });
    if (!approved) {
      return;
    }
    void controller.clearVaultHistory(() => {
      toastRef.current?.(i18n.t("settings.backup.historyClearedToast"));
    });
  }, [confirm, controller]);

  const contextValue = useMemo(
    () => ({ controller, installUpdate }),
    [controller, installUpdate],
  );

  const modalSlice = useStore(controller, (state) =>
    state.settingsOpen
      ? {
          settingsSection: state.settingsSection,
          preferences: state.preferences,
          themePreference: state.themePreference,
          activeTheme: state.activeTheme,
          updater: state.updater,
          backup: state.backup,
          historyStats: state.historyStats,
          clearingHistory: state.clearingHistory,
        }
      : null,
  );

  return (
    <SettingsContext.Provider value={contextValue}>
      {children}
      {modalSlice && (
        <LazyOverlayBoundary
          resetKey={modalSlice.settingsSection}
          onClose={() => controller.setSettingsOpen(false)}
        >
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
        </LazyOverlayBoundary>
      )}
    </SettingsContext.Provider>
  );
}
