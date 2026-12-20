import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import {
  assertControlBoxAndStyle,
  assertHorizontalRowLayout,
  assertSwitchesGeometry,
  assertVerticalSeparators,
  assertVerticalStackLayout,
} from "./layout-invariants";

const getVaultDir = () => process.env.INKSTONE_E2E_VAULT_DIR!;
const getDataDir = () => process.env.INKSTONE_E2E_DATA_DIR!;

async function typeIntoContentEditable(
  selector: string,
  text: string,
): Promise<void> {
  await browser.execute(
    (sel: string, value: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) throw new Error(`Editable element not found: ${sel}`);
      el.focus();
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      document.execCommand("insertText", false, value);
    },
    selector,
    text,
  );
}

async function dispatchMouseHover(
  selector: string,
  action: "enter" | "leave",
): Promise<boolean> {
  return browser.execute(
    (sel: string, mode: "enter" | "leave") => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) throw new Error(`Hover target not found: ${sel}`);
      const rect = el.getBoundingClientRect();
      const clientX = rect.left + rect.width / 2;
      const clientY = rect.top + rect.height / 2;
      if (mode === "enter") {
        // React synthesizes onPointerEnter/onMouseEnter from bubbling pointerover/mouseover at #root.
        el.dispatchEvent(
          new PointerEvent("pointerover", {
            bubbles: true,
            clientX,
            clientY,
            pointerType: "mouse",
          }),
        );
        el.dispatchEvent(
          new PointerEvent("pointerenter", {
            bubbles: false,
            clientX,
            clientY,
            pointerType: "mouse",
          }),
        );
        el.dispatchEvent(
          new MouseEvent("mouseover", {
            bubbles: true,
            clientX,
            clientY,
          }),
        );
        el.dispatchEvent(
          new MouseEvent("mouseenter", {
            bubbles: false,
            clientX,
            clientY,
          }),
        );
      } else {
        el.dispatchEvent(
          new PointerEvent("pointerout", {
            bubbles: true,
            clientX: 0,
            clientY: 0,
            pointerType: "mouse",
          }),
        );
        el.dispatchEvent(
          new MouseEvent("mouseout", {
            bubbles: true,
            clientX: 0,
            clientY: 0,
          }),
        );
        el.dispatchEvent(
          new MouseEvent("mouseleave", {
            bubbles: false,
            clientX: 0,
            clientY: 0,
          }),
        );
      }
      return el.hasAttribute("data-base-ui-tooltip-trigger");
    },
    selector,
    action,
  );
}

async function waitForVisibleTooltipText(expected: string): Promise<string> {
  let matchedText = "";
  await browser.waitUntil(
    async () => {
      const found = await browser.execute((needle: string) => {
        const tips = document.querySelectorAll<HTMLElement>(
          '[data-slot="tooltip-content"][data-open]',
        );
        for (const tip of tips) {
          const style = window.getComputedStyle(tip);
          const rect = tip.getBoundingClientRect();
          const content = tip.textContent ?? "";
          if (
            style.visibility !== "hidden" &&
            style.display !== "none" &&
            Number(style.opacity) >= 0.9 &&
            rect.width > 0 &&
            rect.height > 0 &&
            content.includes(needle)
          ) {
            return content;
          }
        }
        return null;
      }, expected);
      if (found !== null) {
        matchedText = found;
        return true;
      }
      return false;
    },
    {
      timeout: 3000,
      timeoutMsg: `expected visible ActionTooltip containing "${expected}"`,
    },
  );
  return matchedText;
}

