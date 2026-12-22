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
} from "@/features/wechat-export/wechat-clipboard";
import {
  compileMarkdownToWeChat,
  type WeChatExportLabels,
} from "@/features/wechat-export/wechat-compiler";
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
  it("outputs class-free, style-tag-free inline HTML across complex GFM blocks and strips frontmatter/comments", async () => {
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
      "## Why local-first",
      "",
      "Pure `.md` files with **bold**, *italic*, ~~strike~~, and inline math $E = mc^2$.",
      "",
      "> [!TIP]",
      "> Zero hidden files inside your folder.",
      "",
      "- Bullet one",
      "- Bullet two",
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
      theme: "xuan",
      footnotesEnabled: true,
      hideLeadingH1: true,
      labels: TEST_LABELS,
    });

    expect(result.extractedTitle).toBe("Introducing Inkstone");
    expect(result.clipboardHtml).not.toContain("<h1");
    expect(result.clipboardHtml).not.toContain("internal draft comment");
    expect(result.clipboardHtml).not.toContain("tags: [markdown");
    expect(result.clipboardHtml).not.toMatch(/<style\b/i);
    expect(result.clipboardHtml).not.toMatch(/\bclass=/i);

    expect(result.clipboardHtml).toContain("Why local-first");
    expect(result.clipboardHtml).toContain("border-left: 3.5px solid #2f5577");
    expect(result.clipboardHtml).toContain(
      "Zero hidden files inside your folder.",
    );
    expect(result.clipboardHtml).toContain("&#10003;");
    expect(result.clipboardHtml).toContain("text-align: center;");

    // Code block indentation and line breaks must survive WeChat's secondary Save sanitizer.
    expect(result.clipboardHtml).toContain("&nbsp;&nbsp;<span");
    expect(result.clipboardHtml).toContain("<br />");
    expect(result.clipboardHtml).toContain("white-space: nowrap;");
  });

  it("preserves leading H1 when hideLeadingH1 is disabled and switches visual tokens between Xuan and Porcelain", () => {
    const markdown = "# Main Title\n\n## Section Two\n\nParagraph.";

    const xuan = compileMarkdownToWeChat({
      markdown,
      theme: "xuan",
      footnotesEnabled: true,
      hideLeadingH1: false,
      labels: TEST_LABELS,
    });
    const porcelain = compileMarkdownToWeChat({
      markdown,
      theme: "porcelain",
      footnotesEnabled: true,
      hideLeadingH1: false,
      labels: TEST_LABELS,
    });

    expect(xuan.clipboardHtml).toContain("<h1 ");
    expect(xuan.clipboardHtml).toContain("Main Title</h1>");
    expect(xuan.clipboardHtml).toContain("#2f5577");
    expect(porcelain.clipboardHtml).toContain("#1d5b4c");
    expect(porcelain.clipboardHtml).toContain("background-color: #f2f6f4");
  });

  it("converts external links into deduplicated footnotes while keeping WeChat MP links clickable and raw URLs un-duplicated", () => {
    const markdown = [
      "Visit [**Inkstone** GitHub](https://github.com/hstarorg/Inkstone) and again [here](https://github.com/hstarorg/Inkstone).",
      "",
      "Read our [previous WeChat post](https://mp.weixin.qq.com/s/example123) or https://inkstone.dev directly.",
    ].join("\n");

    const withFootnotes = compileMarkdownToWeChat({
      markdown,
      theme: "xuan",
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
    expect(withFootnotes.clipboardHtml).toContain(
      '<a href="https://mp.weixin.qq.com/s/example123"',
    );
    expect(withFootnotes.clipboardHtml).toContain("References</h4>");

    const withoutFootnotes = compileMarkdownToWeChat({
      markdown,
      theme: "xuan",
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
      theme: "porcelain",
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
      theme: "xuan",
      footnotesEnabled: true,
      hideLeadingH1: true,
      labels: TEST_LABELS,
    });

    expect(result.previewHtml).not.toContain("<script>");
    expect(result.previewHtml).toContain("&lt;script&gt;");
    expect(result.previewHtml).not.toContain("javascript:alert");
  });
});

describe("WeChat export UI state, prefs, and header integration", () => {
  it("persists export preferences and blocks background shortcuts while the modal is open", () => {
    const bag = new Map<string, string>();
    const storage = {
      getItem: (key: string) => bag.get(key) ?? null,
      setItem: (key: string, value: string) => {
        bag.set(key, value);
      },
    };

    expect(loadWeChatExportPrefs(storage)).toEqual({
      theme: "xuan",
      footnotesEnabled: true,
      hideLeadingH1: true,
    });

    saveWeChatExportPrefs(
      {
        theme: "porcelain",
        footnotesEnabled: false,
        hideLeadingH1: false,
      },
      storage,
    );
    expect(loadWeChatExportPrefs(storage)).toEqual({
      theme: "porcelain",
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
});
