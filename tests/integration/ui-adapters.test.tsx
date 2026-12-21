import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ActionTooltip,
  ActionTooltipProvider,
} from "@/components/action-tooltip";
import { ConfirmDialogController } from "@/components/confirm-dialog-controller";
import {
  ErrorBoundary,
  LazyOverlayBoundary,
  OverlayErrorFallback,
} from "@/components/error-boundary";
import {
  CompactInput,
  CompactInputGroup,
  CompactInputGroupInput,
  CompactTextarea,
  InkSlider,
  InkSwitch,
  ToolbarSeparator,
} from "@/components/form-controls";
import {
  AppTabs,
  AppTabsContent,
  PillTabsList,
  PillTabsTrigger,
  SegmentedControl,
  SidebarTabsList,
  SidebarTabsTrigger,
} from "@/components/navigation-tabs";
import { Button } from "@/components/ui/button";
import { UpdateBanner } from "@/features/settings/update-banner";
import {
  INITIAL_UPDATER_STATE,
  type AvailableUpdateInfo,
} from "@/features/settings/updater-controller";

const SRC_ROOT = path.resolve(__dirname, "../../src");
const ADAPTER_ALLOWLIST = new Set([
  path.join(SRC_ROOT, "components", "navigation-tabs.tsx"),
  path.join(SRC_ROOT, "components", "form-controls.tsx"),
  path.join(SRC_ROOT, "components", "action-tooltip.tsx"),
]);

