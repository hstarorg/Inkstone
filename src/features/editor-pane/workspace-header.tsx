import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Code2,
  History,
  ListTree,
  Lock,
  LockOpen,
  Maximize2,
  PanelLeft,
  Pencil,
  Plus,
  Share,
} from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import {
  AppTabs,
  PillTabsList,
  PillTabsTrigger,
} from "@/components/navigation-tabs";
import { Button } from "@/components/ui/button";
import { TabBar, type TabBarItem } from "@/features/editor-pane/tab-bar";
import {
  useLayoutController,
  useLayoutSelector,
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import { formatModShortcut, IS_MAC } from "@/lib/platform";
import { isDraftTabId } from "@/lib/tabs";
import { noteDisplayName } from "@/lib/tree-utils";
import { cn } from "@/lib/utils";

const ICON_BTN_CLASS =
  "size-7 shrink-0 text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]";

interface HeaderSlice {
  vaultName: string;
  tabMeta: readonly { path: string; dirty: boolean; conflict: boolean }[];
  activeTabPath: string | null;
  hasActiveDoc: boolean;
  viewMode: "edit" | "source";
  noteLocked: boolean;
}

function isHeaderSliceEqual(a: HeaderSlice, b: HeaderSlice): boolean {
  if (
    a.vaultName !== b.vaultName ||
    a.activeTabPath !== b.activeTabPath ||
    a.hasActiveDoc !== b.hasActiveDoc ||
    a.viewMode !== b.viewMode ||
    a.noteLocked !== b.noteLocked ||
    a.tabMeta.length !== b.tabMeta.length
  ) {
    return false;
  }
  for (let i = 0; i < a.tabMeta.length; i += 1) {
    const left = a.tabMeta[i];
    const right = b.tabMeta[i];
    if (
      left.path !== right.path ||
      left.dirty !== right.dirty ||
      left.conflict !== right.conflict
    ) {
      return false;
    }
  }
  return true;
}

export function WorkspaceHeader({
  hasTrafficLightInset,
}: {
  hasTrafficLightInset: boolean;
}) {
  const { t } = useTranslation();
  const layout = useLayoutController();
  const { zenMode, sidebarOpen, outlineOpen, historyOpen, wechatExportOpen } =
    useLayoutSelector((s) => ({
      zenMode: s.zenMode,
      sidebarOpen: s.sidebarOpen,
      outlineOpen: s.outlineOpen,
      historyOpen: s.historyOpen,
      wechatExportOpen: s.wechatExportOpen,
    }));

  const workspace = useWorkspaceController();
  const {
    vaultName,
    tabMeta,
    activeTabPath,
    hasActiveDoc,
    viewMode,
    noteLocked,
  } = useWorkspaceSelector(
    (s): HeaderSlice => ({
      vaultName: s.vaultInfo?.name ?? "",
      tabMeta: s.tabOrder.map((path) => {
        const tab = s.tabs[path];
        return {
          path,
          dirty: tab?.dirty ?? false,
          conflict: tab?.conflict ?? false,
        };
      }),
      activeTabPath: s.activeTabPath,
      hasActiveDoc: Boolean(s.activeTabPath && s.tabs[s.activeTabPath]),
      viewMode: s.viewMode,
      noteLocked: s.noteLocked,
    }),
    isHeaderSliceEqual,
  );

  const tabBarItems: TabBarItem[] = useMemo(
    () =>
      tabMeta.map((item) => {
        if (isDraftTabId(item.path)) {
          return {
            path: item.path,
            displayName: t("tabs.newTab"),
            dirty: false,
            conflict: false,
            isDraft: true,
          };
        }
        return {
          path: item.path,
          displayName: noteDisplayName(item.path),
          dirty: item.dirty,
          conflict: item.conflict,
        };
      }),
    [t, tabMeta],
  );

  if (zenMode) return null;

  return (
    <header
      data-tauri-drag-region="deep"
      className={cn(
        "relative z-50 flex h-10 shrink-0 items-center justify-between gap-2 bg-[var(--tabbar)] pr-3",
        hasTrafficLightInset && !sidebarOpen ? "pl-20" : "pl-2",
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-px bg-[var(--tabbar-border)]"
      />

      <div className="flex h-full min-w-0 flex-1 items-center">
        <div
          data-tauri-drag-region="false"
          className="relative z-20 flex h-full shrink-0 items-center"
        >
          <ActionTooltip label={t("app.toggleSidebar")} align="start">
            <Button
              variant="ghost"
              size="icon"
              className={ICON_BTN_CLASS}
              aria-label={t("app.toggleSidebar")}
              onClick={layout.toggleSidebar}
            >
              <PanelLeft className="size-4" />
            </Button>
          </ActionTooltip>
        </div>

        {tabBarItems.length > 0 ? (
          <TabBar
            tabs={tabBarItems}
            activePath={activeTabPath}
            isMac={IS_MAC}
            onSelect={(path) => void workspace.activateTab(path)}
            onClose={(path) => void workspace.closeTab(path)}
            onCloseOthers={(path) => void workspace.closeOtherTabs(path)}
            onCloseToRight={(path) => void workspace.closeTabsToRight(path)}
            onReorder={workspace.reorderTabs}
            onRename={(oldPath, newName) =>
              void workspace.renameEntry(oldPath, newName, false)
            }
            onReveal={workspace.revealEntry}
            onCopyFullPath={(path) => void workspace.copyFullPath(path)}
            onNewTab={() => void workspace.openNewBlankTab()}
          />
        ) : (
          <div
            data-tauri-drag-region="false"
            className="relative z-20 flex h-full items-center gap-1 pl-2"
          >
            <span className="truncate text-xs text-muted-foreground">
              {vaultName}
            </span>
            <ActionTooltip
              label={t("tabs.newTabTooltip")}
              shortcut={formatModShortcut("T")}
            >
              <Button
                variant="ghost"
                size="icon"
                className={ICON_BTN_CLASS}
                aria-label={t("tabs.newTabTooltip")}
                onClick={() => void workspace.openNewBlankTab()}
              >
                <Plus className="size-4" />
              </Button>
            </ActionTooltip>
          </div>
        )}
      </div>

      <div
        data-tauri-drag-region="false"
        className="relative z-20 flex h-full shrink-0 items-center gap-1.5"
      >
        {hasActiveDoc && (
          <AppTabs
            value={viewMode}
            onValueChange={(next) => {
              if (next === "edit" || next === "source") {
                workspace.switchViewMode(next);
              }
            }}
            className="gap-0"
          >
            <PillTabsList size="sm" aria-label={t("app.viewMode")}>
              <ActionTooltip label={t("app.editViewTooltip")}>
                <PillTabsTrigger size="sm" value="edit">
                  <Pencil className="size-3.5" />
                  <span>{t("app.edit")}</span>
                </PillTabsTrigger>
              </ActionTooltip>
              <ActionTooltip label={t("app.sourceViewTooltip")}>
                <PillTabsTrigger size="sm" value="source">
                  <Code2 className="size-3.5" />
                  <span>{t("app.source")}</span>
                </PillTabsTrigger>
              </ActionTooltip>
            </PillTabsList>
          </AppTabs>
        )}

        <ActionTooltip
          label={
            hasActiveDoc
              ? t("app.versionHistory")
              : t("app.recoverDeletedNotes")
          }
          align={hasActiveDoc ? undefined : "end"}
        >
          <Button
            variant={historyOpen ? "secondary" : "ghost"}
            size="icon"
            className={cn(
              "size-7 transition-colors",
              historyOpen
                ? "text-foreground"
                : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
            )}
            aria-label={
              hasActiveDoc
                ? t("app.versionHistory")
                : t("app.recoverDeletedNotes")
            }
            onClick={() =>
              layout.toggleHistory(hasActiveDoc ? "document" : "deleted")
            }
          >
            <History className="size-3.5" />
          </Button>
        </ActionTooltip>

        {hasActiveDoc && (
          <>
            <ActionTooltip label={t("app.wechatExport")}>
              <Button
                variant={wechatExportOpen ? "secondary" : "ghost"}
                size="icon"
                data-testid="header-wechat-export-btn"
                className={cn(
                  "size-7 transition-colors",
                  wechatExportOpen
                    ? "text-foreground"
                    : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
                )}
                aria-label={t("app.wechatExport")}
                onClick={layout.toggleWeChatExport}
              >
                <Share className="size-3.5" />
              </Button>
            </ActionTooltip>
            <ActionTooltip
              label={
                noteLocked
                  ? t("app.unlockNoteTooltip")
                  : t("app.lockNoteTooltip")
              }
            >
              <Button
                variant={noteLocked ? "secondary" : "ghost"}
                size="icon"
                className={cn(
                  "size-7 transition-colors",
                  noteLocked
                    ? "text-primary"
                    : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
                )}
                aria-label={
                  noteLocked ? t("app.unlockNote") : t("app.lockNote")
                }
                aria-pressed={noteLocked}
                onClick={workspace.toggleNoteLocked}
              >
                {noteLocked ? (
                  <Lock className="size-3.5" />
                ) : (
                  <LockOpen className="size-3.5" />
                )}
              </Button>
            </ActionTooltip>
            <ActionTooltip label={t("app.toggleOutline")}>
              <Button
                variant={outlineOpen ? "secondary" : "ghost"}
                size="icon"
                className={cn(
                  "size-7 transition-colors",
                  outlineOpen
                    ? "text-foreground"
                    : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
                )}
                aria-label={t("app.toggleOutline")}
                onClick={layout.toggleOutline}
              >
                <ListTree className="size-4" />
              </Button>
            </ActionTooltip>
            <ActionTooltip label={t("app.expandEditor")}>
              <Button
                variant="ghost"
                size="icon"
                className={ICON_BTN_CLASS}
                aria-label={t("app.expandEditor")}
                onClick={layout.toggleZenMode}
              >
                <Maximize2 className="size-3.5" />
              </Button>
            </ActionTooltip>
          </>
        )}
      </div>
    </header>
  );
}
