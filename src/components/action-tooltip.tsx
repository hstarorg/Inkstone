import type { ReactElement } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { cn } from "@/lib/utils";

export function ActionTooltipProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Tooltip.Provider delay={240} closeDelay={0} timeout={450}>
      {children}
    </Tooltip.Provider>
  );
}

export function ActionTooltip({
  label,
  shortcut,
  subtitle,
  side = "bottom",
  align = "center",
  sideOffset = 6,
  disabled = false,
  children,
}: {
  label: string;
  shortcut?: string;
  subtitle?: string;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  disabled?: boolean;
  children: ReactElement;
}) {
  return (
    <Tooltip.Root disabled={disabled} disableHoverablePopup>
      <Tooltip.Trigger closeOnClick render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          className="print-hide pointer-events-none z-[85]"
        >
          <Tooltip.Popup
            data-slot="action-tooltip"
            className={cn(
              "max-w-64 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg",
            )}
          >
            <div className="flex items-center gap-2">
              <span className="font-medium whitespace-nowrap">{label}</span>
              {shortcut && (
                <kbd className="rounded border bg-muted px-1 py-0.5 font-sans text-[10px] leading-none font-medium text-muted-foreground">
                  {shortcut}
                </kbd>
              )}
            </div>
            {subtitle && (
              <div className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                {subtitle}
              </div>
            )}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
