import { describe, expect, it, vi } from "vitest";
import {
  RELEASES_LATEST_URL,
  UpdaterController,
  type InstallSafetyGate,
  type UpdateCapability,
  type UpdateHandle,
  type UpdaterDeps,
} from "@/features/settings/updater-controller";

function createFakeHandle(
  overrides: Partial<UpdateHandle> = {},
): UpdateHandle & {
  downloadSpy: ReturnType<typeof vi.fn>;
  installSpy: ReturnType<typeof vi.fn>;
  closeSpy: ReturnType<typeof vi.fn>;
} {
  const downloadSpy = vi.fn(async (onEvent?: (event: unknown) => void) => {
    onEvent?.({ event: "Started", data: { contentLength: 1000 } });
    onEvent?.({ event: "Progress", data: { chunkLength: 400 } });
    onEvent?.({ event: "Progress", data: { chunkLength: 600 } });
    onEvent?.({ event: "Finished" });
  });
  const installSpy = vi.fn(async () => {});
  const closeSpy = vi.fn(async () => {});

  return {
    version: "0.2.0",
    currentVersion: "0.1.0",
    body: "Release notes",
    download: downloadSpy as unknown as UpdateHandle["download"],
    install: installSpy,
    close: closeSpy,
    ...overrides,
    downloadSpy,
    installSpy,
    closeSpy,
  };
}

function createDeps(
  capability: UpdateCapability,
  overrides: Partial<UpdaterDeps> = {},
): UpdaterDeps & {
  relaunchSpy: ReturnType<typeof vi.fn>;
  openUrlSpy: ReturnType<typeof vi.fn>;
} {
  const relaunchSpy = vi.fn(async () => {});
  const openUrlSpy = vi.fn(async () => {});
  return {
    isTauriRuntime: () => true,
    getCapability: async () => capability,
    checkUpdate: async () => null,
    relaunchApp: relaunchSpy,
    openExternalUrl: openUrlSpy,
    ...overrides,
    relaunchSpy,
    openUrlSpy,
  };
}

function createGate(
  overrides: Partial<InstallSafetyGate> = {},
): InstallSafetyGate {
  return {
    hasConflict: () => false,
    flushAllPendingSaves: async () => {},
    hasUnsavedChanges: () => false,
    ...overrides,
  };
}

