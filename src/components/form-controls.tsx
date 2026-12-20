import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type ControlSurface = "default" | "solid" | "subtle" | "ghost";
type ControlTextSize = "xs" | "sm";

const INPUT_SURFACE_CLASS: Record<ControlSurface, string> = {
  default: "bg-background/80 dark:bg-background/80",
  solid: "bg-background dark:bg-background",
  subtle:
    "border-0 bg-muted/45 shadow-none focus-visible:bg-muted/70 focus-visible:ring-0 dark:bg-muted/45 dark:focus-visible:bg-muted/70",
  ghost: "bg-transparent dark:bg-transparent",
};

const TEXT_SIZE_CLASS: Record<ControlTextSize, string> = {
  // Neutralize `md:text-sm` baked into generated `ui/input.tsx` and `ui/textarea.tsx`.
  xs: "text-xs md:text-xs",
  sm: "text-sm md:text-sm",
};

export function CompactInput({
  surface = "default",
  textSize = "xs",
  className,
  ...props
}: ComponentProps<typeof Input> & {
  surface?: ControlSurface;
  textSize?: ControlTextSize;
}) {
  return (
    <Input
      className={cn(
        INPUT_SURFACE_CLASS[surface],
        TEXT_SIZE_CLASS[textSize],
        className,
      )}
      {...props}
    />
  );
}

export function CompactInputGroup({
  surface = "default",
  className,
  ...props
}: ComponentProps<typeof InputGroup> & {
  surface?: "default" | "ghost";
}) {
  return (
    <InputGroup
      className={cn(
        surface === "ghost"
          ? "bg-transparent dark:bg-transparent"
          : "bg-background/75 dark:bg-background/75",
        className,
      )}
      {...props}
    />
  );
}

export function CompactInputGroupInput({
  textSize = "xs",
  className,
  ...props
}: ComponentProps<typeof InputGroupInput> & {
  textSize?: ControlTextSize;
}) {
  return (
    <InputGroupInput
      className={cn(TEXT_SIZE_CLASS[textSize], className)}
      {...props}
    />
  );
}

export { InputGroupAddon as CompactInputGroupAddon };

export function CompactTextarea({
  surface = "default",
  textSize = "xs",
  className,
  ...props
}: ComponentProps<typeof Textarea> & {
  surface?: "default" | "ghost";
  textSize?: ControlTextSize;
}) {
  return (
    <Textarea
      className={cn(
        // Neutralize `field-sizing-content` in generated `ui/textarea.tsx` so explicit `rows` heights stay stable.
        "field-sizing-fixed",
        surface === "ghost"
          ? "bg-transparent dark:bg-transparent"
          : "bg-background/70 dark:bg-background/70",
        TEXT_SIZE_CLASS[textSize],
        className,
      )}
      {...props}
    />
  );
}

export function InkSwitch({
  className,
  ...props
}: ComponentProps<typeof Switch>) {
  return (
    <Switch
      className={cn(
        "data-unchecked:bg-muted-foreground/25 dark:data-unchecked:bg-white/20 **:data-[slot=switch-thumb]:shadow-xs",
        className,
      )}
      {...props}
    />
  );
}

export function InkSlider({
  className,
  ...props
}: ComponentProps<typeof Slider>) {
  return (
    // Isolate horizontal width on a shrink-0 wrapper so `data-horizontal:w-full` in `ui/slider.tsx` never collapses to 0px inside flex rows.
    <div className={cn("flex w-36 shrink-0 items-center", className)}>
      <Slider
        className="**:data-[slot=slider-thumb]:size-3.5 **:data-[slot=slider-thumb]:shadow-xs **:data-[slot=slider-track]:bg-foreground/15 **:data-[slot=slider-track]:data-horizontal:h-1.5"
        {...props}
      />
    </div>
  );
}

export function ToolbarSeparator({
  size = "md",
  className,
  ...props
}: Omit<ComponentProps<typeof Separator>, "orientation"> & {
  size?: "sm" | "md";
}) {
  return (
    <Separator
      orientation="vertical"
      className={cn(
        "data-vertical:self-center",
        size === "sm"
          ? "h-3.5 data-vertical:h-3.5"
          : "mx-0.5 h-5 data-vertical:h-5",
        className,
      )}
      {...props}
    />
  );
}
