import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Monitor, Palette } from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import { Button } from "@/components/ui/button";
import {
  THEME_PRESETS,
  type ThemeId,
  type ThemePreference,
  type ThemePreset,
} from "@/lib/theme";
import { cn } from "@/lib/utils";

function ThemeSwatchCard({
  preset,
  name,
  subtitle,
  selected,
  onSelect,
}: {
  preset: ThemePreset;
  name: string;
  subtitle: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "group relative flex flex-col gap-2 rounded-lg border p-2 text-left transition-colors",
        selected
          ? "border-primary bg-accent/70"
          : "border-border/80 hover:border-foreground/25 hover:bg-accent/40",
      )}
    >
      {/* Miniature paper-and-ink page preview */}
      <div
        className="flex h-12 w-full overflow-hidden rounded-md border border-black/10 dark:border-white/10"
        style={{ backgroundColor: preset.swatches.paper }}
      >
        <div
          className="w-6 shrink-0 border-r border-black/8 dark:border-white/8"
          style={{ backgroundColor: preset.swatches.sidebar }}
        />
        <div className="flex flex-1 flex-col justify-center gap-1.5 px-2.5">
          <div
            className="h-1.5 w-10 rounded-full"
            style={{ backgroundColor: preset.swatches.ink }}
          />
          <div
            className="h-1 w-14 rounded-full opacity-40"
            style={{ backgroundColor: preset.swatches.ink }}
          />
          <div className="flex items-center gap-1">
            <div
              className="h-1 w-6 rounded-full"
              style={{ backgroundColor: preset.swatches.accent }}
            />
            <div
              className="h-1 w-5 rounded-full opacity-30"
              style={{ backgroundColor: preset.swatches.ink }}
            />
          </div>
        </div>
      </div>

      <div className="flex items-start justify-between gap-1 px-0.5">
        <div className="min-w-0">
          <div className="truncate text-xs font-medium text-foreground">
            {name}
          </div>
          <div className="truncate text-[10px] text-muted-foreground">
            {subtitle}
          </div>
        </div>
        {selected && (
          <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
        )}
      </div>
    </button>
  );
}

export function ThemePicker({
  preference,
  activePreset,
  onSelectTheme,
  onToggleFollowSystem,
}: {
  preference: ThemePreference;
  activePreset: ThemePreset;
  onSelectTheme: (id: ThemeId) => void;
  onToggleFollowSystem: (follow: boolean) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const activePresetName = t(`theme.presets.${activePreset.id}.name`);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <ActionTooltip
        label={t("theme.buttonTitle", { name: activePresetName })}
        align="end"
        disabled={open}
      >
        <Button
          variant={open ? "secondary" : "ghost"}
          size="icon"
          className={cn(
            "size-7 transition-colors",
            open
              ? "text-foreground"
              : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
          )}
          aria-label={t("theme.buttonAriaLabel", { name: activePresetName })}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <Palette className="size-4" />
        </Button>
      </ActionTooltip>

      {open && (
        <div
          role="dialog"
          data-tauri-drag-region="false"
          aria-label={t("theme.dialogLabel")}
          className="absolute top-9 right-0 z-50 w-80 rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl"
        >
          <div className="mb-2.5 flex items-center justify-between px-0.5">
            <span className="text-xs font-medium text-foreground">
              {t("theme.heading")}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {activePresetName}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {THEME_PRESETS.map((preset) => (
              <ThemeSwatchCard
                key={preset.id}
                preset={preset}
                name={t(`theme.presets.${preset.id}.name`)}
                subtitle={t(`theme.presets.${preset.id}.subtitle`)}
                selected={activePreset.id === preset.id}
                onSelect={() => onSelectTheme(preset.id)}
              />
            ))}
          </div>

          <div className="mt-2.5 border-t pt-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={preference.followSystem}
              onClick={() => onToggleFollowSystem(!preference.followSystem)}
              className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            >
              <span className="flex items-center gap-1.5">
                <Monitor className="size-3.5" />
                <span>{t("theme.followSystem")}</span>
              </span>
              <span
                className={cn(
                  "flex h-4 w-7 items-center rounded-full p-0.5 transition-colors",
                  preference.followSystem ? "bg-primary" : "bg-muted",
                )}
              >
                <span
                  className={cn(
                    "size-3 rounded-full bg-background shadow-xs transition-transform",
                    preference.followSystem && "translate-x-3",
                  )}
                />
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
