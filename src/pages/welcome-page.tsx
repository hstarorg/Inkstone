import { useTranslation } from "react-i18next";
import { FolderOpen, Settings } from "lucide-react";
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
import { formatModShortcut, IS_MAC_OVERLAY } from "@/lib/platform";
import { folderDisplayName } from "@/lib/tree-utils";

const WELCOME_ICON_BTN_CLASS =
  "size-7 shrink-0 text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]";

export function WelcomePage() {
  const { t } = useTranslation();
  const settings = useSettingsController();
  const hasAvailableUpdate = useSettingsSelector((s) =>
    Boolean(s.updater.status === "available" && s.updater.available),
  );
  const workspace = useWorkspaceController();
  const { recentVaults, error } = useWorkspaceSelector((s) => ({
    recentVaults: s.recentVaults,
    error: s.error,
  }));

  return (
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
            className={`relative ${WELCOME_ICON_BTN_CLASS}`}
            aria-label={t("app.preferences")}
            onClick={() =>
              settings.openSettings(hasAvailableUpdate ? "updates" : "general")
            }
          >
            <Settings className="size-4" />
            {hasAvailableUpdate && (
              <span className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-background" />
            )}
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
        onClick={() => void workspace.pickAndOpenFolder()}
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
                onClick={() => void workspace.openVault(path)}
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
        <p className="max-w-md text-center text-xs text-destructive">{error}</p>
      )}
    </div>
  );
}
