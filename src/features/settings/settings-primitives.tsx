import { Check } from "lucide-react";
import { InkSwitch } from "@/components/form-controls";
import { SegmentedControl } from "@/components/navigation-tabs";
import type { ThemePreset } from "@/lib/theme";
import { cn } from "@/lib/utils";

export function ToggleRow({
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
    <label className="flex w-full cursor-pointer items-center justify-between gap-6 px-4 py-3.5 text-left transition-colors select-none hover:bg-accent/40">
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-sm font-medium text-foreground">
          {label}
        </span>
        <span className="block text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </span>
      <InkSwitch
        aria-label={label}
        checked={checked}
        onCheckedChange={onChange}
      />
    </label>
  );
}

export function SegmentedRow<T extends string>({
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
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <span className="text-sm font-medium text-foreground">{label}</span>
      <SegmentedControl
        aria-label={label}
        value={value}
        options={options}
        onChange={onChange}
      />
    </div>
  );
}

export function ThemeSwatchCard({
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
        "group relative flex flex-col gap-2.5 rounded-xl border p-3 text-left transition-colors",
        selected
          ? "border-primary bg-accent/60 ring-1 ring-primary/25"
          : "border-border/80 bg-card/35 hover:border-foreground/25 hover:bg-accent/35",
      )}
    >
      <div
        className="flex h-16 w-full overflow-hidden rounded-lg border border-black/10 dark:border-white/10"
        style={{ backgroundColor: preset.swatches.paper }}
      >
        <div
          className="w-8 shrink-0 border-r border-black/8 dark:border-white/8"
          style={{ backgroundColor: preset.swatches.sidebar }}
        />
        <div className="flex flex-1 flex-col justify-center gap-1.5 px-3">
          <div
            className="h-1.5 w-11 rounded-full"
            style={{ backgroundColor: preset.swatches.accent }}
          />
          <div
            className="h-1.5 w-16 rounded-full opacity-75"
            style={{ backgroundColor: preset.swatches.ink }}
          />
          <div
            className="h-1.5 w-12 rounded-full opacity-35"
            style={{ backgroundColor: preset.swatches.ink }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground">
            {name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {subtitle}
          </span>
        </div>
        {selected && (
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
            <Check className="size-3.5" />
          </span>
        )}
      </div>
    </button>
  );
}
