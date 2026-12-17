import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronUp, FolderOpen, FolderSearch } from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import { cn } from "@/lib/utils";
import type { VaultInfo } from "@/lib/vault";

function folderName(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path;
}

function revealFolderKey():
  | "vault.revealInFinder"
  | "vault.revealInExplorer"
  | "vault.revealInFileManager" {
  const platform = navigator.platform || "";
  if (/Mac/i.test(platform)) return "vault.revealInFinder";
  if (/Win/i.test(platform)) return "vault.revealInExplorer";
  return "vault.revealInFileManager";
}

export function VaultSwitcher({
  current,
  recentVaults,
  onSwitchVault,
  onPickFolder,
  onRevealCurrent,
}: {
  current: VaultInfo;
  recentVaults: string[];
  onSwitchVault: (path: string) => void;
  onPickFolder: () => void;
  onRevealCurrent: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <ActionTooltip
        label={t("vault.switchFolder")}
        subtitle={current.path}
        side="top"
        align="start"
        disabled={open}
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className={cn(
            "group flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:bg-sidebar-accent/80",
            open && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <img src="/logo.svg" alt="" className="size-4.5 shrink-0 rounded" />
          <span className="min-w-0 flex-1 truncate text-xs font-semibold">
            {current.name}
          </span>
          <ChevronUp
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-sidebar-foreground",
              open && "text-sidebar-foreground",
            )}
          />
        </button>
      </ActionTooltip>

      {open && (
        <div
          role="menu"
          data-tauri-drag-region="false"
          className="absolute bottom-10 left-0 z-50 w-64 rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-xl"
        >
          <div className="px-2 py-1 text-[10px] font-medium text-muted-foreground">
            {t("vault.recentFolders")}
          </div>
          <div className="max-h-56 overflow-y-auto">
            {recentVaults.map((path) => {
              const isCurrent = path === current.path;
              return (
                <button
                  key={path}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    if (!isCurrent) onSwitchVault(path);
                  }}
                  className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent"
                >
                  <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
                    {isCurrent && <Check className="size-3.5 text-primary" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">
                      {folderName(path)}
                    </span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {path}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onPickFolder();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent"
          >
            <FolderOpen className="size-3.5 text-muted-foreground" />
            <span>{t("vault.openAnotherFolder")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onRevealCurrent();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent"
          >
            <FolderSearch className="size-3.5 text-muted-foreground" />
            <span>{t(revealFolderKey())}</span>
          </button>
        </div>
      )}
    </div>
  );
}
