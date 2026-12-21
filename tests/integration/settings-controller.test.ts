import { describe, expect, it, vi } from "vitest";
import { SettingsController } from "@/features/settings/settings-controller";
import {
  RELEASES_LATEST_URL,
  UpdaterController,
  type UpdaterDeps,
} from "@/features/settings/updater-controller";
import { DEFAULT_PREFERENCES } from "@/lib/preferences";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createFakeUpdater(overrides: Partial<UpdaterDeps> = {}) {
  const defaultCheck = vi.fn(async () => null);
  const checkUpdate = overrides.checkUpdate ?? defaultCheck;
  const updater = new UpdaterController({
    isTauriRuntime: () => true,
    getCapability: async () => ({
      currentVersion: "0.1.0",
      mode: "download",
      releaseUrl: RELEASES_LATEST_URL,
    }),
    relaunchApp: async () => {},
    openExternalUrl: async () => {},
    ...overrides,
    checkUpdate,
  });
  return { updater, checkUpdate };
}

describe("SettingsController", () => {
  it("hydrates preferences & theme on start, syncs typography + native window theme, and reacts to system dark mode", async () => {
    const storage = createMemoryStorage();
    let systemDarkCallback: ((dark: boolean) => void) | null = null;
    const applyTypography = vi.fn();
    const applyTheme = vi.fn();
    const syncNativeWindowTheme = vi.fn(async () => {});
    const { updater } = createFakeUpdater();

    const controller = new SettingsController({
      storage,
      getInitialSystemDark: () => false,
      observeSystemDark: (cb) => {
        systemDarkCallback = cb;
        return () => {
          systemDarkCallback = null;
        };
      },
      applyTypography,
      applyTheme,
      syncNativeWindowTheme,
      updater,
      startupCheckDelayMs: null,
    });

    expect(controller.getState().activeTheme.id).toBe("xuan");
    expect(controller.getState().preferences).toEqual(DEFAULT_PREFERENCES);

    controller.start();
    // Second start() is idempotent.
    controller.start();
    expect(applyTypography).toHaveBeenCalledTimes(1);
    expect(applyTheme).toHaveBeenCalledTimes(1);
    expect(syncNativeWindowTheme).toHaveBeenCalledWith("xuan", true);

    // Follow-system reacts when OS switches to dark mode.
    systemDarkCallback!(true);
    expect(controller.getState().systemDark).toBe(true);
    expect(controller.getState().activeTheme.id).toBe("slate");
    expect(syncNativeWindowTheme).toHaveBeenLastCalledWith("slate", true);

    // Selecting an explicit theme disables followSystem and pins that preset.
    controller.selectTheme("porcelain");
    expect(controller.getState().themePreference.followSystem).toBe(false);
    expect(controller.getState().activeTheme.id).toBe("porcelain");
    expect(syncNativeWindowTheme).toHaveBeenLastCalledWith("porcelain", false);

    // OS dark mode changes while pinned do not override the explicit theme.
    const callsBeforeOsFlip = applyTheme.mock.calls.length;
    systemDarkCallback!(false);
    expect(controller.getState().activeTheme.id).toBe("porcelain");
    expect(applyTheme).toHaveBeenCalledTimes(callsBeforeOsFlip);

    // Re-enabling followSystem resolves against current systemDark (false -> light -> porcelain).
    controller.setFollowSystem(true);
    expect(controller.getState().themePreference.followSystem).toBe(true);
    expect(controller.getState().activeTheme.id).toBe("porcelain");

    // Preferences update & reset persist to storage and apply typography.
    controller.updatePreferences({ fontSize: 20, autoCjkSpacing: true });
    expect(controller.getState().preferences.fontSize).toBe(20);
    expect(controller.getState().preferences.autoCjkSpacing).toBe(true);
    expect(applyTypography).toHaveBeenLastCalledWith(
      expect.objectContaining({ fontSize: 20, autoCjkSpacing: true }),
    );

    controller.resetPreferences();
    expect(controller.getState().preferences).toEqual(DEFAULT_PREFERENCES);

    // Modal visibility and targeted section routing work cleanly.
    expect(controller.getState().settingsOpen).toBe(false);
    expect(controller.getState().settingsSection).toBe("general");
    controller.openSettings("updates");
    expect(controller.getState().settingsOpen).toBe(true);
    expect(controller.getState().settingsSection).toBe("updates");
    controller.setSettingsSection("writing");
    expect(controller.getState().settingsSection).toBe("writing");
    controller.setSettingsOpen(false);
    expect(controller.getState().settingsOpen).toBe(false);
    controller.toggleSettingsOpen();
    expect(controller.getState().settingsOpen).toBe(true);
    expect(controller.getState().settingsSection).toBe("general");
    controller.setSettingsOpen(false);
    expect(controller.getState().settingsOpen).toBe(false);

    controller.dispose();
    expect(systemDarkCallback).toBeNull();
  });

  it("forwards updater state transitions and schedules silent startup check", async () => {
    vi.useFakeTimers();
    try {
      const { updater, checkUpdate } = createFakeUpdater({
        checkUpdate: vi.fn(async () => ({
          version: "0.2.0",
          currentVersion: "0.1.0",
          download: async () => {},
          install: async () => {},
          close: async () => {},
        })),
      });

      const controller = new SettingsController({
        storage: createMemoryStorage(),
        getInitialSystemDark: () => false,
        observeSystemDark: () => () => {},
        applyTypography: () => {},
        applyTheme: () => {},
        syncNativeWindowTheme: async () => {},
        updater,
        startupCheckDelayMs: 3000,
      });

      controller.start();
      expect(checkUpdate).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(3000);
      expect(checkUpdate).toHaveBeenCalledTimes(1);
      expect(controller.getState().updater.status).toBe("available");
      expect(controller.getState().updater.available?.version).toBe("0.2.0");

      controller.dismissUpdateBanner();
      expect(controller.getState().updater.dismissedVersion).toBe("0.2.0");

      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("survives React StrictMode effect mount -> cleanup -> remount cycles without losing subscriptions", () => {
    let systemDarkCallback: ((dark: boolean) => void) | null = null;
    const { updater } = createFakeUpdater();
    const controller = new SettingsController({
      storage: createMemoryStorage(),
      getInitialSystemDark: () => false,
      observeSystemDark: (cb) => {
        systemDarkCallback = cb;
        return () => {
          systemDarkCallback = null;
        };
      },
      applyTypography: () => {},
      applyTheme: () => {},
      syncNativeWindowTheme: async () => {},
      updater,
      startupCheckDelayMs: null,
    });

    const stopFirstMount = controller.start();
    expect(systemDarkCallback).not.toBeNull();
    stopFirstMount();
    expect(systemDarkCallback).toBeNull();

    const stopSecondMount = controller.start();
    expect(systemDarkCallback).not.toBeNull();
    systemDarkCallback!(true);
    expect(controller.getState().activeTheme.id).toBe("slate");

    stopSecondMount();
    controller.dispose();
  });
});
