import type { ComponentProps, ReactNode } from "react";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: ReactNode;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  "aria-label": ariaLabel,
  className,
  itemClassName,
}: {
  value: T;
  options: readonly SegmentedControlOption<T>[];
  onChange: (next: T) => void;
  "aria-label"?: string;
  className?: string;
  itemClassName?: string;
}) {
  return (
    <ToggleGroup
      aria-label={ariaLabel}
      // Avoid spacing={0}, which activates `group-data-[spacing=0]/toggle-group:rounded-none` in generated `ui/toggle-group.tsx`.
      spacing={0.5}
      value={[value]}
      onValueChange={(vals) => {
        const next = vals[0] as T | undefined;
        if (next && next !== value) {
          onChange(next);
        }
      }}
      className={cn("gap-0.5 rounded-lg border bg-muted/50 p-0.5", className)}
    >
      {options.map((opt) => (
        <ToggleGroupItem
          key={opt.value}
          value={opt.value}
          aria-label={opt.ariaLabel}
          title={opt.title}
          disabled={opt.disabled}
          className={cn(
            "h-7 min-w-0 rounded-md px-3 py-1 text-xs font-normal text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-xs data-[state=on]:bg-background data-pressed:bg-background data-pressed:font-medium data-pressed:text-foreground data-pressed:shadow-xs",
            itemClassName,
          )}
        >
          {opt.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function AppTabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      // Forward `orientation` to Base UI Root (omitted by generated `ui/tabs.tsx`) so vertical tablists handle ArrowUp/ArrowDown natively.
      orientation={orientation}
      data-orientation={orientation}
      className={cn(
        "group/tabs flex min-w-0 gap-2 data-horizontal:flex-col",
        className,
      )}
      {...props}
    />
  );
}

export function AppTabsContent({
  className,
  ...props
}: ComponentProps<typeof TabsContent>) {
  return <TabsContent className={cn("min-w-0", className)} {...props} />;
}

export function PillTabsList({
  size = "default",
  activateOnFocus = true,
  className,
  ...props
}: ComponentProps<typeof TabsList> & {
  size?: "sm" | "default";
}) {
  return (
    <TabsList
      activateOnFocus={activateOnFocus}
      className={cn(
        "rounded-lg border p-0.5",
        size === "sm"
          ? "h-7 border-[var(--tabbar-border)] bg-background/40 text-xs group-data-horizontal/tabs:h-7 dark:bg-white/[0.04]"
          : "h-auto bg-muted/50 group-data-horizontal/tabs:h-auto",
        className,
      )}
      {...props}
    />
  );
}

export function PillTabsTrigger({
  size = "default",
  className,
  ...props
}: ComponentProps<typeof TabsTrigger> & {
  size?: "sm" | "default";
}) {
  return (
    <TabsTrigger
      className={cn(
        "rounded-md border-0 text-xs font-normal text-muted-foreground hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-xs data-active:bg-background data-active:font-medium data-active:text-foreground dark:data-active:border-transparent dark:data-active:bg-background",
        size === "sm"
          ? "h-full gap-1 px-2 py-0.5 hover:bg-background/60 dark:hover:bg-white/[0.06]"
          : "h-auto px-2.5 py-1",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarTabsList({
  activateOnFocus = true,
  className,
  ...props
}: ComponentProps<typeof TabsList>) {
  return (
    <TabsList
      activateOnFocus={activateOnFocus}
      className={cn(
        "flex w-full flex-col items-stretch gap-0.5 bg-transparent p-0",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarTabsTrigger({
  className,
  ...props
}: ComponentProps<typeof TabsTrigger>) {
  return (
    <TabsTrigger
      className={cn(
        "h-auto w-full flex-none justify-start gap-2.5 rounded-lg border-0 px-2.5 py-2.5 text-left text-[13px] font-normal text-sidebar-foreground/75 hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground active:bg-sidebar-accent/80 group-data-[variant=default]/tabs-list:data-active:shadow-2xs data-active:bg-sidebar-accent data-active:font-medium data-active:text-sidebar-accent-foreground dark:text-sidebar-foreground/75 dark:hover:text-sidebar-accent-foreground dark:data-active:border-transparent dark:data-active:bg-sidebar-accent dark:data-active:text-sidebar-accent-foreground",
        className,
      )}
      {...props}
    />
  );
}
