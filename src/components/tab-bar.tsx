import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, X } from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import { cn } from "@/lib/utils";

export interface TabBarItem {
  path: string;
  displayName: string;
  dirty: boolean;
  conflict: boolean;
}

function parentFolderLabel(path: string): string {
  const idx = path.lastIndexOf("/");
  if (idx === -1) return "";
  const dir = path.slice(0, idx);
  return dir.split("/").pop() ?? dir;
}

export function TabBar({
  tabs,
  activePath,
  onSelect,
  onClose,
}: {
  tabs: TabBarItem[];
  activePath: string | null;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
}) {
  const { t } = useTranslation();
  const trackRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLDivElement | null)[]>([]);

  const activeIndex = useMemo(
    () => tabs.findIndex((tab) => tab.path === activePath),
    [tabs, activePath],
  );

  useEffect(() => {
    if (activeIndex >= 0) {
      tabRefs.current[activeIndex]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [activeIndex, activePath]);

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tab of tabs) {
      counts.set(tab.displayName, (counts.get(tab.displayName) ?? 0) + 1);
    }
    return counts;
  }, [tabs]);

  if (tabs.length === 0) return null;

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={t("tabs.openNotes")}
      onWheel={(event) => {
        const el = trackRef.current;
        if (!el || el.scrollWidth <= el.clientWidth) return;
        if (
          !event.shiftKey &&
          Math.abs(event.deltaY) > Math.abs(event.deltaX)
        ) {
          el.scrollLeft += event.deltaY;
        }
      }}
      className="flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/80 bg-sidebar/65 px-2.5 select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tab, index) => {
        const active = tab.path === activePath;
        const showFolder = (duplicateNames.get(tab.displayName) ?? 0) > 1;
        const folder = showFolder ? parentFolderLabel(tab.path) : "";

        return (
          <ActionTooltip
            key={tab.path}
            label={tab.displayName}
            subtitle={tab.path}
            side="bottom"
          >
            <div
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              role="tab"
              tabIndex={active ? 0 : -1}
              aria-selected={active}
              onClick={() => onSelect(tab.path)}
              onMouseDown={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                }
              }}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                  onClose(tab.path);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(tab.path);
                } else if (event.key === "ArrowRight") {
                  event.preventDefault();
                  const next = (index + 1) % tabs.length;
                  tabRefs.current[next]?.focus();
                  onSelect(tabs[next].path);
                } else if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  const prev = (index - 1 + tabs.length) % tabs.length;
                  tabRefs.current[prev]?.focus();
                  onSelect(tabs[prev].path);
                }
              }}
              className={cn(
                "group relative flex h-7 max-w-52 min-w-24 shrink-0 cursor-pointer items-center gap-1.5 rounded-full pr-1.5 pl-3 text-xs transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                active
                  ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border/85 dark:ring-white/10"
                  : "text-muted-foreground hover:bg-background/60 hover:text-foreground active:bg-background/80",
              )}
            >
              <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
                <span className="truncate">{tab.displayName}</span>
                {folder && (
                  <span className="truncate text-[10px] font-normal text-muted-foreground/75">
                    {folder}
                  </span>
                )}
              </div>

              {tab.conflict && (
                <AlertTriangle
                  className="size-3 shrink-0 text-amber-500"
                  aria-label={t("tabs.externalConflict")}
                />
              )}

              <button
                type="button"
                aria-label={t("tabs.closeTab", { name: tab.displayName })}
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.path);
                }}
                className={cn(
                  "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:bg-muted/80",
                  tab.dirty && !tab.conflict
                    ? "opacity-100"
                    : active
                      ? "opacity-70 hover:opacity-100"
                      : "opacity-0 group-hover:opacity-75 hover:!opacity-100",
                )}
              >
                {tab.dirty && !tab.conflict ? (
                  <>
                    <span
                      className="size-1.5 rounded-full bg-amber-500 group-hover:hidden"
                      aria-label={t("tabs.unsavedChanges")}
                    />
                    <X className="hidden size-3 group-hover:block" />
                  </>
                ) : (
                  <X className="size-3" />
                )}
              </button>
            </div>
          </ActionTooltip>
        );
      })}
    </div>
  );
}
