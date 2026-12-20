import { useTranslation } from "react-i18next";
import { ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { UpdaterState } from "@/features/settings/updater-controller";

export function UpdatesSectionPanel({
  updater,
  onCheckForUpdates,
  onInstallUpdate,
  onOpenReleasePage,
}: {
  updater: UpdaterState;
  onCheckForUpdates: () => void;
  onInstallUpdate: () => void;
  onOpenReleasePage: () => void;
}) {
  const { t } = useTranslation();
  const updaterErrorText = updater.errorKey
    ? t(`updater.errors.${updater.errorKey}`)
    : updater.error;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4 rounded-xl border bg-card/40 px-4 py-4">
        <div className="min-w-0 flex-1 space-y-0.5">
          <span className="block text-sm font-medium text-foreground">
            {t("app.brand")}
            {updater.currentVersion ? ` v${updater.currentVersion}` : ""}
          </span>
          <span className="block text-xs leading-relaxed text-muted-foreground">
            {updater.status === "checking"
              ? t("settings.updates.checking")
              : updater.status === "downloading"
                ? t("settings.updates.downloading", {
                    version: updater.available?.version ?? "",
                  })
                : updater.status === "installing"
                  ? t("settings.updates.installing")
                  : updater.status === "up-to-date"
                    ? t("settings.updates.upToDate")
                    : updater.status === "available" && updater.available
                      ? updater.available.mode === "install"
                        ? t("settings.updates.readyToInstall", {
                            version: updater.available.version,
                          })
                        : t("settings.updates.availableDownload", {
                            version: updater.available.version,
                          })
                      : updater.status === "error"
                        ? t("settings.updates.checkError")
                        : t("settings.updates.idle")}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {updater.status === "available" &&
          updater.available &&
          updater.available.mode === "install" &&
          !updater.fallbackToDownload ? (
            <Button
              size="sm"
              variant="secondary"
              className="h-8 px-3 text-xs"
              onClick={onInstallUpdate}
            >
              {t("settings.updates.updateAndRestart")}
            </Button>
          ) : updater.status === "available" && updater.available ? (
            <>
              {updater.available.mode === "install" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-3 text-xs"
                  onClick={onInstallUpdate}
                >
                  {t("common.retry")}
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                className="h-8 gap-1.5 px-3 text-xs"
                onClick={onOpenReleasePage}
              >
                <span>{t("common.download")}</span>
                <ExternalLink className="size-3.5" />
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 px-3 text-xs"
              disabled={
                updater.status === "checking" ||
                updater.status === "downloading" ||
                updater.status === "installing"
              }
              onClick={onCheckForUpdates}
            >
              {updater.status === "checking" ||
              updater.status === "downloading" ||
              updater.status === "installing" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              <span>{t("settings.updates.checkForUpdates")}</span>
            </Button>
          )}
        </div>
      </div>

      {updaterErrorText && (
        <p className="rounded-lg border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-xs break-words text-destructive">
          {updaterErrorText}
        </p>
      )}
    </div>
  );
}
