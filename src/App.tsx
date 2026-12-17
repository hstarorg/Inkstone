import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  FilePlus,
  Focus,
  FolderOpen,
  FolderPlus,
  ListTree,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import {
  ActionTooltip,
  ActionTooltipProvider,
} from "@/components/action-tooltip";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { ErrorBoundary } from "@/components/error-boundary";
import { FileTree, type FileTreeHandle } from "@/components/file-tree";
import { FrontmatterBar } from "@/components/frontmatter-bar";
import { MdEditor, type MdEditorHandle } from "@/components/md-editor";
import { OutlinePanel } from "@/components/outline-panel";
import { SearchPalette } from "@/components/search-palette";
import { StatusToast } from "@/components/status-toast";
import { TabBar, type TabBarItem } from "@/components/tab-bar";
import { Button } from "@/components/ui/button";
import { VaultSwitcher } from "@/components/vault-switcher";
import { SettingsProvider } from "@/features/settings/settings-context";
import { SettingsController } from "@/features/settings/settings-controller";
import { UpdateBanner } from "@/features/settings/update-banner";
import {
  DEFAULT_SIDEBAR_WIDTH,
  LayoutController,
} from "@/features/workspace/layout-controller";
import { WorkspaceProvider } from "@/features/workspace/workspace-context";
import { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { StartupMetrics } from "@/features/workspace/workspace-types";
import { useStore } from "@/hooks/use-store";
import { useToast } from "@/hooks/use-toast";
import {
  computeReadingStats,
  extractOutline,
  parseMarkdownDocument,
  resolveVaultImagePath,
  resolveVaultMarkdownLink,
} from "@/lib/markdown";
import {
  formatModShortcut,
  IS_MAC,
  IS_MAC_OVERLAY,
  isPrimaryModifierEvent,
} from "@/lib/platform";
import { isDraftTabId } from "@/lib/tabs";
import { folderDisplayName, noteDisplayName } from "@/lib/tree-utils";
import { cn } from "@/lib/utils";
import { buildRecentSearchHits } from "@/lib/vault";

const SourceEditor = lazy(() =>
  import("@/components/source-editor").then((mod) => ({
    default: mod.SourceEditor,
  })),
);

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
};

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const SIDEBAR_ICON_BTN_CLASS =
  "size-7 shrink-0 text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:bg-sidebar-accent/80";
const HEADER_ICON_BTN_CLASS =
  "size-7 shrink-0 text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]";

