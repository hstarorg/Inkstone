import { lazy, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  ArrowDownAZ,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  FilePlus,
  FolderPlus,
  Search,
  Settings,
} from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import { LazyOverlayBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { UpdateBanner } from "@/features/settings/update-banner";
import {
  useSettingsController,
  useSettingsInstallUpdate,
  useSettingsSelector,
} from "@/features/settings/use-settings";
import { FileTree, type FileTreeHandle } from "@/features/sidebar/file-tree";
import { useSidebarResize } from "@/features/sidebar/use-sidebar-resize";
import { VaultSwitcher } from "@/features/sidebar/vault-switcher";
import { DEFAULT_SIDEBAR_WIDTH } from "@/features/workspace/layout-controller";
import {
  useLayoutController,
  useLayoutSelector,
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import { formatModShortcut } from "@/lib/platform";
import { joinVaultDiskPath } from "@/lib/markdown";
import { resolveParentDirectory, sortTreeNodes } from "@/lib/tree-utils";
import { cn } from "@/lib/utils";

const ImageLightboxDialog = lazy(() =>
  import("@/components/image-lightbox-dialog").then((mod) => ({
    default: mod.ImageLightboxDialog,
  })),
);

const SIDEBAR_ICON_BTN_CLASS =
  "size-7 shrink-0 text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:bg-sidebar-accent/80";

export function WorkspaceSidebar({
  hasTrafficLightInset,
  onCreatedNoteFocus,
}: {
  hasTrafficLightInset: boolean;
  onCreatedNoteFocus: () => void;
}) {
  const { t } = useTranslation();
  const fileTreeRef = useRef<FileTreeHandle>(null);
  const [previewImage, setPreviewImage] = useState<{
    src: string;
    label: string;
  } | null>(null);

  const settings = useSettingsController();
  const installUpdate = useSettingsInstallUpdate();
  const { settingsOpen, updaterState } = useSettingsSelector((s) => ({
    settingsOpen: s.settingsOpen,
    updaterState: s.updater,
  }));
  const hasDismissedUpdate = Boolean(
    updaterState.available &&
    updaterState.status === "available" &&
    updaterState.dismissedVersion === updaterState.available.version,
  );

  const layout = useLayoutController();
  const {
    sidebarOpen,
    sidebarWidth,
    resizingSidebar,
    zenMode,
    anyFolderExpanded,
    fileTreeSort,
    inlineCreate,
  } = useLayoutSelector((s) => ({
    sidebarOpen: s.sidebarOpen,
    sidebarWidth: s.sidebarWidth,
    resizingSidebar: s.resizingSidebar,
    zenMode: s.zenMode,
    anyFolderExpanded: s.anyFolderExpanded,
    fileTreeSort: s.fileTreeSort,
    inlineCreate: s.inlineCreate,
  }));

  const workspace = useWorkspaceController();
  const { vaultInfo, recentVaults, tree, activeDocPath } = useWorkspaceSelector(
    (s) => ({
      vaultInfo: s.vaultInfo,
      recentVaults: s.recentVaults,
      tree: s.tree,
      activeDocPath:
        s.pendingOpenPath ??
        (s.activeTabPath ? (s.tabs[s.activeTabPath]?.path ?? null) : null),
    }),
  );

  useSidebarResize(resizingSidebar, layout);

  const handlePreviewImage = useCallback(
    (relPath: string) => {
      if (!vaultInfo || !relPath) return;
      const absPath = joinVaultDiskPath(vaultInfo.path, relPath);
      setPreviewImage({
        src: convertFileSrc(absPath),
        label: relPath,
      });
    },
    [vaultInfo],
  );

  const sortedTree = useMemo(
    () => sortTreeNodes(tree, fileTreeSort),
    [tree, fileTreeSort],
  );

  const hasFolders = useMemo(
    () => sortedTree.some((node) => node.kind === "folder"),
    [sortedTree],
  );

  const defaultParentDir = useMemo(
    () => resolveParentDirectory(activeDocPath),
    [activeDocPath],
  );

  const handleCommitCreate = useCallback(
    async (parentDir: string, kind: "file" | "folder", name: string) => {
      layout.setInlineCreate(null);
      const createdNote = await workspace.createEntry(parentDir, kind, name);
      if (createdNote) {
        onCreatedNoteFocus();
      }
    },
    [layout, onCreatedNoteFocus, workspace],
  );

  if (!vaultInfo || zenMode || !sidebarOpen) {
    return null;
  }

  return (
    <aside
      style={{ width: sidebarWidth }}
      className="relative z-40 flex shrink-0 flex-col border-r bg-sidebar select-none"
    >
      <div
        data-tauri-drag-region="deep"
        className={cn(
          "flex h-10 items-center justify-end border-b pr-2",
          hasTrafficLightInset ? "pl-20" : "pl-2",
        )}
      >
        <div
          data-tauri-drag-region="false"
          className="flex h-full items-center gap-1"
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
                layout.setInlineCreate({
                  parentDir: defaultParentDir,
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
                layout.setInlineCreate({
                  parentDir: defaultParentDir,
                  kind: "folder",
                })
              }
            >
              <FolderPlus className="size-3.5" />
            </Button>
          </ActionTooltip>
          <ActionTooltip
            label={
              fileTreeSort === "name"
                ? t("app.sortByName")
                : t("app.sortByModified")
            }
          >
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                SIDEBAR_ICON_BTN_CLASS,
                fileTreeSort === "modified" &&
                  "bg-sidebar-accent/70 text-sidebar-accent-foreground",
              )}
              aria-label={
                fileTreeSort === "name"
                  ? t("app.sortByName")
                  : t("app.sortByModified")
              }
              onClick={layout.toggleFileTreeSort}
            >
              {fileTreeSort === "name" ? (
                <ArrowDownAZ className="size-3.5" />
              ) : (
                <Clock className="size-3.5" />
              )}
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
      </div>

      <div className="px-2 pt-2 pb-1">
        <ActionTooltip
          label={t("app.searchNotesTooltip")}
          shortcut={formatModShortcut("K")}
        >
          <button
            type="button"
            onClick={() => layout.setSearchOpen(true)}
            className="group flex w-full items-center gap-2 rounded-md border bg-background/70 px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-sidebar-ring/35 hover:bg-background hover:text-foreground active:bg-sidebar-accent/50"
          >
            <Search className="size-3.5 transition-colors group-hover:text-foreground" />
            <span className="flex-1 text-left">{t("app.searchNotes")}</span>
            <kbd className="rounded bg-muted px-1 py-0.5 text-[10px]">
              {formatModShortcut("K")}
            </kbd>
          </button>
        </ActionTooltip>
      </div>

      <FileTree
        ref={fileTreeRef}
        key={vaultInfo.path}
        nodes={sortedTree}
        activePath={activeDocPath}
        inlineCreate={inlineCreate}
        onAnyExpandedChange={layout.setAnyFolderExpanded}
        onCancelCreate={() => layout.setInlineCreate(null)}
        onCommitCreate={(parentDir, kind, name) =>
          void handleCommitCreate(parentDir, kind, name)
        }
        onSelectFile={(path, options) =>
          void workspace.openDocument(path, options)
        }
        onPreviewImage={handlePreviewImage}
        onStartCreateInFolder={(parentDir, kind) =>
          layout.setInlineCreate({ parentDir, kind })
        }
        onRename={(oldPath, newName, isFolder) =>
          void workspace.renameEntry(oldPath, newName, isFolder)
        }
        onMove={(oldPath, targetFolder) =>
          void workspace.moveEntry(oldPath, targetFolder)
        }
        onDelete={workspace.requestDeleteEntry}
        onReveal={workspace.revealEntry}
        onCopyFullPath={(path) => void workspace.copyFullPath(path)}
      />

      <UpdateBanner
        state={updaterState}
        onInstall={installUpdate}
        onDownloadPage={settings.openReleasePage}
        onDismiss={settings.dismissUpdateBanner}
      />

      <div className="print-hide flex h-10 shrink-0 items-center justify-between gap-1 border-t px-2">
        <VaultSwitcher
          current={vaultInfo}
          recentVaults={recentVaults}
          onSwitchVault={(targetPath) => void workspace.openVault(targetPath)}
          onManageVaults={layout.openVaultManager}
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
              "relative",
              SIDEBAR_ICON_BTN_CLASS,
              settingsOpen &&
                "bg-sidebar-accent text-sidebar-accent-foreground",
            )}
            aria-label={t("app.preferences")}
            onClick={() =>
              settings.openSettings(hasDismissedUpdate ? "updates" : "general")
            }
          >
            <Settings className="size-4" />
            {hasDismissedUpdate && (
              <span className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-sidebar" />
            )}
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
          layout.setResizingSidebar(true);
        }}
        onDoubleClick={() => layout.setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
        className={cn(
          "print-hide absolute top-0 right-[-2px] bottom-0 z-30 w-1 cursor-col-resize transition-colors hover:bg-primary/45",
          resizingSidebar && "bg-primary/60",
        )}
      />

      {previewImage !== null && (
        <LazyOverlayBoundary
          resetKey={previewImage.src}
          onClose={() => setPreviewImage(null)}
        >
          <ImageLightboxDialog
            open
            src={previewImage.src}
            alt={previewImage.label}
            caption={previewImage.label}
            monoCaption
            onClose={() => setPreviewImage(null)}
          />
        </LazyOverlayBoundary>
      )}
    </aside>
  );
}
