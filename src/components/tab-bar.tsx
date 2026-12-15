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

export interface TabPresentationItem extends TabBarItem {
  active: boolean;
  folderLabel: string;
  showDivider: boolean;
}

function parentFolderLabel(path: string): string {
  const idx = path.lastIndexOf("/");
  if (idx === -1) return "";
  const dir = path.slice(0, idx);
  return dir.split("/").pop() ?? dir;
}

export function buildTabPresentation(
  tabs: TabBarItem[],
  activePath: string | null,
): TabPresentationItem[] {
  const counts = new Map<string, number>();
  for (const tab of tabs) {
    counts.set(tab.displayName, (counts.get(tab.displayName) ?? 0) + 1);
  }

  return tabs.map((tab, index) => {
    const active = tab.path === activePath;
    const duplicate = (counts.get(tab.displayName) ?? 0) > 1;
    const nextTab = tabs[index + 1];
    const nextActive = nextTab ? nextTab.path === activePath : false;

    return {
      ...tab,
      active,
      folderLabel: duplicate ? parentFolderLabel(tab.path) : "",
      showDivider: !active && Boolean(nextTab) && !nextActive,
    };
  });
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

  const presentationTabs = useMemo(
    () => buildTabPresentation(tabs, activePath),
    [tabs, activePath],
  );

  const activeIndex = useMemo(
    () => presentationTabs.findIndex((tab) => tab.active),
    [presentationTabs],
  );

  useEffect(() => {
    if (activeIndex >= 0) {
      tabRefs.current[activeIndex]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [activeIndex, activePath]);

  if (presentationTabs.length === 0) return null;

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
      className="relative z-20 -ml-1 flex h-full min-w-0 flex-1 scroll-px-2.5 items-center gap-1 overflow-x-auto px-2.5 select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {presentationTabs.map((tab, index) => (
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
            tabIndex={tab.active ? 0 : -1}
            aria-selected={tab.active}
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
                const next = (index + 1) % presentationTabs.length;
                tabRefs.current[next]?.focus();
                onSelect(presentationTabs[next].path);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                const prev =
                  (index - 1 + presentationTabs.length) %
                  presentationTabs.length;
                tabRefs.current[prev]?.focus();
                onSelect(presentationTabs[prev].path);
              }
            }}
            className={cn(
              "group relative flex max-w-52 min-w-24 shrink-0 cursor-pointer items-center gap-1.5 pr-1.5 pl-2.5 text-xs transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
              tab.active
                ? "z-20 h-[39px] self-end rounded-t-[10px] border-x border-t border-[var(--tabbar-border)] bg-background pb-1.5 font-medium text-foreground"
                : "h-7 self-center rounded-lg text-muted-foreground hover:bg-[var(--tab-hover)] hover:text-foreground active:bg-background/80",
              tab.showDivider &&
                "after:pointer-events-none after:absolute after:top-1/2 after:-right-[3px] after:h-3.5 after:w-px after:-translate-y-1/2 after:bg-[var(--tabbar-border)] after:transition-opacity hover:after:opacity-0 [&:has(+[role=tab]:hover)]:after:opacity-0",
            )}
          >
            {tab.active && (
              <>
                <svg
                  aria-hidden="true"
                  data-slot="tab-curve-left"
                  viewBox="0 0 10 10"
                  className="pointer-events-none absolute bottom-0 -left-2.5 size-2.5"
                >
                  <path
                    d="M0 10 A 9.5 9.5 0 0 0 9.5 0 L 10 0 L 10 10 Z"
                    className="fill-background"
                  />
                  <path
                    d="M0 9.5 A 9.5 9.5 0 0 0 9.5 0"
                    fill="none"
                    className="stroke-[var(--tabbar-border)]"
                    strokeWidth="1"
                  />
                </svg>
                <svg
                  aria-hidden="true"
                  data-slot="tab-curve-right"
                  viewBox="0 0 10 10"
                  className="pointer-events-none absolute -right-2.5 bottom-0 size-2.5"
                >
                  <path
                    d="M10 10 A 9.5 9.5 0 0 1 0.5 0 L 0 0 L 0 10 Z"
                    className="fill-background"
                  />
                  <path
                    d="M10 9.5 A 9.5 9.5 0 0 1 0.5 0"
                    fill="none"
                    className="stroke-[var(--tabbar-border)]"
                    strokeWidth="1"
                  />
                </svg>
              </>
            )}

            <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span className="truncate">{tab.displayName}</span>
              {tab.folderLabel && (
                <span className="truncate text-[10px] font-normal text-muted-foreground/75">
                  {tab.folderLabel}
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
                "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.09] hover:text-foreground active:bg-foreground/[0.14]",
                tab.dirty && !tab.conflict
                  ? "opacity-100"
                  : tab.active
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
      ))}
    </div>
  );
}