function App() {
  const { t } = useTranslation();
  const { toastMessage, showToast } = useToast();

  const [settingsController] = useState(() => new SettingsController());
  const [layoutController] = useState(() => new LayoutController());
  const [workspaceController] = useState(
    () =>
      new WorkspaceController({
        pickFolderDialog: async () => {
          const selected = await openDialog({ directory: true });
          return typeof selected === "string" ? selected : null;
        },
        getPreserveUntouchedBlocks: () =>
          settingsController.getState().preferences.preserveUntouchedBlocks,
        onExitZenMode: () => layoutController.exitZenModeSilently(),
        onToast: showToast,
      }),
  );

  useEffect(() => {
    return () => {
      workspaceController.dispose();
      layoutController.dispose();
      settingsController.dispose();
    };
  }, [layoutController, settingsController, workspaceController]);

  const {
    preferences,
    settingsOpen,
    updater: updaterState,
  } = useStore(settingsController, (state) => ({
    preferences: state.preferences,
    settingsOpen: state.settingsOpen,
    updater: state.updater,
  }));

  const {
    sidebarOpen,
    sidebarWidth,
    resizingSidebar,
    outlineOpen,
    zenMode,
    searchOpen,
    anyFolderExpanded,
    inlineCreate,
  } = useStore(layoutController, (state) => state);

  const {
    bootstrapping,
    vaultInfo,
    recentVaults,
    tree,
    tabs,
    tabOrder,
    activeTabPath,
    pendingOpenPath,
    viewMode,
    noteLocked,
    activeHeadingIdx,
    pendingDelete,
    deletingEntry,
    error,
  } = useStore(workspaceController, (state) => state);

  const activeDoc = activeTabPath ? (tabs[activeTabPath] ?? null) : null;

  const windowRevealedRef = useRef(false);
  const [isWindowFullscreen, setIsWindowFullscreen] = useState(false);
  const editorRef = useRef<MdEditorHandle>(null);
  const fileTreeRef = useRef<FileTreeHandle>(null);

  // Smooth horizontal drag resize for the file tree sidebar.
  useEffect(() => {
    if (!resizingSidebar) return;
    const handleMouseMove = (event: MouseEvent) => {
      layoutController.setSidebarWidth(event.clientX);
    };
    const handleMouseUp = () => {
      layoutController.setResizingSidebar(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [layoutController, resizingSidebar]);

  useEffect(() => {
    if (!IS_MAC_OVERLAY) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const win = getCurrentWindow();
    const syncFullscreen = () => {
      void win
        .isFullscreen()
        .then((full) => {
          if (!disposed) setIsWindowFullscreen(full);
        })
        .catch(() => {});
    };
    syncFullscreen();
    void win
      .onResized(() => {
        syncFullscreen();
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const hasTrafficLightInset = IS_MAC_OVERLAY && !isWindowFullscreen;

  const handleInstallUpdate = useCallback(() => {
    settingsController.installUpdate(
      workspaceController.createInstallSafetyGate(),
    );
  }, [settingsController, workspaceController]);

  // Flush every dirty tab before allowing the desktop window to close.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault();
        let shouldDestroy = true;
        try {
          shouldDestroy = await workspaceController.confirmCanCloseWindow();
        } finally {
          if (shouldDestroy) {
            await getCurrentWindow().destroy();
          }
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [workspaceController]);

  // Record first painted workspace frame timings for startup profiling.
  useEffect(() => {
    if (bootstrapping || windowRevealedRef.current) return;
    const rafId = requestAnimationFrame(() => {
      if (windowRevealedRef.current) return;
      windowRevealedRef.current = true;
      const metrics = workspaceController.recordFirstPaint();
      (
        window as unknown as {
          __INKSTONE_STARTUP__?: StartupMetrics;
        }
      ).__INKSTONE_STARTUP__ = metrics;
      if (import.meta.env.DEV) {
        console.debug("[inkstone:startup]", metrics);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [bootstrapping, workspaceController]);

  // Global cross-platform keyboard shortcuts (Cmd on macOS, Ctrl on Windows/Linux).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;

      const layoutState = layoutController.getState();
      const wsState = workspaceController.getState();

      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        layoutState.zenMode &&
        !layoutState.searchOpen &&
        !settingsController.getState().settingsOpen
      ) {
        event.preventDefault();
        layoutController.toggleZenMode();
        return;
      }

      if (!isPrimaryModifierEvent(event)) return;

      if (event.key === ",") {
        event.preventDefault();
        settingsController.toggleSettingsOpen();
        return;
      }

      const key = event.key.toLowerCase();
      const hasVault = Boolean(wsState.vaultInfo);
      const hasActiveDoc = Boolean(
        wsState.activeTabPath &&
        !isDraftTabId(wsState.activeTabPath) &&
        wsState.tabs[wsState.activeTabPath],
      );

      if (key === "k" && hasVault) {
        event.preventDefault();
        layoutController.toggleSearchOpen();
      } else if (key === "t" && hasVault) {
        event.preventDefault();
        void workspaceController.openNewBlankTab();
      } else if (key === "n" && hasVault) {
        event.preventDefault();
        layoutController.startCreateNoteFromShortcut();
      } else if (key === "w" && wsState.activeTabPath) {
        event.preventDefault();
        void workspaceController.closeTab(wsState.activeTabPath);
      } else if (key === "s" && hasActiveDoc) {
        event.preventDefault();
        void workspaceController.flushActiveTabSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [layoutController, settingsController, workspaceController]);

  const handleCommitCreate = useCallback(
    async (parentDir: string, kind: "file" | "folder", name: string) => {
      layoutController.setInlineCreate(null);
      const createdNote = await workspaceController.createEntry(
        parentDir,
        kind,
        name,
      );
      if (createdNote) {
        requestAnimationFrame(() => {
          editorRef.current?.focus();
        });
      }
    },
    [layoutController, workspaceController],
  );

  const uploadImage = useCallback(
    async (file: File) => {
      const ext = EXT_BY_MIME[file.type] ?? file.name.split(".").pop() ?? "png";
      return workspaceController.saveImageAsset(
        toBase64(await file.arrayBuffer()),
        ext,
      );
    },
    [workspaceController],
  );

  const resolveAssetSrc = useCallback(
    (src: string) => {
      const vault = vaultInfo?.path;
      const docPath = activeDoc?.path;
      if (!vault || !docPath) return src;
      const absPath = resolveVaultImagePath(vault, docPath, src);
      return absPath ? convertFileSrc(absPath) : src;
    },
    [vaultInfo?.path, activeDoc?.path],
  );

  const scrollToHeadingAnchor = useCallback(
    (docPath: string, anchor: string) => {
      let slug: string;
      try {
        slug = decodeURIComponent(anchor).toLowerCase();
      } catch {
        slug = anchor.toLowerCase();
      }
      const targetTab = workspaceController.getState().tabs[docPath];
      if (!targetTab) return;
      const match = extractOutline(targetTab.doc).find(
        (h) =>
          h.text.toLowerCase().replace(/\s+/g, "-") === slug ||
          h.text.toLowerCase() === slug,
      );
      if (match) {
        editorRef.current?.scrollToHeading(match.index);
      }
    },
    [workspaceController],
  );

  const handleOpenRelativeLink = useCallback(
    (href: string) => {
      const wsState = workspaceController.getState();
      const docPath = wsState.activeTabPath;
      if (!wsState.vaultInfo || !docPath || isDraftTabId(docPath)) return;

      const trimmed = href.trim();
      if (trimmed.startsWith("#")) {
        scrollToHeadingAnchor(docPath, trimmed.slice(1));
        return;
      }

      const resolved = resolveVaultMarkdownLink(docPath, trimmed);
      if (resolved) {
        void workspaceController.openDocument(resolved.path).then(() => {
          if (resolved.anchor) {
            requestAnimationFrame(() =>
              scrollToHeadingAnchor(resolved.path, resolved.anchor!),
            );
          }
        });
      }
    },
    [scrollToHeadingAnchor, workspaceController],
  );

  const headings = useMemo(() => {
    if (!outlineOpen || !activeDoc) return [];
    if (viewMode === "source") {
      return extractOutline(parseMarkdownDocument(activeDoc.rawMarkdown).doc);
    }
    return extractOutline(activeDoc.doc);
  }, [activeDoc, outlineOpen, viewMode]);

  const readingStats = useMemo(
    () =>
      preferences.showStats && activeDoc
        ? computeReadingStats(activeDoc.rawMarkdown)
        : undefined,
    [activeDoc, preferences.showStats],
  );

  const tabBarItems: TabBarItem[] = useMemo(
    () =>
      tabOrder.map((path) => {
        if (isDraftTabId(path)) {
          return {
            path,
            displayName: t("tabs.newTab"),
            dirty: false,
            conflict: false,
            isDraft: true,
          };
        }
        const tab = tabs[path];
        return {
          path,
          displayName: noteDisplayName(path),
          dirty: tab?.dirty ?? false,
          conflict: tab?.conflict ?? false,
        };
      }),
    [t, tabOrder, tabs],
  );

  const recentSearchHits = useMemo(
    () => buildRecentSearchHits(tree, 30),
    [tree],
  );
  const hasFolders = useMemo(
    () => tree.some((node) => node.kind === "folder"),
    [tree],
  );

  const breadcrumbs = activeDoc ? activeDoc.path.split("/") : [];

  return (
    <ActionTooltipProvider>
      <SettingsProvider
        controller={settingsController}
        getInstallSafetyGate={workspaceController.createInstallSafetyGate}
      >
        <WorkspaceProvider
          workspace={workspaceController}
          layout={layoutController}
        >
          {!vaultInfo && bootstrapping ? (
            <div className="h-screen bg-background" />
          ) : !vaultInfo ? (
            <div className="relative flex h-screen flex-col items-center justify-center gap-6 bg-background px-6 text-foreground">
              {IS_MAC_OVERLAY && (
                <div
                  data-tauri-drag-region
                  className="print-hide fixed inset-x-0 top-0 z-10 h-10"
                />
              )}
              <div className="absolute top-1.5 right-3 z-20 flex items-center gap-1">
                <ActionTooltip
                  label={t("app.preferences")}
                  shortcut={formatModShortcut(",")}
                  align="end"
                >
                  <Button
                    variant="ghost"
                    size="icon"
                    className={HEADER_ICON_BTN_CLASS}
                    aria-label={t("app.preferences")}
                    onClick={() => settingsController.setSettingsOpen(true)}
                  >
                    <Settings className="size-4" />
                  </Button>
                </ActionTooltip>
              </div>
              <div className="flex flex-col items-center gap-3 text-center">
                <img
                  src="/logo.svg"
                  alt={t("app.brand")}
                  className="size-16 rounded-2xl shadow-sm"
                />
                <h1 className="text-xl font-semibold tracking-tight">
                  {t("app.brand")}
                </h1>
                <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
                  {t("app.welcomeTagline")}
                </p>
              </div>

              <Button
                onClick={() => void workspaceController.pickAndOpenFolder()}
                className="gap-2"
              >
                <FolderOpen className="size-4" />
                {t("app.openFolder")}
              </Button>

              {recentVaults.length > 0 && (
                <div className="w-full max-w-sm space-y-1.5">
                  <p className="px-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                    {t("app.recentFolders")}
                  </p>
                  <div className="rounded-lg border bg-card/50 p-1">
                    {recentVaults.map((path) => (
                      <button
                        key={path}
                        type="button"
                        onClick={() => void workspaceController.openVault(path)}
                        className="flex w-full flex-col rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent"
                      >
                        <span className="truncate text-sm font-medium">
                          {folderDisplayName(path)}
                        </span>
                        <span className="truncate text-[11px] text-muted-foreground">
                          {path}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {error && (
                <p className="max-w-md text-center text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
          ) : (
            <div className="relative flex h-screen overflow-hidden bg-background text-foreground">
              {searchOpen && (
                <SearchPalette
                  initialHits={recentSearchHits}
                  onOpen={(path, options) =>
                    void workspaceController.openDocument(path, options)
                  }
                  onClose={() => layoutController.setSearchOpen(false)}
                />
              )}

              {pendingDelete && (
                <DeleteConfirmDialog
                  key={pendingDelete.path}
                  target={pendingDelete}
                  deleting={deletingEntry}
                  onConfirm={() =>
                    void workspaceController.confirmDeleteEntry()
                  }
                  onCancel={workspaceController.cancelDeleteEntry}
                />
              )}

              <StatusToast message={toastMessage} />

              {!zenMode && sidebarOpen && (
                <aside
                  style={{ width: sidebarWidth }}
                  className="relative z-40 flex shrink-0 flex-col border-r bg-sidebar select-none"
                >
                  <div
                    data-tauri-drag-region="deep"
                    className={cn(
                      "flex h-10 items-center justify-end gap-1 border-b pr-2",
                      hasTrafficLightInset ? "pl-20" : "pl-2",
                    )}
                  >
                    <ActionTooltip
                      label={t("app.newNote")}
                      shortcut={formatModShortcut("N")}
                    >
                      <Button
                        variant="ghost"
                        size="icon"
                        className={SIDEBAR_ICON_BTN_CLASS}
                        aria-label={t("app.newNote")}
                        onClick={() =>
                          layoutController.setInlineCreate({
                            parentDir: "",
                            kind: "file",
                          })
                        }
                      >
                        <FilePlus className="size-3.5" />
                      </Button>
                    </ActionTooltip>
                    <ActionTooltip label={t("app.newFolder")}>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={SIDEBAR_ICON_BTN_CLASS}
                        aria-label={t("app.newFolder")}
                        onClick={() =>
                          layoutController.setInlineCreate({
                            parentDir: "",
                            kind: "folder",
                          })
                        }
                      >
                        <FolderPlus className="size-3.5" />
                      </Button>
                    </ActionTooltip>
                    <ActionTooltip
                      label={
                        anyFolderExpanded
                          ? t("app.collapseAllFolders")
                          : t("app.expandAllFolders")
                      }
                      disabled={!hasFolders}
                    >
                      <Button
                        variant="ghost"
                        size="icon"
                        className={SIDEBAR_ICON_BTN_CLASS}
                        disabled={!hasFolders}
                        aria-label={
                          anyFolderExpanded
                            ? t("app.collapseAllFolders")
                            : t("app.expandAllFolders")
                        }
                        onClick={() => {
                          if (anyFolderExpanded) {
                            fileTreeRef.current?.collapseAll();
                          } else {
                            fileTreeRef.current?.expandAll();
                          }
                        }}
                      >
                        {anyFolderExpanded ? (
                          <ChevronsDownUp className="size-3.5" />
                        ) : (
                          <ChevronsUpDown className="size-3.5" />
                        )}
                      </Button>
                    </ActionTooltip>
                  </div>

                  <div className="px-2 pt-2 pb-1">
                    <ActionTooltip
                      label={t("app.searchNotesTooltip")}
                      shortcut={formatModShortcut("K")}
                    >
                      <button
                        type="button"
                        onClick={() => layoutController.setSearchOpen(true)}
                        className="group flex w-full items-center gap-2 rounded-md border bg-background/70 px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-sidebar-ring/35 hover:bg-background hover:text-foreground active:bg-sidebar-accent/50"
                      >
                        <Search className="size-3.5 transition-colors group-hover:text-foreground" />
                        <span className="flex-1 text-left">
                          {t("app.searchNotes")}
                        </span>
                        <kbd className="rounded bg-muted px-1 py-0.5 text-[10px]">
                          {formatModShortcut("K")}
                        </kbd>
                      </button>
                    </ActionTooltip>
                  </div>

                  <FileTree
                    ref={fileTreeRef}
                    key={vaultInfo.path}
                    nodes={tree}
                    activePath={pendingOpenPath ?? activeDoc?.path ?? null}
                    inlineCreate={inlineCreate}
                    onAnyExpandedChange={layoutController.setAnyFolderExpanded}
                    onCancelCreate={() =>
                      layoutController.setInlineCreate(null)
                    }
                    onCommitCreate={(parentDir, kind, name) =>
                      void handleCommitCreate(parentDir, kind, name)
                    }
                    onSelectFile={(path, options) =>
                      void workspaceController.openDocument(path, options)
                    }
                    onStartCreateInFolder={(parentDir, kind) =>
                      layoutController.setInlineCreate({ parentDir, kind })
                    }
                    onRename={(oldPath, newName, isFolder) =>
                      void workspaceController.renameEntry(
                        oldPath,
                        newName,
                        isFolder,
                      )
                    }
                    onMove={(oldPath, targetFolder) =>
                      void workspaceController.moveEntry(oldPath, targetFolder)
                    }
                    onDelete={workspaceController.requestDeleteEntry}
                    onReveal={workspaceController.revealEntry}
                  />

                  <div className="print-hide flex h-10 shrink-0 items-center justify-between gap-1 border-t px-2">
                    <VaultSwitcher
                      current={vaultInfo}
                      recentVaults={recentVaults}
                      onSwitchVault={(targetPath) =>
                        void workspaceController.openVault(targetPath)
                      }
                      onPickFolder={() =>
                        void workspaceController.pickAndOpenFolder()
                      }
                      onRevealCurrent={() => workspaceController.revealEntry()}
                    />
                    <ActionTooltip
                      label={t("app.preferences")}
                      shortcut={formatModShortcut(",")}
                      side="top"
                      align="end"
                    >
                      <Button
                        variant={settingsOpen ? "secondary" : "ghost"}
                        size="icon"
                        className={cn(
                          SIDEBAR_ICON_BTN_CLASS,
                          settingsOpen &&
                            "bg-sidebar-accent text-sidebar-accent-foreground",
                        )}
                        aria-label={t("app.preferences")}
                        onClick={() => settingsController.setSettingsOpen(true)}
                      >
                        <Settings className="size-4" />
                      </Button>
                    </ActionTooltip>
                  </div>

                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t("app.resizeSidebar")}
                    title={t("app.resizeSidebarTitle")}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      layoutController.setResizingSidebar(true);
                    }}
                    onDoubleClick={() =>
                      layoutController.setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)
                    }
                    className={cn(
                      "print-hide absolute top-0 right-[-2px] bottom-0 z-30 w-1 cursor-col-resize transition-colors hover:bg-primary/45",
                      resizingSidebar && "bg-primary/60",
                    )}
                  />
                </aside>
              )}

              <div className="flex min-w-0 flex-1 flex-col">
                {!zenMode && (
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
                      <ActionTooltip
                        label={t("app.toggleSidebar")}
                        align="start"
                      >
                        <Button
                          variant="ghost"
                          size="icon"
                          className={cn("relative z-20", HEADER_ICON_BTN_CLASS)}
                          aria-label={t("app.toggleSidebar")}
                          onClick={layoutController.toggleSidebar}
                        >
                          <PanelLeft className="size-4" />
                        </Button>
                      </ActionTooltip>

                      {tabBarItems.length > 0 ? (
                        <TabBar
                          tabs={tabBarItems}
                          activePath={activeTabPath}
                          isMac={IS_MAC}
                          onSelect={(path) =>
                            void workspaceController.activateTab(path)
                          }
                          onClose={(path) =>
                            void workspaceController.closeTab(path)
                          }
                          onNewTab={() =>
                            void workspaceController.openNewBlankTab()
                          }
                        />
                      ) : (
                        <div className="relative z-20 flex items-center gap-1 pl-2">
                          <span className="truncate text-xs text-muted-foreground">
                            {vaultInfo.name}
                          </span>
                          <ActionTooltip
                            label={t("tabs.newTabTooltip")}
                            shortcut={formatModShortcut("T")}
                          >
                            <Button
                              variant="ghost"
                              size="icon"
                              className={HEADER_ICON_BTN_CLASS}
                              aria-label={t("tabs.newTabTooltip")}
                              onClick={() =>
                                void workspaceController.openNewBlankTab()
                              }
                            >
                              <Plus className="size-4" />
                            </Button>
                          </ActionTooltip>
                        </div>
                      )}
                    </div>

                    <div className="relative z-20 flex shrink-0 items-center gap-1.5">
                      {activeDoc && (
                        <div
                          role="tablist"
                          aria-label={t("app.viewMode")}
                          className="flex items-center rounded-lg border border-[var(--tabbar-border)] bg-background/40 p-0.5 text-xs dark:bg-white/[0.04]"
                        >
                          <ActionTooltip label={t("app.editViewTooltip")}>
                            <button
                              type="button"
                              role="tab"
                              aria-selected={viewMode === "edit"}
                              onClick={() =>
                                workspaceController.switchViewMode("edit")
                              }
                              className={cn(
                                "inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                                viewMode === "edit"
                                  ? "bg-background font-medium text-foreground shadow-xs"
                                  : "text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-white/[0.06]",
                              )}
                            >
                              <Pencil className="size-3.5" />
                              <span>{t("app.edit")}</span>
                            </button>
                          </ActionTooltip>
                          <ActionTooltip label={t("app.sourceViewTooltip")}>
                            <button
                              type="button"
                              role="tab"
                              aria-selected={viewMode === "source"}
                              onClick={() =>
                                workspaceController.switchViewMode("source")
                              }
                              className={cn(
                                "inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                                viewMode === "source"
                                  ? "bg-background font-medium text-foreground shadow-xs"
                                  : "text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-white/[0.06]",
                              )}
                            >
                              <Code2 className="size-3.5" />
                              <span>{t("app.source")}</span>
                            </button>
                          </ActionTooltip>
                        </div>
                      )}

                      {activeDoc && (
                        <>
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
                                noteLocked
                                  ? t("app.unlockNote")
                                  : t("app.lockNote")
                              }
                              aria-pressed={noteLocked}
                              onClick={workspaceController.toggleNoteLocked}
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
                              onClick={layoutController.toggleOutline}
                            >
                              <ListTree className="size-4" />
                            </Button>
                          </ActionTooltip>
                          <ActionTooltip label={t("app.expandEditor")}>
                            <Button
                              variant="ghost"
                              size="icon"
                              className={HEADER_ICON_BTN_CLASS}
                              aria-label={t("app.expandEditor")}
                              onClick={layoutController.toggleZenMode}
                            >
                              <Maximize2 className="size-3.5" />
                            </Button>
                          </ActionTooltip>
                        </>
                      )}
                    </div>
                  </header>
                )}

                {zenMode && activeDoc && (
                  <>
                    {IS_MAC_OVERLAY && (
                      <div
                        data-tauri-drag-region
                        className="print-hide fixed top-0 right-56 left-0 z-30 h-9"
                      />
                    )}
                    <div className="print-hide fixed top-3 right-4 z-40 flex items-center gap-1.5 rounded-lg border bg-popover/90 px-2 py-1 text-xs opacity-25 shadow-sm backdrop-blur-xs transition-opacity hover:opacity-100 focus-within:opacity-100">
                      <ActionTooltip
                        label={
                          noteLocked
                            ? t("app.unlockNoteTooltip")
                            : t("app.lockNoteTooltip")
                        }
                      >
                        <button
                          type="button"
                          aria-pressed={noteLocked}
                          onClick={workspaceController.toggleNoteLocked}
                          className={cn(
                            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                            noteLocked && "bg-accent text-accent-foreground",
                          )}
                        >
                          {noteLocked ? (
                            <>
                              <Lock className="size-3" />
                              <span>{t("app.locked")}</span>
                            </>
                          ) : (
                            <>
                              <LockOpen className="size-3" />
                              <span>{t("app.unlocked")}</span>
                            </>
                          )}
                        </button>
                      </ActionTooltip>
                      {viewMode === "edit" && !noteLocked && (
                        <>
                          <div className="h-3.5 w-px bg-border" />
                          <ActionTooltip label={t("app.focusTooltip")}>
                            <button
                              type="button"
                              aria-pressed={preferences.typewriterFocus}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                const next = !preferences.typewriterFocus;
                                settingsController.updatePreferences({
                                  typewriterFocus: next,
                                });
                                if (next) {
                                  requestAnimationFrame(() => {
                                    editorRef.current?.focus();
                                  });
                                }
                              }}
                              className={cn(
                                "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                                preferences.typewriterFocus &&
                                  "bg-accent text-accent-foreground",
                              )}
                            >
                              <Focus className="size-3" />
                              <span>{t("app.focus")}</span>
                            </button>
                          </ActionTooltip>
                        </>
                      )}
                      <div className="h-3.5 w-px bg-border" />
                      <ActionTooltip
                        label={t("app.exitExpandedTooltip")}
                        shortcut="Esc"
                        align="end"
                      >
                        <button
                          type="button"
                          onClick={layoutController.toggleZenMode}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <Minimize2 className="size-3" />
                          <span>{t("app.exit")}</span>
                        </button>
                      </ActionTooltip>
                    </div>
                  </>
                )}

                {!zenMode && (
                  <UpdateBanner
                    state={updaterState}
                    onInstall={handleInstallUpdate}
                    onDownloadPage={settingsController.openReleasePage}
                    onDismiss={settingsController.dismissUpdateBanner}
                  />
                )}

                {error && (
                  <div className="print-hide flex items-center justify-between gap-3 border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
                    <span className="min-w-0 flex-1 break-words">{error}</span>
                    <button
                      type="button"
                      onClick={() => workspaceController.setError(null)}
                      className="shrink-0 font-medium underline"
                    >
                      {t("common.dismiss")}
                    </button>
                  </div>
                )}

                {activeDoc?.conflict && (
                  <div className="print-hide flex items-center justify-between gap-3 border-b bg-amber-500/15 px-4 py-2 text-xs text-amber-900 dark:text-amber-200">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="size-4 shrink-0" />
                      <span>{t("app.conflictBanner")}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        onClick={() =>
                          void workspaceController.reloadActiveFromDisk()
                        }
                      >
                        {t("app.reloadFromDisk")}
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        onClick={() =>
                          void workspaceController.overwriteDiskWithLocal()
                        }
                      >
                        {t("app.keepMyEdits")}
                      </Button>
                    </div>
                  </div>
                )}

                <div className="flex min-h-0 flex-1">
                  <main className="min-w-0 flex-1">
                    {activeDoc ? (
                      <ErrorBoundary
                        resetKey={`${vaultInfo.path}:${activeDoc.path}:${viewMode}`}
                        title={t("errorBoundary.noteTitle")}
                        description={t("errorBoundary.noteDescription")}
                        actionLabel={
                          viewMode !== "source"
                            ? t("errorBoundary.openInSource")
                            : undefined
                        }
                        onAction={
                          viewMode !== "source"
                            ? () => workspaceController.switchViewMode("source")
                            : undefined
                        }
                      >
                        {viewMode === "source" ? (
                          <Suspense fallback={null}>
                            <SourceEditor
                              key={`${vaultInfo.path}:${activeDoc.path}`}
                              value={activeDoc.rawMarkdown}
                              lineEnding={activeDoc.lineEnding}
                              typographyKey={`${preferences.fontSize}:${preferences.lineHeight}:${preferences.pageWidth}`}
                              editable={!noteLocked}
                              onChange={workspaceController.handleSourceChange}
                            />
                          </Suspense>
                        ) : (
                          <MdEditor
                            ref={editorRef}
                            docKey={`${vaultInfo.path}:${activeDoc.path}`}
                            defaultValue={activeDoc.doc}
                            externalRevision={activeDoc.externalRevision}
                            externalValue={activeDoc.doc}
                            editable={!noteLocked}
                            showStats={preferences.showStats}
                            smartTypography={preferences.smartTypography}
                            autoCjkSpacing={preferences.autoCjkSpacing}
                            enableSlashMenu={preferences.enableSlashMenu}
                            focusMode={preferences.typewriterFocus}
                            readingMinutes={readingStats?.readingMinutes}
                            onChange={workspaceController.handleEditorChange}
                            onActiveHeadingChange={
                              workspaceController.setActiveHeadingIdx
                            }
                            uploadImage={uploadImage}
                            resolveAssetSrc={resolveAssetSrc}
                            onOpenLink={handleOpenRelativeLink}
                            topSlot={
                              <>
                                {!zenMode && breadcrumbs.length > 1 && (
                                  <div
                                    data-slot="note-breadcrumbs"
                                    className={cn(
                                      "print-hide inkstone-prose-measure mx-auto flex items-center gap-1.5 px-8 pt-6 text-xs text-muted-foreground/80",
                                      activeDoc.rawFrontmatter === null &&
                                        "-mb-5",
                                    )}
                                  >
                                    {breadcrumbs.map((segment, index) => (
                                      <span
                                        key={`${segment}-${index}`}
                                        className="flex min-w-0 items-center gap-1.5"
                                      >
                                        {index > 0 && (
                                          <span className="opacity-45">/</span>
                                        )}
                                        <span className="truncate">
                                          {segment}
                                        </span>
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <FrontmatterBar
                                  key={activeDoc.path}
                                  data={activeDoc.frontmatterData}
                                  hasRawFrontmatter={
                                    activeDoc.rawFrontmatter !== null
                                  }
                                  parseError={activeDoc.frontmatterError}
                                  compactTop={
                                    !zenMode && breadcrumbs.length > 1
                                  }
                                  onEditInSource={() =>
                                    workspaceController.switchViewMode("source")
                                  }
                                />
                              </>
                            }
                          />
                        )}
                      </ErrorBoundary>
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
                        <img
                          src="/logo.svg"
                          alt={t("app.brand")}
                          className="size-14 rounded-2xl opacity-85"
                        />
                        <div className="space-y-1">
                          <p className="text-sm font-medium text-foreground">
                            {t("app.emptyStateTitle")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {t("app.emptyStateHint", {
                              shortcut: formatModShortcut("K"),
                            })}
                          </p>
                        </div>
                        <Button
                          onClick={layoutController.startCreateNoteFromShortcut}
                        >
                          <FilePlus className="size-4" />
                          {t("app.newNote")}
                        </Button>
                      </div>
                    )}
                  </main>

                  {!zenMode && activeDoc && outlineOpen && (
                    <ErrorBoundary
                      resetKey={`${vaultInfo.path}:${activeDoc.path}:outline`}
                      title={t("errorBoundary.outlineTitle")}
                      description={t("errorBoundary.outlineDescription")}
                    >
                      <OutlinePanel
                        headings={headings}
                        activeIndex={activeHeadingIdx}
                        onSelect={(idx) => {
                          if (viewMode === "source") {
                            workspaceController.switchViewMode("edit");
                            setTimeout(
                              () => editorRef.current?.scrollToHeading(idx),
                              50,
                            );
                          } else {
                            editorRef.current?.scrollToHeading(idx);
                          }
                        }}
                      />
                    </ErrorBoundary>
                  )}
                </div>
              </div>
            </div>
          )}
        </WorkspaceProvider>
      </SettingsProvider>
    </ActionTooltipProvider>
  );
}

export default App;
