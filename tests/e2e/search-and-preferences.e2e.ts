import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import {
  dispatchMouseHover,
  getVaultDir,
  resetE2eWorkspace,
  typeIntoContentEditable,
  waitForVisibleTooltipText,
} from "./support/e2e-harness";
import {
  assertControlBoxAndStyle,
  assertHorizontalRowLayout,
  assertSwitchesGeometry,
  assertVerticalStackLayout,
} from "./support/layout-invariants";

describe("SearchPalette, Preferences panels, localization & external disk sync/conflicts", () => {
  beforeEach(async () => {
    await resetE2eWorkspace();
  });

  it("searches full-text via Rust index, creates notes from 0-result search, exercises all 6 Preferences panels & typewriter focus, and live-reloads external edits", async () => {
    const vaultDir = getVaultDir();

    // 1. 0-result SearchPalette query creates nested note directly via Enter.
    const quickCreateTrigger = await $("button*=Search notes…");
    await quickCreateTrigger.click();

    const quickCreateInput = await $(
      'input[placeholder="Find a note or search full text…"]',
    );
    await quickCreateInput.waitForDisplayed();
    await quickCreateInput.setValue("specs/quick-draft");

    const createFromSearchItem = await $(
      '[data-slot="command-item"]*=specs/quick-draft.md',
    );
    await createFromSearchItem.waitForDisplayed({ timeout: 5000 });
    await browser.keys("Enter");

    const quickDraftPath = path.join(vaultDir, "specs", "quick-draft.md");
    await browser.waitUntil(() => fs.existsSync(quickDraftPath), {
      timeout: 10000,
      timeoutMsg: "expected specs/quick-draft.md to be created from search",
    });
    await $("h1*=quick-draft").waitForDisplayed();

    // 2. Full-text CJK search in SearchPalette + CommandDialog geometry check.
    const searchTrigger = await $("button*=Search notes…");
    await searchTrigger.click();

    const searchInput = await $(
      'input[placeholder="Find a note or search full text…"]',
    );
    await searchInput.waitForDisplayed();
    await searchInput.setValue("砚台端到端");

    const hitItem = await $('[data-slot="command-item"]*=architecture');
    await hitItem.waitForDisplayed({ timeout: 10000 });
    await assertControlBoxAndStyle('[role="dialog"]', {
      label: "SearchPalette dialog",
      minWidth: 460,
      maxWidth: 640,
      minHeight: 96,
    });
    await assertControlBoxAndStyle(
      '[role="dialog"] [data-slot="command-input-wrapper"]',
      {
        label: "SearchPalette CommandInput wrapper",
        minWidth: 440,
        minHeight: 36,
        maxHeight: 48,
      },
    );
    await assertControlBoxAndStyle(
      'input[placeholder="Find a note or search full text…"]',
      {
        label: "SearchPalette input",
        minWidth: 380,
        expectedFontSizePx: 14,
      },
    );
    await hitItem.click();

    const archHeading = await $("h1*=Storage Architecture");
    await archHeading.waitForDisplayed();

    const headingTopBeforeFocus = await browser.execute(
      () =>
        document.querySelector(".tiptap h1")?.getBoundingClientRect().top ?? 0,
    );

    // 3. Open Preferences and verify themes, vertical keyboard nav, Typography, Code blocks, Updates, and Writing panels.
    const prefsBtn = await $('button[aria-label="Preferences"]');
    await prefsBtn.click();

    const sumiCard = await $("button*=Sumi Night");
    await sumiCard.waitForDisplayed();

    const dialogRect = await browser.execute(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const rect = dialog?.getBoundingClientRect();
      return rect
        ? { width: Math.round(rect.width), height: Math.round(rect.height) }
        : { width: 0, height: 0 };
    });
    expect(dialogRect.width).toBeGreaterThanOrEqual(700);
    expect(dialogRect.height).toBeGreaterThanOrEqual(450);

    await sumiCard.click();

    const appliedTheme = await browser.execute(
      () => document.documentElement.dataset.theme,
    );
    expect(appliedTheme).toBe("sumi");

    await assertVerticalStackLayout(
      '[role="dialog"] aside [role="tablist"]',
      '[role="tab"]',
      {
        label: "SettingsModal vertical navigation tabs",
        exactCount: 6,
        minItemWidth: 160,
        minItemHeight: 30,
        maxItemHeight: 44,
      },
    );
    await assertHorizontalRowLayout(
      '[role="dialog"] [data-slot="toggle-group"][aria-label="Language"]',
      '[data-slot="toggle-group-item"]',
      {
        label: "SettingsModal Language SegmentedRow",
        exactCount: 2,
        minContainerHeight: 30,
        maxContainerHeight: 38,
        minItemWidth: 52,
        minItemHeight: 24,
        maxItemHeight: 32,
      },
    );
    await assertSwitchesGeometry('[role="dialog"]', {
      label: "SettingsModal Follow system switch",
      minCount: 1,
    });
    const themeGridOk = await browser.execute(() => {
      const cards = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"] .grid.grid-cols-2 > button[aria-pressed]',
        ),
      ).map((el) => el.getBoundingClientRect());
      if (cards.length !== 4) return false;
      return (
        cards.every((r) => r.width >= 200 && r.height >= 100) &&
        Math.abs(cards[0].top - cards[1].top) <= 2 &&
        Math.abs(cards[2].top - cards[3].top) <= 2 &&
        cards[1].left > cards[0].right &&
        cards[2].top > cards[0].bottom
      );
    });
    expect(themeGridOk).toBe(true);

    const generalTab = await $('[role="dialog"]').$(
      '[role="tab"]*=General & appearance',
    );
    const typographyTab = await $('[role="dialog"]').$(
      '[role="tab"]*=Typography',
    );
    await browser.execute(() => {
      document
        .querySelector<HTMLElement>(
          '[role="dialog"] aside [role="tab"][aria-selected="true"]',
        )
        ?.focus();
    });
    await browser.keys("ArrowDown");
    await browser.waitUntil(
      async () =>
        (await typographyTab.getAttribute("aria-selected")) === "true",
      {
        timeout: 3000,
        timeoutMsg:
          "expected ArrowDown on vertical Preferences tablist to activate Typography",
      },
    );
    await browser.keys("ArrowUp");
    await browser.waitUntil(
      async () => (await generalTab.getAttribute("aria-selected")) === "true",
      {
        timeout: 3000,
        timeoutMsg:
          "expected ArrowUp on vertical Preferences tablist to return to General & appearance",
      },
    );
    await browser.keys("ArrowDown");

    const fontSlider = await $('[role="dialog"] [data-slot="slider"]');
    await fontSlider.waitForDisplayed();

    const typographyGeometry = await browser.execute(() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return null;

      const navTabs = Array.from(
        dialog.querySelectorAll<HTMLElement>('aside [role="tab"]'),
      ).map((el) => Math.round(el.getBoundingClientRect().height));

      const sliderRect = dialog
        .querySelector<HTMLElement>('[data-slot="slider"]')
        ?.getBoundingClientRect();
      const trackRect = dialog
        .querySelector<HTMLElement>('[data-slot="slider-track"]')
        ?.getBoundingClientRect();

      const segmentedGroups = Array.from(
        dialog.querySelectorAll<HTMLElement>('[data-slot="toggle-group"]'),
      )
        .filter((group) => group.offsetParent !== null)
        .map((group) => {
          const rects = Array.from(
            group.querySelectorAll<HTMLElement>(
              '[data-slot="toggle-group-item"]',
            ),
          ).map((item) => item.getBoundingClientRect());
          let horizontal = rects.length >= 2;
          for (let i = 1; i < rects.length; i += 1) {
            if (
              Math.abs(rects[i].top - rects[i - 1].top) > 2 ||
              rects[i].left < rects[i - 1].right - 1
            ) {
              horizontal = false;
            }
          }
          return { count: rects.length, horizontal };
        });

      return {
        navTabs,
        sliderWidth: Math.round(sliderRect?.width ?? 0),
        trackWidth: Math.round(trackRect?.width ?? 0),
        trackHeight: Math.round(trackRect?.height ?? 0),
        segmentedGroups,
      };
    });

    expect(typographyGeometry).not.toBeNull();
    expect(typographyGeometry!.navTabs).toHaveLength(6);
    for (const h of typographyGeometry!.navTabs) {
      expect(h).toBeGreaterThanOrEqual(30);
      expect(h).toBeLessThanOrEqual(44);
    }
    expect(typographyGeometry!.sliderWidth).toBeGreaterThanOrEqual(130);
    expect(typographyGeometry!.trackWidth).toBeGreaterThanOrEqual(130);
    expect(typographyGeometry!.trackHeight).toBeGreaterThanOrEqual(4);
    expect(typographyGeometry!.segmentedGroups).toEqual([
      { count: 3, horizontal: true },
      { count: 4, horizontal: true },
    ]);

    const relaxedBtn = await $('[role="dialog"]').$("button=Relaxed");
    await relaxedBtn.click();
    expect(await relaxedBtn.getAttribute("aria-pressed")).toBe("true");
    await relaxedBtn.click();
    expect(await relaxedBtn.getAttribute("aria-pressed")).toBe("true");
    const normalLineBtn = await $('[role="dialog"]').$("button=Normal");
    await normalLineBtn.click();
    expect(await normalLineBtn.getAttribute("aria-pressed")).toBe("true");
    await assertControlBoxAndStyle(
      '[role="dialog"] [data-slot="slider-thumb"]',
      {
        label: "SettingsModal Font size SliderThumb",
        minWidth: 12,
        maxWidth: 18,
        minHeight: 12,
        maxHeight: 18,
      },
    );

    const codeMdTab = await $('[role="dialog"]').$('[role="tab"]*=Code blocks');
    await codeMdTab.click();
    await assertSwitchesGeometry('[role="dialog"]', {
      label: "SettingsModal Code blocks & Markdown switches",
      minCount: 3,
    });

    const updatesTab = await $('[role="dialog"]').$('[role="tab"]*=Updates');
    await updatesTab.click();
    const checkUpdatesBtn = await $('[role="dialog"]').$(
      "button*=Check for updates",
    );
    await checkUpdatesBtn.waitForDisplayed();
    await assertControlBoxAndStyle(
      '[role="dialog"] [data-slot="tabs-content"] button[data-slot="button"]',
      {
        label: "SettingsModal Updates action button",
        minWidth: 100,
        minHeight: 28,
      },
    );

    const writingTab = await $('[role="dialog"]').$('[role="tab"]*=Writing');
    await writingTab.click();
    await assertSwitchesGeometry('[role="dialog"]', {
      label: "SettingsModal Writing switches before toggle",
      minCount: 6,
    });

    const focusSwitch = await $(
      '[role="switch"][aria-label="Typewriter & focus mode"]',
    );
    if ((await focusSwitch.getAttribute("aria-checked")) !== "true") {
      await focusSwitch.click();
    }
    await assertSwitchesGeometry('[role="dialog"]', {
      label: "SettingsModal Writing switches after toggle",
      minCount: 6,
    });

    const archPath = path.join(vaultDir, "projects", "architecture.md");
    const blurredFocusLayout = await browser.execute(() => ({
      hasClass: Boolean(document.querySelector(".tiptap.focus-typewriter")),
      dimCountWhileBlurred:
        document.querySelectorAll(".tiptap .focus-dim").length,
      headingTop:
        document.querySelector(".tiptap h1")?.getBoundingClientRect().top ?? 0,
    }));
    expect(blurredFocusLayout.hasClass).toBe(true);
    expect(blurredFocusLayout.dimCountWhileBlurred).toBe(0);
    expect(
      Math.abs(blurredFocusLayout.headingTop - headingTopBeforeFocus),
    ).toBeLessThan(1);

    const closePrefsBtn = await $('button[aria-label="Close preferences"]');
    await closePrefsBtn.click();

    const focusedDimCount = await browser.execute(() => {
      const pm = document.querySelector<HTMLElement>(".ProseMirror");
      pm?.focus();
      return document.querySelectorAll(".tiptap .focus-dim").length;
    });
    expect(focusedDimCount).toBeGreaterThan(0);

    const blurredAgainDimCount = await browser.execute(() => {
      const pm = document.querySelector<HTMLElement>(".ProseMirror");
      pm?.blur();
      return document.querySelectorAll(".tiptap .focus-dim").length;
    });
    expect(blurredAgainDimCount).toBe(0);

    const tallParagraphs = Array.from(
      { length: 14 },
      (_, idx) =>
        `Paragraph line ${idx + 1} for typewriter scroll verification.`,
    ).join("\n\n");
    fs.writeFileSync(
      archPath,
      `# Tall Focus Note\n\n${tallParagraphs}\n`,
      "utf8",
    );

    await $("h1*=Tall Focus Note").waitForDisplayed({ timeout: 10000 });
    const lowerTarget = await browser.execute(() => {
      const scroller = document
        .querySelector(".ProseMirror")
        ?.closest<HTMLElement>(".overflow-y-auto");
      if (!scroller) return null;
      scroller.scrollTop = 0;
      const containerRect = scroller.getBoundingClientRect();
      const minTop = containerRect.top + containerRect.height * 0.6;
      const maxBottom = containerRect.bottom - 24;
      for (const p of Array.from(document.querySelectorAll(".tiptap p"))) {
        const r = p.getBoundingClientRect();
        if (r.top >= minTop && r.bottom <= maxBottom && p.textContent) {
          return {
            text: p.textContent,
            x: Math.round(r.left + 40),
            y: Math.round(r.top + r.height / 2),
          };
        }
      }
      return null;
    });
    expect(lowerTarget).not.toBeNull();

    await browser.executeAsync(
      (coords: { x: number; y: number }, done: (ok: boolean) => void) => {
        type PmDom = HTMLElement & {
          editor?: {
            view: {
              posAtCoords: (c: {
                left: number;
                top: number;
              }) => { pos: number } | null;
              dispatch: (tr: unknown) => void;
            };
            state: {
              selection: {
                constructor: {
                  near: (resolved: unknown) => unknown;
                };
              };
              doc: { resolve: (pos: number) => unknown };
              tr: {
                setSelection: (sel: unknown) => {
                  setMeta: (k: string, v: unknown) => unknown;
                };
              };
            };
          };
        };
        const pm = document.querySelector<PmDom>(".ProseMirror");
        const hit =
          (document.elementFromPoint(coords.x, coords.y) as HTMLElement) ?? pm;
        if (!pm || !hit || !pm.editor) {
          done(false);
          return;
        }
        hit.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            button: 0,
            buttons: 1,
            clientX: coords.x,
            clientY: coords.y,
          }),
        );
        hit.dispatchEvent(
          new MouseEvent("mousedown", {
            bubbles: true,
            button: 0,
            buttons: 1,
            clientX: coords.x,
            clientY: coords.y,
          }),
        );
        pm.focus({ preventScroll: true });
        const hitPos = pm.editor.view.posAtCoords({
          left: coords.x,
          top: coords.y,
        });
        if (hitPos) {
          const SelectionCtor = pm.editor.state.selection.constructor;
          const nextSel = SelectionCtor.near(
            pm.editor.state.doc.resolve(hitPos.pos),
          );
          pm.editor.view.dispatch(
            pm.editor.state.tr.setSelection(nextSel).setMeta("pointer", true),
          );
        }
        setTimeout(() => {
          const releaseTarget =
            (document.elementFromPoint(coords.x, coords.y) as HTMLElement) ??
            pm;
          releaseTarget.dispatchEvent(
            new PointerEvent("pointerup", {
              bubbles: true,
              button: 0,
              buttons: 0,
              clientX: coords.x,
              clientY: coords.y,
            }),
          );
          releaseTarget.dispatchEvent(
            new MouseEvent("mouseup", {
              bubbles: true,
              button: 0,
              buttons: 0,
              clientX: coords.x,
              clientY: coords.y,
            }),
          );
          done(true);
        }, 90);
      },
      { x: lowerTarget!.x, y: lowerTarget!.y },
    );
    await browser.pause(120);

    const afterMouseClick = await browser.execute((expectedText: string) => {
      type PmDom = HTMLElement & {
        editor?: { state: { selection: { empty: boolean } } };
      };
      const pm = document.querySelector<PmDom>(".ProseMirror");
      const scroller = pm?.closest<HTMLElement>(".overflow-y-auto");
      const target = Array.from(document.querySelectorAll(".tiptap p")).find(
        (el) => el.textContent === expectedText,
      );
      return {
        scrollTop: scroller?.scrollTop ?? -1,
        isCollapsed: pm?.editor?.state.selection.empty ?? false,
        targetDimmed: target?.classList.contains("focus-dim") ?? true,
        dimCount: document.querySelectorAll(".tiptap .focus-dim").length,
      };
    }, lowerTarget!.text);
    expect(afterMouseClick.scrollTop).toBe(0);
    expect(afterMouseClick.isCollapsed).toBe(true);
    expect(afterMouseClick.targetDimmed).toBe(false);
    expect(afterMouseClick.dimCount).toBeGreaterThan(5);

    await browser.execute(() => {
      type PmDom = HTMLElement & {
        editor?: { commands: { insertContent: (text: string) => boolean } };
      };
      const pm = document.querySelector<PmDom>(".ProseMirror");
      pm?.focus({ preventScroll: true });
      pm?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "!", bubbles: true }),
      );
      pm?.editor?.commands.insertContent("!");
    });
    await browser.waitUntil(
      async () =>
        (await browser.execute(
          () =>
            document
              .querySelector(".ProseMirror")
              ?.closest<HTMLElement>(".overflow-y-auto")?.scrollTop ?? 0,
        )) > 40,
      {
        timeout: 3000,
        timeoutMsg:
          "expected keyboard typing below midline to trigger typewriter upward glide",
      },
    );
    await browser.waitUntil(
      () => fs.readFileSync(archPath, "utf8").includes("!"),
      {
        timeout: 5000,
        timeoutMsg: "expected typed character to flush to disk cleanly",
      },
    );

    fs.writeFileSync(
      archPath,
      "# Live External Reload\n\nUpdated directly on disk by an external agent.\n",
      "utf8",
    );
    await $("h1*=Live External Reload").waitForDisplayed({ timeout: 10000 });
  });

  it("protects unsaved local edits with a conflict banner when disk changes externally and resolves both Keep and Reload branches", async () => {
    const vaultDir = getVaultDir();
    const readmePath = path.join(vaultDir, "README.md");
    const pmSelector = '.ProseMirror[contenteditable="true"]';
    await $(pmSelector).waitForDisplayed();

    // 1. "Keep my edits" resolution branch.
    await typeIntoContentEditable(pmSelector, " [unsaved local draft]");
    fs.writeFileSync(
      readmePath,
      "# Conflicting External Version\n\nConcurrent edit on disk.\n",
      "utf8",
    );

    const conflictBanner = await $(
      "span*=This file changed on disk outside Inkstone while you had unsaved edits.",
    );
    await conflictBanner.waitForDisplayed({ timeout: 10000 });

    const keepBtn = await $("button*=Keep my edits");
    await keepBtn.click();

    await conflictBanner.waitForDisplayed({ reverse: true, timeout: 10000 });
    await browser.waitUntil(
      () =>
        fs.readFileSync(readmePath, "utf8").includes("[unsaved local draft]"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected Keep my edits resolution to persist local edits to disk",
      },
    );

    // 2. "Reload from disk" resolution branch.
    await typeIntoContentEditable(pmSelector, " [discarded local draft]");
    fs.writeFileSync(
      readmePath,
      "# Reloaded Disk Winner\n\nDisk version chosen over local draft.\n",
      "utf8",
    );

    const reloadedConflictBanner = await $(
      "span*=This file changed on disk outside Inkstone while you had unsaved edits.",
    );
    await reloadedConflictBanner.waitForDisplayed({ timeout: 10000 });
    const reloadBtn = await $("button*=Reload from disk");
    await reloadBtn.click();
    await reloadedConflictBanner.waitForDisplayed({
      reverse: true,
      timeout: 10000,
    });
    await $("h1*=Reloaded Disk Winner").waitForDisplayed();
  });

  it("switches UI language between English and Simplified Chinese in Preferences and persists selection", async () => {
    const prefsBtn = await $('button[aria-label="Preferences"]');
    await prefsBtn.click();

    const zhBtn = await $("button=简体中文");
    await zhBtn.waitForDisplayed();
    await zhBtn.click();

    const zhHeading = await $("h2=偏好设置");
    await zhHeading.waitForDisplayed();

    const { lang, saved } = await browser.execute(() => ({
      lang: document.documentElement.lang,
      saved: window.localStorage.getItem("inkstone:language-v1"),
    }));
    expect(lang).toBe("zh-CN");
    expect(saved).toBe("zh-CN");

    const closeZhPrefs = await $('button[aria-label="关闭偏好设置"]');
    await closeZhPrefs.click();

    const zhSearchTrigger = await $("button*=搜索笔记…");
    await expect(zhSearchTrigger).toBeDisplayed();

    const zhPrefsBtn = await $('button[aria-label="偏好设置"]');
    await zhPrefsBtn.click();

    const enBtn = await $("button=English");
    await enBtn.waitForDisplayed();
    await enBtn.click();

    const enHeading = await $("h2=Preferences");
    await enHeading.waitForDisplayed();
    const closeEnPrefs = await $('button[aria-label="Close preferences"]');
    await closeEnPrefs.click();

    await dispatchMouseHover('button[aria-label="New folder"]', "enter");
    const folderTip = await waitForVisibleTooltipText("New folder");
    expect(folderTip).toContain("New folder");
    await dispatchMouseHover('button[aria-label="New folder"]', "leave");
  });
});
