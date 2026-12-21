import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import {
  getDataDir,
  getVaultDir,
  resetE2eWorkspace,
} from "./support/e2e-harness";
import {
  assertControlBoxAndStyle,
  assertHorizontalRowLayout,
} from "./support/layout-invariants";

describe("Version History snapshots, inline Diff, deleted-note recovery & ZIP vault backups", () => {
  beforeEach(async () => {
    await resetE2eWorkspace();
  });

  it("captures manual snapshots, renders inline Diff, restores historical and deleted notes, and creates zero-intrusion ZIP vault backups", async () => {
    const vaultDir = getVaultDir();
    const dataDir = getDataDir();

    const journalPath = path.join(vaultDir, "daily-journal.md");
    fs.writeFileSync(
      journalPath,
      "# daily-journal\n\n## Source Section\n\nAppended in CodeMirror source mode.\n",
      "utf8",
    );

    // Move `projects/architecture.md` to Trash through Rust `entry_delete` so its pre-delete snapshot is recorded for recovery.
    await browser.execute(async (vDir: string) => {
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (
              cmd: string,
              args?: Record<string, unknown>,
            ) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;
      await internals.invoke("entry_delete", {
        vault: vDir,
        path: "projects/architecture.md",
      });
    }, vaultDir);

    const journalBtn = await $("aside").$("button=daily-journal");
    await journalBtn.waitForDisplayed({ timeout: 10000 });
    await journalBtn.click();
    await $("h2*=Source Section").waitForDisplayed();

    // 1. Open Version History and save a labeled manual checkpoint of the pre-AI version.
    const historyBtn = await $('button[aria-label="Version history"]');
    await historyBtn.click();

    const historyDialog = await $(
      '[role="dialog"][aria-label="Version history"]',
    );
    await historyDialog.waitForDisplayed();

    const snapshotLabelInput = await historyDialog.$(
      'input[aria-label="Snapshot note (optional, e.g. Before AI edit)…"]',
    );
    await snapshotLabelInput.waitForDisplayed();
    await assertControlBoxAndStyle(
      '[role="dialog"][aria-label="Version history"]',
      {
        label: "HistoryModal dialog",
        minWidth: 760,
        minHeight: 480,
      },
    );
    await assertHorizontalRowLayout(
      '[role="dialog"][aria-label="Version history"] [data-slot="tabs-list"][aria-label="Version history"]',
      '[data-slot="tabs-trigger"]',
      {
        label: "HistoryModal top navigation tabs",
        exactCount: 2,
        minContainerHeight: 26,
        maxContainerHeight: 34,
        minItemWidth: 60,
        minItemHeight: 20,
        maxItemHeight: 30,
      },
    );
    await assertControlBoxAndStyle(
      'input[aria-label="Snapshot note (optional, e.g. Before AI edit)…"]',
      {
        label: "HistoryModal snapshot label input",
        minWidth: 180,
        minHeight: 26,
        maxHeight: 32,
        expectedFontSizePx: 12,
      },
    );
    await snapshotLabelInput.setValue("Pre-AI Baseline");

    const saveSnapshotBtn = await historyDialog.$("button*=Save snapshot");
    await saveSnapshotBtn.click();
    await $("span=Manual").waitForDisplayed({ timeout: 10000 });
    await historyDialog.$("span=Pre-AI Baseline").waitForDisplayed({
      timeout: 5000,
    });

    const closeHistoryBtn = await historyDialog.$(
      'button[aria-label="Close version history"]',
    );
    await closeHistoryBtn.click();
    await historyDialog.waitForDisplayed({ reverse: true });

    // 2. Simulate an external AI rewrite on disk and wait for live reload in the editor.
    fs.writeFileSync(
      journalPath,
      "# daily-journal\n\n## AI Rewritten Section\n\nExternal agent replaced paragraph.\n",
      "utf8",
    );
    await $("h2*=AI Rewritten Section").waitForDisplayed({ timeout: 10000 });

    // 3. Reopen Version History: verify inline diff hunks & detail mode tabs, and restore pre-AI snapshot.
    await browser.execute(() => {
      document
        .querySelector<HTMLButtonElement>(
          'header button[aria-label="Version history"]',
        )
        ?.click();
    });
    const reopenedHistoryDialog = await $(
      '[role="dialog"][aria-label="Version history"]',
    );
    await reopenedHistoryDialog.waitForDisplayed();

    await browser.waitUntil(
      async () =>
        (
          await browser.execute(
            () =>
              document.querySelector(
                '[role="dialog"][aria-label="Version history"]',
              )?.textContent ?? "",
          )
        ).includes("@@ -"),
      {
        timeout: 10000,
        timeoutMsg: "expected inline unified diff hunk header in HistoryModal",
      },
    );

    const restoreVersionBtn = await reopenedHistoryDialog.$(
      "button*=Restore this version",
    );
    expect(await restoreVersionBtn.isEnabled()).toBe(true);
    await assertHorizontalRowLayout(
      '[role="dialog"][aria-label="Version history"] [data-slot="tabs-list"][aria-label="Changes"]',
      '[data-slot="tabs-trigger"]',
      {
        label: "HistoryModal detail mode tabs",
        exactCount: 2,
        minContainerHeight: 26,
        maxContainerHeight: 34,
        minItemWidth: 52,
        minItemHeight: 20,
        maxItemHeight: 30,
      },
    );
    await restoreVersionBtn.click();
    await reopenedHistoryDialog.waitForDisplayed({
      reverse: true,
      timeout: 10000,
    });

    await $("h2*=Source Section").waitForDisplayed({ timeout: 10000 });
    expect(fs.readFileSync(journalPath, "utf8")).toContain(
      "Appended in CodeMirror source mode.",
    );

    // 4. Recover `projects/architecture.md` from the Deleted Notes tab.
    await browser.execute(() => {
      document
        .querySelector<HTMLButtonElement>(
          'header button[aria-label="Version history"]',
        )
        ?.click();
    });
    const deletedHistoryDialog = await $(
      '[role="dialog"][aria-label="Version history"]',
    );
    await deletedHistoryDialog.waitForDisplayed();

    const deletedTab = await deletedHistoryDialog.$(
      'button[role="tab"]*=Deleted notes',
    );
    await deletedTab.click();

    const deletedSearchInput = await deletedHistoryDialog.$(
      'input[placeholder="Search deleted or renamed notes…"]',
    );
    await deletedSearchInput.waitForDisplayed();
    await assertControlBoxAndStyle(
      '[role="dialog"][aria-label="Version history"] [data-slot="input-group"]',
      {
        label: "HistoryModal deleted search InputGroup",
        minWidth: 200,
        minHeight: 30,
        maxHeight: 36,
      },
    );
    await assertControlBoxAndStyle(
      'input[placeholder="Search deleted or renamed notes…"]',
      {
        label: "HistoryModal deleted search InputGroupInput",
        minWidth: 160,
        expectedFontSizePx: 12,
      },
    );
    await deletedSearchInput.setValue("architecture");

    const deletedItemBtn = await deletedHistoryDialog.$(
      "button*=projects/architecture.md",
    );
    await deletedItemBtn.waitForDisplayed({ timeout: 10000 });
    await deletedItemBtn.click();

    const restoreDeletedBtn = await deletedHistoryDialog.$(
      "button*=Restore note",
    );
    await restoreDeletedBtn.waitForDisplayed();
    await restoreDeletedBtn.click();
    await deletedHistoryDialog.waitForDisplayed({
      reverse: true,
      timeout: 10000,
    });

    const restoredArchPath = path.join(vaultDir, "projects", "architecture.md");
    await browser.waitUntil(() => fs.existsSync(restoredArchPath), {
      timeout: 10000,
      timeoutMsg: "expected projects/architecture.md to be restored to disk",
    });
    await $("h1*=Storage Architecture").waitForDisplayed({ timeout: 10000 });

    // 5. Open Preferences -> Backup, verify layout invariants, create `.zip` archive, and verify zero vault intrusion.
    const prefsBtn = await $('button[aria-label="Preferences"]');
    await prefsBtn.click();

    const prefsDialog = await $('[role="dialog"][aria-label="Preferences"]');
    await prefsDialog.waitForDisplayed();

    const backupNavTab = await prefsDialog.$('button[role="tab"]*=Backup');
    await backupNavTab.click();

    const backUpNowBtn = await prefsDialog.$("button*=Back up now");
    await backUpNowBtn.waitForDisplayed();
    await assertHorizontalRowLayout(
      '[role="dialog"][aria-label="Preferences"] [data-slot="toggle-group"][aria-label="Automatic backup"]',
      '[data-slot="toggle-group-item"]',
      {
        label: "SettingsModal Backup schedule SegmentedRow",
        exactCount: 4,
        minContainerHeight: 30,
        maxContainerHeight: 38,
        minItemWidth: 40,
        minItemHeight: 24,
        maxItemHeight: 32,
      },
    );
    await assertHorizontalRowLayout(
      '[role="dialog"][aria-label="Preferences"] [data-slot="toggle-group"][aria-label="Keep latest archives"]',
      '[data-slot="toggle-group-item"]',
      {
        label: "SettingsModal Backup retention SegmentedRow",
        exactCount: 4,
        minContainerHeight: 30,
        maxContainerHeight: 38,
        minItemWidth: 28,
        minItemHeight: 24,
        maxItemHeight: 32,
      },
    );
    await browser.execute(() => {
      document
        .querySelector<HTMLElement>(
          'textarea[aria-label="Excluded backup patterns"]',
        )
        ?.scrollIntoView({ block: "nearest" });
    });
    await assertControlBoxAndStyle(
      'textarea[aria-label="Excluded backup patterns"]',
      {
        label: "SettingsModal Backup excluded patterns Textarea",
        minWidth: 380,
        minHeight: 96,
        expectedFontSizePx: 12,
      },
    );
    await browser.execute(() => {
      const btn = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"][aria-label="Preferences"] button',
        ),
      ).find((el) => el.textContent?.includes("Back up now"));
      btn?.scrollIntoView({ block: "nearest" });
    });
    await backUpNowBtn.click();

    const backupToast = await $('[role="status"]*=Backup saved');
    await backupToast.waitForDisplayed({ timeout: 15000 });

    await browser.waitUntil(
      async () =>
        (
          await browser.execute(
            () =>
              document.querySelector(
                '[role="dialog"][aria-label="Preferences"]',
              )?.textContent ?? "",
          )
        ).includes("Last backup:"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected manual ZIP backup to show Last backup metadata in Preferences",
      },
    );

    const backupPaneText = await browser.execute(
      () =>
        document.querySelector('[role="dialog"][aria-label="Preferences"]')
          ?.textContent ?? "",
    );
    expect(backupPaneText).toContain("snapshots across");

    const clearHistoryTrigger = await prefsDialog.$("button*=Clear history");
    await browser.execute(() => {
      const btn = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"][aria-label="Preferences"] button',
        ),
      ).find((el) => el.textContent?.includes("Clear history"));
      btn?.scrollIntoView({ block: "nearest" });
    });
    await clearHistoryTrigger.click();

    const clearConfirmDialog = await $('[role="alertdialog"]');
    await clearConfirmDialog.waitForDisplayed();
    await assertControlBoxAndStyle('[role="alertdialog"]', {
      label: "ConfirmAlertDialog clear history alertdialog",
      minWidth: 320,
      maxWidth: 480,
      minHeight: 130,
    });
    await assertHorizontalRowLayout(
      '[role="alertdialog"] [data-slot="alert-dialog-footer"]',
      "button",
      {
        label: "ConfirmAlertDialog footer buttons",
        exactCount: 2,
        minItemWidth: 60,
        minItemHeight: 26,
        maxItemHeight: 36,
      },
    );
    await clearConfirmDialog.$("button=Cancel").click();
    await clearConfirmDialog.waitForDisplayed({ reverse: true });

    await clearHistoryTrigger.click();
    const reopenedConfirmDialog = await $('[role="alertdialog"]');
    await reopenedConfirmDialog.waitForDisplayed();
    await reopenedConfirmDialog.$("button=Clear history").click();
    await reopenedConfirmDialog.waitForDisplayed({ reverse: true });

    await $('[role="status"]*=Cleared local version history').waitForDisplayed({
      timeout: 10000,
    });
    await browser.waitUntil(
      async () =>
        (
          await browser.execute(
            () =>
              document.querySelector(
                '[role="dialog"][aria-label="Preferences"]',
              )?.textContent ?? "",
          )
        ).includes("No local history snapshots stored for this folder."),
      {
        timeout: 5000,
        timeoutMsg:
          "expected in-app AlertDialog confirm to clear local version history",
      },
    );

    const closePrefsBtn = await prefsDialog.$(
      'button[aria-label="Close preferences"]',
    );
    await closePrefsBtn.click();
    await prefsDialog.waitForDisplayed({ reverse: true });

    const backupsRoot = path.join(dataDir, "backups");
    const sampleBackupSubdir = fs
      .readdirSync(backupsRoot)
      .find((d) => d.startsWith("sample-vault-"));
    expect(sampleBackupSubdir).toBeDefined();
    const zipFiles = fs
      .readdirSync(path.join(backupsRoot, sampleBackupSubdir!))
      .filter((f) => f.endsWith(".zip"));
    expect(zipFiles.length).toBeGreaterThanOrEqual(1);

    const vaultEntriesAfterAll = fs.readdirSync(vaultDir).sort();
    expect(vaultEntriesAfterAll).toEqual([
      ".git",
      "README.md",
      "daily-journal.md",
      "projects",
    ]);
  });
});
