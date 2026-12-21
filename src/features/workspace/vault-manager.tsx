import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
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
import { CompactInput } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
  useSettingsController,
  useSettingsSelector,
} from "@/features/settings/use-settings";
import {
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import {
  formatModShortcut,
  IS_MAC_OVERLAY,
  revealInFileManagerKey,
} from "@/lib/platform";
import {
  folderDisplayName,
  isSameVaultPath,
  parentDirectoryOfVaultPath,
} from "@/lib/tree-utils";
import { cn } from "@/lib/utils";

function joinPreviewPath(parentDir: string, vaultName: string): string {
  const useBackslash = parentDir.includes("\\") && !parentDir.includes("/");
  const sep = useBackslash ? "\\" : "/";
  const trimmedParent = parentDir.replace(/[\\/]+$/, "");
  return `${trimmedParent}${sep}${vaultName}`;
}

const HEADER_ICON_BTN_CLASS =
  "size-7 shrink-0 text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]";

export function VaultManagerView({
  mode,
  onClose,
  escapeInterceptRef,
}: {
  mode: "standalone" | "modal";
  onClose?: () => void;
  escapeInterceptRef?: RefObject<(() => boolean) | null>;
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
  const [formError, setFormError] = useState<string | null>(null);
  const [switchingPath, setSwitchingPath] = useState<string | null>(null);
  const [openRowMenuPath, setOpenRowMenuPath] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const submittingCreateRef = useRef(false);

  useEffect(() => {
    if (!escapeInterceptRef) return;
    escapeInterceptRef.current = () => {
      if (subview === "create") {
        if (!creating) {
          setFormError(null);
          workspace.setError(null);
          setSubview("actions");
        }
        return true;
      }
      return false;
    };
    return () => {
      escapeInterceptRef.current = null;
    };
  }, [creating, escapeInterceptRef, subview, workspace]);

  useEffect(() => {
    if (mode !== "standalone" || subview !== "create") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || creating) return;
      event.preventDefault();
      setFormError(null);
      workspace.setError(null);
      setSubview("actions");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [creating, mode, subview, workspace]);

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
      if (switchingPath !== null) return;
      setOpenRowMenuPath(null);
      if (isSameVaultPath(currentVaultPath, path)) {
        onClose?.();
        return;
      }
      setSwitchingPath(path);
      try {
        const opened = await workspace.openVault(path);
        if (opened) {
          onClose?.();
        }
      } finally {
        setSwitchingPath(null);
      }
    },
    [currentVaultPath, onClose, switchingPath, workspace],
  );

  const handleOpenExistingFolder = useCallback(async () => {
    setOpenRowMenuPath(null);
    const opened = await workspace.pickAndOpenFolder();
    if (opened) {
      onClose?.();
    }
  }, [onClose, workspace]);

  const handleEnterCreate = useCallback(() => {
    setOpenRowMenuPath(null);
    setFormError(null);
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
    setFormError(null);
    workspace.setError(null);
    setSubview("actions");
  }, [creating, workspace]);

  const handleBrowseLocation = useCallback(async () => {
    if (creating || submittingCreateRef.current) return;
    const picked = await workspace.pickDirectory();
    if (picked) {
      setParentDir(picked);
      setFormError(null);
      if (!nameInputRef.current?.value.trim()) {
        requestAnimationFrame(() => {
          nameInputRef.current?.focus();
        });
      }
    }
  }, [creating, workspace]);

  const trimmedName = newVaultName.trim();
  const previewPath = useMemo(
    () =>
      trimmedName && parentDir ? joinPreviewPath(parentDir, trimmedName) : null,
    [parentDir, trimmedName],
  );

  const handleSubmitCreate = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (creating || submittingCreateRef.current) return;
      if (!trimmedName) {
        setFormError(t("vault.vaultNameRequired"));
        nameInputRef.current?.focus();
        return;
      }

      submittingCreateRef.current = true;
      try {
        let targetParent = parentDir;
        if (!targetParent) {
          const picked = await workspace.pickDirectory();
          if (!picked) {
            if (!workspace.getState().error) {
              setFormError(t("vault.locationRequired"));
            }
            return;
          }
          setParentDir(picked);
          targetParent = picked;
        }

        setFormError(null);
        setCreating(true);
        const created = await workspace.createVault(targetParent, trimmedName);
        if (created) {
          setNewVaultName("");
          setSubview("actions");
          onClose?.();
        }
      } finally {
        submittingCreateRef.current = false;
        setCreating(false);
      }
    },
    [creating, onClose, parentDir, t, trimmedName, workspace],
  );

  const handleRevealVault = useCallback(
    (path: string) => {
      setOpenRowMenuPath(null);
      workspace.revealVaultInFileManager(path);
    },
    [workspace],
  );

  const handleRemoveFromList = useCallback(
    async (path: string) => {
      setOpenRowMenuPath(null);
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
          : "h-full w-full bg-popover text-popover-foreground",
      )}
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
          <div className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3">
            {displayedVaults.map((path) => {
              const name = folderDisplayName(path);
              const isActive = isSameVaultPath(currentVaultPath, path);
              const isMenuOpen = openRowMenuPath === path;
              return (
                <div
                  key={path}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setOpenRowMenuPath(path);
                  }}
                  className="group relative flex items-center"
                >
                  <button
                    type="button"
                    disabled={switchingPath !== null}
                    onClick={() => void handleSelectVault(path)}
                    className={cn(
                      "flex min-w-0 flex-1 flex-col rounded-lg py-2 pr-9 pl-3 text-left transition-colors outline-none hover:bg-sidebar-accent/75 active:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60",
                      (isActive || isMenuOpen) && "bg-sidebar-accent/60",
                    )}
                  >
                    <span className="pointer-events-none flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {name}
                      </span>
                      {isActive && (
                        <Check className="size-3.5 shrink-0 text-primary" />
                      )}
                    </span>
                    <span className="pointer-events-none truncate text-[11px] text-muted-foreground">
                      {path}
                    </span>
                  </button>

                  <DropdownMenu
                    open={isMenuOpen}
                    onOpenChange={(nextOpen) => {
                      setOpenRowMenuPath(nextOpen ? path : null);
                    }}
                  >
                    <DropdownMenuTrigger
                      aria-label={t("vault.moreActions", { name })}
                      className={cn(
                        "absolute right-1.5 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
                        isMenuOpen && "bg-foreground/[0.08] text-foreground",
                      )}
                    >
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      sideOffset={4}
                      data-tauri-drag-region="false"
                      className="w-52 rounded-xl p-1.5 text-xs shadow-xl"
                    >
                      <DropdownMenuItem
                        onClick={() => handleRevealVault(path)}
                        className="cursor-pointer gap-2 rounded-lg px-2.5 py-1.5 text-xs"
                      >
                        <FolderSearch className="size-3.5 text-muted-foreground" />
                        <span className="truncate">
                          {t(revealInFileManagerKey("vault"))}
                        </span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => void handleRemoveFromList(path)}
                        className="cursor-pointer gap-2 rounded-lg px-2.5 py-1.5 text-xs"
                      >
                        <X className="size-3.5 text-muted-foreground" />
                        <span className="truncate">
                          {t("vault.removeFromList")}
                        </span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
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
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={creating}
                  onClick={handleExitCreate}
                  className="-ml-1.5 gap-1.5 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground"
                >
                  <ArrowLeft className="size-3.5" />
                  <span>{t("vault.backToActions")}</span>
                </Button>
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  {t("vault.createHeading")}
                </h2>
              </div>

              <div className="divide-y overflow-hidden rounded-xl border bg-card/45">
                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <Label
                      htmlFor="inkstone-new-vault-name"
                      className="text-sm font-medium text-foreground"
                    >
                      {t("vault.vaultNameLabel")}
                    </Label>
                    <span className="block text-xs text-muted-foreground">
                      {t("vault.vaultNameDescription")}
                    </span>
                  </div>
                  <CompactInput
                    ref={nameInputRef}
                    id="inkstone-new-vault-name"
                    type="text"
                    disabled={creating}
                    value={newVaultName}
                    onChange={(event) => {
                      setNewVaultName(event.target.value);
                      if (formError) setFormError(null);
                      if (error) workspace.setError(null);
                    }}
                    placeholder={t("vault.vaultNamePlaceholder")}
                    autoFocus
                    spellCheck={false}
                    className="h-8 w-44 shrink-0"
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
                    disabled={creating}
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
                  disabled={creating}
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

          {(formError || error) && (
            <p
              role="alert"
              className="mt-4 w-full max-w-[440px] rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2 text-xs break-words text-destructive"
            >
              {formError ?? error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function VaultManagerModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const escapeInterceptRef = useRef<(() => boolean) | null>(null);

  return (
    <Dialog
      open
      onOpenChange={(nextOpen, eventDetails) => {
        if (!nextOpen) {
          if (
            eventDetails.reason === "escape-key" &&
            escapeInterceptRef.current?.()
          ) {
            eventDetails.cancel();
            return;
          }
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-label={t("vault.managerTitle")}
        className="print-hide flex h-[min(520px,84vh)] w-full max-w-[760px] gap-0 overflow-hidden rounded-2xl border p-0 shadow-2xl sm:max-w-[760px]"
      >
        <VaultManagerView
          mode="modal"
          onClose={onClose}
          escapeInterceptRef={escapeInterceptRef}
        />
      </DialogContent>
    </Dialog>
  );
}
