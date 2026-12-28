import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowRightToLine,
  Copy,
  FolderSearch,
  Pencil,
  Plus,
  X,
  XCircle,
} from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { formatModShortcut, revealInFileManagerKey } from "@/lib/platform";
import { startPointerDrag, type PointerDragHandle } from "@/lib/pointer-drag";
import {
  buildTabPresentation,
  collectOtherTabPaths,
  collectTabsToRightPaths,
  type TabBarItem,
} from "@/lib/tabs";
import { TREE_DRAG_THRESHOLD_PX } from "@/lib/tree-utils";
import { cn } from "@/lib/utils";

export type { TabBarItem } from "@/lib/tabs";

interface TabContextMenuTarget {
  path: string;
  displayName: string;
  isDraft: boolean;
}

export function TabBar({
  tabs,
  activePath,
  isMac = false,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseToRight,
  onReorder,
  onRename,
  onReveal,
  onCopyFullPath,
  onNewTab,
}: {
  tabs: TabBarItem[];
  activePath: string | null;
  isMac?: boolean;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  onCloseOthers?: (path: string) => void;
  onCloseToRight?: (path: string) => void;
  onReorder?: (
    draggedPath: string,
    targetPath: string,
    placement: "before" | "after",
  ) => void;
  onRename?: (oldPath: string, newName: string) => void;
  onReveal?: (path: string) => void;
  onCopyFullPath?: (path: string) => void;
  onNewTab: () => void;
}) {
  const { t } = useTranslation();
  const trackRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLDivElement | null)[]>([]);
  const dragHandleRef = useRef<PointerDragHandle | null>(null);
  const onReorderRef = useRef(onReorder);

  const [menuTarget, setMenuTarget] = useState<TabContextMenuTarget | null>(
    null,
  );
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    path: string;
    placement: "before" | "after";
  } | null>(null);

  const presentationTabs = useMemo(
    () => buildTabPresentation(tabs, activePath),
    [tabs, activePath],
  );
  const presentationTabsRef = useRef(presentationTabs);

  useEffect(() => {
    onReorderRef.current = onReorder;
  }, [onReorder]);

  useEffect(() => {
    presentationTabsRef.current = presentationTabs;
  }, [presentationTabs]);

  useEffect(
    () => () => {
      dragHandleRef.current?.cancel();
    },
    [],
  );

  const tabOrderPaths = useMemo(
    () => presentationTabs.map((item) => item.path),
    [presentationTabs],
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

  const commitRename = (path: string) => {
    const trimmed = renameValue.trim();
    setRenamingPath(null);
    if (!trimmed) return;
    onRename?.(path, trimmed);
  };

  const resolveTabDropTarget = (
    draggedPath: string,
    clientX: number,
  ): { path: string; placement: "before" | "after" } | null => {
    const items = presentationTabsRef.current;
    const draggedIdx = items.findIndex((item) => item.path === draggedPath);
    if (draggedIdx === -1) return null;

    const toEffectiveDrop = (
      targetIdx: number,
      placement: "before" | "after",
    ): { path: string; placement: "before" | "after" } | null => {
      if (
        targetIdx === draggedIdx ||
        (placement === "before" && targetIdx === draggedIdx + 1) ||
        (placement === "after" && targetIdx === draggedIdx - 1)
      ) {
        return null;
      }
      return { path: items[targetIdx].path, placement };
    };

    let closest: {
      index: number;
      placement: "before" | "after";
      dist: number;
    } | null = null;
    for (let i = 0; i < items.length; i += 1) {
      const el = tabRefs.current[i];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right) {
        return toEffectiveDrop(
          i,
          clientX < rect.left + rect.width / 2 ? "before" : "after",
        );
      }
      const dist =
        clientX < rect.left ? rect.left - clientX : clientX - rect.right;
      if (!closest || dist < closest.dist) {
        closest = {
          index: i,
          placement: clientX < rect.left ? "before" : "after",
          dist,
        };
      }
    }
    if (!closest) return null;
    return toEffectiveDrop(closest.index, closest.placement);
  };

  const cancelTabDrag = () => {
    dragHandleRef.current?.cancel();
    dragHandleRef.current = null;
    setDraggingPath(null);
    setDropIndicator(null);
  };

  const beginTabDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    tabPath: string,
  ) => {
    if (!onReorderRef.current) return;
    cancelTabDrag();
    const handle = startPointerDrag({
      event,
      thresholdPx: TREE_DRAG_THRESHOLD_PX,
      onStart: () => {
        setDraggingPath(tabPath);
      },
      onMove: (moveEvent) => {
        const next = resolveTabDropTarget(tabPath, moveEvent.clientX);
        setDropIndicator((prev) =>
          prev?.path === next?.path && prev?.placement === next?.placement
            ? prev
            : next,
        );
      },
      onEnd: (upEvent) => {
        const target = resolveTabDropTarget(tabPath, upEvent.clientX);
        setDraggingPath(null);
        setDropIndicator(null);
        if (target) {
          onReorderRef.current?.(tabPath, target.path, target.placement);
        }
      },
      onCancel: () => {
        setDraggingPath(null);
        setDropIndicator(null);
      },
      onSettled: () => {
        dragHandleRef.current = null;
      },
    });
    dragHandleRef.current = handle;
  };

  if (presentationTabs.length === 0) return null;

  const hasOtherTabs = menuTarget
    ? collectOtherTabPaths(tabOrderPaths, menuTarget.path).length > 0
    : false;
  const hasRightTabs = menuTarget
    ? collectTabsToRightPaths(tabOrderPaths, menuTarget.path).length > 0
    : false;

  return (
    <div
      data-tauri-drag-region="false"
      className="relative z-20 -ml-1 flex h-full max-w-full min-w-0 items-center"
    >
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <div
              ref={trackRef}
              role="tablist"
              aria-label={t("tabs.openNotes")}
              onContextMenuCapture={(event) => {
                const targetEl = event.target as HTMLElement;
                if (targetEl.closest("input")) {
                  event.stopPropagation();
                  return;
                }
                if (!targetEl.closest('[role="tab"]')) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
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
              className="flex h-full min-w-0 scroll-px-2.5 items-center gap-1 overflow-x-auto px-2.5 select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            />
          }
        >
          {presentationTabs.map((tab, index) => {
            const isRenaming = renamingPath === tab.path;
            const isDraggingSource = draggingPath === tab.path;
            const isDropBefore =
              dropIndicator?.path === tab.path &&
              dropIndicator.placement === "before";
            const isDropAfter =
              dropIndicator?.path === tab.path &&
              dropIndicator.placement === "after";

            return (
              <ActionTooltip
                key={tab.path}
                label={tab.displayName}
                variant="compact"
                side="bottom"
                sideOffset={6}
              >
                <div
                  ref={(el) => {
                    tabRefs.current[index] = el;
                  }}
                  role="tab"
                  data-tauri-drag-region="false"
                  tabIndex={tab.active ? 0 : -1}
                  aria-selected={tab.active}
                  onPointerDown={(event) => {
                    if (
                      isRenaming ||
                      !onReorder ||
                      (event.target as HTMLElement).closest("button, input")
                    ) {
                      return;
                    }
                    beginTabDrag(event, tab.path);
                  }}
                  onContextMenuCapture={() => {
                    cancelTabDrag();
                    setMenuTarget({
                      path: tab.path,
                      displayName: tab.displayName,
                      isDraft: Boolean(tab.isDraft),
                    });
                  }}
                  onClick={(event) => {
                    if (
                      !isRenaming &&
                      !(event.target as HTMLElement).closest("button, input")
                    ) {
                      onSelect(tab.path);
                    }
                  }}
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
                    if (isRenaming || event.target !== event.currentTarget) {
                      return;
                    }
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
                    "group relative flex w-40 min-w-22 shrink cursor-pointer items-center gap-1 pr-1 pl-2.5 text-xs transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
                    tab.active
                      ? "z-20 h-[35px] self-end rounded-t-[10px] border-x border-t border-[var(--tabbar-border)] bg-background pb-1.5 font-medium text-foreground"
                      : "h-7 self-center rounded-lg text-muted-foreground hover:bg-[var(--tab-hover)] hover:text-foreground active:bg-background/80",
                    isDraggingSource && "opacity-55",
                    tab.showDivider &&
                      "after:pointer-events-none after:absolute after:top-1/2 after:-right-[3px] after:h-3.5 after:w-px after:-translate-y-1/2 after:bg-[var(--tabbar-border)] after:transition-opacity hover:after:opacity-0 [&:has(+[role=tab]:hover)]:after:opacity-0",
                  )}
                >
                  {isDropBefore && (
                    <span
                      aria-hidden="true"
                      data-testid="tab-drop-indicator"
                      className="pointer-events-none absolute top-1 bottom-1 -left-0.5 z-30 w-0.5 rounded-full bg-primary"
                    />
                  )}
                  {isDropAfter && (
                    <span
                      aria-hidden="true"
                      data-testid="tab-drop-indicator"
                      className="pointer-events-none absolute top-1 -right-0.5 bottom-1 z-30 w-0.5 rounded-full bg-primary"
                    />
                  )}

                  {tab.active && (
                    <>
                      <svg
                        aria-hidden="true"
                        data-testid="tab-curve-left"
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
                        data-testid="tab-curve-right"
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

                  {isRenaming ? (
                    <input
                      autoFocus
                      aria-label={t("common.rename")}
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onFocus={(event) => event.currentTarget.select()}
                      onClick={(event) => event.stopPropagation()}
                      onPointerDown={(event) => event.stopPropagation()}
                      onBlur={() => commitRename(tab.path)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitRename(tab.path);
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          setRenamingPath(null);
                        }
                      }}
                      className="h-5 min-w-0 flex-1 rounded border border-ring/60 bg-background px-1 text-xs font-normal text-foreground focus:outline-none"
                    />
                  ) : (
                    <div className="pointer-events-none flex min-w-0 flex-1 items-baseline gap-1.5">
                      <span className="truncate">{tab.displayName}</span>
                      {tab.folderLabel && (
                        <span className="truncate text-[10px] font-normal text-muted-foreground/75">
                          {tab.folderLabel}
                        </span>
                      )}
                    </div>
                  )}

                  {tab.conflict && (
                    <AlertTriangle
                      className="pointer-events-none size-3 shrink-0 text-amber-500"
                      aria-label={t("tabs.externalConflict")}
                    />
                  )}

                  {!isRenaming && (
                    <button
                      type="button"
                      aria-label={t("tabs.closeTab", { name: tab.displayName })}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                      }}
                      onClick={(event) => {
                        event.stopPropagation();
                        onClose(tab.path);
                      }}
                      className={cn(
                        "relative inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 active:bg-foreground/[0.14]",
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
                            className="pointer-events-none size-1.5 rounded-full bg-amber-500 transition-opacity group-hover:opacity-0"
                            aria-label={t("tabs.unsavedChanges")}
                          />
                          <X className="pointer-events-none absolute size-3 opacity-0 transition-opacity group-hover:opacity-100" />
                        </>
                      ) : (
                        <X className="pointer-events-none size-3" />
                      )}
                    </button>
                  )}
                </div>
              </ActionTooltip>
            );
          })}
        </ContextMenuTrigger>

        <ContextMenuContent
          finalFocus={false}
          data-tauri-drag-region="false"
          className="print-hide w-52 rounded-xl p-1.5 text-xs shadow-xl"
        >
          {menuTarget && (
            <>
              <ContextMenuItem
                className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                onClick={() => onClose(menuTarget.path)}
              >
                <X className="size-3.5 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">
                  {t("tabs.close")}
                </span>
              </ContextMenuItem>
              {onCloseOthers && (
                <ContextMenuItem
                  disabled={!hasOtherTabs}
                  className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                  onClick={() => onCloseOthers(menuTarget.path)}
                >
                  <XCircle className="size-3.5 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("tabs.closeOthers")}
                  </span>
                </ContextMenuItem>
              )}
              {onCloseToRight && (
                <ContextMenuItem
                  disabled={!hasRightTabs}
                  className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                  onClick={() => onCloseToRight(menuTarget.path)}
                >
                  <ArrowRightToLine className="size-3.5 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("tabs.closeToRight")}
                  </span>
                </ContextMenuItem>
              )}

              {!menuTarget.isDraft && (
                <>
                  <ContextMenuSeparator />
                  {onRename && (
                    <ContextMenuItem
                      className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                      onClick={() => {
                        const targetPath = menuTarget.path;
                        const initialName = menuTarget.displayName;
                        window.setTimeout(() => {
                          setRenamingPath(targetPath);
                          setRenameValue(initialName);
                        }, 0);
                      }}
                    >
                      <Pencil className="size-3.5 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">
                        {t("common.rename")}
                      </span>
                    </ContextMenuItem>
                  )}
                  <ContextMenuItem
                    className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                    onClick={() => {
                      void navigator.clipboard.writeText(menuTarget.path);
                    }}
                  >
                    <Copy className="size-3.5 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("fileTree.copyRelativePath")}
                    </span>
                  </ContextMenuItem>
                  {onCopyFullPath && (
                    <ContextMenuItem
                      className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                      onClick={() => {
                        onCopyFullPath(menuTarget.path);
                      }}
                    >
                      <Copy className="size-3.5 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">
                        {t("fileTree.copyFullPath")}
                      </span>
                    </ContextMenuItem>
                  )}
                  {onReveal && (
                    <ContextMenuItem
                      className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                      onClick={() => onReveal(menuTarget.path)}
                    >
                      <FolderSearch className="size-3.5 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">
                        {t(revealInFileManagerKey())}
                      </span>
                    </ContextMenuItem>
                  )}
                </>
              )}
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>

      <ActionTooltip
        label={t("tabs.newTabTooltip")}
        shortcut={formatModShortcut("T", isMac)}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("tabs.newTabTooltip")}
          onClick={onNewTab}
          className="shrink-0 text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]"
        >
          <Plus className="size-4" />
        </Button>
      </ActionTooltip>
    </div>
  );
}
