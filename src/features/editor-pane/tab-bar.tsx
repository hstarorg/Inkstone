import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { createPortal } from "react-dom";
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
import { resolvePlatformKind } from "@/lib/platform";
import {
  buildTabPresentation,
  collectOtherTabPaths,
  collectTabsToRightPaths,
  type TabBarItem,
} from "@/lib/tabs";
import { cn } from "@/lib/utils";

export type { TabBarItem } from "@/lib/tabs";

const TAB_DRAG_MIME = "text/inkstone-tab";

interface TabContextMenuState {
  x: number;
  y: number;
  path: string;
  displayName: string;
  isDraft: boolean;
}

function revealLabelKey():
  | "fileTree.revealInFinder"
  | "fileTree.revealInExplorer"
  | "fileTree.revealInFileManager" {
  const kind = resolvePlatformKind();
  if (kind === "mac") return "fileTree.revealInFinder";
  if (kind === "windows") return "fileTree.revealInExplorer";
  return "fileTree.revealInFileManager";
}

function TabMenuItem({
  icon: Icon,
  label,
  disabled = false,
  onSelect,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}) {
  const handledOnPointerRef = useRef(false);

  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        handledOnPointerRef.current = true;
        onSelect();
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (disabled) return;
        if (handledOnPointerRef.current) {
          handledOnPointerRef.current = false;
          return;
        }
        onSelect();
      }}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors select-none",
        disabled
          ? "cursor-not-allowed opacity-40"
          : "hover:bg-accent active:bg-accent/80",
      )}
    >
      <Icon className="pointer-events-none size-3.5 shrink-0 text-muted-foreground" />
      <span className="pointer-events-none min-w-0 flex-1 truncate">
        {label}
      </span>
    </button>
  );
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
  onNewTab: () => void;
}) {
  const { t } = useTranslation();
  const trackRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLDivElement | null)[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  const draggingTabRef = useRef<string | null>(null);

  const [contextMenu, setContextMenu] = useState<TabContextMenuState | null>(
    null,
  );
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [dropIndicator, setDropIndicator] = useState<{
    path: string;
    placement: "before" | "after";
  } | null>(null);

  const presentationTabs = useMemo(
    () => buildTabPresentation(tabs, activePath),
    [tabs, activePath],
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

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu]);

  const commitRename = (path: string) => {
    const trimmed = renameValue.trim();
    setRenamingPath(null);
    if (!trimmed) return;
    onRename?.(path, trimmed);
  };

  const clearDragState = () => {
    draggingTabRef.current = null;
    setDropIndicator(null);
  };

  if (presentationTabs.length === 0) return null;

  const hasOtherTabs = contextMenu
    ? collectOtherTabPaths(tabOrderPaths, contextMenu.path).length > 0
    : false;
  const hasRightTabs = contextMenu
    ? collectTabsToRightPaths(tabOrderPaths, contextMenu.path).length > 0
    : false;

  return (
    <div
      data-tauri-drag-region="false"
      className="relative z-20 -ml-1 flex h-full min-w-0 flex-1 items-center"
    >
      <div
        ref={trackRef}
        role="tablist"
        data-tauri-drag-region="false"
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
        className="flex h-full min-w-0 scroll-px-2.5 items-center gap-1 overflow-x-auto px-2.5 select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {presentationTabs.map((tab, index) => {
          const isRenaming = renamingPath === tab.path;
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
                draggable={Boolean(onReorder) && !isRenaming}
                tabIndex={tab.active ? 0 : -1}
                aria-selected={tab.active}
                onDragStart={(event) => {
                  if (!onReorder || isRenaming) return;
                  draggingTabRef.current = tab.path;
                  event.dataTransfer.setData(TAB_DRAG_MIME, tab.path);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={clearDragState}
                onDragOver={(event) => {
                  const dragged = draggingTabRef.current;
                  if (
                    !onReorder ||
                    !dragged ||
                    dragged === tab.path ||
                    !event.dataTransfer.types.includes(TAB_DRAG_MIME)
                  ) {
                    return;
                  }
                  event.preventDefault();
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  const placement =
                    event.clientX < rect.left + rect.width / 2
                      ? "before"
                      : "after";
                  if (
                    dropIndicator?.path !== tab.path ||
                    dropIndicator.placement !== placement
                  ) {
                    setDropIndicator({ path: tab.path, placement });
                  }
                }}
                onDragLeave={(event) => {
                  if (
                    event.currentTarget.contains(
                      event.relatedTarget as Node | null,
                    )
                  ) {
                    return;
                  }
                  if (dropIndicator?.path === tab.path) {
                    setDropIndicator(null);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const dragged =
                    draggingTabRef.current ||
                    event.dataTransfer.getData(TAB_DRAG_MIME);
                  const rect = event.currentTarget.getBoundingClientRect();
                  const placement =
                    event.clientX < rect.left + rect.width / 2
                      ? "before"
                      : "after";
                  clearDragState();
                  if (dragged && dragged !== tab.path) {
                    onReorder?.(dragged, tab.path, placement);
                  }
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const menuWidth = 212;
                  const menuHeight = tab.isDraft ? 132 : 244;
                  const x = Math.min(
                    event.clientX,
                    window.innerWidth - menuWidth - 8,
                  );
                  const y = Math.min(
                    event.clientY,
                    window.innerHeight - menuHeight - 8,
                  );
                  setContextMenu({
                    x: Math.max(8, x),
                    y: Math.max(8, y),
                    path: tab.path,
                    displayName: tab.displayName,
                    isDraft: Boolean(tab.isDraft),
                  });
                }}
                onPointerDown={(event) => {
                  if (
                    event.button === 0 &&
                    !isRenaming &&
                    !(event.target as HTMLElement).closest("button, input")
                  ) {
                    onSelect(tab.path);
                  }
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
                  if (isRenaming) return;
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
                  "group relative flex w-40 min-w-22 shrink cursor-pointer items-center gap-1.5 pr-1.5 pl-2.5 text-xs transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
                  tab.active
                    ? "z-20 h-[35px] self-end rounded-t-[10px] border-x border-t border-[var(--tabbar-border)] bg-background pb-1.5 font-medium text-foreground"
                    : "h-7 self-center rounded-lg text-muted-foreground hover:bg-[var(--tab-hover)] hover:text-foreground active:bg-background/80",
                  tab.showDivider &&
                    "after:pointer-events-none after:absolute after:top-1/2 after:-right-[3px] after:h-3.5 after:w-px after:-translate-y-1/2 after:bg-[var(--tabbar-border)] after:transition-opacity hover:after:opacity-0 [&:has(+[role=tab]:hover)]:after:opacity-0",
                )}
              >
                {isDropBefore && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 bottom-1 -left-0.5 z-30 w-0.5 rounded-full bg-primary"
                  />
                )}
                {isDropAfter && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 -right-0.5 bottom-1 z-30 w-0.5 rounded-full bg-primary"
                  />
                )}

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

                {isRenaming ? (
                  <input
                    autoFocus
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
                )}
              </div>
            </ActionTooltip>
          );
        })}
      </div>

      <ActionTooltip
        label={t("tabs.newTabTooltip")}
        shortcut={isMac ? "⌘T" : "Ctrl+T"}
      >
        <button
          type="button"
          aria-label={t("tabs.newTabTooltip")}
          onClick={onNewTab}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]"
        >
          <Plus className="size-4" />
        </button>
      </ActionTooltip>

      {contextMenu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-tauri-drag-region="false"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            className="print-hide fixed z-[80] w-52 rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-xl select-none"
          >
            <TabMenuItem
              icon={X}
              label={t("tabs.close")}
              onSelect={() => {
                const targetPath = contextMenu.path;
                setContextMenu(null);
                onClose(targetPath);
              }}
            />
            {onCloseOthers && (
              <TabMenuItem
                icon={XCircle}
                label={t("tabs.closeOthers")}
                disabled={!hasOtherTabs}
                onSelect={() => {
                  const targetPath = contextMenu.path;
                  setContextMenu(null);
                  onCloseOthers(targetPath);
                }}
              />
            )}
            {onCloseToRight && (
              <TabMenuItem
                icon={ArrowRightToLine}
                label={t("tabs.closeToRight")}
                disabled={!hasRightTabs}
                onSelect={() => {
                  const targetPath = contextMenu.path;
                  setContextMenu(null);
                  onCloseToRight(targetPath);
                }}
              />
            )}

            {!contextMenu.isDraft && (
              <>
                <div className="my-1 h-px bg-border" />
                {onRename && (
                  <TabMenuItem
                    icon={Pencil}
                    label={t("common.rename")}
                    onSelect={() => {
                      const targetPath = contextMenu.path;
                      const initialName = contextMenu.displayName;
                      setContextMenu(null);
                      setRenamingPath(targetPath);
                      setRenameValue(initialName);
                    }}
                  />
                )}
                <TabMenuItem
                  icon={Copy}
                  label={t("fileTree.copyRelativePath")}
                  onSelect={() => {
                    const targetPath = contextMenu.path;
                    setContextMenu(null);
                    void navigator.clipboard.writeText(targetPath);
                  }}
                />
                {onReveal && (
                  <TabMenuItem
                    icon={FolderSearch}
                    label={t(revealLabelKey())}
                    onSelect={() => {
                      const targetPath = contextMenu.path;
                      setContextMenu(null);
                      onReveal(targetPath);
                    }}
                  />
                )}
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
