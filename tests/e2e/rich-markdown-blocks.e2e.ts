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
  assertVerticalSeparators,
  assertVerticalStackLayout,
} from "./support/layout-invariants";

describe("Rich Markdown editor blocks: Code combobox, regex Find/Replace, BubbleMenu, Table, Image, Mermaid, KaTeX & Callout", () => {
  beforeEach(async () => {
    await resetE2eWorkspace();
  });

  it("exercises code block language combobox, regex Find & Replace, smart pair-wrap & URL auto-linking, GFM tables, image workflow, Mermaid diagrams, KaTeX math, and Callout menus", async () => {
    const vaultDir = getVaultDir();
    const specsDir = path.join(vaultDir, "specs");
    fs.mkdirSync(specsDir, { recursive: true });
    const targetPath = path.join(specsDir, "search-created.md");
    fs.writeFileSync(
      targetPath,
      "# Code Picker\n\n```\ndef greet():\n    return 42\n```\n",
      "utf8",
    );

    const specsFolderBtn = await $("aside").$("button=specs");
    await specsFolderBtn.waitForDisplayed({ timeout: 10000 });
    await specsFolderBtn.click();
    const noteTreeBtn = await $("aside").$("button=search-created");
    await noteTreeBtn.waitForDisplayed({ timeout: 5000 });
    await noteTreeBtn.click();
    await $("h1*=Code Picker").waitForDisplayed({ timeout: 10000 });

    // 1. Searchable code block language Combobox (`py` -> `python`).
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
      () => fs.readFileSync(targetPath, "utf8").includes("```python\n"),
      {
        timeout: 10000,
        timeoutMsg: "expected ```python fence to flush to disk",
      },
    );

    // 2. Upgraded in-note Find & Replace (selection prefill, Whole Word, Match Case, regex capture-group Replace All).
    fs.writeFileSync(
      targetPath,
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

    await browser.waitUntil(
      async () => (await searchPanel.getText()).includes("1/3"),
      { timeout: 3000, timeoutMsg: "expected 1/3 default matches for Cat" },
    );

    const wholeWordBtn = await searchPanel.$('button[aria-label="Whole word"]');
    await wholeWordBtn.click();
    await browser.waitUntil(
      async () => (await searchPanel.getText()).includes("1/2"),
      { timeout: 3000, timeoutMsg: "expected 1/2 whole-word matches" },
    );

    const matchCaseBtn = await searchPanel.$('button[aria-label="Match case"]');
    await matchCaseBtn.click();
    await browser.waitUntil(
      async () => (await searchPanel.getText()).includes("1/1"),
      { timeout: 3000, timeoutMsg: "expected 1/1 case+whole-word match" },
    );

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
          .readFileSync(targetPath, "utf8")
          .includes("Release ver-12 and ver-34."),
      {
        timeout: 10000,
        timeoutMsg:
          "expected regex capture-group Replace all to flush ver-12 and ver-34 to disk",
      },
    );

    await searchPanel.$('button[aria-label="Close search"]').click();

    // 3. Smart selection pair-wrapping, Paste-URL-on-selection auto-linking, and BubbleMenu layout.
    fs.writeFileSync(
      targetPath,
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

    const bubbleBoldBtn = await $('button[aria-label="Bold"]');
    await browser.pause(260);
    expect(await bubbleBoldBtn.isDisplayed()).toBe(false);

    const prefsBtn = await $('button[aria-label="Preferences"]');
    await prefsBtn.click();
    const writingTab = await $('[role="dialog"]').$('[role="tab"]*=Writing');
    await writingTab.waitForDisplayed();
    await writingTab.click();
    const bubbleSwitch = await $(
      '[role="switch"][aria-label="Floating formatting toolbar"]',
    );
    await bubbleSwitch.waitForDisplayed();
    expect(await bubbleSwitch.getAttribute("aria-checked")).toBe("false");
    await bubbleSwitch.click();
    expect(await bubbleSwitch.getAttribute("aria-checked")).toBe("true");
    await $('button[aria-label="Close preferences"]').click();

    await browser.execute(() => {
      document.querySelector<HTMLElement>(".ProseMirror")?.focus();
    });

    await bubbleBoldBtn.waitForDisplayed();
    await assertHorizontalRowLayout(
      'div.print-hide:has(> button[aria-label="Bold"])',
      "button",
      {
        label: "BubbleMenu text formatting toolbar",
        minItems: 6,
        minContainerHeight: 32,
        maxContainerHeight: 42,
        minItemWidth: 24,
        minItemHeight: 24,
        maxItemHeight: 32,
      },
    );
    await assertVerticalSeparators(
      'div.print-hide:has(> button[aria-label="Bold"])',
      {
        label: "BubbleMenu text formatting separators",
        expectedCount: 1,
        minHeight: 16,
        maxHeight: 24,
      },
    );
    const editLinkTitle = await $(
      'button[aria-label="Edit link"]',
    ).getAttribute("title");
    expect(editLinkTitle).toContain("K");

    await browser.execute(() => {
      document.querySelector<HTMLElement>(".ProseMirror")?.blur();
    });
    await bubbleBoldBtn.waitForDisplayed({
      reverse: true,
      timeout: 3000,
      timeoutMsg: "expected BubbleMenu to hide when editor loses focus",
    });
    await browser.execute(() => {
      document.querySelector<HTMLElement>(".ProseMirror")?.focus();
    });
    await bubbleBoldBtn.waitForDisplayed({
      timeout: 3000,
      timeoutMsg: "expected BubbleMenu to reappear when editor regains focus",
    });

    // Escape dismisses the floating toolbar while keeping the text selection intact.
    await browser.keys("Escape");
    await bubbleBoldBtn.waitForDisplayed({
      reverse: true,
      timeout: 3000,
      timeoutMsg:
        "expected Escape to dismiss BubbleMenu while preserving selection",
    });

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
          .readFileSync(targetPath, "utf8")
          .includes("([Inkstone](https://inkstone.app))"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected '(' pair-wrap + URL paste to produce '([Inkstone](https://inkstone.app))' on disk",
      },
    );

    const linkTooltipStates = await browser.execute(() => {
      const anchor =
        document.querySelector<HTMLAnchorElement>(".tiptap a[href]");
      const root = anchor?.closest<HTMLElement>("div.relative.flex.h-full");
      if (!anchor || !root) throw new Error("link or editor root missing");
      anchor.dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, cancelable: true }),
      );
      const onHover = root.getAttribute("title");
      anchor.dispatchEvent(
        new PointerEvent("pointerout", {
          bubbles: true,
          cancelable: true,
          relatedTarget: document.body,
        }),
      );
      const afterLeave = root.getAttribute("title");
      return { onHover, afterLeave };
    });
    expect(linkTooltipStates.onHover).toContain("Click");
    expect(linkTooltipStates.afterLeave).toBeNull();

    // 4. GFM Table upgrade (TSV/HTML paste, quick-add `+` col/row, `Tab` row append, wide table horizontal scroll).
    fs.writeFileSync(targetPath, "# Table Upgrade\n\n\n", "utf8");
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
            return { rowCount: rows.length };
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
        const saved = fs.readFileSync(targetPath, "utf8");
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

    const wideCols = Array.from(
      { length: 12 },
      (_, i) => `ColumnHeader${i + 1}`,
    );
    const wideSep = wideCols.map(() => "---");
    const wideVals = wideCols.map((_, i) => `Value_${i + 1}`);
    fs.writeFileSync(
      targetPath,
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

    // 5. Image workflow (`/tp` slash import, `max-height`, floating `alt` editor, Lightbox, broken placeholder).
    const externalPickedPng = path.join(getDataDir(), "picked-diagram.png");
    const samplePngBytes = Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1,
      0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84,
      120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69,
      78, 68, 174, 66, 96, 130,
    ]);
    fs.writeFileSync(externalPickedPng, samplePngBytes);

    fs.writeFileSync(targetPath, "# Image Workflow\n\n\n", "utf8");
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

    const altInput = await imageBubble.$('[data-testid="image-alt-input"]');
    await altInput.click();
    await altInput.setValue("Architecture sketch");
    await browser.keys("Enter");

    await browser.waitUntil(
      () =>
        /!\[Architecture sketch\]\(\.\.\/assets\/[0-9a-f]{16}\.png\)/.test(
          fs.readFileSync(targetPath, "utf8"),
        ),
      {
        timeout: 10000,
        timeoutMsg:
          "expected edited image alt text to flush '![Architecture sketch](../assets/<hash>.png)' to disk",
      },
    );

    const previewBtn = await $(
      '[data-testid="image-bubble-controls"] button[aria-label="Preview image"]',
    );
    await previewBtn.click();
    const lightbox = await $('[data-testid="editor-image-lightbox"]');
    await lightbox.waitForDisplayed({ timeout: 3000 });
    expect(await lightbox.getText()).toContain("Architecture sketch");
    await browser.keys("Escape");
    await lightbox.waitForDisplayed({ reverse: true, timeout: 3000 });

    fs.writeFileSync(
      targetPath,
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

    // 6. Mermaid diagram lazy rendering, split live-edit mode ToggleGroup, and `/lct` slash insertion.
    const rawMermaidDoc =
      "# Mermaid Spec\n\n```mermaid\nflowchart LR\n  Client[React UI] --> Core[Rust Core]\n```\n\nTrailing paragraph\n";
    fs.writeFileSync(targetPath, rawMermaidDoc, "utf8");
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
    expect(fs.readFileSync(targetPath, "utf8")).toBe(rawMermaidDoc);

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

    fs.writeFileSync(targetPath, "# Slash Mermaid\n", "utf8");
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
          .readFileSync(targetPath, "utf8")
          .includes("```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected /mermaid slash insertion to flush ```mermaid starter fence to disk",
      },
    );

    // 7. KaTeX mathematics ($...$ inline & $$...$$ display, currency Pandoc rule, `/gs` slash insertion).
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
    fs.writeFileSync(targetPath, rawMathDoc, "utf8");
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
    expect(mathDomSnapshot.inlineMathCount).toBe(1);
    expect(mathDomSnapshot.paragraphText).toContain("Budget is $10 and $20");
    expect(fs.readFileSync(targetPath, "utf8")).toBe(rawMathDoc);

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
          .readFileSync(targetPath, "utf8")
          .includes("$a^2 + b^2 = c^2$ inline."),
      {
        timeout: 10000,
        timeoutMsg:
          "expected inline math edit to flush '$a^2 + b^2 = c^2$' to disk while preserving untouched currency & display math",
      },
    );

    fs.writeFileSync(
      targetPath,
      "# Empty Math Reload\n\n$$\n$$\n\nParagraph after\n",
      "utf8",
    );
    await $("h1*=Empty Math Reload").waitForDisplayed({ timeout: 10000 });
    const stoleFocusOnReload = await browser.execute(
      () =>
        document.activeElement ===
        document.querySelector('[data-testid="math-block-input"]'),
    );
    expect(stoleFocusOnReload).toBe(false);

    fs.writeFileSync(targetPath, "# Slash Math\n", "utf8");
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
    await browser.waitUntil(
      async () =>
        await browser.execute(
          () =>
            document.activeElement ===
            document.querySelector('[data-testid="math-block-input"]'),
        ),
      {
        timeout: 3000,
        timeoutMsg:
          "expected newly inserted /math block to auto-focus math-block-input",
      },
    );
    await mathBlockTextarea.setValue("\\sum_{i=1}^n i = \\frac{n(n+1)}{2}");
    await browser.keys("Escape");

    await $(
      '.tiptap [data-type="math-block"][data-editing="false"] [data-testid="math-block-display"] .katex-display',
    ).waitForDisplayed({ timeout: 5000 });

    await browser.waitUntil(
      () =>
        fs
          .readFileSync(targetPath, "utf8")
          .includes("$$\n\\sum_{i=1}^n i = \\frac{n(n+1)}{2}\n$$"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected /math block insertion to flush '$$\\n\\\\sum_{i=1}^n i = \\\\frac{n(n+1)}{2}\\n$$' to disk",
      },
    );

    // 8. Callout variant DropdownMenu layout, auto-dismiss on click, and disk persistence.
    fs.writeFileSync(
      targetPath,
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
      () => fs.readFileSync(targetPath, "utf8").includes("> [!WARNING]"),
      {
        timeout: 10000,
        timeoutMsg:
          "expected Callout variant switch to flush > [!WARNING] to disk",
      },
    );
  });
});