describe("UpdaterController", () => {
  it("silently ignores network failures during startup checks and reports them on manual checks", async () => {
    const deps = createDeps(
      {
        currentVersion: "0.1.0",
        mode: "install",
        releaseUrl: RELEASES_LATEST_URL,
      },
      {
        checkUpdate: async () => {
          throw new Error("Network offline");
        },
      },
    );
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: true });
    expect(controller.getState().status).toBe("idle");
    expect(controller.getState().error).toBeNull();

    await controller.checkForUpdates({ silent: false });
    expect(controller.getState().status).toBe("error");
    expect(controller.getState().error).toBe("Network offline");
  });

  it("reports up-to-date on manual check when no newer release exists", async () => {
    const deps = createDeps({
      currentVersion: "0.1.0",
      mode: "download",
      releaseUrl: RELEASES_LATEST_URL,
    });
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: false });
    expect(controller.getState().status).toBe("up-to-date");
    expect(controller.getState().available).toBeNull();
  });

  it("releases the native handle and opens GitHub Releases on download-only platforms", async () => {
    const handle = createFakeHandle();
    const deps = createDeps(
      {
        currentVersion: "0.1.0",
        mode: "download",
        releaseUrl: RELEASES_LATEST_URL,
      },
      { checkUpdate: async () => handle },
    );
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: true });
    expect(controller.getState().status).toBe("available");
    expect(controller.getState().available?.mode).toBe("download");
    expect(handle.closeSpy).toHaveBeenCalledTimes(1);

    await controller.installAndRelaunch(createGate());
    expect(deps.openUrlSpy).toHaveBeenCalledWith(RELEASES_LATEST_URL);
    expect(handle.downloadSpy).not.toHaveBeenCalled();
    expect(handle.installSpy).not.toHaveBeenCalled();
    expect(deps.relaunchSpy).not.toHaveBeenCalled();
  });

  it("downloads, flushes pending saves, installs, and relaunches in strict order", async () => {
    const order: string[] = [];
    const handle = createFakeHandle({
      download: async (onEvent) => {
        order.push("download");
        onEvent?.({ event: "Started", data: { contentLength: 200 } });
        onEvent?.({ event: "Progress", data: { chunkLength: 200 } });
        onEvent?.({ event: "Finished" });
      },
      install: async () => {
        order.push("install");
      },
    });
    const deps = createDeps(
      {
        currentVersion: "0.1.0",
        mode: "install",
        releaseUrl: RELEASES_LATEST_URL,
      },
      {
        checkUpdate: async () => handle,
        relaunchApp: async () => {
          order.push("relaunch");
        },
      },
    );
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: true });
    await controller.installAndRelaunch(
      createGate({
        flushAllPendingSaves: async () => {
          order.push("flush");
        },
      }),
    );

    expect(order).toEqual(["download", "flush", "install", "relaunch"]);
    expect(controller.getState().downloadedBytes).toBe(200);
    expect(controller.getState().totalBytes).toBe(200);
  });

  it("blocks install when a document conflict exists and allows retry without re-downloading", async () => {
    let conflict = false;
    const handle = createFakeHandle();
    const deps = createDeps(
      {
        currentVersion: "0.1.0",
        mode: "install",
        releaseUrl: RELEASES_LATEST_URL,
      },
      { checkUpdate: async () => handle },
    );
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: true });

    // Simulate an external conflict detected while flushing pending edits.
    await controller.installAndRelaunch(
      createGate({
        hasConflict: () => conflict,
        flushAllPendingSaves: async () => {
          conflict = true;
        },
      }),
    );

    expect(handle.downloadSpy).toHaveBeenCalledTimes(1);
    expect(handle.installSpy).not.toHaveBeenCalled();
    expect(deps.relaunchSpy).not.toHaveBeenCalled();
    expect(controller.getState().status).toBe("available");
    expect(controller.getState().fallbackToDownload).toBe(false);
    expect(controller.getState().error).toMatch(/conflict/i);

    // After the user resolves the conflict, retry installs immediately without downloading again.
    conflict = false;
    await controller.installAndRelaunch(
      createGate({ hasConflict: () => false }),
    );

    expect(handle.downloadSpy).toHaveBeenCalledTimes(1);
    expect(handle.installSpy).toHaveBeenCalledTimes(1);
    expect(deps.relaunchSpy).toHaveBeenCalledTimes(1);
  });

  it("falls back to GitHub Release download when in-place install fails", async () => {
    const handle = createFakeHandle({
      install: async () => {
        throw new Error("Permission denied replacing app bundle");
      },
    });
    const deps = createDeps(
      {
        currentVersion: "0.1.0",
        mode: "install",
        releaseUrl: RELEASES_LATEST_URL,
      },
      { checkUpdate: async () => handle },
    );
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: true });
    expect(controller.getState().fallbackToDownload).toBe(false);

    await controller.installAndRelaunch(createGate());
    expect(controller.getState().status).toBe("available");
    expect(controller.getState().fallbackToDownload).toBe(true);
    expect(controller.getState().error).toContain("Permission denied");
    expect(deps.relaunchSpy).not.toHaveBeenCalled();

    await controller.openReleasePage();
    expect(deps.openUrlSpy).toHaveBeenCalledWith(RELEASES_LATEST_URL);
  });

  it("blocks install if pending saves still remain dirty after flush", async () => {
    const handle = createFakeHandle();
    const deps = createDeps(
      {
        currentVersion: "0.1.0",
        mode: "install",
        releaseUrl: RELEASES_LATEST_URL,
      },
      { checkUpdate: async () => handle },
    );
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: true });
    await controller.installAndRelaunch(
      createGate({
        hasUnsavedChanges: () => true,
      }),
    );

    expect(handle.installSpy).not.toHaveBeenCalled();
    expect(deps.relaunchSpy).not.toHaveBeenCalled();
    expect(controller.getState().error).toMatch(/could not save/i);
  });

  it("tracks banner dismissal per version and restores banner on manual re-check", async () => {
    const handle = createFakeHandle();
    const deps = createDeps(
      {
        currentVersion: "0.1.0",
        mode: "download",
        releaseUrl: RELEASES_LATEST_URL,
      },
      { checkUpdate: async () => handle },
    );
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: true });
    controller.dismissBanner();
    expect(controller.getState().dismissedVersion).toBe("0.2.0");

    await controller.checkForUpdates({ silent: false });
    expect(controller.getState().dismissedVersion).toBeNull();
  });

  it("preserves already-downloaded handle and banner dismissal on silent hourly re-checks, while surfacing newer versions", async () => {
    const firstHandle = createFakeHandle({ version: "0.2.0" });
    const duplicateHandle = createFakeHandle({ version: "0.2.0" });
    const newerHandle = createFakeHandle({ version: "0.3.0" });
    const queue = [firstHandle, duplicateHandle, newerHandle];

    const deps = createDeps(
      {
        currentVersion: "0.1.0",
        mode: "install",
        releaseUrl: RELEASES_LATEST_URL,
      },
      { checkUpdate: async () => queue.shift() ?? null },
    );
    const controller = new UpdaterController(deps);

    await controller.checkForUpdates({ silent: true });
    // Download 0.2.0 but pause before install due to a document conflict.
    await controller.installAndRelaunch(
      createGate({
        hasConflict: () => false,
        hasUnsavedChanges: () => true,
      }),
    );
    expect(firstHandle.downloadSpy).toHaveBeenCalledTimes(1);
    controller.dismissBanner();
    expect(controller.getState().dismissedVersion).toBe("0.2.0");

    // Silent hourly re-check returning same 0.2.0 keeps dismissal, error state, and reuses downloaded handle.
    await controller.checkForUpdates({ silent: true });
    expect(duplicateHandle.closeSpy).toHaveBeenCalledTimes(1);
    expect(firstHandle.closeSpy).not.toHaveBeenCalled();
    expect(controller.getState().dismissedVersion).toBe("0.2.0");
    expect(controller.getState().errorKey).toBeNull();

    // Silent hourly re-check discovering newer 0.3.0 swaps handle and surfaces new version.
    await controller.checkForUpdates({ silent: true });
    expect(firstHandle.closeSpy).toHaveBeenCalledTimes(1);
    expect(controller.getState().available?.version).toBe("0.3.0");
    expect(controller.getState().dismissedVersion).toBe("0.2.0");

    await controller.installAndRelaunch(createGate());
    expect(newerHandle.downloadSpy).toHaveBeenCalledTimes(1);
    expect(newerHandle.installSpy).toHaveBeenCalledTimes(1);
  });
});
