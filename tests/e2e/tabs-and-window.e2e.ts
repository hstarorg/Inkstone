import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import {
  dispatchMouseHover,
  getVaultDir,
  resetE2eWorkspace,
  waitForVisibleTooltipText,
} from "./support/e2e-harness";
import { assertVerticalStackLayout } from "./support/layout-invariants";

describe("TabBar geometry, overlay titlebar gestures, tab context menu & breadcrumb rename", () => {
  beforeEach(async () => {
    await resetE2eWorkspace();
  });

  it("maintains curved single-tier tabs, compact tooltips, titlebar safe insets, blank double-click zoom, tab context menu, breadcrumb rename, and in-place editor reuse", async () => {
    const vaultDir = getVaultDir();
    fs.writeFileSync(
      path.join(vaultDir, "daily-journal.md"),
      "# daily-journal\n\nJournal entry.\n",
      "utf8",
    );

    const expandAllBtn = await $('button[aria-label="Expand all folders"]');
    if (await expandAllBtn.isExisting()) {
      await expandAllBtn.click();
    }
    const archTreeBtn = await $("aside").$("button=architecture");
    await archTreeBtn.waitForDisplayed({ timeout: 10000 });
    await archTreeBtn.click();
    await $("h1*=Storage Architecture").waitForDisplayed();

    // Verify normal navigation reused the single active tab in place rather than multiplying tabs.
    const initialTabCount = await browser.execute(
      () =>
        document
          .querySelector('header [role="tablist"][aria-label="Open notes"]')
          ?.querySelectorAll('[role="tab"]').length ?? 0,
    );
    expect(initialTabCount).toBe(1);

    // Verify hovering a tab renders the lightweight single-line compact tooltip with a centered arrow.
    const activeTabSelector =
      'header [role="tablist"][aria-label="Open notes"] [role="tab"][aria-selected="true"]';
    await dispatchMouseHover(activeTabSelector, "enter");
    const tabTipText = await waitForVisibleTooltipText("architecture");
    expect(tabTipText.trim()).toBe("architecture");
    const compactTooltipMeta = await browser.execute(() => {
      const tip = document.querySelector<HTMLElement>(
        '[data-slot="tooltip-content"][data-open]',
      );
      return tip
        ? {
            variant: tip.getAttribute("data-variant"),
            hasArrow: tip.children.length >= 2,
          }
        : null;
    });
    expect(compactTooltipMeta).toEqual({
      variant: "compact",
      hasArrow: true,
    });
    await dispatchMouseHover(activeTabSelector, "leave");

    // Create a second tab explicitly via "+", load daily-journal into it, then switch back.
    const newTabBtn = await $('button[aria-label="New tab"]');
    await newTabBtn.click();
    await $("p=Select a note or create a new one").waitForDisplayed();

    const sidebarJournalBtn = await $("aside").$("button=daily-journal");
    await sidebarJournalBtn.waitForDisplayed({ timeout: 10000 });
    await sidebarJournalBtn.click();
    await $("h1*=daily-journal").waitForDisplayed();

    const archTab = await $('[role="tab"]*=architecture');
    await archTab.click();
    await $("h1*=Storage Architecture").waitForDisplayed();

    // Verify unified single-tier header embeds outward-curved active tabs flush with the paper canvas.
    const curvedTabState = await browser.execute(() => {
      const header = document.querySelector("header");
      const sidebarHeader = document.querySelector("aside > div");
      const toggleBtn = header?.querySelector<HTMLElement>(
        'button[aria-label="Toggle sidebar"]',
      );
      const expandBtn = header?.querySelector<HTMLElement>(
        'button[aria-label="Expand editor"]',
      );
      const headerPrefsBtn = header?.querySelector<HTMLElement>(
        'button[aria-label="Preferences"]',
      );
      const sidebarPrefsBtn = document.querySelector<HTMLElement>(
        'aside button[aria-label="Preferences"]',
      );
      const tablist = header?.querySelector(
        '[role="tablist"][aria-label="Open notes"]',
      );
      const activeTab = tablist?.querySelector<HTMLElement>(
        '[role="tab"][aria-selected="true"]',
      );
      const inactiveTab = tablist?.querySelector<HTMLElement>(
        '[role="tab"][aria-selected="false"]',
      );
      const breadcrumbs = document.querySelector<HTMLElement>(
        '[data-testid="note-breadcrumbs"]',
      );
      if (
        !header ||
        !tablist ||
        !activeTab ||
        !inactiveTab ||
        !toggleBtn ||
        !expandBtn
      ) {
        return null;
      }
      const centerY = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      };
      const style = window.getComputedStyle(activeTab);
      const headerRect = header.getBoundingClientRect();
      const sidebarHeaderRect = sidebarHeader?.getBoundingClientRect();
      const activeRect = activeTab.getBoundingClientRect();
      const inactiveRect = inactiveTab.getBoundingClientRect();
      const activeLabel =
        activeTab.querySelector<HTMLElement>("span.truncate") ?? activeTab;
      const inactiveLabel =
        inactiveTab.querySelector<HTMLElement>("span.truncate") ?? inactiveTab;
      const toggleCenterY = centerY(toggleBtn);
      return {
        tabCount: tablist.querySelectorAll('[role="tab"]').length,
        activeWidthPx: Math.round(activeRect.width),
        inactiveWidthPx: Math.round(inactiveRect.width),
        widthDeltaPx: Math.abs(activeRect.width - inactiveRect.width),
        topLeftRadiusPx: Number.parseFloat(style.borderTopLeftRadius),
        bottomLeftRadiusPx: Number.parseFloat(style.borderBottomLeftRadius),
        hasLeftCurve: Boolean(
          activeTab.querySelector('[data-testid="tab-curve-left"]'),
        ),
        hasRightCurve: Boolean(
          activeTab.querySelector('[data-testid="tab-curve-right"]'),
        ),
        bottomDeltaPx: Math.abs(headerRect.bottom - activeRect.bottom),
        headerAlignDeltaPx: sidebarHeaderRect
          ? Math.abs(headerRect.height - sidebarHeaderRect.height)
          : 0,
        activeCenterDeltaPx: Math.abs(centerY(activeLabel) - toggleCenterY),
        inactiveCenterDeltaPx: Math.abs(centerY(inactiveLabel) - toggleCenterY),
        toolbarCenterDeltaPx: Math.abs(centerY(expandBtn) - toggleCenterY),
        hasHeaderPrefs: Boolean(headerPrefsBtn),
        hasSidebarPrefs: Boolean(sidebarPrefsBtn),
        breadcrumbText: breadcrumbs?.textContent ?? "",
      };
    });
    expect(curvedTabState).not.toBeNull();
    expect(curvedTabState!.tabCount).toBeGreaterThanOrEqual(2);
    expect(curvedTabState!.activeWidthPx).toBe(160);
    expect(curvedTabState!.inactiveWidthPx).toBe(160);
    expect(curvedTabState!.widthDeltaPx).toBeLessThan(0.5);
    expect(curvedTabState!.topLeftRadiusPx).toBe(10);
    expect(curvedTabState!.bottomLeftRadiusPx).toBe(0);
    expect(curvedTabState!.hasLeftCurve).toBe(true);
    expect(curvedTabState!.hasRightCurve).toBe(true);
    expect(curvedTabState!.bottomDeltaPx).toBeLessThan(1);
    expect(curvedTabState!.headerAlignDeltaPx).toBeLessThan(1);
    expect(curvedTabState!.activeCenterDeltaPx).toBeLessThan(1);
    expect(curvedTabState!.inactiveCenterDeltaPx).toBeLessThan(1);
    expect(curvedTabState!.toolbarCenterDeltaPx).toBeLessThan(1);
    expect(curvedTabState!.hasHeaderPrefs).toBe(false);
    expect(curvedTabState!.hasSidebarPrefs).toBe(true);
    expect(curvedTabState!.breadcrumbText).toContain("projects");
    expect(curvedTabState!.breadcrumbText).toContain("architecture.md");

    // Verify macOS overlay titlebar drag region and dynamic traffic-light safe inset.
    const isMacPlatform = await browser.execute(() =>
      /mac/i.test(navigator.platform || navigator.userAgent),
    );
    const openSidebarInset = await browser.execute(() => {
      const header = document.querySelector("header");
      const sidebarHeader = document.querySelector<HTMLElement>("aside > div");
      return {
        headerTop: header?.getBoundingClientRect().top ?? -1,
        headerHeight: header?.getBoundingClientRect().height ?? -1,
        headerDragAttr: header?.getAttribute("data-tauri-drag-region"),
        sidebarPaddingLeft: sidebarHeader
          ? Number.parseFloat(
              window.getComputedStyle(sidebarHeader).paddingLeft,
            )
          : 0,
      };
    });
    expect(openSidebarInset.headerTop).toBe(0);
    expect(openSidebarInset.headerHeight).toBe(40);
    expect(openSidebarInset.headerDragAttr).toBe("deep");
    if (isMacPlatform) {
      expect(openSidebarInset.sidebarPaddingLeft).toBe(80);
    }

    // Verify blank titlebar drag hit area and double-click window zoom/restore.
    const blankHeaderProbe = await browser.execute(() => {
      const header = document.querySelector("header");
      const addTabBtn = header?.querySelector<HTMLElement>(
        'button[aria-label="New tab"]',
      );
      const rightToolbar = header?.lastElementChild as HTMLElement | null;
      if (!header || !addTabBtn || !rightToolbar) return null;
      const headerRect = header.getBoundingClientRect();
      const newTabRect = addTabBtn.getBoundingClientRect();
      const rightRect = rightToolbar.getBoundingClientRect();
      const blankX = Math.round((newTabRect.right + rightRect.left) / 2);
      const blankY = Math.round(headerRect.top + headerRect.height / 2);
      const hit = document.elementFromPoint(blankX, blankY);
      return {
        blankGapWidth: rightRect.left - newTabRect.right,
        inHeader: Boolean(hit && header.contains(hit)),
        blockedByDragFalse: Boolean(
          hit?.closest('[data-tauri-drag-region="false"]'),
        ),
        blockedByInteractive: Boolean(hit?.closest('button, [role="tab"]')),
      };
    });
    expect(blankHeaderProbe).not.toBeNull();
    expect(blankHeaderProbe!.blankGapWidth).toBeGreaterThan(40);
    expect(blankHeaderProbe!.inHeader).toBe(true);
    expect(blankHeaderProbe!.blockedByDragFalse).toBe(false);
    expect(blankHeaderProbe!.blockedByInteractive).toBe(false);

    const readNativeWindowState = () =>
      browser.execute(async () => {
        const internals = (
          window as unknown as {
            __TAURI_INTERNALS__: {
              invoke: (cmd: string) => Promise<unknown>;
            };
          }
        ).__TAURI_INTERNALS__;
        const maximized = Boolean(
          await internals.invoke("plugin:window|is_maximized"),
        );
        return {
          maximized,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      });

    const dispatchHeaderDoubleClick = (targetKind: "blank" | "activeTab") =>
      browser.execute((kind) => {
        const header = document.querySelector("header");
        if (!header) return false;
        let x = 0;
        let y = 0;
        let target: Element | null = null;
        if (kind === "blank") {
          const addTabBtn = header.querySelector<HTMLElement>(
            'button[aria-label="New tab"]',
          );
          const rightToolbar = header.lastElementChild as HTMLElement | null;
          if (!addTabBtn || !rightToolbar) return false;
          const headerRect = header.getBoundingClientRect();
          const newTabRect = addTabBtn.getBoundingClientRect();
          const rightRect = rightToolbar.getBoundingClientRect();
          x = Math.round((newTabRect.right + rightRect.left) / 2);
          y = Math.round(headerRect.top + headerRect.height / 2);
          target = document.elementFromPoint(x, y);
        } else {
          const activeTab = header.querySelector<HTMLElement>(
            '[role="tablist"][aria-label="Open notes"] [role="tab"][aria-selected="true"]',
          );
          if (!activeTab) return false;
          const tabRect = activeTab.getBoundingClientRect();
          x = Math.round(tabRect.left + tabRect.width / 2);
          y = Math.round(tabRect.top + tabRect.height / 2);
          target = document.elementFromPoint(x, y);
        }
        if (!target) return false;
        const fire = (type: string, detail: number, buttons: number): boolean =>
          target!.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              cancelable: true,
              composed: true,
              view: window,
              button: 0,
              buttons,
              detail,
              clientX: x,
              clientY: y,
            }),
          );
        fire("mousedown", 1, 1);
        fire("mouseup", 1, 0);
        fire("mousedown", 2, 1);
        fire("mouseup", 2, 0);
        fire("dblclick", 2, 0);
        return true;
      }, targetKind);

    const initialWinState = await readNativeWindowState();
    expect(initialWinState.maximized).toBe(false);

    try {
      expect(await dispatchHeaderDoubleClick("activeTab")).toBe(true);
      await browser.pause(120);
      expect((await readNativeWindowState()).maximized).toBe(false);

      expect(await dispatchHeaderDoubleClick("blank")).toBe(true);
      await browser.waitUntil(
        async () => {
          const state = await readNativeWindowState();
          return (
            state.maximized &&
            (state.innerWidth > initialWinState.innerWidth ||
              state.innerHeight > initialWinState.innerHeight)
          );
        },
        {
          timeout: 5000,
          timeoutMsg:
            "Expected double-clicking blank titlebar to zoom/maximize the native window",
        },
      );

      expect(await dispatchHeaderDoubleClick("blank")).toBe(true);
      await browser.waitUntil(
        async () => {
          const state = await readNativeWindowState();
          return (
            !state.maximized &&
            Math.abs(state.innerWidth - initialWinState.innerWidth) <= 2 &&
            Math.abs(state.innerHeight - initialWinState.innerHeight) <= 2
          );
        },
        {
          timeout: 5000,
          timeoutMsg:
            "Expected second double-click on blank titlebar to restore original window size",
        },
      );
    } finally {
      await browser.execute(async () => {
        const internals = (
          window as unknown as {
            __TAURI_INTERNALS__: {
              invoke: (cmd: string) => Promise<unknown>;
            };
          }
        ).__TAURI_INTERNALS__;
        if (await internals.invoke("plugin:window|is_maximized")) {
          await internals.invoke("plugin:window|unmaximize");
        }
      });
    }

    const toggleSidebarBtn = await $('button[aria-label="Toggle sidebar"]');
    await toggleSidebarBtn.click();
    const collapsedToggleLeft = await browser.execute(
      () =>
        document
          .querySelector('header button[aria-label="Toggle sidebar"]')
          ?.getBoundingClientRect().left ?? 0,
    );
    if (isMacPlatform) {
      expect(collapsedToggleLeft).toBeGreaterThanOrEqual(80);
    }
    await toggleSidebarBtn.click();

    // Verify file-tree row breathing gap, zero native draggable attributes, zero dead-padding full-pill buttons, and inter-row gap hit bridging.
    const treeRowGeometry = await browser.execute(() => {
      const draggableCount = document.querySelectorAll(
        'aside [draggable="true"]',
      ).length;
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>("aside [data-tree-row]"),
      );
      if (rows.length < 3) {
        return {
          draggableCount,
          minGap: -1,
          maxButtonEdgeDelta: Infinity,
          gapHitTag: "",
        };
      }
      let minGap = Infinity;
      let maxButtonEdgeDelta = 0;
      for (let i = 0; i < rows.length; i += 1) {
        const current = rows[i].getBoundingClientRect();
        if (i < rows.length - 1) {
          const next = rows[i + 1].getBoundingClientRect();
          minGap = Math.min(minGap, next.top - current.bottom);
        }
        const btn = rows[i].querySelector<HTMLButtonElement>("button");
        if (!btn) {
          maxButtonEdgeDelta = Infinity;
        } else {
          const btnRect = btn.getBoundingClientRect();
          maxButtonEdgeDelta = Math.max(
            maxButtonEdgeDelta,
            Math.abs(btnRect.left - current.left),
            Math.abs(btnRect.right - current.right),
            Math.abs(btnRect.top - current.top),
            Math.abs(btnRect.bottom - current.bottom),
          );
        }
      }
      const firstRect = rows[0].getBoundingClientRect();
      const gapHit = document.elementFromPoint(
        firstRect.left + 20,
        firstRect.bottom + 0.6,
      );
      return {
        draggableCount,
        minGap,
        maxButtonEdgeDelta,
        gapHitTag: gapHit?.tagName ?? "",
      };
    });
    expect(treeRowGeometry.draggableCount).toBe(0);
    expect(treeRowGeometry.minGap).toBeGreaterThanOrEqual(1.5);
    expect(treeRowGeometry.maxButtonEdgeDelta).toBeLessThan(0.5);
    expect(treeRowGeometry.gapHitTag).toBe("BUTTON");

    await browser.execute(() => {
      document
        .querySelector(".ProseMirror")
        ?.setAttribute("data-e2e-instance", "kept");
    });

    // Inline breadcrumb filename rename on `projects/architecture.md` -> `projects/search-created.md`.
    const breadcrumbsBar = await $('[data-testid="note-breadcrumbs"]');
    await breadcrumbsBar.waitForDisplayed();
    const breadcrumbFileBtn = await breadcrumbsBar.$("button=architecture.md");
    await breadcrumbFileBtn.waitForDisplayed();
    await breadcrumbFileBtn.click();

    const breadcrumbInput = await $(
      '[data-testid="note-breadcrumbs"] input[aria-label="Rename"]',
    );
    await breadcrumbInput.waitForDisplayed();
    await breadcrumbInput.setValue("search-created");
    await browser.keys("Enter");

    const renamedPath = path.join(vaultDir, "projects", "search-created.md");
    await browser.waitUntil(() => fs.existsSync(renamedPath), {
      timeout: 10000,
      timeoutMsg:
        "expected breadcrumb rename to move architecture.md to search-created.md",
    });

    await browser.waitUntil(
      async () => {
        const nodes = await browser.execute(() =>
          Array.from(
            document.querySelectorAll('[data-testid="note-breadcrumbs"]'),
          ).map((el) => el.textContent ?? ""),
        );
        return nodes.length === 1 && nodes[0].includes("search-created.md");
      },
      {
        timeout: 5000,
        timeoutMsg:
          "expected exactly one updated NoteBreadcrumbs element after rename",
      },
    );

    const readmeTreeBtn = await $("aside").$("button=README");
    await readmeTreeBtn.click();
    await $("h1*=Welcome to Inkstone").waitForDisplayed();

    const afterSingleClick = await browser.execute(() => {
      const pm = document.querySelector(".ProseMirror");
      const buttons = Array.from(
        document.querySelectorAll<HTMLButtonElement>("aside button"),
      );
      const readmeBtn = buttons.find((b) => b.textContent?.trim() === "README");
      readmeBtn?.dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
      );
      return {
        keptInstance: pm?.getAttribute("data-e2e-instance") === "kept",
        renameInputs: document.querySelectorAll("aside input").length,
      };
    });
    expect(afterSingleClick).toEqual({
      keptInstance: true,
      renameInputs: 0,
    });

    // Right-click active tab and trigger "Close others" via TabBar ContextMenu.
    await browser.execute(() => {
      const targetTab = Array.from(
        document.querySelectorAll<HTMLElement>(
          'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
        ),
      ).find((el) => el.textContent?.includes("README"));
      if (!targetTab) throw new Error("README tab not found");
      const rect = targetTab.getBoundingClientRect();
      targetTab.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + 16,
          clientY: rect.top + 12,
        }),
      );
    });

    const closeOthersItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=Close others',
    );
    await closeOthersItem.waitForDisplayed();
    await assertVerticalStackLayout('[role="menu"]', '[role="menuitem"]', {
      label: "TabBar ContextMenu",
      minItems: 2,
      minItemWidth: 120,
      minItemHeight: 24,
      maxItemHeight: 38,
    });
    await closeOthersItem.click();

    const remainingTabs = await browser.execute(() =>
      Array.from(
        document.querySelectorAll(
          'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
        ),
      ).map((el) => el.textContent?.trim() ?? ""),
    );
    expect(remainingTabs).toHaveLength(1);
    expect(remainingTabs[0]).toContain("README");

    // Verify FileTree full-row left-indent click (including nested rows with 0px left dead zone),
    // drag preview/suppression, TabBar pointer reorder, and empty inline-create blur stability.
    const expandAllAfterClose = await $(
      'aside button[aria-label="Expand all folders"]',
    );
    if (await expandAllAfterClose.isExisting()) {
      await expandAllAfterClose.click();
    }
    await $("aside").$("button=search-created").waitForDisplayed();

    const leftIndentHit = await browser.execute(() => {
      const aside = document.querySelector<HTMLElement>("aside");
      const row = Array.from(
        document.querySelectorAll<HTMLElement>("aside [data-tree-row]"),
      ).find((el) => el.textContent?.trim() === "search-created");
      if (!aside || !row) return null;
      const asideRect = aside.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      // Click near the far-left edge of the nested row (inside the sidebar padding + indent area).
      const x = Math.max(rect.left + 6, asideRect.left + 12);
      const y = rect.top + rect.height / 2;
      const hit = document.elementFromPoint(x, y) as HTMLElement | null;
      if (!hit) return null;
      hit.click();
      return {
        tagName: hit.tagName,
        leftOffsetFromAside: Math.round(rect.left - asideRect.left),
      };
    });
    expect(leftIndentHit?.tagName).toBe("BUTTON");
    expect(leftIndentHit!.leftOffsetFromAside).toBeLessThanOrEqual(10);
    await browser.waitUntil(
      async () =>
        await browser.execute(
          () =>
            document
              .querySelector(
                'header [role="tablist"][aria-label="Open notes"] [role="tab"][aria-selected="true"]',
              )
              ?.textContent?.includes("search-created") ?? false,
        ),
      {
        timeout: 3000,
        timeoutMsg:
          "expected clicking inside the left indent zone of a nested FileTree row to open the note",
      },
    );

    // Aborted pointer drag (>= 8px travel, even returning to source row) shows preview during drag and does NOT open note.
    await browser.execute(() => {
      const row = Array.from(
        document.querySelectorAll<HTMLElement>("aside [data-tree-row]"),
      ).find((el) => el.textContent?.trim() === "README");
      const btn = row?.querySelector("button");
      if (!row || !btn) throw new Error("README row not found");
      const rect = row.getBoundingClientRect();
      const startX = rect.left + 20;
      const startY = rect.top + rect.height / 2;
      btn.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: startX,
          clientY: startY,
        }),
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX: startX + 32,
          clientY: startY + 20,
        }),
      );
    });
    const dragPreviewEl = await $('[data-testid="file-tree-drag-preview"]');
    await dragPreviewEl.waitForDisplayed({ timeout: 2000 });
    expect(await dragPreviewEl.getText()).toBe("README");

    await browser.execute(() => {
      const row = Array.from(
        document.querySelectorAll<HTMLElement>("aside [data-tree-row]"),
      ).find((el) => el.textContent?.trim() === "README");
      const btn = row?.querySelector("button");
      if (!row || !btn) throw new Error("README row not found");
      const rect = row.getBoundingClientRect();
      const startX = rect.left + 20;
      const startY = rect.top + rect.height / 2;
      btn.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: startX + 1,
          clientY: startY,
        }),
      );
      btn.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: startX + 1,
          clientY: startY,
        }),
      );
    });
    const activeAfterLargeDrag = await browser.execute(
      () =>
        document.querySelector(
          'header [role="tablist"][aria-label="Open notes"] [role="tab"][aria-selected="true"]',
        )?.textContent ?? "",
    );
    expect(activeAfterLargeDrag).toContain("search-created");

    // Sub-threshold pointer jitter (< 8px) must leave native button `click` completely untouched.
    await browser.execute(() => {
      const row = Array.from(
        document.querySelectorAll<HTMLElement>("aside [data-tree-row]"),
      ).find((el) => el.textContent?.trim() === "README");
      const btn = row?.querySelector("button");
      if (!row || !btn) throw new Error("README row not found");
      const rect = row.getBoundingClientRect();
      const startX = rect.left + 20;
      const startY = rect.top + rect.height / 2;
      btn.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: startX,
          clientY: startY,
        }),
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX: startX + 3,
          clientY: startY + 2,
        }),
      );
      btn.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: startX + 3,
          clientY: startY + 2,
        }),
      );
      btn.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: startX + 3,
          clientY: startY + 2,
        }),
      );
    });
    await $("h1*=Welcome to Inkstone").waitForDisplayed({ timeout: 3000 });

    // Verify TabBar omits HTML5 draggable, reorders via pointer drag, and closes tabs cleanly via 24x24 close button.
    await browser.execute((mac: boolean) => {
      const btn = Array.from(
        document.querySelectorAll<HTMLButtonElement>("aside button"),
      ).find((b) => b.textContent?.trim() === "search-created");
      btn?.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          metaKey: mac,
          ctrlKey: !mac,
        }),
      );
    }, isMacPlatform);
    await $("h1*=Storage Architecture").waitForDisplayed({ timeout: 3000 });

    const tabBarHygiene = await browser.execute(() => {
      const tabs = Array.from(
        document.querySelectorAll<HTMLElement>(
          'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
        ),
      );
      const firstClose = tabs[0]
        ?.querySelector("button")
        ?.getBoundingClientRect();
      return {
        count: tabs.length,
        anyDraggable: tabs.some((t) => t.getAttribute("draggable") === "true"),
        closeBtnWidth: firstClose ? Math.round(firstClose.width) : 0,
        orderBefore: tabs.map((t) => t.textContent?.trim() ?? ""),
      };
    });
    expect(tabBarHygiene.count).toBe(2);
    expect(tabBarHygiene.anyDraggable).toBe(false);
    expect(tabBarHygiene.closeBtnWidth).toBeGreaterThanOrEqual(24);

    const noOpIndicatorCount = await browser.execute(() => {
      const tabs = Array.from(
        document.querySelectorAll<HTMLElement>(
          'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
        ),
      );
      const second = tabs[1];
      const first = tabs[0];
      if (!first || !second) throw new Error("expected 2 tabs");
      const from = second.getBoundingClientRect();
      const to = first.getBoundingClientRect();
      second.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: from.left + 40,
          clientY: from.top + from.height / 2,
        }),
      );
      // Moving over the adjacent right half of tab 0 is a no-op placement and must not show a drop indicator.
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX: to.right - 12,
          clientY: to.top + to.height / 2,
        }),
      );
      return document.querySelectorAll('[data-testid="tab-drop-indicator"]')
        .length;
    });
    expect(noOpIndicatorCount).toBe(0);

    await browser.execute(() => {
      const first = document.querySelector<HTMLElement>(
        'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
      );
      if (!first) throw new Error("expected first tab");
      const to = first.getBoundingClientRect();
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX: to.left + 12,
          clientY: to.top + to.height / 2,
        }),
      );
    });
    await $('[data-testid="tab-drop-indicator"]').waitForDisplayed({
      timeout: 2000,
    });

    await browser.execute(() => {
      const first = document.querySelector<HTMLElement>(
        'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
      );
      if (!first) throw new Error("expected first tab");
      const to = first.getBoundingClientRect();
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: to.left + 12,
          clientY: to.top + to.height / 2,
        }),
      );
    });

    await browser.waitUntil(
      async () =>
        await browser.execute(() => {
          const tabs = Array.from(
            document.querySelectorAll<HTMLElement>(
              'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
            ),
          );
          return tabs[0]?.textContent?.includes("search-created") ?? false;
        }),
      {
        timeout: 3000,
        timeoutMsg:
          "expected pointer-dragging second tab before first tab to reorder tabs",
      },
    );

    const searchTabCloseBtn = await $(
      'header [role="tablist"][aria-label="Open notes"] [role="tab"] button[aria-label*="search-created"]',
    );
    await searchTabCloseBtn.click();
    await $("h1*=Welcome to Inkstone").waitForDisplayed({ timeout: 3000 });

    // Real pointer drag-and-drop move: drag README.md into `projects` folder, then back to vault root.
    await browser.execute(() => {
      const readmeRow = Array.from(
        document.querySelectorAll<HTMLElement>("aside [data-tree-row]"),
      ).find((el) => el.getAttribute("data-tree-row") === "README.md");
      const projectsRow = Array.from(
        document.querySelectorAll<HTMLElement>("aside [data-tree-row]"),
      ).find((el) => el.getAttribute("data-tree-row") === "projects");
      const readmeBtn = readmeRow?.querySelector("button");
      if (!readmeRow || !readmeBtn || !projectsRow) {
        throw new Error("README or projects row not found");
      }
      const from = readmeRow.getBoundingClientRect();
      const to = projectsRow.getBoundingClientRect();
      readmeBtn.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: from.left + 24,
          clientY: from.top + from.height / 2,
        }),
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX: to.left + 24,
          clientY: to.top + to.height / 2,
        }),
      );
      projectsRow.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: to.left + 24,
          clientY: to.top + to.height / 2,
        }),
      );
    });
    await browser.waitUntil(
      () => fs.existsSync(path.join(vaultDir, "projects", "README.md")),
      {
        timeout: 5000,
        timeoutMsg:
          "expected pointer drag onto projects folder to move README.md into projects/",
      },
    );

    await browser.waitUntil(
      async () =>
        await browser.execute(() =>
          Boolean(
            document.querySelector(
              'aside [data-tree-row="projects/README.md"] button',
            ),
          ),
        ),
      { timeout: 5000 },
    );

    await browser.execute(() => {
      const movedBtn = document.querySelector<HTMLButtonElement>(
        'aside [data-tree-row="projects/README.md"] button',
      );
      const treeRoot = document.querySelector<HTMLElement>(
        "aside [data-folder-branch]",
      )?.parentElement;
      if (!movedBtn || !treeRoot) {
        throw new Error("moved README button or treeRoot not found");
      }
      const from = movedBtn.getBoundingClientRect();
      const rootRect = treeRoot.getBoundingClientRect();
      const dropX = rootRect.left + 24;
      const dropY = rootRect.bottom - 12;
      movedBtn.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: from.left + 24,
          clientY: from.top + from.height / 2,
        }),
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX: dropX,
          clientY: dropY,
        }),
      );
      treeRoot.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: dropX,
          clientY: dropY,
        }),
      );
    });
    await browser.waitUntil(
      () => fs.existsSync(path.join(vaultDir, "README.md")),
      {
        timeout: 5000,
        timeoutMsg:
          "expected pointer drag onto tree root background to move projects/README.md back to root",
      },
    );

    // Clicking a sibling row while an empty inline-create input is open at the top must not shift rows before mouseup.
    await $('aside button[aria-label="New note"]').click();
    const createInput = await $("aside input");
    await createInput.waitForDisplayed();

    const shiftDeltaBeforeRelease = await browser.execute(() => {
      const input = document.querySelector<HTMLInputElement>("aside input");
      const targetBtn = Array.from(
        document.querySelectorAll<HTMLButtonElement>("aside button"),
      ).find((b) => b.textContent?.trim() === "search-created");
      if (!input || !targetBtn) throw new Error("inline create or row missing");
      const rectBefore = targetBtn.getBoundingClientRect();
      const x = rectBefore.left + 12;
      const y = rectBefore.top + rectBefore.height / 2;
      targetBtn.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
      );
      targetBtn.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
      );
      input.blur();
      const deltaDuringPress = Math.abs(
        targetBtn.getBoundingClientRect().top - rectBefore.top,
      );
      targetBtn.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
      );
      targetBtn.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
      );
      targetBtn.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
      );
      return deltaDuringPress;
    });
    expect(shiftDeltaBeforeRelease).toBeLessThan(0.5);

    await browser.waitUntil(
      async () =>
        await browser.execute(() => {
          const activeTab =
            document.querySelector(
              'header [role="tablist"][aria-label="Open notes"] [role="tab"][aria-selected="true"]',
            )?.textContent ?? "";
          const hasInput = Boolean(document.querySelector("aside input"));
          return activeTab.includes("search-created") && !hasInput;
        }),
      {
        timeout: 3000,
        timeoutMsg:
          "expected clicking a row below an empty create input to open the row and then dismiss the empty input",
      },
    );
  });
});
