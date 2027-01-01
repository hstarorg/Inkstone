import { describe, expect, it, vi } from "vitest";
import {
  getLocalHourKey,
  msUntilNextLocalHour,
  SettingsController,
} from "@/features/settings/settings-controller";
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

  it("checks for updates at each local top-of-the-hour, catches up on wake across sleep, deduplicates near-boundary launches, and cleans up on stop", async () => {
    vi.useFakeTimers();
    try {
      // Pure helper boundary checks (mid-hour, exact hour, and midnight rollover).
      const midHour = new Date(2027, 0, 2, 9, 30, 0, 0).getTime();
      expect(getLocalHourKey(midHour)).toBe("2027-01-02-09");
      expect(msUntilNextLocalHour(midHour)).toBe(30 * 60 * 1000);
      const exactHour = new Date(2027, 0, 2, 10, 0, 0, 0).getTime();
      expect(msUntilNextLocalHour(exactHour)).toBe(60 * 60 * 1000);
      const beforeMidnight = new Date(2026, 11, 31, 23, 59, 59, 0).getTime();
      expect(getLocalHourKey(beforeMidnight)).toBe("2026-12-31-23");
      expect(msUntilNextLocalHour(beforeMidnight)).toBe(1000);

      // 1. Standard launch at 09:30 -> startup check at 09:30:03, then hourly at 10:00 and 11:00.
      vi.setSystemTime(new Date(2027, 0, 2, 9, 30, 0, 0));
      let wakeCallback: (() => void) | null = null;
      const { updater, checkUpdate } = createFakeUpdater();
      const controller = new SettingsController({
        storage: createMemoryStorage(),
        getInitialSystemDark: () => false,
        observeSystemDark: () => () => {},
        observeWindowWake: (cb) => {
          wakeCallback = cb;
          return () => {
            wakeCallback = null;
          };
        },
        applyTypography: () => {},
        applyTheme: () => {},
        syncNativeWindowTheme: async () => {},
        updater,
        startupCheckDelayMs: 3000,
      });

      const stop = controller.start();
      // Immediate focus right after launch in the same hour must not trigger early.
      wakeCallback!();
      expect(checkUpdate).toHaveBeenCalledTimes(0);

      await vi.advanceTimersByTimeAsync(3000);
      expect(checkUpdate).toHaveBeenCalledTimes(1);

      // Just before 10:00:00 -> still 1 check.
      await vi.advanceTimersByTimeAsync(29 * 60 * 1000 + 56_000);
      expect(checkUpdate).toHaveBeenCalledTimes(1);

      // Exactly at 10:00:00 -> 2nd check fires.
      await vi.advanceTimersByTimeAsync(1000);
      expect(checkUpdate).toHaveBeenCalledTimes(2);

      // Exactly at 11:00:00 -> 3rd check fires.
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(checkUpdate).toHaveBeenCalledTimes(3);

      // 2. Simulate laptop sleep from 11:05 across 12:00..14:00 -> wake at 14:20 catches up once and realigns to 15:00.
      vi.setSystemTime(new Date(2027, 0, 2, 14, 20, 0, 0));
      wakeCallback!();
      await vi.advanceTimersByTimeAsync(0);
      expect(checkUpdate).toHaveBeenCalledTimes(4);

      // Repeated focus in the same 14:xx hour is deduplicated.
      wakeCallback!();
      await vi.advanceTimersByTimeAsync(0);
      expect(checkUpdate).toHaveBeenCalledTimes(4);

      // Realigned timer fires at 15:00:00 (40 min later).
      await vi.advanceTimersByTimeAsync(40 * 60 * 1000);
      expect(checkUpdate).toHaveBeenCalledTimes(5);

      // Stop removes wake listener and timers completely.
      stop();
      expect(wakeCallback).toBeNull();
      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
      expect(checkUpdate).toHaveBeenCalledTimes(5);
      controller.dispose();

      // 3. Launch at 09:59:58 -> 10:00:00 hourly check runs and cancels redundant 10:00:01 startup check.
      vi.setSystemTime(new Date(2027, 0, 2, 9, 59, 58, 0));
      const nearBoundary = createFakeUpdater();
      const boundaryController = new SettingsController({
        storage: createMemoryStorage(),
        getInitialSystemDark: () => false,
        observeSystemDark: () => () => {},
        observeWindowWake: () => () => {},
        applyTypography: () => {},
        applyTheme: () => {},
        syncNativeWindowTheme: async () => {},
        updater: nearBoundary.updater,
        startupCheckDelayMs: 3000,
      });
      boundaryController.start();
      await vi.advanceTimersByTimeAsync(5000);
      expect(nearBoundary.checkUpdate).toHaveBeenCalledTimes(1);
      boundaryController.dispose();

      // 4. Launch at 09:59:50 -> startup check at 09:59:53 skips redundant 10:00:00 check (< 60s), resumes at 11:00:00.
      vi.setSystemTime(new Date(2027, 0, 2, 9, 59, 50, 0));
      const justBefore = createFakeUpdater();
      const justBeforeController = new SettingsController({
        storage: createMemoryStorage(),
        getInitialSystemDark: () => false,
        observeSystemDark: () => () => {},
        observeWindowWake: () => () => {},
        applyTypography: () => {},
        applyTheme: () => {},
        syncNativeWindowTheme: async () => {},
        updater: justBefore.updater,
        startupCheckDelayMs: 3000,
      });
      justBeforeController.start();
      await vi.advanceTimersByTimeAsync(3000);
      expect(justBefore.checkUpdate).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(7000);
      expect(justBefore.checkUpdate).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(justBefore.checkUpdate).toHaveBeenCalledTimes(2);
      justBeforeController.dispose();

      // 5. Offline wake fails silently without consuming the hour bucket; throttled within 60s, then succeeds on retry.
      vi.setSystemTime(new Date(2027, 0, 2, 9, 15, 0, 0));
      let offline = false;
      let retryWake: (() => void) | null = null;
      const flakyCheck = vi.fn(async () => {
        if (offline) throw new Error("Network offline");
        return null;
      });
      const flakyUpdater = createFakeUpdater({ checkUpdate: flakyCheck });
      const flakyController = new SettingsController({
        storage: createMemoryStorage(),
        getInitialSystemDark: () => false,
        observeSystemDark: () => () => {},
        observeWindowWake: (cb) => {
          retryWake = cb;
          return () => {
            retryWake = null;
          };
        },
        applyTypography: () => {},
        applyTheme: () => {},
        syncNativeWindowTheme: async () => {},
        updater: flakyUpdater.updater,
        startupCheckDelayMs: 3000,
      });
      flakyController.start();
      await vi.advanceTimersByTimeAsync(3000);
      expect(flakyCheck).toHaveBeenCalledTimes(1);

      // Wake at 12:20 while Wi-Fi is still offline -> fails, throttles rapid 5s refocus, then succeeds at 12:25 fallback poll.
      offline = true;
      vi.setSystemTime(new Date(2027, 0, 2, 12, 20, 0, 0));
      retryWake!();
      await vi.advanceTimersByTimeAsync(0);
      expect(flakyCheck).toHaveBeenCalledTimes(2);

      offline = false;
      await vi.advanceTimersByTimeAsync(5000);
      retryWake!();
      await vi.advanceTimersByTimeAsync(0);
      expect(flakyCheck).toHaveBeenCalledTimes(2);

      // After 60s cooldown, wake retries and locks hour 12.
      await vi.advanceTimersByTimeAsync(60_000);
      retryWake!();
      await vi.advanceTimersByTimeAsync(0);
      expect(flakyCheck).toHaveBeenCalledTimes(3);

      // Subsequent wake in hour 12 is deduplicated.
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      retryWake!();
      await vi.advanceTimersByTimeAsync(0);
      expect(flakyCheck).toHaveBeenCalledTimes(3);
      flakyController.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
