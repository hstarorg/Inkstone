import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, X } from "lucide-react";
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
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePath]);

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
      role="tablist"
      aria-label={t("tabs.openNotes")}
      className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b bg-sidebar/55 select-none"
    >
      {tabs.map((tab) => {
        const active = tab.path === activePath;
        const showFolder = (duplicateNames.get(tab.displayName) ?? 0) > 1;
        const folder = showFolder ? parentFolderLabel(tab.path) : "";

        return (
          <div
            key={tab.path}
            ref={active ? activeRef : undefined}
            role="tab"
            aria-selected={active}
            title={tab.path}
            onMouseDown={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                onClose(tab.path);
              }
            }}
            className={cn(
              "group relative flex max-w-52 min-w-28 shrink-0 items-center gap-1.5 border-r px-3 text-xs transition-colors",
              active
                ? "bg-background font-medium text-foreground"
                : "text-muted-foreground hover:bg-background/50 hover:text-foreground",
            )}
          >
            {active && (
              <span
                className="pointer-events-none absolute inset-x-0 bottom-[-1px] h-[1px] bg-background"
                aria-hidden="true"
              />
            )}
            <button
              type="button"
              onClick={() => onSelect(tab.path)}
              className="flex min-w-0 flex-1 items-baseline gap-1.5 text-left focus:outline-none"
            >
              <span className="truncate">{tab.displayName}</span>
              {folder && (
                <span className="truncate text-[10px] font-normal text-muted-foreground/75">
                  {folder}
                </span>
              )}
            </button>

            {tab.conflict ? (
              <AlertTriangle
                className="size-3 shrink-0 text-amber-500"
                aria-label={t("tabs.externalConflict")}
              />
            ) : tab.dirty ? (
              <span
                className="size-1.5 shrink-0 rounded-full bg-amber-500 group-hover:hidden"
                aria-label={t("tabs.unsavedChanges")}
              />
            ) : null}

            <button
              type="button"
              aria-label={t("tabs.closeTab", { name: tab.displayName })}
              onClick={(event) => {
                event.stopPropagation();
                onClose(tab.path);
              }}
              className={cn(
                "rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground",
                tab.dirty && !tab.conflict
                  ? "hidden group-hover:inline-flex"
                  : active
                    ? "inline-flex opacity-70 hover:opacity-100"
                    : "opacity-0 group-hover:opacity-100",
              )}
            >
              <X className="size-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
