import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronsUpDown } from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import { folderDisplayName, isSameVaultPath } from "@/lib/tree-utils";
import { cn } from "@/lib/utils";
import type { VaultInfo } from "@/lib/vault";

function VaultMenuItem({
  title,
  onSelect,
  className,
  children,
}: {
  title?: string;
  onSelect: () => void;
  className: string;
  children: ReactNode;
}) {
  const handledOnPointerRef = useRef(false);

  return (
    <button
      type="button"
      role="menuitem"
      title={title}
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
      className={className}
    >
      {children}
    </button>
  );
}

export function VaultSwitcher({
  current,
  recentVaults,
  onSwitchVault,
  onManageVaults,
}: {
  current: VaultInfo;
  recentVaults: string[];
  onSwitchVault: (path: string) => void;
  onManageVaults: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const path of recentVaults) {
      const name = folderDisplayName(path);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const dupes = new Set<string>();
    for (const [name, count] of counts) {
      if (count > 1) dupes.add(name);
    }
    return dupes;
  }, [recentVaults]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const vaultsToShow = useMemo(
    () =>
      recentVaults.some((p) => isSameVaultPath(p, current.path))
        ? recentVaults
        : [current.path, ...recentVaults],
    [current.path, recentVaults],
  );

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
          <ChevronsUpDown
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-sidebar-foreground",
              open && "text-sidebar-foreground",
            )}
          />
          <span className="min-w-0 flex-1 truncate text-xs font-semibold">
            {current.name}
          </span>
        </button>
      </ActionTooltip>

      {open && (
        <div
          role="menu"
          data-tauri-drag-region="false"
          className="absolute bottom-10 left-0 z-50 w-56 rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-xl select-none"
        >
          <div className="max-h-56 overflow-y-auto">
            {vaultsToShow.map((path) => {
              const isCurrent = isSameVaultPath(path, current.path);
              const name = folderDisplayName(path);
              const showPathHint = duplicateNames.has(name);
              return (
                <VaultMenuItem
                  key={path}
                  title={path}
                  onSelect={() => {
                    setOpen(false);
                    if (!isCurrent) onSwitchVault(path);
                  }}
                  className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent active:bg-accent/80"
                >
                  <span className="pointer-events-none mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
                    {isCurrent && <Check className="size-3.5 text-primary" />}
                  </span>
                  <span className="pointer-events-none min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">
                      {name}
                    </span>
                    {showPathHint && (
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {path}
                      </span>
                    )}
                  </span>
                </VaultMenuItem>
              );
            })}
          </div>
          <div className="my-1 h-px bg-border" />
          <VaultMenuItem
            onSelect={() => {
              setOpen(false);
              onManageVaults();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent active:bg-accent/80"
          >
            <span className="pointer-events-none size-3.5 shrink-0" />
            <span className="pointer-events-none truncate">
              {t("vault.manageVaults")}
            </span>
          </VaultMenuItem>
        </div>
      )}
    </div>
  );
}
