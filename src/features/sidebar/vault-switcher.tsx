import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronsUpDown } from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { folderDisplayName, isSameVaultPath } from "@/lib/tree-utils";
import { cn } from "@/lib/utils";
import type { VaultInfo } from "@/lib/vault";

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

  const vaultsToShow = useMemo(
    () =>
      recentVaults.some((p) => isSameVaultPath(p, current.path))
        ? recentVaults
        : [current.path, ...recentVaults],
    [current.path, recentVaults],
  );

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const path of vaultsToShow) {
      const name = folderDisplayName(path);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const dupes = new Set<string>();
    for (const [name, count] of counts) {
      if (count > 1) dupes.add(name);
    }
    return dupes;
  }, [vaultsToShow]);

  return (
    <div className="min-w-0 flex-1">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <ActionTooltip
          label={t("vault.switchFolder")}
          subtitle={current.path}
          side="top"
          align="start"
          disabled={open}
        >
          <DropdownMenuTrigger
            className={cn(
              "group flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:bg-sidebar-accent/80 focus-visible:ring-2 focus-visible:ring-sidebar-ring/50",
              open && "bg-sidebar-accent text-sidebar-accent-foreground",
            )}
          >
            <ChevronsUpDown
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-sidebar-foreground",
                open && "text-sidebar-foreground",
              )}
            />
            <span className="pointer-events-none min-w-0 flex-1 truncate text-xs font-semibold">
              {current.name}
            </span>
          </DropdownMenuTrigger>
        </ActionTooltip>

        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          data-tauri-drag-region="false"
          className="z-[80] w-56 rounded-xl p-1.5 text-xs shadow-xl"
        >
          <div className="max-h-56 overflow-y-auto">
            {vaultsToShow.map((path) => {
              const isCurrent = isSameVaultPath(path, current.path);
              const name = folderDisplayName(path);
              const showPathHint = duplicateNames.has(name);
              return (
                <DropdownMenuItem
                  key={path}
                  onClick={() => {
                    if (!isCurrent) {
                      onSwitchVault(path);
                    }
                  }}
                  className="cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-xs"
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
                </DropdownMenuItem>
              );
            })}
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={onManageVaults}
            className="cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs"
          >
            <span className="pointer-events-none size-3.5 shrink-0" />
            <span className="pointer-events-none truncate">
              {t("vault.manageVaults")}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
