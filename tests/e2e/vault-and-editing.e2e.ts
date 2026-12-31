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
  assertHorizontalRowLayout,
  assertVerticalStackLayout,
} from "./support/layout-invariants";

describe("Vault zero-intrusion open, Frontmatter, dual-mode editing, Lock & asset paste", () => {
  beforeEach(async () => {
    await resetE2eWorkspace();
  });

  it("opens a real disk vault with zero hidden-file intrusion and renders Markdown + Frontmatter", async () => {
    const vaultDir = getVaultDir();
    const proseHeading = await $("h1*=Welcome to Inkstone");
    await proseHeading.waitForDisplayed({ timeout: 15000 });
    await expect(proseHeading).toHaveText("Welcome to Inkstone");

    const editorInputAttrs = await browser.execute(() => {
      const tiptap = document.querySelector(".tiptap");
      return {
        spellcheck: tiptap?.getAttribute("spellcheck"),
        autocorrect: tiptap?.getAttribute("autocorrect"),
        autocapitalize: tiptap?.getAttribute("autocapitalize"),
        autocomplete: tiptap?.getAttribute("autocomplete"),
      };
    });
    expect(editorInputAttrs).toEqual({
      spellcheck: "false",
      autocorrect: "off",
      autocapitalize: "off",
      autocomplete: "off",
    });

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

    const entries = fs.readdirSync(vaultDir).sort();
    expect(entries).toEqual([".git", "README.md", "projects"]);

    const readmeBefore = fs.readFileSync(
      path.join(vaultDir, "README.md"),
      "utf8",
    );
    expect(readmeBefore).toContain("title: Inkstone E2E Vault");

    // Hover a block in Edit view to reveal the DragHandle, open the 3-item BlockHandleMenu,
    // exercise Insert line below, Copy + paste block reproduction, and Delete.
    await browser.execute(() => {
      const win = window as unknown as {
        __origRafForDragHandle?: typeof window.requestAnimationFrame;
      };
      if (
        document.visibilityState === "hidden" &&
        !win.__origRafForDragHandle
      ) {
        win.__origRafForDragHandle = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (cb: FrameRequestCallback) =>
          window.setTimeout(() => cb(performance.now()), 0);
      }
    });
    try {
      const hoverFirstHeading = async () => {
        await browser.execute(() => {
          const heading =
            document.querySelector<HTMLElement>(".ProseMirror h1");
          const pm = document.querySelector<HTMLElement>(".ProseMirror");
          if (!heading || !pm) throw new Error("ProseMirror heading not found");
          const rect = heading.getBoundingClientRect();
          pm.dispatchEvent(
            new MouseEvent("mousemove", {
              bubbles: true,
              cancelable: true,
              clientX: rect.left + 16,
              clientY: rect.top + rect.height / 2,
            }),
          );
        });
      };

      await hoverFirstHeading();
      const dragHandleBtn = await $('[data-testid="block-drag-handle"]');
      await dragHandleBtn.waitForDisplayed({ timeout: 3000 });
      await dragHandleBtn.click();

      await $('[role="menu"]').waitForDisplayed({ timeout: 3000 });
      await assertVerticalStackLayout('[role="menu"]', '[role="menuitem"]', {
        label: "BlockHandleMenu",
        exactCount: 3,
        minItemWidth: 130,
        minItemHeight: 24,
        maxItemHeight: 38,
      });

      const blockMenuLabels = await browser.execute(() =>
        Array.from(
          document.querySelectorAll('[role="menu"] [role="menuitem"]'),
        ).map((el) => el.textContent?.trim() ?? ""),
      );
      expect(blockMenuLabels).toEqual(["Copy", "Insert line below", "Delete"]);

      // Click "Insert line below" -> inserts an empty paragraph right after `<h1>` and keeps focus in ProseMirror.
      const insertBelowItem = await $('[role="menu"]').$(
        '[role="menuitem"]*=Insert line below',
      );
      await insertBelowItem.click();

      await browser.waitUntil(
        async () =>
          (
            await browser.execute(() => {
              const pm = document.querySelector<HTMLElement>(".ProseMirror");
              const secondBlock = pm?.children[1];
              return {
                secondTag: secondBlock?.tagName ?? "",
                secondText: secondBlock?.textContent ?? "",
                pmHasFocus: Boolean(pm && pm.contains(document.activeElement)),
              };
            })
          ).pmHasFocus,
        {
          timeout: 2000,
          timeoutMsg:
            "expected Insert line below to focus ProseMirror after menu closes",
        },
      );
      const afterInsertBelow = await browser.execute(() => {
        const pm = document.querySelector<HTMLElement>(".ProseMirror");
        const secondBlock = pm?.children[1];
        return {
          secondTag: secondBlock?.tagName ?? "",
          secondText: secondBlock?.textContent ?? "",
          pmHasFocus: Boolean(pm && pm.contains(document.activeElement)),
        };
      });
      expect(afterInsertBelow).toEqual({
        secondTag: "P",
        secondText: "",
        pmHasFocus: true,
      });

      // Hover `<h1>`, click "Copy", verify dual-channel clipboard payload (pure Markdown + HTML) and paste into the empty line below to verify identical block reproduction.
      await browser.execute(() => {
        const win = window as unknown as {
          __copiedBlockPayload?: { plain: string; html: string } | null;
        };
        win.__copiedBlockPayload = null;
        const origWrite = navigator.clipboard.write?.bind(navigator.clipboard);
        navigator.clipboard.write = async (items: ClipboardItems) => {
          const item = items[0];
          const plain = item?.types.includes("text/plain")
            ? await (await item.getType("text/plain")).text()
            : "";
          const html = item?.types.includes("text/html")
            ? await (await item.getType("text/html")).text()
            : "";
          win.__copiedBlockPayload = { plain, html };
          if (origWrite) {
            try {
              await origWrite(items);
            } catch {
              // Headless / unfocused WebView clipboard permission fallback.
            }
          }
        };
      });
      await hoverFirstHeading();
      await dragHandleBtn.waitForDisplayed({ timeout: 3000 });
      await dragHandleBtn.click();
      const copyItem = await $('[role="menu"]').$('[role="menuitem"]*=Copy');
      await copyItem.waitForDisplayed();
      await copyItem.click();

      await browser.waitUntil(
        async () =>
          await browser.execute(() =>
            Boolean(
              (
                window as unknown as {
                  __copiedBlockPayload?: { plain: string; html: string } | null;
                }
              ).__copiedBlockPayload,
            ),
          ),
        {
          timeout: 3000,
          timeoutMsg:
            "expected BlockHandleMenu Copy to write clipboard payload",
        },
      );

      const pastedCloneCount = await browser.execute(() => {
        const payload = (
          window as unknown as {
            __copiedBlockPayload: { plain: string; html: string };
          }
        ).__copiedBlockPayload;
        if (payload.plain !== "# Welcome to Inkstone") {
          throw new Error(`unexpected plain Markdown: ${payload.plain}`);
        }
        const pm = document.querySelector<HTMLElement>(".ProseMirror");
        if (!pm) throw new Error("ProseMirror missing");
        const dt = new DataTransfer();
        dt.setData("text/plain", payload.plain);
        dt.setData("text/html", payload.html);
        pm.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          }),
        );
        return document.querySelectorAll(".ProseMirror h1").length;
      });
      expect(pastedCloneCount).toBe(2);

      // Hover the first `<h1>` and trigger "Delete" -> removes one `<h1>`, leaving 1 remaining.
      await hoverFirstHeading();
      await dragHandleBtn.waitForDisplayed({ timeout: 3000 });
      await dragHandleBtn.click();
      const deleteItem = await $('[role="menu"]').$(
        '[role="menuitem"]*=Delete',
      );
      await deleteItem.waitForDisplayed();
      await deleteItem.click();

      await browser.waitUntil(
        async () =>
          await browser.execute(
            () => document.querySelectorAll(".ProseMirror h1").length === 1,
          ),
        {
          timeout: 3000,
          timeoutMsg: "expected BlockHandleMenu Delete to remove the h1 block",
        },
      );
    } finally {
      await browser.execute(() => {
        const win = window as unknown as {
          __origRafForDragHandle?: typeof window.requestAnimationFrame;
        };
        if (win.__origRafForDragHandle) {
          window.requestAnimationFrame = win.__origRafForDragHandle;
          delete win.__origRafForDragHandle;
        }
      });
    }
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

    const addPropertyClutter = await $("button*=Add property");
    await expect(addPropertyClutter).not.toBeDisplayed();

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

    const sourceTab = await $('button[role="tab"]*=Source');
    await sourceTab.click();

    const cmSelector = '.cm-content[contenteditable="true"]';
    await $(cmSelector).waitForDisplayed();
    await typeIntoContentEditable(
      cmSelector,
      "\n\n## Source Section\n\nAppended in CodeMirror source mode.\n\n```ts\nconst x = 1;\n```",
    );

    const sourceGeometry = await browser.execute(() => {
      const scroller = document.querySelector<HTMLElement>(".cm-scroller");
      const gutters = document.querySelector<HTMLElement>(".cm-gutters");
      const content = document.querySelector<HTMLElement>(".cm-content");
      const lines = Array.from(
        document.querySelectorAll<HTMLElement>(".cm-line"),
      );
      if (!scroller || !gutters || !content || lines.length === 0) {
        return null;
      }
      const scrollerRect = scroller.getBoundingClientRect();
      const gutterRect = gutters.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      const paddings = new Set(
        lines.map((line) => getComputedStyle(line).paddingLeft),
      );
      const nonActiveBgs = lines
        .filter((line) => !line.classList.contains("cm-activeLine"))
        .map((line) => getComputedStyle(line).backgroundColor);
      return {
        gutterOffsetLeft: Math.abs(gutterRect.left - scrollerRect.left),
        widthDelta: Math.abs(
          gutterRect.width + contentRect.width - scroller.clientWidth,
        ),
        distinctLinePaddingCount: paddings.size,
        hasOpaqueLineBg: nonActiveBgs.some(
          (bg) => bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent",
        ),
      };
    });
    expect(sourceGeometry).not.toBeNull();
    expect(sourceGeometry!.gutterOffsetLeft).toBeLessThanOrEqual(1);
    expect(sourceGeometry!.widthDelta).toBeLessThanOrEqual(2);
    expect(sourceGeometry!.distinctLinePaddingCount).toBe(1);
    expect(sourceGeometry!.hasOpaqueLineBg).toBe(false);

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
});
