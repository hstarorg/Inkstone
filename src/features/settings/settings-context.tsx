import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { SettingsModal } from "@/features/settings/settings-modal";
import type { SettingsController } from "@/features/settings/settings-controller";
import { SettingsContext } from "@/features/settings/use-settings";
import { useStore } from "@/hooks/use-store";
import type { InstallSafetyGate } from "@/lib/updater";

export function SettingsProvider({
  controller,
  getInstallSafetyGate,
  children,
}: {
  controller: SettingsController;
  getInstallSafetyGate: () => InstallSafetyGate;
  children: ReactNode;
}) {
  const gateRef = useRef(getInstallSafetyGate);
  useEffect(() => {
    gateRef.current = getInstallSafetyGate;
  }, [getInstallSafetyGate]);

  useEffect(() => {
    return controller.start();
  }, [controller]);

  const installUpdate = useCallback(() => {
    controller.installUpdate(gateRef.current());
  }, [controller]);

  const modalSlice = useStore(controller, (state) => ({
    settingsOpen: state.settingsOpen,
    settingsSection: state.settingsSection,
    preferences: state.preferences,
    themePreference: state.themePreference,
    activeTheme: state.activeTheme,
    updater: state.updater,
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
          onClose={() => controller.setSettingsOpen(false)}
        />
      )}
    </SettingsContext.Provider>
  );
}
