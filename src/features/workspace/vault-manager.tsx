import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Check,
  FolderSearch,
  MoreHorizontal,
  Settings,
  X,
} from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import { Button } from "@/components/ui/button";
import {
  useSettingsController,
  useSettingsSelector,
} from "@/features/settings/use-settings";
import {
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import { useBackdropDismiss } from "@/hooks/use-backdrop-dismiss";
import {
  formatModShortcut,
  IS_MAC_OVERLAY,
  resolvePlatformKind,
} from "@/lib/platform";
import {
  folderDisplayName,
  isSameVaultPath,
  parentDirectoryOfVaultPath,
} from "@/lib/tree-utils";
import { cn } from "@/lib/utils";

function revealFolderKey():
  | "vault.revealInFinder"
  | "vault.revealInExplorer"
  | "vault.revealInFileManager" {
  const kind = resolvePlatformKind();
  if (kind === "mac") return "vault.revealInFinder";
  if (kind === "windows") return "vault.revealInExplorer";
  return "vault.revealInFileManager";
}

function joinPreviewPath(parentDir: string, vaultName: string): string {
  const useBackslash = parentDir.includes("\\") && !parentDir.includes("/");
  const sep = useBackslash ? "\\" : "/";
  const trimmedParent = parentDir.replace(/[\\/]+$/, "");
  return `${trimmedParent}${sep}${vaultName}`;
}

interface RowMenuPosition {
  path: string;
  top: number;
  left: number;
}

const HEADER_ICON_BTN_CLASS =
  "size-7 shrink-0 text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]";

function VaultRowMenuItem({
  icon: Icon,
  label,
  onSelect,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onSelect: () => void;
}) {
  const handledOnPointerRef = useRef(false);

  return (
    <button
      type="button"
      role="menuitem"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        handledOnPointerRef.current = true;
        onSelect();
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (handledOnPointerRef.current) {
          handledOnPointerRef.current = false;
          return;
        }
        onSelect();
      }}
      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors select-none hover:bg-accent active:bg-accent/80"
    >
      <Icon className="pointer-events-none size-3.5 shrink-0 text-muted-foreground" />
      <span className="pointer-events-none min-w-0 flex-1 truncate">
        {label}
      </span>
    </button>
  );
}

