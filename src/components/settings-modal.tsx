import { useEffect } from "react";
import { ExternalLink, Loader2, RefreshCw, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DEFAULT_PREFERENCES,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  type EditorPreferences,
  type LineHeightPreset,
  type PageWidthPreset,
} from "@/lib/preferences";
import type { UpdaterState } from "@/lib/updater";
import { cn } from "@/lib/utils";

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent/50"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-foreground">
          {label}
        </span>
        <span className="block text-[11px] text-muted-foreground">
          {description}
        </span>
      </span>
      <span
        className={cn(
          "flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 transition-colors",
          checked
            ? "border-primary bg-primary"
            : "border-border bg-muted-foreground/25",
        )}
      >
        <span
          className={cn(
            "size-3 rounded-full bg-background shadow-xs transition-transform",
            checked && "translate-x-3",
          )}
        />
      </span>
    </button>
  );
}

function SegmentedRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-2 py-1.5">
      <span className="text-xs font-medium text-foreground">{label}</span>
      <div className="flex items-center rounded-lg border bg-muted/50 p-0.5 text-[11px]">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "rounded-md px-2 py-1 transition-colors",
              value === opt.value
                ? "bg-background font-medium text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const LINE_HEIGHT_OPTIONS: { value: LineHeightPreset; label: string }[] = [
  { value: "compact", label: "Compact" },
  { value: "comfortable", label: "Normal" },
  { value: "relaxed", label: "Relaxed" },
];

const PAGE_WIDTH_OPTIONS: { value: PageWidthPreset; label: string }[] = [
  { value: "narrow", label: "Narrow" },
  { value: "standard", label: "Standard" },
  { value: "wide", label: "Wide" },
  { value: "full", label: "Full" },
];

