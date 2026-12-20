import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { getVaultDir, resetE2eWorkspace } from "./support/e2e-harness";
import { assertControlBoxAndStyle } from "./support/layout-invariants";

describe("Vault Manager two-pane workspace lifecycle", () => {
  beforeEach(async () => {
    await resetE2eWorkspace();
  });

  it("creates a new vault from Vault Manager, switches vaults from both Vault Manager left list and VaultSwitcher, and removes the active vault cleanly", async () => {
    const vaultDir = getVaultDir();
    const expectedParentDir = path.dirname(vaultDir);
    const createdVaultPath = path.join(expectedParentDir, "managed-new-vault");

    const switcherBtn = await $("aside").$("button*=sample-vault");
    await switcherBtn.waitForDisplayed({ timeout: 10000 });
    await switcherBtn.click();

    const switcherMenuPortaled = await browser.execute(() => {
      const menu = document.querySelector('[role="menu"]');
      const aside = document.querySelector("aside");
      return Boolean(menu && aside && !aside.contains(menu));
    });
    expect(switcherMenuPortaled).toBe(true);

    const manageItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=Manage vaults',
    );
    await manageItem.waitForDisplayed({ timeout: 5000 });
    await manageItem.click();

    const dialog = await $('[role="dialog"][aria-label="Manage vaults"]');
    await dialog.waitForDisplayed({ timeout: 5000 });

    const enterCreateBtn = await dialog.$("button=Create");
    await enterCreateBtn.click();

    const nameInput = await $("#inkstone-new-vault-name");
    await nameInput.waitForDisplayed({ timeout: 5000 });
    await assertControlBoxAndStyle(
      '[role="dialog"][aria-label="Manage vaults"]',
      {
        label: "VaultManager dialog",
        minWidth: 640,
        minHeight: 420,
      },
    );
    const vaultManagerTwoColumn = await browser.execute(() => {
      const dlg = document.querySelector(
        '[role="dialog"][aria-label="Manage vaults"]',
      );
      const leftAside = dlg?.querySelector("aside");
      const rightPane = leftAside?.nextElementSibling as HTMLElement | null;
      if (!leftAside || !rightPane) return false;
      const l = leftAside.getBoundingClientRect();
      const r = rightPane.getBoundingClientRect();
      return (
        l.width >= 200 &&
        r.width >= 380 &&
        Math.abs(l.top - r.top) <= 2 &&
        r.left >= l.right - 1.5
      );
    });
    expect(vaultManagerTwoColumn).toBe(true);
    await assertControlBoxAndStyle("#inkstone-new-vault-name", {
      label: "VaultManager new vault name input",
      minWidth: 160,
      minHeight: 30,
      maxHeight: 36,
      expectedFontSizePx: 12,
    });

    const prefilledLocation = await browser.execute(
      () => document.querySelector('[role="dialog"] form')?.textContent ?? "",
    );
    expect(prefilledLocation).toContain(expectedParentDir);

    const submitCreateBtn = await $(
      '[role="dialog"] form button[type="submit"]',
    );
    await submitCreateBtn.click();
    const emptyNameAlert = await $('[role="dialog"] [role="alert"]');
    await emptyNameAlert.waitForDisplayed({ timeout: 3000 });
    expect(await emptyNameAlert.getText()).toContain(
      "Please enter a name for your new vault.",
    );

    await nameInput.setValue("managed-new-vault");
    await submitCreateBtn.click();

    const activeSwitcherSelector = "aside button[aria-haspopup='menu']";
    await browser.waitUntil(
      async () => {
        const dialogOpen = await $(
          '[role="dialog"][aria-label="Manage vaults"]',
        ).isExisting();
        const currentLabel = await $(activeSwitcherSelector).getText();
        return !dialogOpen && currentLabel.includes("managed-new-vault");
      },
      {
        timeout: 10000,
        timeoutMsg:
          "expected creating managed-new-vault to close modal and activate the new vault",
      },
    );
    expect(fs.existsSync(createdVaultPath)).toBe(true);
    expect(fs.readdirSync(createdVaultPath)).toEqual([]);

    // Reopen Vault Manager and switch back to `sample-vault` by clicking its row in the left list.
    await $(activeSwitcherSelector).click();
    const manageForSwitch = await $('[role="menu"]').$(
      '[role="menuitem"]*=Manage vaults',
    );
    await manageForSwitch.waitForDisplayed({ timeout: 5000 });
    await manageForSwitch.click();

    const switchDialog = await $('[role="dialog"][aria-label="Manage vaults"]');
    await switchDialog.waitForDisplayed({ timeout: 5000 });

    const sampleRowBtn = await switchDialog.$("button*=sample-vault");
    await sampleRowBtn.waitForDisplayed({ timeout: 5000 });
    await sampleRowBtn.click();

    await browser.waitUntil(
      async () => {
        const dialogOpen = await $(
          '[role="dialog"][aria-label="Manage vaults"]',
        ).isExisting();
        const currentLabel = await $(activeSwitcherSelector).getText();
        return !dialogOpen && currentLabel.includes("sample-vault");
      },
      {
        timeout: 10000,
        timeoutMsg:
          "expected clicking sample-vault row in Vault Manager left list to switch vaults and close modal",
      },
    );

    // Switch back to `managed-new-vault` directly via bottom-left VaultSwitcher dropdown menu.
    await $(activeSwitcherSelector).click();
    const managedMenuItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=managed-new-vault',
    );
    await managedMenuItem.waitForDisplayed({ timeout: 5000 });
    await managedMenuItem.click();

    await browser.waitUntil(
      async () =>
        (await $(activeSwitcherSelector).getText()).includes(
          "managed-new-vault",
        ),
      {
        timeout: 10000,
        timeoutMsg:
          "expected selecting managed-new-vault from VaultSwitcher to switch vaults immediately",
      },
    );

    // Reopen Vault Manager, verify `managed-new-vault` sits at top, and remove it while active.
    await $(activeSwitcherSelector).click();
    const reopenedManageItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=Manage vaults',
    );
    await reopenedManageItem.waitForDisplayed({ timeout: 5000 });
    await reopenedManageItem.click();
    const reopenedDialog = await $(
      '[role="dialog"][aria-label="Manage vaults"]',
    );
    await reopenedDialog.waitForDisplayed({ timeout: 5000 });

    const listBeforeRemove = await browser.execute(() =>
      Array.from(
        document.querySelectorAll(
          '[role="dialog"] aside > div:last-child > div',
        ),
      ).map((row) => row.textContent ?? ""),
    );
    expect(listBeforeRemove[0]).toContain("managed-new-vault");

    const moreActiveBtn = await $(
      '[role="dialog"] button[aria-label="More options for managed-new-vault"]',
    );
    await moreActiveBtn.click();

    const removeMenuItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=Remove from list',
    );
    await removeMenuItem.waitForDisplayed({ timeout: 5000 });
    await removeMenuItem.click();

    await browser.waitUntil(
      async () => {
        const rows = await browser.execute(() =>
          Array.from(
            document.querySelectorAll(
              '[role="dialog"] aside > div:last-child > div',
            ),
          ).map((row) => row.textContent ?? ""),
        );
        return (
          rows.length >= 1 &&
          rows.every((text) => !text.includes("managed-new-vault"))
        );
      },
      {
        timeout: 10000,
        timeoutMsg:
          "expected removing the currently active vault to remove it from the left list while keeping Vault Manager open on the next vault",
      },
    );

    const closeModalBtn = await $(
      '[role="dialog"] button[aria-label="Close vault manager"]',
    );
    await closeModalBtn.click();
    expect(await $(activeSwitcherSelector).getText()).toContain("sample-vault");
    expect(fs.existsSync(createdVaultPath)).toBe(true);
  });
});
