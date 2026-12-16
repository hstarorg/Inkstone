import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { cn } from "@/lib/utils";

const OPEN_DELAY_MS = 60;
const WARM_HANDOFF_WINDOW_MS = 400;

interface TooltipGroupController {
  isWarm: () => boolean;
  notifyOpened: (closeFn: () => void) => void;
  notifyClosed: (keepWarm: boolean, closeFn: () => void) => void;
}

const TooltipGroupContext = createContext<TooltipGroupController | null>(null);

export function ActionTooltipProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const activeCloseRef = useRef<(() => void) | null>(null);
  const lastClosedAtRef = useRef<number>(-Infinity);

  const controller = useMemo<TooltipGroupController>(
    () => ({
      isWarm: () =>
        activeCloseRef.current !== null ||
        performance.now() - lastClosedAtRef.current <= WARM_HANDOFF_WINDOW_MS,
      notifyOpened: (closeFn) => {
        if (activeCloseRef.current && activeCloseRef.current !== closeFn) {
          activeCloseRef.current();
        }
        activeCloseRef.current = closeFn;
      },
      notifyClosed: (keepWarm, closeFn) => {
        if (activeCloseRef.current === closeFn) {
          activeCloseRef.current = null;
        }
        lastClosedAtRef.current = keepWarm ? performance.now() : -Infinity;
      },
    }),
    [],
  );

  return (
    <TooltipGroupContext.Provider value={controller}>
      <Tooltip.Provider delay={0} closeDelay={0}>
        {children}
      </Tooltip.Provider>
    </TooltipGroupContext.Provider>
  );
}

export function ActionTooltip({
  label,
  shortcut,
  subtitle,
  variant = "default",
  side = "bottom",
  align = "center",
  sideOffset = 6,
  disabled = false,
  children,
}: {
  label: string;
  shortcut?: string;
  subtitle?: string;
  variant?: "default" | "compact";
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  disabled?: boolean;
  children: ReactElement;
}) {
  const group = useContext(TooltipGroupContext);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const disabledRef = useRef(disabled);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerTypeRef = useRef<string>("mouse");

  useEffect(() => {
    disabledRef.current = disabled;
    if (disabled && timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, [disabled]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const forceClose = useCallback(() => {
    clearTimer();
    openRef.current = false;
    setOpen(false);
  }, [clearTimer]);

  const closeTooltip = useCallback(
    (keepWarm: boolean) => {
      clearTimer();
      const wasOpen = openRef.current;
      openRef.current = false;
      setOpen(false);
      if (wasOpen) {
        group?.notifyClosed(keepWarm, forceClose);
      }
    },
    [clearTimer, forceClose, group],
  );

  const openNow = useCallback(() => {
    clearTimer();
    openRef.current = true;
    setOpen(true);
    group?.notifyOpened(forceClose);
  }, [clearTimer, forceClose, group]);

  const handleMouseEnter = useCallback(() => {
    if (disabled || pointerTypeRef.current === "touch") return;
    clearTimer();
    if (group?.isWarm()) {
      openNow();
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (disabledRef.current) return;
      openNow();
    }, OPEN_DELAY_MS);
  }, [clearTimer, disabled, group, openNow]);

  useEffect(() => {
    return () => {
      clearTimer();
      if (openRef.current) {
        openRef.current = false;
        group?.notifyClosed(false, forceClose);
      }
    };
  }, [clearTimer, forceClose, group]);

  const visible = !disabled && open;

  return (
    <Tooltip.Root
      open={visible}
      disabled={disabled}
      disableHoverablePopup
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          closeTooltip(false);
        }
      }}
    >
      <Tooltip.Trigger
        closeOnClick
        onPointerEnter={(event) => {
          pointerTypeRef.current = event.pointerType || "mouse";
        }}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={() => closeTooltip(true)}
        onPointerDown={() => closeTooltip(false)}
        onClick={() => closeTooltip(false)}
        onBlur={() => closeTooltip(false)}
        render={children}
      />
      <Tooltip.Portal>
        <Tooltip.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          className="print-hide pointer-events-none z-[85]"
        >
          <Tooltip.Popup
            data-slot="action-tooltip"
            data-variant={variant}
            className={cn(
              variant === "compact"
                ? "relative max-w-72 rounded-md bg-[#161514] px-2.5 py-1 text-xs leading-snug font-medium text-[#faf8f4] shadow-md dark:bg-[#09090b] dark:text-[#f4f4f5] dark:ring-1 dark:ring-white/10"
                : "max-w-64 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg",
            )}
          >
            {variant === "compact" ? (
              <>
                <Tooltip.Arrow
                  data-slot="action-tooltip-arrow"
                  className="flex data-[side=bottom]:-top-1 data-[side=left]:-right-1 data-[side=left]:rotate-90 data-[side=right]:-left-1 data-[side=right]:-rotate-90 data-[side=top]:-bottom-1 data-[side=top]:rotate-180"
                >
                  <svg
                    aria-hidden="true"
                    width="10"
                    height="5"
                    viewBox="0 0 10 5"
                    className="fill-[#161514] dark:fill-[#09090b]"
                  >
                    <path d="M0 5L5 0L10 5H0Z" />
                  </svg>
                </Tooltip.Arrow>
                <div className="truncate">{label}</div>
              </>
            ) : (
              <>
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
              </>
            )}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