export function SettingsModal({
  preferences,
  updater,
  onUpdate,
  onReset,
  onCheckForUpdates,
  onInstallUpdate,
  onOpenReleasePage,
  onClose,
}: {
  preferences: EditorPreferences;
  updater: UpdaterState;
  onUpdate: (patch: Partial<EditorPreferences>) => void;
  onReset: () => void;
  onCheckForUpdates: () => void;
  onInstallUpdate: () => void;
  onOpenReleasePage: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const isDefault =
    JSON.stringify(preferences) === JSON.stringify(DEFAULT_PREFERENCES);

  return (
    <div
      className="print-hide fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4 backdrop-blur-[1px]"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-label="Preferences"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="text-sm font-semibold">Preferences</h2>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Close preferences"
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
          <section className="space-y-1">
            <h3 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              Typography
            </h3>
            <div className="flex items-center justify-between gap-3 px-2 py-1.5">
              <span className="text-xs font-medium text-foreground">
                Font size
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={MIN_FONT_SIZE}
                  max={MAX_FONT_SIZE}
                  step={1}
                  value={preferences.fontSize}
                  onChange={(event) =>
                    onUpdate({ fontSize: Number(event.target.value) })
                  }
                  aria-label="Font size"
                  className="w-28 accent-primary"
                />
                <span className="w-9 text-right font-mono text-xs text-muted-foreground">
                  {preferences.fontSize}px
                </span>
              </div>
            </div>

            <SegmentedRow
              label="Line spacing"
              value={preferences.lineHeight}
              options={LINE_HEIGHT_OPTIONS}
              onChange={(lineHeight) => onUpdate({ lineHeight })}
            />

            <SegmentedRow
              label="Page width"
              value={preferences.pageWidth}
              options={PAGE_WIDTH_OPTIONS}
              onChange={(pageWidth) => onUpdate({ pageWidth })}
            />
          </section>

          <section className="space-y-0.5 border-t pt-4">
            <h3 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              Writing
            </h3>
            <ToggleRow
              label="Smart typography"
              description="Convert straight quotes, dashes, and ellipsis as you type"
              checked={preferences.smartTypography}
              onChange={(smartTypography) => onUpdate({ smartTypography })}
            />
            <ToggleRow
              label="Auto-space CJK & Latin"
              description="Insert spaces between Chinese characters and Latin/digits"
              checked={preferences.autoCjkSpacing}
              onChange={(autoCjkSpacing) => onUpdate({ autoCjkSpacing })}
            />
            <ToggleRow
              label="Slash command menu"
              description="Open the block insertion picker when typing /"
              checked={preferences.enableSlashMenu}
              onChange={(enableSlashMenu) => onUpdate({ enableSlashMenu })}
            />
            <ToggleRow
              label="Typewriter & focus mode"
              description="Dim surrounding paragraphs and keep the active line centered"
              checked={preferences.typewriterFocus}
              onChange={(typewriterFocus) => onUpdate({ typewriterFocus })}
            />
            <ToggleRow
              label="Word count & reading time"
              description="Display live stats in the bottom-right corner"
              checked={preferences.showStats}
              onChange={(showStats) => onUpdate({ showStats })}
            />
          </section>

          <section className="space-y-0.5 border-t pt-4">
            <h3 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              Code blocks &amp; Markdown
            </h3>
            <ToggleRow
              label="Code line numbers"
              description="Show a line-number gutter inside fenced code blocks"
              checked={preferences.showCodeLineNumbers}
              onChange={(showCodeLineNumbers) =>
                onUpdate({ showCodeLineNumbers })
              }
            />
            <ToggleRow
              label="Collapsible code blocks"
              description="Allow folding long code blocks in place"
              checked={preferences.collapsibleCodeBlocks}
              onChange={(collapsibleCodeBlocks) =>
                onUpdate({ collapsibleCodeBlocks })
              }
            />
            <ToggleRow
              label="Minimal-diff preservation"
              description="Keep untouched paragraphs verbatim for clean git diffs"
              checked={preferences.preserveUntouchedBlocks}
              onChange={(preserveUntouchedBlocks) =>
                onUpdate({ preserveUntouchedBlocks })
              }
            />
          </section>

          <section className="space-y-2 border-t pt-4">
            <h3 className="px-2 text-[11px] font-medium text-muted-foreground">
              Updates
            </h3>
            <div className="flex items-center justify-between gap-3 px-2 py-1">
              <div className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-foreground">
                  Inkstone
                  {updater.currentVersion ? ` v${updater.currentVersion}` : ""}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {updater.status === "checking"
                    ? "Checking GitHub Releases…"
                    : updater.status === "downloading"
                      ? `Downloading v${updater.available?.version ?? ""}…`
                      : updater.status === "installing"
                        ? "Installing update and restarting…"
                        : updater.status === "up-to-date"
                          ? "You are on the latest version."
                          : updater.status === "available" && updater.available
                            ? updater.available.mode === "install"
                              ? `Version v${updater.available.version} is ready to install.`
                              : `Version v${updater.available.version} is available on GitHub Releases.`
                            : updater.status === "error"
                              ? "Could not check for updates."
                              : "Checks GitHub Releases for new versions."}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {updater.status === "available" &&
                updater.available &&
                updater.available.mode === "install" &&
                !updater.fallbackToDownload ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                    onClick={onInstallUpdate}
                  >
                    Update &amp; Restart
                  </Button>
                ) : updater.status === "available" && updater.available ? (
                  <>
                    {updater.available.mode === "install" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={onInstallUpdate}
                      >
                        Retry
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-7 gap-1 px-2.5 text-xs"
                      onClick={onOpenReleasePage}
                    >
                      <span>Download</span>
                      <ExternalLink className="size-3" />
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1.5 px-2.5 text-xs"
                    disabled={
                      updater.status === "checking" ||
                      updater.status === "downloading" ||
                      updater.status === "installing"
                    }
                    onClick={onCheckForUpdates}
                  >
                    {updater.status === "checking" ||
                    updater.status === "downloading" ||
                    updater.status === "installing" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3" />
                    )}
                    <span>Check for updates</span>
                  </Button>
                )}
              </div>
            </div>
            {updater.error && (
              <p className="px-2 text-[11px] break-words text-destructive">
                {updater.error}
              </p>
            )}
          </section>
        </div>

        <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs">
          <button
            type="button"
            disabled={isDefault}
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            <RotateCcw className="size-3.5" />
            Reset defaults
          </button>
          <span className="text-[11px] text-muted-foreground">
            Saved automatically
          </span>
        </div>
      </div>
    </div>
  );
}
