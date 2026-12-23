import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import { ActionTooltipProvider } from "@/components/action-tooltip";
import { loadCodeBlockGrammars } from "@/components/md-editor/code-block-highlight";
import { WorkspaceHeader } from "@/features/editor-pane/workspace-header";
import { SettingsController } from "@/features/settings/settings-controller";
import {
  loadWeChatExportPrefs,
  saveWeChatExportPrefs,
  WECHAT_EXPORT_PREFS_KEY,
} from "@/features/wechat-export/wechat-clipboard";
import {
  compileMarkdownToWeChat,
  defuseWeChatMarkdownTriggers,
  type WeChatExportLabels,
} from "@/features/wechat-export/wechat-compiler";
import {
  WECHAT_ACCENT_IDS,
  WECHAT_FONT_SIZES,
  WECHAT_THEME_IDS,
} from "@/features/wechat-export/wechat-themes";
import { LayoutController } from "@/features/workspace/layout-controller";
import { isActionBlockedByOverlay } from "@/features/workspace/use-workspace-shortcuts";
import { WorkspaceContext } from "@/features/workspace/use-workspace";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { VaultGateway } from "@/features/workspace/workspace-types";
import { i18n } from "@/i18n";

const TEST_LABELS: WeChatExportLabels = {
  referencesHeading: "References",
  calloutTitles: {
    note: "Note",
    tip: "Tip",
    important: "Important",
    warning: "Warning",
    caution: "Caution",
  },
  formatLocalImagePlaceholder: (index, fileName) =>
    `[Image ${index}: ${fileName}]`,
  formatLocalImagePreviewCaption: (index, fileName) =>
    `Local image #${index} (${fileName})`,
  formatMermaidPlaceholder: (index) => `[Diagram ${index}: Mermaid]`,
  formatMermaidPreviewCaption: (index) => `Mermaid diagram #${index}`,
};