export function VaultManagerView({
  mode,
  onClose,
}: {
  mode: "standalone" | "modal";
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const settings = useSettingsController();
  const { currentVersion, hasAvailableUpdate } = useSettingsSelector((s) => ({
    currentVersion: s.updater.currentVersion,
    hasAvailableUpdate: Boolean(
      s.updater.status === "available" && s.updater.available,
    ),
  }));

  const workspace = useWorkspaceController();
  const { currentVaultPath, recentVaults, error } = useWorkspaceSelector(
    (s) => ({
      currentVaultPath: s.vaultInfo?.path ?? null,
      recentVaults: s.recentVaults,
      error: s.error,
    }),
  );

  const [subview, setSubview] = useState<"actions" | "create">("actions");
  const [newVaultName, setNewVaultName] = useState("");
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [rowMenu, setRowMenu] = useState<RowMenuPosition | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!rowMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setRowMenu(null);
      }
    };
    const onResize = () => setRowMenu(null);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onResize);
    };
  }, [rowMenu]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (rowMenu) {
        event.preventDefault();
        event.stopPropagation();
        setRowMenu(null);
        return;
      }
      if (subview === "create") {
        event.preventDefault();
        event.stopPropagation();
        workspace.setError(null);
        setSubview("actions");
        return;
      }
      if (mode === "modal" && onClose) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, onClose, rowMenu, subview, workspace]);

  const openMenuAtCoords = useCallback((path: string, x: number, y: number) => {
    const menuWidth = 216;
    const menuHeight = 84;
    const viewportWidth =
      typeof window !== "undefined" ? window.innerWidth : 1024;
    const viewportHeight =
      typeof window !== "undefined" ? window.innerHeight : 768;
    const clampedLeft = Math.max(8, Math.min(x, viewportWidth - menuWidth - 8));
    const clampedTop =
      y + menuHeight + 8 > viewportHeight ? Math.max(8, y - menuHeight) : y;
    setRowMenu({ path, top: clampedTop, left: clampedLeft });
  }, []);

  const handleToggleRowButtonMenu = useCallback(
    (path: string, event: ReactMouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (rowMenu?.path === path) {
        setRowMenu(null);
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      openMenuAtCoords(path, rect.right - 180, rect.bottom + 4);
    },
    [openMenuAtCoords, rowMenu?.path],
  );

  const handleRowContextMenu = useCallback(
    (path: string, event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      openMenuAtCoords(path, event.clientX, event.clientY);
    },
    [openMenuAtCoords],
  );

  const displayedVaults = useMemo(
    () =>
      currentVaultPath &&
      !recentVaults.some((p) => isSameVaultPath(p, currentVaultPath))
        ? [currentVaultPath, ...recentVaults]
        : recentVaults,
    [currentVaultPath, recentVaults],
  );

  const handleSelectVault = useCallback(
    async (path: string) => {
      setRowMenu(null);
      if (isSameVaultPath(currentVaultPath, path)) {
        onClose?.();
        return;
      }
      const opened = await workspace.openVault(path);
      if (opened) {
        onClose?.();
      }
    },
    [currentVaultPath, onClose, workspace],
  );

  const handleOpenExistingFolder = useCallback(async () => {
    setRowMenu(null);
    const opened = await workspace.pickAndOpenFolder();
    if (opened) {
      onClose?.();
    }
  }, [onClose, workspace]);

  const handleEnterCreate = useCallback(() => {
    setRowMenu(null);
    workspace.setError(null);
    setParentDir(
      (prev) =>
        prev ??
        parentDirectoryOfVaultPath(currentVaultPath ?? recentVaults[0] ?? null),
    );
    setSubview("create");
    requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });
  }, [currentVaultPath, recentVaults, workspace]);

  const handleExitCreate = useCallback(() => {
    if (creating) return;
    workspace.setError(null);
    setSubview("actions");
  }, [creating, workspace]);

  const handleBrowseLocation = useCallback(async () => {
    const picked = await workspace.pickDirectory();
    if (picked) {
      setParentDir(picked);
      if (!nameInputRef.current?.value.trim()) {
        requestAnimationFrame(() => {
          nameInputRef.current?.focus();
        });
      }
    }
  }, [workspace]);

  const trimmedName = newVaultName.trim();
  const previewPath = useMemo(
    () =>
      trimmedName && parentDir ? joinPreviewPath(parentDir, trimmedName) : null,
    [parentDir, trimmedName],
  );

  const handleSubmitCreate = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (creating) return;
      if (!trimmedName) {
        workspace.setError(t("vault.vaultNameRequired"));
        nameInputRef.current?.focus();
        return;
      }

      let targetParent = parentDir;
      if (!targetParent) {
        const picked = await workspace.pickDirectory();
        if (!picked) {
          if (!workspace.getState().error) {
            workspace.setError(t("vault.locationRequired"));
          }
          return;
        }
        setParentDir(picked);
        targetParent = picked;
      }

      setCreating(true);
      try {
        const created = await workspace.createVault(targetParent, trimmedName);
        if (created) {
          setNewVaultName("");
          setSubview("actions");
          onClose?.();
        }
      } finally {
        setCreating(false);
      }
    },
    [creating, onClose, parentDir, t, trimmedName, workspace],
  );

  const handleRevealVault = useCallback(
    (path: string) => {
      setRowMenu(null);
      workspace.revealVaultInFileManager(path);
    },
    [workspace],
  );

  const handleRemoveFromList = useCallback(
    async (path: string) => {
      setRowMenu(null);
      const removed = await workspace.removeRecentVault(path);
      if (!removed) return;
      if (!workspace.getState().vaultInfo) {
        onClose?.();
      }
    },
    [onClose, workspace],
  );

  const isStandalone = mode === "standalone";

  return (
    <div
      className={cn(
        "relative flex overflow-hidden",
        isStandalone
          ? "h-screen w-full bg-background text-foreground"
          : "h-[min(520px,84vh)] w-full max-w-[760px] rounded-2xl border bg-popover text-popover-foreground shadow-2xl",
      )}
      role={isStandalone ? undefined : "dialog"}
      aria-modal={isStandalone ? undefined : "true"}
      aria-label={isStandalone ? undefined : t("vault.managerTitle")}
    >
      {isStandalone && IS_MAC_OVERLAY && (
        <div
          data-tauri-drag-region
          className="print-hide fixed inset-x-0 top-0 z-10 h-10"
        />
      )}

      <aside
        className={cn(
          "flex shrink-0 flex-col border-r select-none",
          isStandalone ? "w-72 bg-sidebar" : "w-64 bg-sidebar/65",
        )}
      >
        <div
          data-tauri-drag-region={
            isStandalone && IS_MAC_OVERLAY ? "" : undefined
          }
          className={cn(
            "shrink-0",
            isStandalone && IS_MAC_OVERLAY ? "h-11" : "h-3",
          )}
        />

        {displayedVaults.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-5 pb-6 text-center text-xs leading-relaxed text-muted-foreground">
            {t("vault.emptyList")}
          </div>
        ) : (
          <div
            onScroll={() => {
              if (rowMenu) setRowMenu(null);
            }}
            className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3"
          >
            {displayedVaults.map((path) => {
              const name = folderDisplayName(path);
              const isActive = isSameVaultPath(currentVaultPath, path);
              const isMenuOpen = rowMenu?.path === path;
              return (
                <div
                  key={path}
                  onContextMenu={(event) => handleRowContextMenu(path, event)}
                  className={cn(
                    "group flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors hover:bg-sidebar-accent/75",
                    (isActive || isMenuOpen) && "bg-sidebar-accent/60",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelectVault(path)}
                    className="flex min-w-0 flex-1 flex-col rounded px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {name}
                      </span>
                      {isActive && (
                        <Check className="size-3.5 shrink-0 text-primary" />
                      )}
                    </span>
                    <span
                      title={path}
                      className="truncate text-[11px] text-muted-foreground"
                    >
                      {path}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-label={t("vault.moreActions", { name })}
                    aria-expanded={isMenuOpen}
                    onClick={(event) => handleToggleRowButtonMenu(path, event)}
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground",
                      isMenuOpen && "bg-foreground/[0.08] text-foreground",
                    )}
                  >
                    <MoreHorizontal className="size-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </aside>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="absolute top-2.5 right-3 z-20 flex items-center gap-1">
          {isStandalone ? (
            <ActionTooltip
              label={t("app.preferences")}
              shortcut={formatModShortcut(",")}
              align="end"
            >
              <Button
                variant="ghost"
                size="icon"
                className={cn("relative", HEADER_ICON_BTN_CLASS)}
                aria-label={t("app.preferences")}
                onClick={() =>
                  settings.openSettings(
                    hasAvailableUpdate ? "updates" : "general",
                  )
                }
              >
                <Settings className="size-4" />
                {hasAvailableUpdate && (
                  <span className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-background" />
                )}
              </Button>
            </ActionTooltip>
          ) : (
            onClose && (
              <Button
                variant="ghost"
                size="icon"
                className="size-8 text-muted-foreground hover:text-foreground"
                aria-label={t("vault.closeManager")}
                onClick={onClose}
              >
                <X className="size-4" />
              </Button>
            )
          )}
        </div>

        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-8 py-6">
          {subview === "actions" ? (
            <div className="flex w-full max-w-[440px] flex-col items-center">
              <div className="flex flex-col items-center gap-2 text-center">
                <img
                  src="/logo.svg"
                  alt={t("app.brand")}
                  className="size-16 rounded-2xl shadow-sm"
                />
                <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-foreground">
                  {t("app.brand")}
                </h1>
                <p className="text-xs text-muted-foreground">
                  {t("vault.versionLabel", { version: currentVersion })}
                </p>
              </div>

              <div className="mt-8 w-full divide-y overflow-hidden rounded-xl border bg-card/45">
                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-sm font-medium text-foreground">
                      {t("vault.createHeading")}
                    </span>
                    <span className="block text-xs leading-relaxed text-muted-foreground">
                      {t("vault.createDescription")}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="min-w-20 shrink-0"
                    onClick={handleEnterCreate}
                  >
                    {t("vault.createAction")}
                  </Button>
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-sm font-medium text-foreground">
                      {t("vault.openHeading")}
                    </span>
                    <span className="block text-xs leading-relaxed text-muted-foreground">
                      {t("vault.openDescription")}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-w-20 shrink-0"
                    onClick={() => void handleOpenExistingFolder()}
                  >
                    {t("vault.openAction")}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(event) => void handleSubmitCreate(event)}
              className="w-full max-w-[440px] space-y-4"
            >
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={handleExitCreate}
                  className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 -ml-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ArrowLeft className="size-3.5" />
                  <span>{t("vault.backToActions")}</span>
                </button>
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  {t("vault.createHeading")}
                </h2>
              </div>

              <div className="divide-y overflow-hidden rounded-xl border bg-card/45">
                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <label
                      htmlFor="inkstone-new-vault-name"
                      className="block text-sm font-medium text-foreground"
                    >
                      {t("vault.vaultNameLabel")}
                    </label>
                    <span className="block text-xs text-muted-foreground">
                      {t("vault.vaultNameDescription")}
                    </span>
                  </div>
                  <input
                    ref={nameInputRef}
                    id="inkstone-new-vault-name"
                    type="text"
                    value={newVaultName}
                    onChange={(event) => {
                      setNewVaultName(event.target.value);
                      if (error) workspace.setError(null);
                    }}
                    placeholder={t("vault.vaultNamePlaceholder")}
                    autoFocus
                    spellCheck={false}
                    className="h-8 w-44 shrink-0 rounded-lg border bg-background/80 px-2.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-sm font-medium text-foreground">
                      {t("vault.locationLabel")}
                    </span>
                    {parentDir ? (
                      <span
                        title={parentDir}
                        className="block truncate font-mono text-[11px] text-muted-foreground"
                      >
                        {parentDir}
                      </span>
                    ) : (
                      <span className="block text-xs text-muted-foreground">
                        {t("vault.locationDescription")}
                      </span>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-w-20 shrink-0"
                    onClick={() => void handleBrowseLocation()}
                  >
                    {t("vault.browseAction")}
                  </Button>
                </div>
              </div>

              {previewPath && (
                <p className="px-1 text-xs leading-relaxed break-all text-muted-foreground">
                  {t("vault.willCreateAt", { path: previewPath })}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleExitCreate}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="min-w-20"
                  disabled={creating}
                >
                  {creating
                    ? t("vault.creatingAction")
                    : t("vault.createAction")}
                </Button>
              </div>
            </form>
          )}

          {error && (
            <p
              role="alert"
              className="mt-4 w-full max-w-[440px] rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2 text-xs break-words text-destructive"
            >
              {error}
            </p>
          )}
        </div>
      </div>

      {rowMenu &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-tauri-drag-region="false"
            style={{ top: rowMenu.top, left: rowMenu.left }}
            className="print-hide fixed z-[80] w-52 rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-xl select-none"
          >
            <VaultRowMenuItem
              icon={FolderSearch}
              label={t(revealFolderKey())}
              onSelect={() => handleRevealVault(rowMenu.path)}
            />
            <VaultRowMenuItem
              icon={X}
              label={t("vault.removeFromList")}
              onSelect={() => void handleRemoveFromList(rowMenu.path)}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}

export function VaultManagerModal({ onClose }: { onClose: () => void }) {
  const backdropDismiss = useBackdropDismiss(onClose);

  return (
    <div
      className="print-hide fixed inset-0 z-[60] flex items-center justify-center bg-black/35 p-6"
      onPointerDown={backdropDismiss.onPointerDown}
      onClick={backdropDismiss.onClick}
    >
      <VaultManagerView mode="modal" onClose={onClose} />
    </div>
  );
}
