import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { getVaultDir, resetE2eWorkspace } from "./support/e2e-harness";
import {
  assertControlBoxAndStyle,
  assertHorizontalRowLayout,
  assertVerticalSeparators,
  assertVerticalStackLayout,
} from "./support/layout-invariants";

describe("Outline navigation, Zen mode, FileTree context actions, DeleteConfirmDialog & VaultSwitcher", () => {
  beforeEach(async () => {
    await resetE2eWorkspace();
  });

  it("navigates via Outline across Source/Edit, restores panels around Zen mode, remaps tabs on folder rename/trash, closes tabs, and switches vaults", async () => {
    const vaultDir = getVaultDir();
    fs.writeFileSync(
      path.join(vaultDir, "daily-journal.md"),
      "# daily-journal\n\nFirst line from Tiptap.\n\n## Source Section\n\nAppended in CodeMirror source mode.\n",
      "utf8",
    );

    const journalBtn = await $("aside").$("button=daily-journal");
    await journalBtn.waitForDisplayed({ timeout: 10000 });
    await journalBtn.click();
    await $("h1*=daily-journal").waitForDisplayed();

    // 1. Toggle Outline and verify in-place Source outline jump + live Source stats badge.
    const outlineToggleBtn = await $('button[aria-label="Toggle outline"]');
    await outlineToggleBtn.click();
    const outlineHeadingBtn = await $("nav").$("button=Source Section");
    await outlineHeadingBtn.waitForDisplayed();

    const sourceTab = await $('button[role="tab"]*=Source');
    await sourceTab.click();
    await $('.cm-content[contenteditable="true"]').waitForDisplayed();

    const sourceStatsBadge = await $('[data-testid="source-stats-badge"]');
    await sourceStatsBadge.waitForDisplayed();
    expect(await sourceStatsBadge.getText()).toContain("words");

    await outlineHeadingBtn.click();
    await expect($('.cm-content[contenteditable="true"]')).toBeDisplayed();
    await browser.waitUntil(
      async () =>
        (
          await browser.execute(
            () => document.querySelector(".cm-activeLine")?.textContent ?? "",
          )
        ).includes("## Source Section"),
      {
        timeout: 3000,
        timeoutMsg:
          "expected clicking Outline in Source mode to move active CodeMirror line to '## Source Section' without kicking back to Edit mode",
      },
    );

    const editTab = await $('button[role="tab"]*=Edit');
    await editTab.click();
    await $("h2*=Source Section").waitForDisplayed();

    // 2. Enter Zen mode while Sidebar & Outline are open, verify ZenFloatingBar geometry, then restore panels on Escape.
    const expandBtn = await $('button[aria-label="Expand editor"]');
    await expandBtn.click();

    await browser.waitUntil(
      async () =>
        (
          await browser.execute(() => ({
            headerCount: document.querySelectorAll("header").length,
            asideCount: document.querySelectorAll("aside").length,
          }))
        ).headerCount === 0,
      { timeout: 3000, timeoutMsg: "expected Zen mode to hide header" },
    );

    const zenPanelsCount = await browser.execute(
      () => document.querySelectorAll("aside").length,
    );
    expect(zenPanelsCount).toBe(0);

    await assertHorizontalRowLayout(
      "div.print-hide.fixed.top-3.right-4",
      "button",
      {
        label: "ZenFloatingBar controls",
        exactCount: 3,
        minContainerHeight: 28,
        maxContainerHeight: 38,
        minItemWidth: 40,
        minItemHeight: 20,
        maxItemHeight: 28,
      },
    );
    await assertVerticalSeparators("div.print-hide.fixed.top-3.right-4", {
      label: "ZenFloatingBar vertical separators",
      expectedCount: 2,
      minHeight: 12,
      maxHeight: 18,
    });

    const zenLockBtn = await $("button*=Lock");
    await zenLockBtn.click();
    const lockedLabel = await $("button*=Locked");
    await lockedLabel.waitForDisplayed();
    await lockedLabel.click();

    await browser.keys("Escape");
    await $("header").waitForDisplayed();
    const restoredAsideCount = await browser.execute(
      () => document.querySelectorAll("aside").length,
    );
    expect(restoredAsideCount).toBe(2);

    await $('button[aria-label="Toggle outline"]').click();

    // 3. Expand folders and open `architecture` in a new tab via FileTree ContextMenu.
    const expandAllBtn = await $('button[aria-label="Expand all folders"]');
    if (await expandAllBtn.isExisting()) {
      await expandAllBtn.click();
    }
    await $("aside").$("button=architecture").waitForDisplayed();
    await browser.execute(() => {
      const fileBtn = Array.from(
        document.querySelectorAll<HTMLButtonElement>("aside button"),
      ).find((b) => b.textContent?.trim() === "architecture");
      if (!fileBtn) throw new Error("architecture file button not found");
      const rect = fileBtn.getBoundingClientRect();
      fileBtn.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + 12,
          clientY: rect.top + 12,
        }),
      );
    });

    const openNewTabItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=Open in new tab',
    );
    await openNewTabItem.waitForDisplayed();

    await assertVerticalStackLayout('[role="menu"]', '[role="menuitem"]', {
      label: "FileTree ContextMenu",
      exactCount: 6,
      minItemWidth: 130,
      minItemHeight: 24,
      maxItemHeight: 38,
    });

    const fileMenuAudit = await browser.execute(() => {
      const menu = document.querySelector('[role="menu"]');
      if (!menu) return null;
      const items = Array.from(menu.querySelectorAll('[role="menuitem"]')).map(
        (el) => el.textContent?.trim() ?? "",
      );
      const children = Array.from(menu.children);
      let hasAdjacentSeparators = false;
      for (let i = 0; i < children.length - 1; i += 1) {
        const curIsSep = children[i].getAttribute("role") !== "menuitem";
        const nextIsSep = children[i + 1].getAttribute("role") !== "menuitem";
        if (curIsSep && nextIsSep) {
          hasAdjacentSeparators = true;
        }
      }
      return {
        items,
        uniqueCount: new Set(items).size,
        hasAdjacentSeparators,
        portaledToBody: Boolean(
          menu.parentElement &&
          !document.querySelector("aside")?.contains(menu) &&
          document.body.contains(menu),
        ),
      };
    });
    expect(fileMenuAudit).not.toBeNull();
    expect(fileMenuAudit!.items.length).toBe(6);
    expect(fileMenuAudit!.items).toContain("Copy full path");
    expect(fileMenuAudit!.uniqueCount).toBe(fileMenuAudit!.items.length);
    expect(fileMenuAudit!.hasAdjacentSeparators).toBe(false);
    expect(fileMenuAudit!.portaledToBody).toBe(true);

    await openNewTabItem.click();
    await $("h1*=Storage Architecture").waitForDisplayed();

    // 4. Rename parent folder `projects` -> `specs` via context menu and verify open child tab & breadcrumbs remap.
    await browser.execute(() => {
      const folderBtn = Array.from(
        document.querySelectorAll<HTMLButtonElement>("aside button"),
      ).find((b) => b.textContent?.trim() === "projects");
      if (!folderBtn) throw new Error("projects folder button not found");
      const rect = folderBtn.getBoundingClientRect();
      folderBtn.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + 12,
          clientY: rect.top + 12,
        }),
      );
    });

    const renameMenuItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=Rename',
    );
    await renameMenuItem.waitForDisplayed();
    await renameMenuItem.click();

    const renameInput = await $("aside input");
    await renameInput.waitForDisplayed();
    await renameInput.setValue("specs");
    await browser.keys("Enter");

    await browser.waitUntil(
      () =>
        fs.existsSync(path.join(vaultDir, "specs", "architecture.md")) &&
        !fs.existsSync(path.join(vaultDir, "projects")),
      {
        timeout: 10000,
        timeoutMsg: "expected projects folder to be renamed to specs on disk",
      },
    );

    await browser.waitUntil(
      async () =>
        (
          await browser.execute(
            () =>
              document.querySelector('[data-testid="note-breadcrumbs"]')
                ?.textContent ?? "",
          )
        ).includes("specs"),
      {
        timeout: 5000,
        timeoutMsg: "expected active note breadcrumbs to remap to specs/",
      },
    );

    // 5. Move non-empty folder `specs` to Trash via DeleteConfirmDialog (including pointerdown bleed-through guard).
    await browser.execute(() => {
      const folderBtn = Array.from(
        document.querySelectorAll<HTMLButtonElement>("aside button"),
      ).find((b) => b.textContent?.trim() === "specs");
      if (!folderBtn) throw new Error("specs folder button not found");
      const rect = folderBtn.getBoundingClientRect();
      folderBtn.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + 12,
          clientY: rect.top + 12,
        }),
      );
    });

    const trashMenuItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=Move to Trash',
    );
    await trashMenuItem.waitForDisplayed();

    await browser.execute(() => {
      const item = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="menu"] [role="menuitem"]',
        ),
      ).find((el) => el.textContent?.includes("Move to Trash"));
      if (!item) throw new Error("Move to Trash menuitem not found");
      const rect = item.getBoundingClientRect();
      const clientX = rect.left + 16;
      const clientY = rect.top + 10;

      item.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX,
          clientY,
          pointerType: "mouse",
        }),
      );

      const underCursor =
        (document.elementFromPoint(clientX, clientY) as HTMLElement | null) ??
        document.body;
      underCursor.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX,
          clientY,
        }),
      );
      underCursor.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX,
          clientY,
          pointerType: "mouse",
        }),
      );
      underCursor.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX,
          clientY,
        }),
      );
      underCursor.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX,
          clientY,
        }),
      );
    });

    const confirmInput = await $("#delete-confirm-folder-input");
    await confirmInput.waitForDisplayed();

    await assertControlBoxAndStyle('[role="alertdialog"]', {
      label: "DeleteConfirmDialog alertdialog",
      minWidth: 380,
      maxWidth: 560,
      minHeight: 180,
    });
    await assertControlBoxAndStyle("#delete-confirm-folder-input", {
      label: "DeleteConfirmDialog folder name input",
      minWidth: 320,
      minHeight: 30,
      maxHeight: 36,
      expectedFontSizePx: 12,
    });
    await assertHorizontalRowLayout(
      '[data-slot="alert-dialog-footer"]',
      "button",
      {
        label: "DeleteConfirmDialog footer buttons",
        exactCount: 2,
        minItemWidth: 56,
        minItemHeight: 28,
        maxItemHeight: 40,
      },
    );

    const confirmTrashBtn = await $('[role="alertdialog"]').$(
      "button*=Move to Trash",
    );
    expect(await confirmTrashBtn.isEnabled()).toBe(false);

    await confirmInput.setValue("specs");
    await browser.waitUntil(async () => confirmTrashBtn.isEnabled(), {
      timeout: 3000,
      timeoutMsg:
        "expected Move to Trash button to enable once folder name matches",
    });
    await confirmTrashBtn.click();

    const toast = await $('[role="status"]');
    await toast.waitForDisplayed({ timeout: 10000 });
    await expect(toast).toHaveText('Moved "specs" to Trash');
    expect(fs.existsSync(path.join(vaultDir, "specs"))).toBe(false);

    const remainingTabLabels = await browser.execute(() =>
      Array.from(
        document.querySelectorAll(
          'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
        ),
      ).map((el) => el.textContent?.trim() ?? ""),
    );
    expect(remainingTabLabels.some((t) => t.includes("architecture"))).toBe(
      false,
    );
    expect(remainingTabLabels.some((t) => t.includes("daily-journal"))).toBe(
      true,
    );

    // 6. Close remaining open tabs and verify empty editor state + VaultSwitcher dropdown switch.
    for (const label of ["Close README", "Close daily-journal"]) {
      const btn = await $(`button[aria-label="${label}"]`);
      if (await btn.isExisting()) {
        await btn.click();
      }
    }
    await $("p=Select a note or create a new one").waitForDisplayed();

    const vaultSwitcherBtn = await $("aside").$("button*=sample-vault");
    await vaultSwitcherBtn.click();

    const secondaryVaultItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=secondary-vault',
    );
    await secondaryVaultItem.waitForDisplayed();
    await assertVerticalStackLayout('[role="menu"]', '[role="menuitem"]', {
      label: "VaultSwitcher DropdownMenu",
      minItems: 3,
      minItemWidth: 160,
      minItemHeight: 24,
      maxItemHeight: 46,
    });
    await secondaryVaultItem.click();

    await $("h1*=Secondary Vault Note").waitForDisplayed({ timeout: 10000 });
  });
});
