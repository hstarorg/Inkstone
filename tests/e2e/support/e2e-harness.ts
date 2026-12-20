import { $, browser } from "@wdio/globals";
import {
  getDataDir,
  getSecondaryVaultDir,
  getVaultDir,
  writeVaultSeedFiles,
} from "./e2e-seed";

export { getDataDir, getSecondaryVaultDir, getVaultDir };

export async function installWdioWindowStub(options?: {
  waitForMountedRoot?: boolean;
  waitForReloadCleared?: boolean;
}): Promise<void> {
  const waitForMountedRoot = options?.waitForMountedRoot ?? false;
  const waitForReloadCleared = options?.waitForReloadCleared ?? false;
  const port =
    (browser.options as { port?: number }).port ??
    (Number(process.env.TAURI_WEBDRIVER_PORT) || 4445);
  const url = `http://127.0.0.1:${port}/wdio/eval`;
  const script = `var __cb = arguments[arguments.length - 1];
if (${waitForReloadCleared} && window.__e2e_reloading__) {
  __cb({ ok: true, value: false });
  return;
}
window.__wdio_original_core__ = {
  invoke: async (cmd) => (cmd === "plugin:wdio|get_window_states" ? [] : null),
};
var ready = document.readyState === "complete" && (!${waitForMountedRoot} || Boolean(document.querySelector("#root")?.children.length));
__cb({ ok: true, value: ready });`;

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script, timeout_ms: 2000 }),
      });
      const data = (await res.json().catch(() => null)) as {
        value?: boolean;
      } | null;
      if (res.ok && data?.value === true) {
        return;
      }
    } catch {
      // Retry while WebView reloads.
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("Timed out installing WDIO window stub via /wdio/eval");
}

export async function resetE2eWorkspace(): Promise<void> {
  const sampleVault = getVaultDir();
  const secondaryVault = getSecondaryVaultDir();

  await browser.execute(
    async (primary: string, secondary: string) => {
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (
              cmd: string,
              args?: Record<string, unknown>,
            ) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;

      await internals.invoke("vault_close");

      const recent = (await internals.invoke("vault_recent")) as string[];
      for (const entry of recent) {
        if (entry !== primary && entry !== secondary) {
          await internals.invoke("vault_remove_recent", { path: entry });
        }
      }

      const defaultExcludes = await internals.invoke("backup_default_excludes");
      await internals.invoke("backup_set_settings", {
        settings: {
          interval: "daily",
          retentionCount: 10,
          customDirectory: null,
          excludePatterns: defaultExcludes,
        },
      });

      if (await internals.invoke("plugin:window|is_maximized")) {
        await internals.invoke("plugin:window|unmaximize");
      }

      window.localStorage.clear();
      window.localStorage.setItem("inkstone:language-v1", "en");
    },
    sampleVault,
    secondaryVault,
  );

  writeVaultSeedFiles();

  await browser.execute(
    async (primary: string, secondary: string) => {
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (
              cmd: string,
              args?: Record<string, unknown>,
            ) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;

      // Activate each vault before mutating its active-vault-guarded session config and history.
      await internals.invoke("vault_open", { path: secondary });
      await internals
        .invoke("history_clear_vault", { vault: secondary })
        .catch(() => {});
      await internals.invoke("vault_set_open_tabs", {
        vault: secondary,
        paths: ["second-note.md"],
      });
      await internals.invoke("vault_set_last_doc", {
        vault: secondary,
        path: "second-note.md",
      });

      await internals.invoke("vault_open", { path: primary });
      await internals
        .invoke("history_clear_vault", { vault: primary })
        .catch(() => {});
      await internals.invoke("vault_set_open_tabs", {
        vault: primary,
        paths: ["README.md"],
      });
      await internals.invoke("vault_set_last_doc", {
        vault: primary,
        path: "README.md",
      });
      await internals.invoke("app_set_window_theme", {
        theme: "xuan",
        followSystem: true,
      });
    },
    sampleVault,
    secondaryVault,
  );

  await browser.execute(() => {
    (window as unknown as { __e2e_reloading__?: boolean }).__e2e_reloading__ =
      true;
    window.location.reload();
  });
  await installWdioWindowStub({
    waitForMountedRoot: true,
    waitForReloadCleared: true,
  });

  const proseHeading = await $("h1*=Welcome to Inkstone");
  await proseHeading.waitForDisplayed({ timeout: 15000 });
}

export async function typeIntoContentEditable(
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
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let lastText: Node | null = null;
        while (walker.nextNode()) {
          lastText = walker.currentNode;
        }
        const range = document.createRange();
        if (lastText) {
          range.selectNodeContents(lastText);
          range.collapse(false);
        } else {
          range.selectNodeContents(el);
          range.collapse(false);
        }
        selection.removeAllRanges();
        selection.addRange(range);
      }
      document.execCommand("insertText", false, value);
    },
    selector,
    text,
  );
}

export async function dispatchMouseHover(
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

export async function waitForVisibleTooltipText(
  expected: string,
): Promise<string> {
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
