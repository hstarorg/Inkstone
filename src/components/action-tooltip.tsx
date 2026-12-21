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
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
} from "@/components/ui/tooltip";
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
      <TooltipProvider delay={0} closeDelay={0}>
        {children}
      </TooltipProvider>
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
    <Tooltip
      open={visible}
      disabled={disabled}
      disableHoverablePopup
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          closeTooltip(false);
        }
      }}
    >
      <TooltipPrimitive.Trigger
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
      <TooltipContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        data-variant={variant}
        className={cn(
          "print-hide pointer-events-none",
          variant === "compact"
            ? "max-w-72 px-2.5 py-1 font-medium"
            : "max-w-64 flex-col items-start gap-0.5 px-2.5 py-1.5",
        )}
      >
        {variant === "compact" ? (
          <span className="max-w-full truncate">{label}</span>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <span className="font-medium whitespace-nowrap">{label}</span>
              {shortcut && (
                <kbd
                  data-slot="kbd"
                  className="border border-background/20 bg-background/15 px-1 py-0.5 font-sans text-[10px] leading-none font-medium text-background/90"
                >
                  {shortcut}
                </kbd>
              )}
            </div>
            {subtitle && (
              <div className="max-w-full truncate font-mono text-[10px] text-background/75">
                {subtitle}
              </div>
            )}
          </>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
