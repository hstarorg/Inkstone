import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import { ActionTooltipProvider } from "@/components/action-tooltip";
import { SettingsController } from "@/features/settings/settings-controller";
import { SettingsContext } from "@/features/settings/use-settings";
import { VaultSwitcher } from "@/features/sidebar/vault-switcher";
import { LayoutController } from "@/features/workspace/layout-controller";
import { WorkspaceContext } from "@/features/workspace/use-workspace";
import {
  VaultManagerModal,
  VaultManagerView,
} from "@/features/workspace/vault-manager";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { VaultGateway } from "@/features/workspace/workspace-types";
import { i18n } from "@/i18n";

function createTestVaultGateway(
  recentVaults: string[],
  activePath: string | null,
): VaultGateway {
  return {
    bootstrap: async () => ({
      recentVaults,
      vault: activePath
        ? {
            path: activePath,
            name: activePath.split("/").pop() ?? activePath,
          }
        : null,
      tree: [],
      openTabs: [],
      activeDoc: null,
      rustElapsedMs: 1,
    }),
    open: async (path) => ({ path, name: path.split("/").pop() ?? path }),
    recent: async () => recentVaults,
    getLastDoc: async () => null,
    setLastDoc: async () => {},
    getOpenTabs: async () => [],
    setOpenTabs: async () => {},
    listTree: async () => [],
    readDoc: async (_vault, path) => ({
      path,
      content: "",
      mtimeMs: 1,
      contentHash: "empty",
    }),
    writeDoc: async (_vault, path) => ({
      path,
      mtimeMs: 1,
      contentHash: "empty",
    }),
    createDoc: async (_vault, path) => ({
      path,
      content: "",
      mtimeMs: 1,
      contentHash: "empty",
    }),
    createFolder: async (_vault, path) => path,
    renameEntry: async (_vault, _old, next) => next,
    deleteEntry: async () => {},
    revealEntry: async () => {},
    saveAsset: async () => "./assets/img.png",
    onFsChanged: async () => () => {},
  };
}

describe("VaultManagerView and VaultSwitcher UI rendering", () => {
  it("renders standalone Vault Manager empty state with Create and Open actions and Preferences trigger", async () => {
    await i18n.changeLanguage("en");
    const settings = new SettingsController({ startupCheckDelayMs: null });
    const layout = new LayoutController();
    const workspace = new WorkspaceController({
      vault: createTestVaultGateway([], null),
    });
    await workspace.bootstrap();

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ActionTooltipProvider>
          <SettingsContext.Provider
            value={{ controller: settings, installUpdate: () => {} }}
          >
            <WorkspaceContext.Provider value={{ workspace, layout }}>
              <VaultManagerView mode="standalone" />
            </WorkspaceContext.Provider>
          </SettingsContext.Provider>
        </ActionTooltipProvider>
      </I18nextProvider>,
    );

    expect(html).toContain("Vaults you create or open will appear here.");
    expect(html).toContain("Create new vault");
    expect(html).toContain("Open folder as vault");
    expect(html).toContain('aria-label="Preferences"');

    workspace.dispose();
    layout.dispose();
    settings.dispose();
  });

  it("renders modal Vault Manager with known vaults, per-vault action triggers, and VaultSwitcher trigger", async () => {
    await i18n.changeLanguage("en");
    const recent = [
      "/Users/jay/Documents/Personal",
      "/Users/jay/Work/Inkstone",
    ];
    const settings = new SettingsController({ startupCheckDelayMs: null });
    const layout = new LayoutController();
    const workspace = new WorkspaceController({
      vault: createTestVaultGateway(recent, recent[0]),
    });
    await workspace.bootstrap();

    const modalHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ActionTooltipProvider>
          <SettingsContext.Provider
            value={{ controller: settings, installUpdate: () => {} }}
          >
            <WorkspaceContext.Provider value={{ workspace, layout }}>
              <VaultManagerModal onClose={() => {}} />
            </WorkspaceContext.Provider>
          </SettingsContext.Provider>
        </ActionTooltipProvider>
      </I18nextProvider>,
    );

    expect(modalHtml).toContain('role="dialog"');
    expect(modalHtml).toContain('aria-label="Manage vaults"');
    expect(modalHtml).toContain("/Users/jay/Documents/Personal");
    expect(modalHtml).toContain("/Users/jay/Work/Inkstone");
    expect(modalHtml).toContain('aria-label="More options for Personal"');
    expect(modalHtml).toContain('aria-label="More options for Inkstone"');
    expect(modalHtml).toContain('aria-label="Close vault manager"');

    const switcherHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ActionTooltipProvider>
          <VaultSwitcher
            current={{ path: recent[0], name: "Personal" }}
            recentVaults={recent}
            onSwitchVault={() => {}}
            onManageVaults={() => {}}
          />
        </ActionTooltipProvider>
      </I18nextProvider>,
    );
    expect(switcherHtml).toContain("Personal");

    workspace.dispose();
    layout.dispose();
    settings.dispose();
  });
});