const DIRECT_UI_IMPORT_RE =
  /from\s+["']@\/components\/ui\/(input|input-group|textarea|slider|switch|separator|tabs)["']/;

const VARIANT_WORKAROUND_RE =
  /group-data-|data-horizontal:|data-vertical:|md:text-|dark:data-active:|field-sizing-|data-unchecked:|\*\*:data-\[slot=/;

const CUSTOM_DATA_SLOT_RE = /\bdata-slot\s*=|\bdataset\.slot\b/;
const NATIVE_BLOCKING_CONFIRM_RE =
  /\bwindow\.confirm\s*\(|import\s*\{[^}]*\bconfirm\b[^}]*\}\s*from\s*["']@tauri-apps\/plugin-dialog["']/;

function collectBusinessSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (fullPath === path.join(SRC_ROOT, "components", "ui")) {
        continue;
      }
      results.push(...collectBusinessSourceFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      if (!ADAPTER_ALLOWLIST.has(fullPath)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

describe("Application UI adapter seam & variant override hygiene", () => {
  it("routes all form, tab, and toolbar separator primitives through UI adapters without raw variant overrides in business modules", () => {
    const files = collectBusinessSourceFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(20);

    const directImportViolations: string[] = [];
    const variantOverrideViolations: string[] = [];
    const customDataSlotViolations: string[] = [];
    const blockingConfirmViolations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(SRC_ROOT, file);
      if (DIRECT_UI_IMPORT_RE.test(content)) {
        directImportViolations.push(rel);
      }
      if (VARIANT_WORKAROUND_RE.test(content)) {
        variantOverrideViolations.push(rel);
      }
      if (CUSTOM_DATA_SLOT_RE.test(content)) {
        customDataSlotViolations.push(rel);
      }
      if (NATIVE_BLOCKING_CONFIRM_RE.test(content)) {
        blockingConfirmViolations.push(rel);
      }
    }

    expect(directImportViolations).toEqual([]);
    expect(variantOverrideViolations).toEqual([]);
    expect(customDataSlotViolations).toEqual([]);
    expect(blockingConfirmViolations).toEqual([]);
  });

  it("queues non-blocking AlertDialog confirmations sequentially and settles pending promises on cancel or dispose", async () => {
    const controller = new ConfirmDialogController();
    expect(controller.getState().active).toBeNull();

    const firstPromise = controller.confirm({
      title: "Clear version history?",
      description: "Your Markdown files on disk will not be touched.",
      confirmLabel: "Clear history",
    });
    const secondPromise = controller.confirm({
      title: "Discard unsaved changes?",
      description: "README.md has unresolved external changes.",
      confirmLabel: "Discard changes",
    });

    expect(controller.getState().active?.title).toBe("Clear version history?");
    controller.cancel();
    expect(await firstPromise).toBe(false);

    expect(controller.getState().active?.title).toBe(
      "Discard unsaved changes?",
    );
    controller.accept();
    expect(await secondPromise).toBe(true);
    expect(controller.getState().active).toBeNull();

    const disposedPromise = controller.confirm({
      title: "Discard unsaved changes?",
      description: "Pending at unmount.",
      confirmLabel: "Discard changes",
    });
    controller.dispose();
    expect(await disposedPromise).toBe(false);
    expect(controller.getState().active).toBeNull();
  });

  it("preserves child data-slot attributes when composing ActionTooltip via Base UI render prop", () => {
    const html = renderToStaticMarkup(
      <ActionTooltipProvider>
        <div>
          <ActionTooltip label="Save note">
            <Button>Save</Button>
          </ActionTooltip>
          <AppTabs value="edit">
            <PillTabsList size="sm" aria-label="View mode">
              <ActionTooltip label="Edit view">
                <PillTabsTrigger size="sm" value="edit">
                  Edit
                </PillTabsTrigger>
              </ActionTooltip>
            </PillTabsList>
          </AppTabs>
        </div>
      </ActionTooltipProvider>,
    );

    expect(html).toContain('data-slot="button"');
    expect(html).toContain('data-slot="tabs-trigger"');
    expect(html).toContain("data-base-ui-tooltip-trigger");
    expect(html).not.toContain('data-slot="tooltip-trigger"');
  });

  it("forwards vertical orientation to Base UI TabsRoot and applies min-w-0 flex overflow protection", () => {
    const verticalHtml = renderToStaticMarkup(
      <AppTabs orientation="vertical" value="typography">
        <SidebarTabsList aria-label="Preferences">
          <SidebarTabsTrigger value="general">General</SidebarTabsTrigger>
          <SidebarTabsTrigger value="typography">Typography</SidebarTabsTrigger>
        </SidebarTabsList>
        <AppTabsContent value="typography">Body</AppTabsContent>
      </AppTabs>,
    );

    expect(verticalHtml).toContain('data-orientation="vertical"');
    expect(verticalHtml).toContain('aria-orientation="vertical"');
    expect(verticalHtml).toContain("min-w-0");
    expect(verticalHtml).toContain("flex-none");
    expect(verticalHtml).not.toContain("flex-1 items-center");

    const horizontalHtml = renderToStaticMarkup(
      <AppTabs value="edit">
        <PillTabsList size="sm" aria-label="View mode">
          <PillTabsTrigger size="sm" value="edit">
            Edit
          </PillTabsTrigger>
          <PillTabsTrigger size="sm" value="source">
            Source
          </PillTabsTrigger>
        </PillTabsList>
      </AppTabs>,
    );

    expect(horizontalHtml).toContain("group-data-horizontal/tabs:h-7");
    expect(horizontalHtml).not.toContain("group-data-horizontal/tabs:h-8");
    expect(horizontalHtml).toContain("dark:data-active:border-transparent");
  });

  it("neutralizes mobile/web defaults across SegmentedControl, CompactInput, CompactTextarea, InkSwitch, InkSlider, and ToolbarSeparator", () => {
    const segmentedHtml = renderToStaticMarkup(
      <SegmentedControl
        aria-label="Line spacing"
        value="comfortable"
        options={[
          { value: "compact", label: "Compact" },
          { value: "comfortable", label: "Normal" },
        ]}
        onChange={() => {}}
      />,
    );
    expect(segmentedHtml).toContain('data-spacing="0.5"');
    expect(segmentedHtml).toContain('aria-pressed="true"');

    const controlsHtml = renderToStaticMarkup(
      <div>
        <CompactInput defaultValue="note" />
        <CompactInput surface="subtle" defaultValue="alt" />
        <CompactInput surface="ghost" textSize="sm" defaultValue="https://" />
        <CompactInputGroup surface="ghost">
          <CompactInputGroupInput defaultValue="query" />
        </CompactInputGroup>
        <CompactTextarea rows={6} defaultValue="node_modules" />
        <InkSwitch checked />
        <InkSlider min={12} max={24} value={[16]} className="w-36" />
        <ToolbarSeparator size="sm" />
        <ToolbarSeparator size="md" />
      </div>,
    );

    expect(controlsHtml).toContain("md:text-xs");
    expect(controlsHtml).toContain("field-sizing-fixed");
    expect(controlsHtml).not.toContain("field-sizing-content");
    expect(controlsHtml).not.toContain("dark:bg-input/30");
    expect(controlsHtml).not.toContain("data-vertical:self-stretch");
    expect(controlsHtml).toContain("flex shrink-0 items-center w-36");
  });

  it("isolates every non-root React.lazy surface inside a local ErrorBoundary or LazyOverlayBoundary", () => {
    const files = collectBusinessSourceFiles(SRC_ROOT);
    const unprotectedLazyHosts: string[] = [];

    for (const file of files) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
      if (rel === "App.tsx" || rel === "components/error-boundary.tsx") {
        continue;
      }
      const content = fs.readFileSync(file, "utf8");
      if (/\blazy\s*\(/.test(content)) {
        const hasLocalBoundary =
          /\bLazyOverlayBoundary\b|\bErrorBoundary\b/.test(content);
        if (!hasLocalBoundary) {
          unprotectedLazyHosts.push(rel);
        }
      }
    }

    expect(unprotectedLazyHosts).toEqual([]);

    const derived = ErrorBoundary.getDerivedStateFromError(
      new Error("lazy chunk failed"),
    );
    expect(derived.error?.message).toBe("lazy chunk failed");

    const healthyHtml = renderToStaticMarkup(
      <LazyOverlayBoundary onClose={() => {}}>
        <div data-testid="healthy-lazy-modal">Ready</div>
      </LazyOverlayBoundary>,
    );
    expect(healthyHtml).toContain("healthy-lazy-modal");

    const fallbackHtml = renderToStaticMarkup(
      <OverlayErrorFallback
        title="Something went wrong"
        description="Failed to render modal"
        closeLabel="Close"
        tryAgainLabel="Try again"
        onRetry={() => {}}
        onClose={() => {}}
      />,
    );
    expect(fallbackHtml).toContain('data-testid="overlay-error-fallback"');
    expect(fallbackHtml).toContain('role="alertdialog"');
    expect(fallbackHtml).toContain("Close");
    expect(fallbackHtml).toContain("Try again");
  });

  it("renders UpdateBanner only for actionable available, downloading, or installing states", () => {
    const sampleAvailable: AvailableUpdateInfo = {
      version: "0.2.0",
      currentVersion: "0.1.0",
      mode: "install",
      releaseUrl: "https://github.com/hstarorg/Inkstone/releases/latest",
    };

    const noop = () => {};
    expect(
      renderToStaticMarkup(
        <UpdateBanner
          state={{
            ...INITIAL_UPDATER_STATE,
            status: "checking",
            available: sampleAvailable,
          }}
          onInstall={noop}
          onDownloadPage={noop}
          onDismiss={noop}
        />,
      ),
    ).toBe("");
    expect(
      renderToStaticMarkup(
        <UpdateBanner
          state={{
            ...INITIAL_UPDATER_STATE,
            status: "error",
            available: sampleAvailable,
            error: "Network unreachable",
          }}
          onInstall={noop}
          onDownloadPage={noop}
          onDismiss={noop}
        />,
      ),
    ).toBe("");
    expect(
      renderToStaticMarkup(
        <UpdateBanner
          state={{
            ...INITIAL_UPDATER_STATE,
            status: "available",
            available: sampleAvailable,
          }}
          onInstall={noop}
          onDownloadPage={noop}
          onDismiss={noop}
        />,
      ),
    ).toContain("0.2.0");
  });
});