function decodeHtmlVisibleText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|h[1-6]|li|tr|section|figure)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&#10003;/g, "✓")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function assertWeChatHtmlCompliance(html: string): void {
  expect(html).not.toContain("\n");
  expect(html).not.toMatch(/<style\b/i);
  expect(html).not.toMatch(/\bclass=/i);
  expect(html).not.toMatch(/\bid=/i);
  expect(html).not.toMatch(/<blockquote\b/i);
  expect(html).not.toMatch(/display:\s*(?:flex|grid)\b/i);
  expect(html).not.toMatch(/position:\s*absolute\b/i);
  expect(html).not.toMatch(/color-mix\(/i);
  expect(html).not.toMatch(/var\(--/i);
  expect(html).not.toMatch(/!important/i);
  expect(html).not.toMatch(/line-height:\s*0(?:\b|px)/i);
  expect(html).not.toMatch(/<li\b[^>]*>(?:(?!<\/li>)[\s\S])*<(?:ul|ol)\b/i);

  const htmlWithoutPre = html.replace(/<pre\b[\s\S]*?<\/pre>/gi, "");
  expect(htmlWithoutPre).not.toMatch(/<code\b/i);
}

function assertNoMarkdownDetectorMatches(text: string): void {
  expect(text).not.toMatch(/```/);
  expect(text).not.toMatch(/~~~/);
  expect(text).not.toMatch(/(?:^|\n)\s*#{1,6}[ \t\u00A0]/);
  expect(text).not.toMatch(/(?:^|\n)\s*[-*+][ \t\u00A0]/);
  expect(text).not.toMatch(/(?:^|\n)\s*\d+\.[ \t\u00A0]/);
  expect(text).not.toMatch(/(?:^|\n)\s*>[ \t\u00A0]/);
  expect(text).not.toMatch(/(?:^|\n)\s*(?:---|___|\*\*\*)\s*(?:\n|$)/);
  expect(text).not.toMatch(/!?\[[^[\]\n]*\]\([^()\n]+\)/);
  expect(text).not.toMatch(/\*\*[^*\n]+\*\*/);
  expect(text).not.toMatch(/\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i);
}

function createHeaderVaultGateway(withActiveNote: boolean): VaultGateway {
  const vaultPath = "/tmp/inkstone-wechat-test";
  return {
    bootstrap: async () => ({
      recentVaults: [vaultPath],
      vault: { path: vaultPath, name: "inkstone-wechat-test" },
      tree: withActiveNote
        ? [
            {
              kind: "file" as const,
              name: "post.md",
              displayName: "post",
              path: "post.md",
              mtimeMs: 1,
            },
          ]
        : [],
      openTabs: withActiveNote ? ["post.md"] : [],
      activeDoc: withActiveNote
        ? {
            path: "post.md",
            content: "# Hello\n\nBody paragraph.\n",
            mtimeMs: 1,
            contentHash: "h1",
          }
        : null,
      rustElapsedMs: 1,
    }),
    open: async () => {
      throw new Error("not used");
    },
    recent: async () => [vaultPath],
    getLastDoc: async () => (withActiveNote ? "post.md" : null),
    setLastDoc: async () => {},
    getOpenTabs: async () => (withActiveNote ? ["post.md"] : []),
    setOpenTabs: async () => {},
    listTree: async () => [],
    readDoc: async (_vault, path) => ({
      path,
      content: "# Hello\n\nBody paragraph.\n",
      mtimeMs: 1,
      contentHash: "h1",
    }),
    writeDoc: async (_vault, path) => ({
      path,
      mtimeMs: 1,
      contentHash: "h1",
    }),
    createDoc: async (_vault, path) => ({
      path,
      content: "",
      mtimeMs: 1,
      contentHash: "h1",
    }),
    createFolder: async (_vault, path) => path,
    renameEntry: async (_vault, _oldPath, newPath) => newPath,
    deleteEntry: async () => {},
    revealEntry: async () => {},
    saveAsset: async () => "assets/test.png",
    onFsChanged: async () => () => {},
  };
}

describe("WeChat Official Account inline-CSS compiler", () => {
  it("enforces all WeChat ProseMirror sanitizer rules across GFM blocks, inline code, lists, quotes, and code blocks", async () => {
    await loadCodeBlockGrammars();

    const markdown = [
      "---",
      "title: Introducing Inkstone",
      "tags: [markdown, local-first]",
      "---",
      "",
      "# Introducing Inkstone",
      "",
      "<!-- internal draft comment -->",
      "",
      "> Quoted intro with `inline.md`",
      ">",
      "> - Nested quote item",
      "",
      "## Why local-first",
      "",
      "Pure `.md` files with **bold**, *italic*, ~~strike~~, and inline math $E = mc^2$.",
      "",
      "> [!TIP]",
      "> Zero hidden files inside your folder.",
      "",
      "- **Top-level item**：keeps colon on same line",
      "  - **一步到位的表格与图片直粘**：从 Excel 粘贴并支持 `+` 与 `assets/`",
      "",
      "1. **Ordered item**",
      "   Soft-wrapped second line",
      "",
      "- [x] Done task",
      "- [ ] Open task",
      "",
      "| Tool | Local images |",
      "| :--- | :---: |",
      "| Inkstone | Native |",
      "",
      "```ts",
      "function greet(name: string) {",
      "  return `Hello, ${name}`;",
      "}",
      "```",
    ].join("\n");

    const result = compileMarkdownToWeChat({
      markdown,
      theme: "focused",
      accent: "jade",
      fontSize: 15,
      footnotesEnabled: true,
      hideLeadingH1: true,
      labels: TEST_LABELS,
    });

    const html = result.clipboardHtml;

    expect(result.extractedTitle).toBe("Introducing Inkstone");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("internal draft comment");
    expect(html).not.toContain("tags: [markdown");
    assertWeChatHtmlCompliance(html);

    // Focused theme: viewfinder corner brackets (`border-top`/`border-left` & `border-bottom`/`border-right`) and jade accent bold
    expect(html).toContain(
      "border-top: 2px solid #1b7f5a; border-left: 2px solid #1b7f5a;",
    );
    expect(html).toContain(
      "border-bottom: 2px solid #1b7f5a; border-right: 2px solid #1b7f5a;",
    );
    expect(html).toContain(
      '<strong style="display: inline; font-weight: 600; color: #1b7f5a;">bold</strong>',
    );

    // Lists: `<li>` wraps text inside `<section><p>` so bold+colon never splits.
    expect(html).toMatch(
      /<li style="[^"]*"><section style="margin: 0;"><p style="[^"]*"><strong style="display: inline;[^"]*">Top-level item<\/strong>：keeps colon on same line<\/p>/,
    );
    expect(html).toMatch(
      /<p style="[^"]*"><span style="[^"]*">•<\/span><strong style="display: inline;[^"]*">一步到位的表格与图片直粘<\/strong>：从 Excel 粘贴并支持 /,
    );

    expect(html).toContain(
      "Ordered item</strong><br />Soft-wrapped second line",
    );
    expect(html).toContain('<pre data-ignore-width=""');
    expect(html).toContain('<table data-ignore-width=""');
    expect(html).toContain("display: -webkit-box;");
    expect(html).toContain("&nbsp;&nbsp;<span");
  });

  it("validates all 6 themes, 8 mineral accents, and 3 font sizes against WeChat HTML compliance rules", () => {
    const sample = [
      "# Main Heading",
      "",
      "## 一、当本地 `.md` 重新成为共同语言",
      "",
      "## Core Architecture",
      "",
      "### Subheading Detail",
      "",
      "Body with **highlighted bold**, `AGENTS.md`, and [GitHub](https://github.com/hstarorg/Inkstone).",
      "",
      "> Quoted insight.",
    ].join("\n");

    for (const theme of WECHAT_THEME_IDS) {
      for (const accent of WECHAT_ACCENT_IDS) {
        const res = compileMarkdownToWeChat({
          markdown: sample,
          theme,
          accent,
          fontSize: 16,
          footnotesEnabled: true,
          hideLeadingH1: false,
          labels: TEST_LABELS,
        });
        assertWeChatHtmlCompliance(res.clipboardHtml);
        expect(res.clipboardHtml).toContain("font-size: 16px;");
      }
    }

    for (const size of WECHAT_FONT_SIZES) {
      const res = compileMarkdownToWeChat({
        markdown: sample,
        theme: "report",
        accent: "teal",
        fontSize: size,
        footnotesEnabled: true,
        hideLeadingH1: true,
        labels: TEST_LABELS,
      });
      assertWeChatHtmlCompliance(res.clipboardHtml);
      expect(res.clipboardHtml).toContain(`font-size: ${size}px;`);
      // Report theme extracts leading Chinese ordinal `一` into the badge without double-numbering `[01] 一、...`
      expect(res.clipboardHtml).toContain(">一</span>");
      expect(res.clipboardHtml).not.toContain("一、当本地");
      expect(res.clipboardHtml).toContain(">02</span>");
    }
  });

  it("defuses literal Markdown syntax across introducing-inkstone.md so WeChat never prompts '检测到Markdown语法'", async () => {
    await loadCodeBlockGrammars();

    const blogPath = path.resolve(
      __dirname,
      "../../docs/blog/introducing-inkstone.md",
    );
    const blogMarkdown = fs.readFileSync(blogPath, "utf8");

    const result = compileMarkdownToWeChat({
      markdown: blogMarkdown,
      theme: "focused",
      accent: "jade",
      footnotesEnabled: true,
      hideLeadingH1: true,
      labels: TEST_LABELS,
    });

    assertWeChatHtmlCompliance(result.clipboardHtml);
    assertNoMarkdownDetectorMatches(result.plainText);
    const pastedVisibleText = decodeHtmlVisibleText(result.clipboardHtml);
    assertNoMarkdownDetectorMatches(pastedVisibleText);

    const cleanVisible = pastedVisibleText.replace(/\u200B/g, "");
    expect(cleanVisible).toContain(
      "一步到位的表格与图片直粘：从 Excel / Numbers",
    );
    expect(cleanVisible).toContain("```lang");
    expect(cleanVisible).toContain("[文本](url)");
    expect(cleanVisible).toContain("[!NOTE]");
    expect(cleanVisible).toContain("assets/");

    expect(
      defuseWeChatMarkdownTriggers("Use ```ts and [link](url) or **bold**"),
    ).not.toMatch(/```|\]\(|\*\*/);
  });

  it("converts external links into deduplicated footnotes while keeping WeChat MP links clickable and raw URLs un-duplicated", () => {
    const markdown = [
      "Visit [**Inkstone** GitHub](https://github.com/hstarorg/Inkstone) and again [here](https://github.com/hstarorg/Inkstone).",
      "",
      "Read our [previous WeChat post](https://mp.weixin.qq.com/s/example123) or https://inkstone.dev directly.",
    ].join("\n");

    const withFootnotes = compileMarkdownToWeChat({
      markdown,
      theme: "pure",
      footnotesEnabled: true,
      hideLeadingH1: true,
      labels: TEST_LABELS,
    });

    expect(withFootnotes.footnotes).toEqual([
      {
        index: 1,
        label: "Inkstone GitHub",
        url: "https://github.com/hstarorg/Inkstone",
      },
    ]);
    expect(
      withFootnotes.clipboardHtml.match(/\[1\]<\/sup>/g)?.length ?? 0,
    ).toBe(2);
    expect(withFootnotes.clipboardHtml).toContain("line-height: 1;");
    expect(withFootnotes.clipboardHtml).toContain(
      '<a href="https://mp.weixin.qq.com/s/example123"',
    );
    expect(withFootnotes.clipboardHtml).toContain("References</h4>");

    const withoutFootnotes = compileMarkdownToWeChat({
      markdown,
      theme: "pure",
      footnotesEnabled: false,
      hideLeadingH1: true,
      labels: TEST_LABELS,
    });
    expect(withoutFootnotes.clipboardHtml).not.toContain("References</h4>");
    expect(withoutFootnotes.clipboardHtml).not.toContain("[1]</sup>");
  });

  it("renders local image previews separately from clipboard placeholders while keeping HTTPS images in both", () => {
    const markdown = [
      "![Local cover](./assets/cover.png)",
      "",
      "![Remote diagram](https://example.com/arch.png)",
      "",
      "```mermaid",
      "graph LR",
      "  A --> B",
      "```",
    ].join("\n");

    const result = compileMarkdownToWeChat({
      markdown,
      theme: "digest",
      footnotesEnabled: true,
      hideLeadingH1: true,
      labels: TEST_LABELS,
      resolveImage: (rawSrc) =>
        rawSrc.startsWith("https://")
          ? { previewSrc: rawSrc, isLocal: false, fileName: "arch.png" }
          : {
              previewSrc: "asset://localhost/vault/assets/cover.png",
              isLocal: true,
              fileName: "cover.png",
            },
    });

    expect(result.localAssets).toHaveLength(2);
    expect(result.previewHtml).toContain(
      'src="asset://localhost/vault/assets/cover.png"',
    );
    expect(result.previewHtml).toContain("Local image #1 (cover.png)");

    expect(result.clipboardHtml).not.toContain("asset://localhost");
    expect(result.clipboardHtml).toContain("[Image 1: cover.png]");
    expect(result.clipboardHtml).toContain("[Diagram 1: Mermaid]");
    expect(result.clipboardHtml).toContain(
      'src="https://example.com/arch.png"',
    );
  });

  it("escapes raw HTML/script payloads so preview rendering is XSS-safe", () => {
    const markdown =
      "Paragraph with <script>window.__xss = true</script> and [bad](javascript:alert(1)).";

    const result = compileMarkdownToWeChat({
      markdown,
      theme: "pure",
      footnotesEnabled: true,
      hideLeadingH1: true,
      labels: TEST_LABELS,
    });

    expect(result.previewHtml).not.toContain("<script>");
    expect(result.previewHtml).toContain("&lt;script&gt;");
    expect(result.previewHtml).not.toContain("javascript:alert");
  });
});