describe("Inkstone native desktop E2E workflows", () => {
  before(async () => {
    // Pin English locale so selectors stay deterministic regardless of host OS language.
    const currentLang = await browser.execute(() => {
      window.localStorage.setItem("inkstone:language-v1", "en");
      return document.documentElement.lang;
    });
    if (currentLang !== "en") {
      await browser.refresh();
    }
  });

  it("opens a real disk vault with zero hidden-file intrusion and renders Markdown + Frontmatter", async () => {
    const vaultDir = getVaultDir();
    const proseHeading = await $("h1*=Welcome to Inkstone");
    await proseHeading.waitForDisplayed({ timeout: 15000 });
    await expect(proseHeading).toHaveText("Welcome to Inkstone");

    const propertiesBtn = await $("button*=Properties (2)");
    await expect(propertiesBtn).toBeDisplayed();

    await assertHorizontalRowLayout(
      'header [data-slot="tabs-list"]',
      '[data-slot="tabs-trigger"]',
      {
        label: "WorkspaceHeader Edit/Source Tabs",
        exactCount: 2,
        minContainerHeight: 26,
        maxContainerHeight: 30,
        minItemWidth: 44,
        minItemHeight: 20,
        maxItemHeight: 28,
      },
    );

    const collapsedFmHeight = await browser.execute(
      () =>
        document
          .querySelector<HTMLElement>('[data-slot="collapsible"]')
          ?.getBoundingClientRect().height ?? 0,
    );
    expect(collapsedFmHeight).toBeGreaterThanOrEqual(28);
    expect(collapsedFmHeight).toBeLessThanOrEqual(42);

    await propertiesBtn.click();
    await $('[data-slot="collapsible-content"]').waitForDisplayed();
    const expandedFmHeight = await browser.execute(
      () =>
        document
          .querySelector<HTMLElement>('[data-slot="collapsible"]')
          ?.getBoundingClientRect().height ?? 0,
    );
    expect(expandedFmHeight - collapsedFmHeight).toBeGreaterThanOrEqual(36);
    await assertHorizontalRowLayout(
      '[data-slot="collapsible-content"] span.flex.flex-wrap',
      '[data-slot="badge"]',
      {
        label: "Frontmatter tag badges",
        exactCount: 2,
        minItemWidth: 36,
        minItemHeight: 16,
        maxItemHeight: 26,
      },
    );
    await propertiesBtn.click();

    // Verify strict zero-intrusion contract on the real filesystem (only `.git`, `README.md`, `projects`).
    const entries = fs.readdirSync(vaultDir).sort();
    expect(entries).toEqual([".git", "README.md", "projects"]);

    // Verify reading clean notes never modifies disk content.
    const readmeBefore = fs.readFileSync(
      path.join(vaultDir, "README.md"),
      "utf8",
    );
    expect(readmeBefore).toContain("title: Inkstone E2E Vault");
  });

  it("creates a new note from the sidebar, edits across Edit / Source views, toggles Read-only Lock, and saves atomically to disk", async () => {
    const vaultDir = getVaultDir();
    const hasTrigger = await dispatchMouseHover(
      'button[aria-label="New note"]',
      "enter",
    );
    expect(hasTrigger).toBe(true);
    const newNoteTip = await waitForVisibleTooltipText("New note");
    expect(newNoteTip).toContain("New note");
    const newNoteBtn = await $('button[aria-label="New note"]');
    await newNoteBtn.click();
    await dispatchMouseHover('button[aria-label="New note"]', "leave");

    const nameInput = await $('input[placeholder="Note name…"]');
    await nameInput.waitForDisplayed();
    await nameInput.setValue("daily-journal");
    await browser.keys("Enter");

    const newFileOnDisk = path.join(vaultDir, "daily-journal.md");
    await browser.waitUntil(() => fs.existsSync(newFileOnDisk), {
      timeout: 10000,
      timeoutMsg: "expected daily-journal.md to be created on disk",
    });

    // Plain notes without YAML frontmatter must stay clean with no "+ Add property" clutter.
    const addPropertyClutter = await $("button*=Add property");
    await expect(addPropertyClutter).not.toBeDisplayed();

    // Type in Tiptap Edit mode first and verify debounced atomic save to real disk.
    const pmSelector = '.ProseMirror[contenteditable="true"]';
    await $(pmSelector).waitForDisplayed();
    await typeIntoContentEditable(pmSelector, "First line from Tiptap.");

    await browser.waitUntil(
      () =>
        fs
          .readFileSync(newFileOnDisk, "utf8")
          .includes("First line from Tiptap."),
      {
        timeout: 10000,
        timeoutMsg: "expected Tiptap edit to flush to disk",
      },
    );

    // Switch to Source mode (CodeMirror 6), append raw Markdown heading, and verify disk persistence.
    const sourceTab = await $('button[role="tab"]*=Source');
    await sourceTab.click();

    const cmSelector = '.cm-content[contenteditable="true"]';
    await $(cmSelector).waitForDisplayed();
    await typeIntoContentEditable(
      cmSelector,
      "\n\n## Source Section\n\nAppended in CodeMirror source mode.",
    );

    await browser.waitUntil(
      () =>
        fs
          .readFileSync(newFileOnDisk, "utf8")
          .includes("Appended in CodeMirror source mode."),
      {
        timeout: 10000,
        timeoutMsg: "expected Source mode Markdown to flush to disk",
      },
    );

    // Return to Edit View and toggle Read-only Lock: prose renders the new heading and editor becomes non-editable.
    const editTab = await $('button[role="tab"]*=Edit');
    await editTab.click();

    const renderedHeading = await $("h2*=Source Section");
    await renderedHeading.waitForDisplayed();

    const lockBtn = await $('button[aria-label="Lock note"]');
    await lockBtn.click();

    const isContentEditable = await browser.execute(() => {
      const pm = document.querySelector(".ProseMirror");
      return pm?.getAttribute("contenteditable");
    });
    expect(isContentEditable).toBe("false");

    // Unlock note and verify editable state is restored without layout disruption.
    const unlockBtn = await $('button[aria-label="Unlock note"]');
    await unlockBtn.click();
    await browser.waitUntil(
      async () =>
        (await browser.execute(() =>
          document
            .querySelector(".ProseMirror")
            ?.getAttribute("contenteditable"),
        )) === "true",
    );

    // Paste a screenshot-style clipboard image (populated via DataTransfer.items -> asset_save)
    // and verify it saves into `assets/<sha256_16>.png` and renders + persists relative Markdown.
    await browser.execute(() => {
      const pm = document.querySelector<HTMLElement>(".ProseMirror");
      if (!pm) throw new Error("ProseMirror root missing");
      pm.focus();
      const onePxPng = new Uint8Array([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0,
        1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65,
        84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73,
        69, 78, 68, 174, 66, 96, 130,
      ]);
      const dt = new DataTransfer();
      dt.items.add(
        new File([onePxPng], "screenshot.png", { type: "image/png" }),
      );
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      pm.dispatchEvent(pasteEvent);
    });

    await browser.waitUntil(
      () =>
        /!\[\]\(assets\/[0-9a-f]{16}\.png\)/.test(
          fs.readFileSync(newFileOnDisk, "utf8"),
        ),
      {
        timeout: 10000,
        timeoutMsg:
          "expected pasted image to save to assets/<hash>.png and flush relative Markdown to disk",
      },
    );
    const assetsDir = path.join(vaultDir, "assets");
    expect(fs.existsSync(assetsDir)).toBe(true);
    expect(
      fs
        .readdirSync(assetsDir)
        .some((name) => /^[0-9a-f]{16}\.png$/.test(name)),
    ).toBe(true);
  });

  it("searches full-text via Rust in-memory index, switches paper-and-ink themes, and live-reloads external disk edits", async () => {
    const vaultDir = getVaultDir();
    const editTab = await $('button[role="tab"]*=Edit');
    if (await editTab.isDisplayed()) {
      await editTab.click();
    }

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

    // Switch paper-and-ink theme inside Preferences (opened from the sidebar footer) and assert live root DOM theme update.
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
      minCount: 5,
    });

    // Verify enabling Typewriter & focus mode:
    // 1) keeps short notes top-aligned (zero 40vh drop),
    // 2) does NOT dim the entire note while the editor is unfocused (e.g. browsing/reading),
    // 3) spotlights only the active block once the editor gains focus and clears on blur.
    const focusSwitch = await $(
      '[role="switch"][aria-label="Typewriter & focus mode"]',
    );
    if ((await focusSwitch.getAttribute("aria-checked")) !== "true") {
      await focusSwitch.click();
    }
    await assertSwitchesGeometry('[role="dialog"]', {
      label: "SettingsModal Writing switches after toggle",
      minCount: 5,
    });
    const archPath = path.join(vaultDir, "projects", "architecture.md");
    try {
      const blurredFocusLayout = await browser.execute(() => ({
        hasClass: Boolean(document.querySelector(".tiptap.focus-typewriter")),
        dimCountWhileBlurred:
          document.querySelectorAll(".tiptap .focus-dim").length,
        headingTop:
          document.querySelector(".tiptap h1")?.getBoundingClientRect().top ??
          0,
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

      // Load a tall multi-paragraph note to verify a real human mouse click (with 90ms hold)
      // below the 40% midline never scrolls or causes accidental multi-line selection,
      // whereas keyboard navigation smoothly glides upward.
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
            (document.elementFromPoint(coords.x, coords.y) as HTMLElement) ??
            pm;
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
    } finally {
      const dialogOpen = await $('button[aria-label="Close preferences"]');
      if (!(await dialogOpen.isDisplayed())) {
        await prefsBtn.click();
      }
      const resetWritingTab = await $('[role="dialog"]').$(
        '[role="tab"]*=Writing',
      );
      await resetWritingTab.click();
      const resetFocusSwitch = await $(
        '[role="switch"][aria-label="Typewriter & focus mode"]',
      );
      if ((await resetFocusSwitch.getAttribute("aria-checked")) === "true") {
        await resetFocusSwitch.click();
      }
      const closePrefsAfterReset = await $(
        'button[aria-label="Close preferences"]',
      );
      await closePrefsAfterReset.click();
    }

    // Simulate an external AI tool / Git modifying the active clean file directly on disk.
    fs.writeFileSync(
      archPath,
      "# Live External Reload\n\nUpdated directly on disk by an external agent.\n",
      "utf8",
    );

    const reloadedHeading = await $("h1*=Live External Reload");
    await reloadedHeading.waitForDisplayed({ timeout: 10000 });
  });

  it("protects unsaved local edits with a conflict banner when disk changes externally and resolves cleanly", async () => {
    const vaultDir = getVaultDir();
    const archPath = path.join(vaultDir, "projects", "architecture.md");

    const pmSelector = '.ProseMirror[contenteditable="true"]';
    await $(pmSelector).waitForDisplayed();

    // Make a local edit and immediately modify the file externally before/against the buffer.
    // Specifically: edit locally, and before the 500ms debounce fires, rewrite disk with conflicting content.
    await typeIntoContentEditable(pmSelector, " [unsaved local draft]");
    fs.writeFileSync(
      archPath,
      "# Conflicting External Version\n\nConcurrent edit on disk.\n",
      "utf8",
    );

    const conflictBanner = await $(
      "span*=This file changed on disk outside Inkstone while you had unsaved edits.",
    );
    await conflictBanner.waitForDisplayed({ timeout: 10000 });

    // Choose "Keep my edits" to force-overwrite disk and clear the conflict state.
    const keepBtn = await $("button*=Keep my edits");
    await keepBtn.click();

    await conflictBanner.waitForDisplayed({ reverse: true, timeout: 10000 });
    await browser.waitUntil(
      () => fs.readFileSync(archPath, "utf8").includes("[unsaved local draft]"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected conflict resolution to persist local edits to disk",
      },
    );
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

    // Verify sidebar button hover displays localized ActionTooltip cleanly.
    await dispatchMouseHover('button[aria-label="New folder"]', "enter");
    const folderTip = await waitForVisibleTooltipText("New folder");
    expect(folderTip).toContain("New folder");
    await dispatchMouseHover('button[aria-label="New folder"]', "leave");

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

    // Create a second tab explicitly via the "+" New tab button, load daily-journal into it, then switch back.
    const newTabBtn = await $('button[aria-label="New tab"]');
    await newTabBtn.click();

    const emptyStateTitle = await $("p=Select a note or create a new one");
    await emptyStateTitle.waitForDisplayed();

    const sidebarJournalBtn = await $("button=daily-journal");
    await sidebarJournalBtn.click();
    await $("h1*=daily-journal").waitForDisplayed();

    const archTab = await $('[role="tab"]*=architecture');
    await archTab.click();
    await $("h1*=Live External Reload").waitForDisplayed();

    // Verify unified single-tier header embeds outward-curved active tabs flush with the paper canvas
    // and keeps active/inactive tab labels strictly aligned with left/right header buttons.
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

    // Verify macOS overlay titlebar drag region and dynamic traffic-light safe inset when sidebar collapses.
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

    // Verify blank titlebar space right of the "+" button is exposed for dragging and double-clicking it zooms/restores the native window.
    const blankHeaderProbe = await browser.execute(() => {
      const header = document.querySelector("header");
      const newTabBtn = header?.querySelector<HTMLElement>(
        'button[aria-label="New tab"]',
      );
      const rightToolbar = header?.lastElementChild as HTMLElement | null;
      if (!header || !newTabBtn || !rightToolbar) return null;
      const headerRect = header.getBoundingClientRect();
      const newTabRect = newTabBtn.getBoundingClientRect();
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
          const newTabBtn = header.querySelector<HTMLElement>(
            'button[aria-label="New tab"]',
          );
          const rightToolbar = header.lastElementChild as HTMLElement | null;
          if (!newTabBtn || !rightToolbar) return false;
          const headerRect = header.getBoundingClientRect();
          const newTabRect = newTabBtn.getBoundingClientRect();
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
      // Double-clicking an interactive tab must never trigger window maximize.
      expect(await dispatchHeaderDoubleClick("activeTab")).toBe(true);
      await browser.pause(120);
      expect((await readNativeWindowState()).maximized).toBe(false);

      // Double-clicking blank titlebar zooms/maximizes the window to fill the visible screen.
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
          timeout: 5_000,
          timeoutMsg:
            "Expected double-clicking blank titlebar to zoom/maximize the native window",
        },
      );

      // Double-clicking blank titlebar again restores the original window dimensions.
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
          timeout: 5_000,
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

    // Verify adjacent file-tree rows (including inside expanded folders) maintain a clean 2px breathing gap.
    const minTreeRowGapPx = await browser.execute(() => {
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>('aside [draggable="true"]'),
      );
      if (rows.length < 3) return -1;
      let minGap = Infinity;
      for (let i = 0; i < rows.length - 1; i += 1) {
        const current = rows[i].getBoundingClientRect();
        const next = rows[i + 1].getBoundingClientRect();
        minGap = Math.min(minGap, next.top - current.bottom);
      }
      return minGap;
    });
    expect(minTreeRowGapPx).toBeGreaterThanOrEqual(1.5);

    // Verify single-clicking a sidebar file swaps the document in place without remounting ProseMirror,
    // and double-clicking a sidebar file never triggers inline rename.
    await browser.execute(() => {
      document
        .querySelector(".ProseMirror")
        ?.setAttribute("data-e2e-instance", "kept");
    });
    const readmeTreeBtn = await $("button=README");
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
  });

  it("navigates via Outline across Source/Edit, restores panels around Zen mode, reloads disk conflicts, remaps tabs on folder rename/trash, closes tabs, and switches vaults", async () => {
    const vaultDir = getVaultDir();

    // 1. Open daily-journal (which has H1 + H2 "Source Section"), toggle Outline, and verify in-place Source outline jump + live Source stats badge.
    const journalBtn = await $("aside").$("button=daily-journal");
    await journalBtn.click();
    await $("h1*=daily-journal").waitForDisplayed();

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

    // Clicking an outline item while in Source mode keeps Source view active, jumps cursor to that heading line, and highlights the active outline item.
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

    // 2. Enter Zen (Expand editor) mode while both Sidebar and Outline are open, then exit via Escape and verify both panels restore.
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

    // Toggle Lock on and off inside the Zen floating toolbar to verify Zen controls work.
    const zenLockBtn = await $("button*=Lock");
    await zenLockBtn.click();
    const lockedLabel = await $("button*=Locked");
    await lockedLabel.waitForDisplayed();
    await lockedLabel.click();

    // Press Escape to exit Zen mode and verify both left sidebar and right outline panel are restored.
    await browser.keys("Escape");
    await $("header").waitForDisplayed();
    const restoredAsideCount = await browser.execute(
      () => document.querySelectorAll("aside").length,
    );
    expect(restoredAsideCount).toBe(2);

    // Close outline panel to keep viewport clean for subsequent checks.
    await $('button[aria-label="Toggle outline"]').click();

    // 3. Expand all folders via sidebar header action, open `architecture` in a new tab via context menu
    // (keeping `daily-journal` open), and verify the "Reload from disk" branch of the conflict banner.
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
      exactCount: 5,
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
    expect(fileMenuAudit!.items.length).toBe(5);
    expect(fileMenuAudit!.uniqueCount).toBe(fileMenuAudit!.items.length);
    expect(fileMenuAudit!.hasAdjacentSeparators).toBe(false);
    expect(fileMenuAudit!.portaledToBody).toBe(true);

    await openNewTabItem.click();
    await $("h1*=Live External Reload").waitForDisplayed();

    const archPath = path.join(vaultDir, "projects", "architecture.md");
    await typeIntoContentEditable(
      '.ProseMirror[contenteditable="true"]',
      " [discarded local draft]",
    );
    fs.writeFileSync(
      archPath,
      "# Reloaded Disk Winner\n\nDisk version chosen over local draft.\n",
      "utf8",
    );

    const conflictBanner = await $(
      "span*=This file changed on disk outside Inkstone while you had unsaved edits.",
    );
    await conflictBanner.waitForDisplayed({ timeout: 10000 });

    const reloadBtn = await $("button*=Reload from disk");
    await reloadBtn.click();
    await conflictBanner.waitForDisplayed({ reverse: true, timeout: 10000 });
    await $("h1*=Reloaded Disk Winner").waitForDisplayed();

    // 4. Rename parent folder `projects` -> ` specs ` via context menu and verify open child tab & breadcrumbs remap automatically.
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

    // 5. Move non-empty folder `specs` to Trash via DeleteConfirmDialog (type-to-confirm) and verify affected open tab closes + toast appears.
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

    // Simulate the exact real-browser pointer sequence (`pointerdown` on menu item at left sidebar coordinates,
    // which unmounts the menu and mounts DeleteConfirmDialog's full-screen backdrop under the cursor, immediately
    // followed by `mousedown` -> `pointerup` -> `mouseup` -> `click` at the exact same coordinates) to verify
    // the dialog never self-dismisses on bleed-through events.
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

    // Confirm `architecture` tab was evicted and `daily-journal` remains open.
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

    // 6. Explicitly close all remaining open tabs via their Close buttons and verify the empty editor state renders.
    for (const label of ["Close README", "Close daily-journal"]) {
      const btn = await $(`button[aria-label="${label}"]`);
      if (await btn.isExisting()) {
        await btn.click();
      }
    }
    await $("p=Select a note or create a new one").waitForDisplayed();

    // 7. Switch to the secondary vault via VaultSwitcher in the sidebar footer and back.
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

  it("captures manual snapshots, renders inline Diff, restores historical and deleted notes, and creates zero-intrusion ZIP vault backups", async () => {
    const vaultDir = getVaultDir();
    const dataDir = getDataDir();

    // Switch back to `sample-vault` so we can verify both active note history and deleted `architecture.md` recovery.
    const switcherToPrimary = await $("aside").$("button*=secondary-vault");
    await switcherToPrimary.click();
    const sampleVaultItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=sample-vault',
    );
    await sampleVaultItem.waitForDisplayed();
    await sampleVaultItem.click();

    const journalBtn = await $("aside").$("button=daily-journal");
    await journalBtn.waitForDisplayed({ timeout: 10000 });
    await journalBtn.click();
    await $("h2*=Source Section").waitForDisplayed();

    const journalPath = path.join(vaultDir, "daily-journal.md");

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

    // 3. Reopen Version History: it must auto-select the pre-AI Manual snapshot, show inline diff hunks, and restore cleanly.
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

    // 4. Recover `specs/architecture.md` (which was moved to Trash in the previous test) from the Deleted Notes tab.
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
      "button*=specs/architecture.md",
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

    const restoredArchPath = path.join(vaultDir, "specs", "architecture.md");
    await browser.waitUntil(() => fs.existsSync(restoredArchPath), {
      timeout: 10000,
      timeoutMsg: "expected specs/architecture.md to be restored to disk",
    });
    await $("h1*=Reloaded Disk Winner").waitForDisplayed({ timeout: 10000 });

    // 5. Open Preferences -> Backup, create a standard `.zip` archive via "Back up now", and verify zero vault intrusion.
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

    // Verify local history stats are also populated in the Backup & History pane.
    const backupPaneText = await browser.execute(
      () =>
        document.querySelector('[role="dialog"][aria-label="Preferences"]')
          ?.textContent ?? "",
    );
    expect(backupPaneText).toContain("snapshots across");

    const closePrefsBtn = await prefsDialog.$(
      'button[aria-label="Close preferences"]',
    );
    await closePrefsBtn.click();
    await prefsDialog.waitForDisplayed({ reverse: true });

    // Verify `.zip` file exists for `sample-vault` under isolated `INKSTONE_DATA_DIR/backups/`
    // and Vault root remains 100% free of hidden metadata.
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
      "assets",
      "daily-journal.md",
      "specs",
    ]);
  });

  it("creates notes from 0-result search, renames via breadcrumbs, closes other tabs via tab context menu, and preserves view switches cleanly", async () => {
    const vaultDir = getVaultDir();

    // 1. Open Search Palette, type a non-existent nested note path, and create it immediately via Enter / action button.
    const searchTrigger = await $("button*=Search notes…");
    await searchTrigger.click();

    const searchInput = await $(
      'input[placeholder="Find a note or search full text…"]',
    );
    await searchInput.waitForDisplayed();
    await searchInput.setValue("specs/quick-draft");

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

    // 2. Switch Edit -> Source -> Edit on the active note and confirm zero ErrorBoundary crash and live ProseMirror schema integrity.
    const sourceTab = await $('button[role="tab"]*=Source');
    await sourceTab.click();
    await $('.cm-content[contenteditable="true"]').waitForDisplayed();

    const editTab = await $('button[role="tab"]*=Edit');
    await editTab.click();
    await $("h1*=quick-draft").waitForDisplayed();

    // 3. Click the filename segment in NoteBreadcrumbs and rename `specs/quick-draft.md` -> `specs/search-created.md`.
    const breadcrumbsBar = await $('[data-testid="note-breadcrumbs"]');
    await breadcrumbsBar.waitForDisplayed();
    const breadcrumbFileBtn = await breadcrumbsBar.$("button=quick-draft.md");
    await breadcrumbFileBtn.waitForDisplayed();
    await breadcrumbFileBtn.click();

    const breadcrumbInput = await $(
      '[data-testid="note-breadcrumbs"] input[aria-label="Rename"]',
    );
    await breadcrumbInput.waitForDisplayed();
    await breadcrumbInput.setValue("search-created");
    await browser.keys("Enter");

    const renamedPath = path.join(vaultDir, "specs", "search-created.md");
    await browser.waitUntil(
      () => fs.existsSync(renamedPath) && !fs.existsSync(quickDraftPath),
      {
        timeout: 10000,
        timeoutMsg:
          "expected breadcrumb rename to move quick-draft.md to search-created.md",
      },
    );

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

    // 4. Open a second tab via Cmd/Ctrl+Click in the sidebar, then right-click `search-created` tab and trigger "Close others".
    await browser.execute(() => {
      const readmeBtn = Array.from(
        document.querySelectorAll<HTMLButtonElement>("aside button"),
      ).find((b) => b.textContent?.trim() === "README");
      readmeBtn?.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          metaKey: true,
          ctrlKey: true,
        }),
      );
    });

    await browser.waitUntil(
      async () =>
        (await browser.execute(
          () =>
            document.querySelectorAll(
              'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
            ).length,
        )) >= 2,
      {
        timeout: 5000,
        timeoutMsg: "expected at least 2 open tabs before Close others",
      },
    );

    await browser.execute(() => {
      const targetTab = Array.from(
        document.querySelectorAll<HTMLElement>(
          'header [role="tablist"][aria-label="Open notes"] [role="tab"]',
        ),
      ).find((el) => el.textContent?.includes("search-created"));
      if (!targetTab) throw new Error("search-created tab not found");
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
    expect(remainingTabs[0]).toContain("search-created");

    // 5. Verify searchable code block language Combobox: filter by alias `py`, press Enter to select `python`,
    // confirm focus returns inside the code block, and verify ```python fence flushes to disk.
    fs.writeFileSync(
      renamedPath,
      "# Code Picker\n\n```\ndef greet():\n    return 42\n```\n",
      "utf8",
    );
    await $("h1*=Code Picker").waitForDisplayed({ timeout: 10000 });

    const langTrigger = await $('button[aria-label="Code language"]');
    await langTrigger.waitForDisplayed();
    expect((await langTrigger.getText()).trim()).toBe("plain");
    await langTrigger.click();

    const langFilterInput = await $('input[aria-label="Filter languages…"]');
    await langFilterInput.waitForDisplayed();
    await assertControlBoxAndStyle('[data-slot="popover-content"]', {
      label: "CodeBlockView language PopoverContent",
      minWidth: 210,
      maxWidth: 250,
      minHeight: 160,
    });
    await assertControlBoxAndStyle(
      '[data-testid="code-language-picker"] [data-slot="command-input-wrapper"]',
      {
        label: "CodeBlockView language CommandInput wrapper",
        minWidth: 190,
        minHeight: 32,
        maxHeight: 44,
      },
    );
    await assertControlBoxAndStyle('input[aria-label="Filter languages…"]', {
      label: "CodeBlockView language filter input",
      minWidth: 150,
      expectedFontSizePx: 12,
    });
    await langFilterInput.setValue("py");
    await browser.keys("Enter");

    await browser.waitUntil(
      async () => (await langTrigger.getText()).trim() === "python",
      {
        timeout: 5000,
        timeoutMsg:
          "expected alias query 'py' + Enter to set code block language to python",
      },
    );

    await browser.waitUntil(
      async () =>
        await browser.execute(() => {
          const active = document.activeElement;
          const pm = document.querySelector<
            HTMLElement & {
              editor?: { isActive: (name: string) => boolean };
            }
          >(".ProseMirror");
          return Boolean(
            (active === pm || active?.closest(".ProseMirror")) &&
            pm?.editor?.isActive("codeBlock"),
          );
        }),
      {
        timeout: 3000,
        timeoutMsg:
          "expected focus and selection to return inside ProseMirror codeBlock after selecting language",
      },
    );

    await browser.waitUntil(
      () => fs.readFileSync(renamedPath, "utf8").includes("```python\n"),
      {
        timeout: 10000,
        timeoutMsg: "expected ```python fence to flush to disk",
      },
    );

    // 6. Verify upgraded in-note Find & Replace:
    // - selecting a word and triggering Find pre-fills the search input,
    // - Match Case and Whole Word toggles narrow live match counts,
    // - Regular expression Replace All supports capture groups (`$1`) and flushes to disk.
    fs.writeFileSync(
      renamedPath,
      "# Find Upgrade\n\nCat catalog cat. Release v12 and v34.\n",
      "utf8",
    );
    await $("h1*=Find Upgrade").waitForDisplayed({ timeout: 10000 });

    await browser.execute(() => {
      const pm = document.querySelector<
        HTMLElement & {
          editor?: {
            state: {
              doc: {
                descendants: (
                  fn: (
                    node: { isText?: boolean; text?: string },
                    pos: number,
                  ) => boolean | void,
                ) => void;
              };
            };
            commands: {
              setTextSelection: (range: {
                from: number;
                to: number;
              }) => boolean;
            };
          };
        }
      >(".ProseMirror");
      if (!pm?.editor) throw new Error("ProseMirror editor missing");
      let catFrom = -1;
      pm.editor.state.doc.descendants((node, pos) => {
        if (catFrom < 0 && node.isText && node.text?.includes("Cat ")) {
          catFrom = pos + node.text.indexOf("Cat ");
          return false;
        }
      });
      if (catFrom < 0) throw new Error("Cat text not found");
      pm.editor.commands.setTextSelection({ from: catFrom, to: catFrom + 3 });
      window.dispatchEvent(new CustomEvent("inkstone:open-find-in-note"));
    });

    const searchPanel = await $('[data-testid="editor-search-panel"]');
    await searchPanel.waitForDisplayed();
    await assertControlBoxAndStyle('[data-testid="editor-search-panel"]', {
      label: "Editor SearchPanel container",
      minWidth: 320,
      minHeight: 56,
      maxHeight: 84,
    });
    await assertHorizontalRowLayout(
      '[data-testid="editor-search-panel"] [data-slot="toggle-group"]',
      '[data-slot="toggle-group-item"]',
      {
        label: "Editor SearchPanel match mode ToggleGroup",
        exactCount: 3,
        minItemWidth: 18,
        minItemHeight: 18,
        maxItemHeight: 24,
      },
    );
    await assertControlBoxAndStyle(
      '[data-testid="editor-search-panel"] input[placeholder="Find"]',
      {
        label: "Editor SearchPanel Find input",
        minWidth: 120,
        expectedFontSizePx: 12,
      },
    );
    await assertControlBoxAndStyle(
      '[data-testid="editor-search-panel"] input[placeholder="Replace"]',
      {
        label: "Editor SearchPanel Replace input",
        minWidth: 200,
        minHeight: 26,
        maxHeight: 32,
        expectedFontSizePx: 12,
      },
    );
    const findInput = await searchPanel.$('input[placeholder="Find"]');
    expect(await findInput.getValue()).toBe("Cat");

    // Default case-insensitive substring matches "Cat", "cat" (in catalog), and "cat" -> 3 matches ("1/3").
    await browser.waitUntil(
      async () => (await searchPanel.getText()).includes("1/3"),
      { timeout: 3000, timeoutMsg: "expected 1/3 default matches for Cat" },
    );

    // Enable Whole Word -> excludes "catalog", leaving 2 matches ("1/2").
    const wholeWordBtn = await searchPanel.$('button[aria-label="Whole word"]');
    await wholeWordBtn.click();
    await browser.waitUntil(
      async () => (await searchPanel.getText()).includes("1/2"),
      { timeout: 3000, timeoutMsg: "expected 1/2 whole-word matches" },
    );

    // Also enable Match Case -> leaves only exact "Cat" ("1/1").
    const matchCaseBtn = await searchPanel.$('button[aria-label="Match case"]');
    await matchCaseBtn.click();
    await browser.waitUntil(
      async () => (await searchPanel.getText()).includes("1/1"),
      { timeout: 3000, timeoutMsg: "expected 1/1 case+whole-word match" },
    );

    // Turn off Match Case & Whole Word, turn on Regular expression, and run capture-group Replace All.
    await matchCaseBtn.click();
    await wholeWordBtn.click();
    const regexBtn = await searchPanel.$(
      'button[aria-label="Regular expression"]',
    );
    await regexBtn.click();

    await findInput.setValue("v(\\d+)");
    await browser.waitUntil(
      async () => (await searchPanel.getText()).includes("1/2"),
      { timeout: 3000, timeoutMsg: "expected 1/2 regex matches for v(\\d+)" },
    );

    const replaceInput = await searchPanel.$('input[placeholder="Replace"]');
    await replaceInput.setValue("ver-$1");
    const replaceAllBtn = await searchPanel.$("button=Replace all");
    await replaceAllBtn.click();

    await browser.waitUntil(
      () =>
        fs
          .readFileSync(renamedPath, "utf8")
          .includes("Release ver-12 and ver-34."),
      {
        timeout: 10000,
        timeoutMsg:
          "expected regex capture-group Replace all to flush ver-12 and ver-34 to disk",
      },
    );

    await searchPanel.$('button[aria-label="Close search"]').click();

    // 7. Verify smart selection pair-wrapping, Paste-URL-on-selection auto-linking, and BubbleMenu Task List + shortcut tooltips.
    fs.writeFileSync(
      renamedPath,
      "# Smart Typing\n\nOpen Inkstone Website\n",
      "utf8",
    );
    await $("h1*=Smart Typing").waitForDisplayed({ timeout: 10000 });

    await browser.execute(() => {
      const pm = document.querySelector<
        HTMLElement & {
          editor?: {
            state: {
              doc: {
                descendants: (
                  fn: (
                    node: { isText?: boolean; text?: string },
                    pos: number,
                  ) => boolean | void,
                ) => void;
              };
            };
            commands: {
              setTextSelection: (range: {
                from: number;
                to: number;
              }) => boolean;
            };
          };
        }
      >(".ProseMirror");
      if (!pm?.editor) throw new Error("ProseMirror editor missing");
      pm.focus();
      let wordFrom = -1;
      pm.editor.state.doc.descendants((node, pos) => {
        if (wordFrom < 0 && node.isText && node.text?.includes("Inkstone")) {
          wordFrom = pos + node.text.indexOf("Inkstone");
          return false;
        }
      });
      if (wordFrom < 0) throw new Error("Inkstone word not found");
      pm.editor.commands.setTextSelection({
        from: wordFrom,
        to: wordFrom + "Inkstone".length,
      });
    });

    // BubbleMenu shows Task list action and shortcut hint on Edit link.
    const bubbleTaskBtn = await $('button[aria-label="Task list"]');
    await bubbleTaskBtn.waitForDisplayed();
    await assertHorizontalRowLayout(
      'div.print-hide:has(> button[aria-label="Task list"])',
      "button",
      {
        label: "BubbleMenu text formatting toolbar",
        minItems: 8,
        minContainerHeight: 32,
        maxContainerHeight: 42,
        minItemWidth: 24,
        minItemHeight: 24,
        maxItemHeight: 32,
      },
    );
    await assertVerticalSeparators(
      'div.print-hide:has(> button[aria-label="Task list"])',
      {
        label: "BubbleMenu text formatting separators",
        expectedCount: 2,
        minHeight: 16,
        maxHeight: 24,
      },
    );
    const editLinkTitle = await $(
      'button[aria-label="Edit link"]',
    ).getAttribute("title");
    expect(editLinkTitle).toContain("K");

    // Pressing `(` while "Inkstone" is selected wraps it as "(Inkstone)" keeping "Inkstone" selected,
    // and pasting a standalone URL turns the selected "Inkstone" into `[Inkstone](https://inkstone.app)`!
    await browser.keys("(");
    await browser.execute(() => {
      const pm = document.querySelector<HTMLElement>(".ProseMirror");
      if (!pm) throw new Error("ProseMirror missing");
      const dt = new DataTransfer();
      dt.setData("text/plain", "https://inkstone.app");
      pm.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        }),
      );
    });

    await browser.waitUntil(
      () =>
        fs
          .readFileSync(renamedPath, "utf8")
          .includes("([Inkstone](https://inkstone.app))"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected '(' pair-wrap + URL paste to produce '([Inkstone](https://inkstone.app))' on disk",
      },
    );

    // 8. Verify GFM Table upgrade:
    // - pasting TSV spreadsheet rows creates a clean GFM table,
    // - edge quick-add `+` column & `+` row buttons append columns/rows and hide in Read-only Lock mode,
    // - pressing `Tab` on the last cell appends a new row preserving column alignment,
    // - wide multi-column tables scroll horizontally inside `.tableWrapper` without breaking prose width.
    fs.writeFileSync(renamedPath, "# Table Upgrade\n\n\n", "utf8");
    await $("h1*=Table Upgrade").waitForDisplayed({ timeout: 10000 });

    await browser.execute(() => {
      const pm = document.querySelector<
        HTMLElement & {
          editor?: { commands: { focus: (pos?: "end") => boolean } };
        }
      >(".ProseMirror");
      if (!pm?.editor) throw new Error("ProseMirror missing");
      pm.editor.commands.focus("end");
      const dt = new DataTransfer();
      dt.setData("text/plain", "Item\tQty\nInk\t2\n");
      dt.setData(
        "text/html",
        '<table><tr><td><p><strong>Item</strong></p></td><td style="text-align: right">Qty</td></tr><tr><td>Ink</td><td style="text-align: right">2</td></tr></table>',
      );
      pm.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        }),
      );
    });

    await $(".tiptap .inkstone-table-box table").waitForDisplayed({
      timeout: 5000,
    });

    // Click edge quick-add `+` column and `+` row buttons.
    await browser.execute(() => {
      const addCol = document.querySelector<HTMLButtonElement>(
        '[data-testid="table-add-col"]',
      );
      const addRow = document.querySelector<HTMLButtonElement>(
        '[data-testid="table-add-row"]',
      );
      if (!addCol || !addRow) {
        throw new Error("Quick-add table buttons missing");
      }
      addCol.click();
      addRow.click();
    });

    const dimsAfterQuickAdd = await browser.execute(() => {
      const rows = document.querySelectorAll(".tiptap table tr");
      return {
        rowCount: rows.length,
        colCount: rows[0]?.querySelectorAll("th, td").length ?? 0,
      };
    });
    expect(dimsAfterQuickAdd).toEqual({ rowCount: 3, colCount: 3 });

    // Move selection to the bottom-right cell and press `Tab` to append row 4 (preserving column 2 right alignment).
    await browser.execute(() => {
      const pm = document.querySelector<
        HTMLElement & {
          editor?: {
            state: {
              doc: {
                descendants: (
                  fn: (
                    node: { type: { name: string }; nodeSize: number },
                    pos: number,
                  ) => boolean | void,
                ) => void;
              };
            };
            commands: { setTextSelection: (pos: number) => boolean };
          };
        }
      >(".ProseMirror");
      if (!pm?.editor) throw new Error("ProseMirror missing");
      pm.focus();
      let lastCellPos = -1;
      pm.editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "tableCell") {
          lastCellPos = pos + 1;
        }
      });
      if (lastCellPos < 0) throw new Error("last tableCell not found");
      pm.editor.commands.setTextSelection(lastCellPos);
    });
    await browser.keys("Tab");

    await browser.waitUntil(
      async () =>
        (
          await browser.execute(() => {
            const rows = document.querySelectorAll(".tiptap table tr");
            const lastRowSecondCell = rows[3]
              ?.children[1] as HTMLElement | null;
            return {
              rowCount: rows.length,
              secondColAlign: lastRowSecondCell?.getAttribute("data-align"),
            };
          })
        ).rowCount === 4,
      {
        timeout: 3000,
        timeoutMsg: "expected Tab in last table cell to append a 4th row",
      },
    );

    const lastRowAlign = await browser.execute(() => {
      const rows = document.querySelectorAll(".tiptap table tr");
      return rows[3]?.children[1]?.getAttribute("data-align");
    });
    expect(lastRowAlign).toBe("right");

    await browser.waitUntil(
      () => {
        const saved = fs.readFileSync(renamedPath, "utf8");
        return (
          saved.includes("| **Item** | Qty |") &&
          /\|\s*-+\s*\|\s*-+:\s*\|\s*-+\s*\|/.test(saved)
        );
      },
      {
        timeout: 10000,
        timeoutMsg: "expected pasted & expanded GFM table to flush to disk",
      },
    );

    // Wide 12-column table scrolls horizontally inside `.tableWrapper` without overflowing `.ProseMirror`.
    const wideCols = Array.from(
      { length: 12 },
      (_, i) => `ColumnHeader${i + 1}`,
    );
    const wideSep = wideCols.map(() => "---");
    const wideVals = wideCols.map((_, i) => `Value_${i + 1}`);
    fs.writeFileSync(
      renamedPath,
      `# Wide Table\n\n| ${wideCols.join(" | ")} |\n| ${wideSep.join(" | ")} |\n| ${wideVals.join(" | ")} |\n`,
      "utf8",
    );
    await $("h1*=Wide Table").waitForDisplayed({ timeout: 10000 });

    const wideMetrics = await browser.execute(() => {
      const wrapper = document.querySelector<HTMLElement>(
        ".tiptap .tableWrapper",
      );
      const pm = document.querySelector<HTMLElement>(".ProseMirror");
      if (!wrapper || !pm) return null;
      return {
        overflowX: window.getComputedStyle(wrapper).overflowX,
        wrapperScrollWidth: wrapper.scrollWidth,
        wrapperClientWidth: wrapper.clientWidth,
        pmClientWidth: pm.clientWidth,
      };
    });
    expect(wideMetrics).not.toBeNull();
    expect(wideMetrics!.overflowX).toBe("auto");
    expect(wideMetrics!.wrapperScrollWidth).toBeGreaterThan(
      wideMetrics!.wrapperClientWidth,
    );
    expect(wideMetrics!.wrapperClientWidth).toBeLessThanOrEqual(
      wideMetrics!.pmClientWidth,
    );

    // 9. Verify Image workflow completion:
    // - `/tp` (Pinyin for `/image`) in Slash Menu imports a disk image via Rust `asset_import_files` into `assets/<hash>.png`,
    // - tall/large images obey CSS `max-height` constraint,
    // - clicking the image opens the floating toolbar to edit `alt` text (`![Architecture sketch](../assets/<hash>.png)`), preview in Lightbox, and show Reveal button,
    // - broken relative image paths render `[data-testid="broken-image-placeholder"]` with the missing path.
    const externalPickedPng = path.join(getDataDir(), "picked-diagram.png");
    const samplePngBytes = Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1,
      0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84,
      120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69,
      78, 68, 174, 66, 96, 130,
    ]);
    fs.writeFileSync(externalPickedPng, samplePngBytes);

    fs.writeFileSync(renamedPath, "# Image Workflow\n\n\n", "utf8");
    await $("h1*=Image Workflow").waitForDisplayed({ timeout: 10000 });

    await browser.execute(
      (vaultPathArg: string, externalFileArg: string) => {
        const pm = document.querySelector<
          HTMLElement & {
            editor?: {
              commands: {
                focus: (pos?: "end") => boolean;
                setImagePickerHandler: (fn: () => Promise<string[]>) => boolean;
              };
            };
          }
        >(".ProseMirror");
        const tauriInternals = (
          window as unknown as {
            __TAURI_INTERNALS__?: {
              invoke: (
                cmd: string,
                args: Record<string, unknown>,
              ) => Promise<string[]>;
            };
          }
        ).__TAURI_INTERNALS__;
        if (!pm?.editor || !tauriInternals) {
          throw new Error("ProseMirror editor or Tauri internals missing");
        }
        pm.editor.commands.setImagePickerHandler(() =>
          tauriInternals.invoke("asset_import_files", {
            vault: vaultPathArg,
            docPath: "specs/search-created.md",
            filePaths: [externalFileArg],
          }),
        );
        pm.editor.commands.focus("end");
        document.execCommand("insertText", false, "/tp");
      },
      vaultDir,
      externalPickedPng,
    );

    const slashImageBtn = await $("button*=Image");
    await slashImageBtn.waitForDisplayed({ timeout: 5000 });
    await slashImageBtn.click();

    await $(
      '.tiptap .inkstone-image-node[data-status="loaded"] img.inkstone-image-el',
    ).waitForDisplayed({ timeout: 10000 });

    const imgMaxHeightStyle = await browser.execute(() => {
      const img = document.querySelector<HTMLImageElement>(
        ".tiptap img.inkstone-image-el",
      );
      if (!img) return null;
      return window.getComputedStyle(img).maxHeight;
    });
    expect(imgMaxHeightStyle).not.toBeNull();
    expect(imgMaxHeightStyle).not.toBe("none");

    // Click the image to select it and open the floating image toolbar.
    await $(".tiptap .inkstone-image-node").click();
    const imageBubble = await $('[data-testid="image-bubble-controls"]');
    await imageBubble.waitForDisplayed({ timeout: 5000 });
    await assertHorizontalRowLayout(
      '[data-testid="image-bubble-controls"]',
      "button",
      {
        label: "BubbleMenu image controls",
        minItems: 3,
        minItemWidth: 24,
        minItemHeight: 24,
        maxItemHeight: 32,
      },
    );
    await assertVerticalSeparators('[data-testid="image-bubble-controls"]', {
      label: "BubbleMenu image separator",
      expectedCount: 1,
      minHeight: 16,
      maxHeight: 24,
    });
    await assertControlBoxAndStyle('[data-testid="image-alt-input"]', {
      label: "BubbleMenu image alt input",
      minWidth: 170,
      minHeight: 26,
      maxHeight: 30,
      expectedFontSizePx: 12,
    });

    // Local relative vault asset displays the platform Reveal button (`Reveal in Finder` / `Show in Explorer` / `Show in file manager`).
    const hasRevealButton = await browser.execute(() =>
      Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          '[data-testid="image-bubble-controls"] button',
        ),
      ).some((btn) =>
        /Finder|Explorer|file manager/i.test(
          btn.getAttribute("aria-label") ?? "",
        ),
      ),
    );
    expect(hasRevealButton).toBe(true);

    // Edit `alt` text directly in the floating bar and commit with Enter.
    const altInput = await imageBubble.$('[data-testid="image-alt-input"]');
    await altInput.click();
    await altInput.setValue("Architecture sketch");
    await browser.keys("Enter");

    await browser.waitUntil(
      () =>
        /!\[Architecture sketch\]\(\.\.\/assets\/[0-9a-f]{16}\.png\)/.test(
          fs.readFileSync(renamedPath, "utf8"),
        ),
      {
        timeout: 10000,
        timeoutMsg:
          "expected edited image alt text to flush '![Architecture sketch](../assets/<hash>.png)' to disk",
      },
    );

    // Click Preview image button in Edit mode to open Lightbox with alt caption, then close with Escape.
    const previewBtn = await $(
      '[data-testid="image-bubble-controls"] button[aria-label="Preview image"]',
    );
    await previewBtn.click();
    const lightbox = await $('[data-testid="editor-image-lightbox"]');
    await lightbox.waitForDisplayed({ timeout: 3000 });
    expect(await lightbox.getText()).toContain("Architecture sketch");
    await browser.keys("Escape");
    await lightbox.waitForDisplayed({ reverse: true, timeout: 3000 });

    // Broken relative image path renders the friendly placeholder card with the broken path.
    fs.writeFileSync(
      renamedPath,
      "# Broken Asset\n\n![Missing chart](../assets/does-not-exist.png)\n",
      "utf8",
    );
    await $("h1*=Broken Asset").waitForDisplayed({ timeout: 10000 });

    const brokenPlaceholder = await $(
      '.tiptap .inkstone-image-node[data-status="broken"] [data-testid="broken-image-placeholder"]',
    );
    await brokenPlaceholder.waitForDisplayed({ timeout: 5000 });
    const brokenText = await brokenPlaceholder.getText();
    expect(brokenText).toContain("Image not found");
    expect(brokenText).toContain("../assets/does-not-exist.png");

    // 10. Verify Mermaid diagram lazy rendering, click-to-edit split mode, mode toggle, and `/lct` (`/mermaid`) slash insertion.
    const rawMermaidDoc =
      "# Mermaid Spec\n\n```mermaid\nflowchart LR\n  Client[React UI] --> Core[Rust Core]\n```\n\nTrailing paragraph\n";
    fs.writeFileSync(renamedPath, rawMermaidDoc, "utf8");
    await $("h1*=Mermaid Spec").waitForDisplayed({ timeout: 10000 });

    const diagramSurface = await $(
      '.tiptap .code-block[data-mermaid="true"] [data-testid="mermaid-diagram"] svg',
    );
    await diagramSurface.waitForDisplayed({ timeout: 10000 });

    const initialMermaidDom = await browser.execute(() => {
      const block = document.querySelector<HTMLElement>(
        '.tiptap .code-block[data-mermaid="true"]',
      );
      const body = block?.querySelector<HTMLElement>(".code-block-body");
      const svgText =
        block?.querySelector('[data-testid="mermaid-diagram"] svg')
          ?.textContent ?? "";
      return {
        mode: block?.getAttribute("data-mermaid-mode"),
        bodyDisplay: body ? window.getComputedStyle(body).display : null,
        hasReactUiLabel: svgText.includes("React UI"),
      };
    });
    expect(initialMermaidDom).toEqual({
      mode: "preview",
      bodyDisplay: "none",
      hasReactUiLabel: true,
    });
    // Viewing a rendered Mermaid diagram must never mark the file dirty or modify disk bytes.
    expect(fs.readFileSync(renamedPath, "utf8")).toBe(rawMermaidDoc);

    // Clicking the rendered diagram enters Split edit mode (editable source on top + live diagram preview below).
    await $(
      '.tiptap .code-block[data-mermaid="true"] [data-testid="mermaid-diagram"]',
    ).click();
    await browser.waitUntil(
      async () =>
        (await browser.execute(() =>
          document
            .querySelector('.tiptap .code-block[data-mermaid="true"]')
            ?.getAttribute("data-mermaid-mode"),
        )) === "split",
      {
        timeout: 3000,
        timeoutMsg:
          "expected clicking Mermaid diagram to switch block into 'split' edit mode",
      },
    );

    const splitBodyDisplay = await browser.execute(() => {
      const body = document.querySelector<HTMLElement>(
        '.tiptap .code-block[data-mermaid="true"] .code-block-body',
      );
      return body ? window.getComputedStyle(body).display : null;
    });
    expect(splitBodyDisplay).toBe("flex");
    await assertHorizontalRowLayout(
      '[data-testid="mermaid-mode-bar"]',
      '[data-slot="toggle-group-item"]',
      {
        label: "Mermaid header mode ToggleGroup",
        exactCount: 3,
        minItemWidth: 40,
        minItemHeight: 18,
        maxItemHeight: 28,
      },
    );

    // Clicking the `Preview` pill in the Mermaid header folds the code editor back to pure diagram preview.
    await $(
      '[data-testid="mermaid-mode-bar"] button[aria-label="Preview"]',
    ).click();
    await browser.waitUntil(
      async () =>
        (await browser.execute(() =>
          document
            .querySelector('.tiptap .code-block[data-mermaid="true"]')
            ?.getAttribute("data-mermaid-mode"),
        )) === "preview",
      {
        timeout: 3000,
        timeoutMsg:
          "expected clicking Preview button to fold Mermaid block back to 'preview' mode",
      },
    );

    // Slash menu `/lct` (Pinyin for `/mermaid` 流程图) inserts a ready-to-edit ```mermaid starter block and flushes to disk.
    fs.writeFileSync(renamedPath, "# Slash Mermaid\n", "utf8");
    await $("h1*=Slash Mermaid").waitForDisplayed({ timeout: 10000 });
    await browser.execute(() => {
      const pm = document.querySelector<
        HTMLElement & {
          editor?: { commands: { focus: (pos?: "end") => boolean } };
        }
      >(".ProseMirror");
      if (!pm?.editor) throw new Error("ProseMirror missing");
      pm.focus();
      pm.editor.commands.focus("end");
    });
    await browser.keys(["Enter", "/", "l", "c", "t"]);

    const slashMermaidBtn = await $("button*=Mermaid diagram");
    await slashMermaidBtn.waitForDisplayed({ timeout: 5000 });
    await slashMermaidBtn.click();

    await $(
      '.tiptap .code-block[data-mermaid="true"] [data-testid="mermaid-diagram"] svg',
    ).waitForDisplayed({ timeout: 10000 });

    await browser.waitUntil(
      () =>
        fs
          .readFileSync(renamedPath, "utf8")
          .includes("```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected /mermaid slash insertion to flush ```mermaid starter fence to disk",
      },
    );

    // 11. Verify KaTeX mathematics ($...$ inline & $$...$$ display):
    // - renders inline & display equations via lazy-loaded KaTeX with zero dirty writes while keeping currency `$10 and $20` as plain text,
    // - clicking an inline formula opens the `$ ... $` bubble editor to update LaTeX live and flush to disk,
    // - `/gs` (Pinyin for `/math` 公式) inserts a display math block that renders KaTeX and flushes `$$\n...\n$$` to disk.
    const rawMathDoc = [
      "# KaTeX Notes",
      "",
      "Budget is $10 and $20, while energy is $E = mc^2$ inline.",
      "",
      "$$",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "$$",
      "",
    ].join("\n");
    fs.writeFileSync(renamedPath, rawMathDoc, "utf8");
    await $("h1*=KaTeX Notes").waitForDisplayed({ timeout: 10000 });

    await $(
      '.tiptap [data-testid="math-inline"][data-status="rendered"] .katex',
    ).waitForDisplayed({ timeout: 10000 });
    await $(
      '.tiptap [data-testid="math-block-display"] .katex-display',
    ).waitForDisplayed({ timeout: 10000 });

    const mathDomSnapshot = await browser.execute(() => ({
      inlineMathCount: document.querySelectorAll(
        '.tiptap [data-testid="math-inline"]',
      ).length,
      paragraphText: document.querySelector(".tiptap p")?.textContent ?? "",
    }));
    // Currency `$10 and $20` must NOT be parsed as inline math; only `$E = mc^2$` is a `mathInline` node.
    expect(mathDomSnapshot.inlineMathCount).toBe(1);
    expect(mathDomSnapshot.paragraphText).toContain("Budget is $10 and $20");
    expect(fs.readFileSync(renamedPath, "utf8")).toBe(rawMathDoc);

    // Click the inline `$E = mc^2$` formula to open the floating LaTeX bar and update it to `a^2 + b^2 = c^2`.
    await $('.tiptap [data-testid="math-inline"]').click();
    const inlineMathBubble = await $(
      '[data-testid="math-inline-bubble-controls"]',
    );
    await inlineMathBubble.waitForDisplayed({ timeout: 5000 });
    await assertHorizontalRowLayout(
      '[data-testid="math-inline-bubble-controls"]',
      "button",
      {
        label: "BubbleMenu inline math controls",
        exactCount: 2,
        minItemWidth: 24,
        minItemHeight: 24,
        maxItemHeight: 32,
      },
    );
    await assertControlBoxAndStyle('[data-testid="math-inline-input"]', {
      label: "BubbleMenu inline math input",
      minWidth: 170,
      minHeight: 26,
      maxHeight: 30,
      expectedFontSizePx: 12,
    });

    const inlineMathInput = await inlineMathBubble.$(
      '[data-testid="math-inline-input"]',
    );
    await inlineMathInput.click();
    await inlineMathInput.setValue("a^2 + b^2 = c^2");
    await browser.keys("Enter");

    await browser.waitUntil(
      () =>
        fs
          .readFileSync(renamedPath, "utf8")
          .includes("$a^2 + b^2 = c^2$ inline."),
      {
        timeout: 10000,
        timeoutMsg:
          "expected inline math edit to flush '$a^2 + b^2 = c^2$' to disk while preserving untouched currency & display math",
      },
    );

    // Slash menu `/gs` (Pinyin for `/math` 公式) inserts a display math block, focuses its LaTeX textarea, and flushes `$$\n...\n$$` to disk.
    fs.writeFileSync(renamedPath, "# Slash Math\n", "utf8");
    await $("h1*=Slash Math").waitForDisplayed({ timeout: 10000 });
    await browser.execute(() => {
      const pm = document.querySelector<
        HTMLElement & {
          editor?: { commands: { focus: (pos?: "end") => boolean } };
        }
      >(".ProseMirror");
      if (!pm?.editor) throw new Error("ProseMirror missing");
      pm.focus();
      pm.editor.commands.focus("end");
    });
    await browser.keys(["Enter", "/", "g", "s"]);

    const slashMathBtn = await $("button*=Math block");
    await slashMathBtn.waitForDisplayed({ timeout: 5000 });
    await slashMathBtn.click();

    const mathBlockTextarea = await $('[data-testid="math-block-input"]');
    await mathBlockTextarea.waitForDisplayed({ timeout: 5000 });
    await mathBlockTextarea.setValue("\\sum_{i=1}^n i = \\frac{n(n+1)}{2}");
    await browser.keys("Escape");

    await $(
      '.tiptap [data-type="math-block"][data-editing="false"] [data-testid="math-block-display"] .katex-display',
    ).waitForDisplayed({ timeout: 5000 });

    await browser.waitUntil(
      () =>
        fs
          .readFileSync(renamedPath, "utf8")
          .includes("$$\n\\sum_{i=1}^n i = \\frac{n(n+1)}{2}\n$$"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected /math block insertion to flush '$$\\n\\\\sum_{i=1}^n i = \\\\frac{n(n+1)}{2}\\n$$' to disk",
      },
    );

    // 12. Verify Callout variant DropdownMenu layout & disk persistence.
    fs.writeFileSync(
      renamedPath,
      "# Callout Check\n\n> [!NOTE]\n> Guard layout invariants\n",
      "utf8",
    );
    await $("h1*=Callout Check").waitForDisplayed({ timeout: 10000 });
    const calloutTrigger = await $(
      '.tiptap [data-type="callout"] button.callout-header',
    );
    await calloutTrigger.waitForDisplayed({ timeout: 5000 });
    await calloutTrigger.click();
    const warningRadioItem = await $('[role="menu"]').$(
      '[role="menuitemradio"]*=Warning',
    );
    await warningRadioItem.waitForDisplayed({ timeout: 5000 });
    await assertVerticalStackLayout('[role="menu"]', '[role="menuitemradio"]', {
      label: "CalloutView variant DropdownMenu",
      exactCount: 5,
      minItemWidth: 120,
      minItemHeight: 24,
      maxItemHeight: 36,
    });
    await warningRadioItem.click();
    await $('[role="menu"]').waitForDisplayed({ reverse: true, timeout: 3000 });
    await browser.waitUntil(
      () => fs.readFileSync(renamedPath, "utf8").includes("> [!WARNING]"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected Callout variant switch to flush > [!WARNING] to disk",
      },
    );
  });

  it("creates a new vault from Vault Manager, switches vaults from both Vault Manager left list and VaultSwitcher, and removes the active vault cleanly", async () => {
    const vaultDir = getVaultDir();
    const expectedParentDir = path.dirname(vaultDir);
    const createdVaultPath = path.join(expectedParentDir, "managed-new-vault");

    // 1. Open Vault Manager modal from VaultSwitcher (portaled outside <aside>).
    const switcherBtn = await $("aside button[aria-expanded]");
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

    // 2. Enter Create subview, verify parent directory is prefilled, validate empty-name feedback, then create `managed-new-vault`.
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

    await browser.waitUntil(
      async () => {
        const dialogOpen = await $(
          '[role="dialog"][aria-label="Manage vaults"]',
        ).isExisting();
        const currentLabel = await switcherBtn.getText();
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

    // 3. Reopen Vault Manager and switch back to `sample-vault` by clicking its row in the left list.
    await switcherBtn.click();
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
        const currentLabel = await switcherBtn.getText();
        return !dialogOpen && currentLabel.includes("sample-vault");
      },
      {
        timeout: 10000,
        timeoutMsg:
          "expected clicking sample-vault row in Vault Manager left list to switch vaults and close modal",
      },
    );

    // 4. Switch back to `managed-new-vault` directly via bottom-left VaultSwitcher dropdown menu.
    await switcherBtn.click();
    const managedMenuItem = await $('[role="menu"]').$(
      '[role="menuitem"]*=managed-new-vault',
    );
    await managedMenuItem.waitForDisplayed({ timeout: 5000 });
    await managedMenuItem.click();

    await browser.waitUntil(
      async () => (await switcherBtn.getText()).includes("managed-new-vault"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected selecting managed-new-vault from VaultSwitcher to switch vaults immediately",
      },
    );

    // 5. Reopen Vault Manager, verify `managed-new-vault` sits at the top of the left list, and remove it while it is the currently active vault.
    await switcherBtn.click();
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
    expect(await switcherBtn.getText()).toContain("sample-vault");
    // Non-destructive guarantee: removing from list never deletes the folder on disk.
    expect(fs.existsSync(createdVaultPath)).toBe(true);
  });
});