describe("WeChat export UI state, prefs migration, and header integration", () => {
  it("persists export preferences, migrates legacy xuan/porcelain IDs, and blocks background shortcuts while open", () => {
    const bag = new Map<string, string>();
    const storage = {
      getItem: (key: string) => bag.get(key) ?? null,
      setItem: (key: string, value: string) => {
        bag.set(key, value);
      },
    };

    expect(loadWeChatExportPrefs(storage)).toEqual({
      theme: "focused",
      accent: "jade",
      fontSize: 15,
      footnotesEnabled: true,
      hideLeadingH1: true,
    });

    // Legacy theme migration ("porcelain" -> "digest" with its default "teal" accent)
    storage.setItem(
      WECHAT_EXPORT_PREFS_KEY,
      JSON.stringify({ theme: "porcelain", footnotesEnabled: false }),
    );
    expect(loadWeChatExportPrefs(storage)).toEqual({
      theme: "digest",
      accent: "teal",
      fontSize: 15,
      footnotesEnabled: false,
      hideLeadingH1: true,
    });

    saveWeChatExportPrefs(
      {
        theme: "letterpress",
        accent: "vermilion",
        fontSize: 16,
        footnotesEnabled: false,
        hideLeadingH1: false,
      },
      storage,
    );
    expect(loadWeChatExportPrefs(storage)).toEqual({
      theme: "letterpress",
      accent: "vermilion",
      fontSize: 16,
      footnotesEnabled: false,
      hideLeadingH1: false,
    });

    const workspace = new WorkspaceController({
      vault: createHeaderVaultGateway(true),
    });
    const layout = new LayoutController();
    const settings = new SettingsController();

    expect(layout.getState().wechatExportOpen).toBe(false);
    layout.openWeChatExport();
    expect(layout.getState().wechatExportOpen).toBe(true);
    expect(
      isActionBlockedByOverlay("close_tab_or_window", {
        workspace,
        layout,
        settings,
      }),
    ).toBe(true);

    layout.closeWeChatExport();
    expect(layout.getState().wechatExportOpen).toBe(false);
  });

  it("shows the WeChat export button in WorkspaceHeader only when a note is active", async () => {
    const renderHeader = async (withActiveNote: boolean) => {
      const workspace = new WorkspaceController({
        vault: createHeaderVaultGateway(withActiveNote),
      });
      await workspace.bootstrap();
      const layout = new LayoutController();
      return renderToStaticMarkup(
        <I18nextProvider i18n={i18n}>
          <ActionTooltipProvider>
            <WorkspaceContext.Provider value={{ workspace, layout }}>
              <WorkspaceHeader hasTrafficLightInset={false} />
            </WorkspaceContext.Provider>
          </ActionTooltipProvider>
        </I18nextProvider>,
      );
    };

    const withNoteHtml = await renderHeader(true);
    expect(withNoteHtml).toContain('data-testid="header-wechat-export-btn"');

    const emptyHtml = await renderHeader(false);
    expect(emptyHtml).not.toContain('data-testid="header-wechat-export-btn"');
  });

  it('renders code block title="..." in WeChat header and hides synthetic `text` lang badge on plain titled blocks', () => {
    const compiled = compileMarkdownToWeChat({
      markdown: [
        '```ts title="src/config.ts"',
        "export const port = 1420;",
        "```",
        "",
        '```text title="首次初始化命令"',
        "pnpm install",
        "```",
        "",
      ].join("\n"),
      theme: "focused",
      footnotesEnabled: true,
      hideLeadingH1: false,
      labels: TEST_LABELS,
    });

    expect(compiled.previewHtml).toContain("src/config.ts");
    expect(compiled.previewHtml).toContain(">ts</span>");
    expect(compiled.previewHtml).toContain("首次初始化命令");
    expect(compiled.previewHtml).not.toContain(">text</span>");
  });
});
