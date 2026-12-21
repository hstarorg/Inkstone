import { useTranslation } from "react-i18next";
import { ArrowDownToLine, ExternalLink, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { UpdaterState } from "@/features/settings/updater-controller";

function formatDownloadPercent(
  downloadedBytes: number,
  totalBytes: number | null,
): string | null {
  if (!totalBytes || totalBytes <= 0) return null;
  const pct = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
  return `${pct}%`;
}

export function UpdateBanner({
  state,
  onInstall,
  onDownloadPage,
  onDismiss,
}: {
  state: UpdaterState;
  onInstall: () => void;
  onDownloadPage: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const {
    available,
    status,
    dismissedVersion,
    error,
    errorKey,
    fallbackToDownload,
  } = state;
  if (
    !available ||
    (status !== "available" &&
      status !== "downloading" &&
      status !== "installing")
  ) {
    return null;
  }

  const isBusy = status === "downloading" || status === "installing";
  const errorText = errorKey ? t(`updater.errors.${errorKey}`) : error;
  if (!isBusy && !errorText && dismissedVersion === available.version) {
    return null;
  }

  const pct = formatDownloadPercent(state.downloadedBytes, state.totalBytes);

  return (
    <div
      role="status"
      aria-live="polite"
      data-tauri-drag-region="false"
      className="print-hide absolute right-2 bottom-12 left-2 z-40 rounded-xl border bg-popover p-3 text-xs text-popover-foreground shadow-lg select-none"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          {isBusy ? (
            <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary" />
          ) : (
            <ArrowDownToLine className="mt-0.5 size-3.5 shrink-0 text-primary" />
          )}
          <div className="min-w-0 flex-1 leading-relaxed">
            {status === "downloading" ? (
              pct ? (
                t("updater.downloadingWithPercent", {
                  version: available.version,
                  percent: pct,
                })
              ) : (
                t("updater.downloading", { version: available.version })
              )
            ) : status === "installing" ? (
              t("updater.installing", { version: available.version })
            ) : errorText ? (
              <span className="break-words text-destructive">{errorText}</span>
            ) : available.mode === "install" ? (
              <span className="font-medium text-foreground">
                {t("updater.availableInstall", { version: available.version })}
              </span>
            ) : (
              <span className="font-medium text-foreground">
                {t("updater.availableDownload", { version: available.version })}
              </span>
            )}
          </div>
        </div>

        {!isBusy && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("updater.dismissAriaLabel")}
            onClick={onDismiss}
            className="-mt-0.5 -mr-0.5 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>

      {!isBusy && (
        <div className="mt-2.5 flex items-center justify-end gap-1.5">
          {available.mode === "install" && !fallbackToDownload ? (
            <Button
              size="xs"
              variant="default"
              className="w-full"
              onClick={onInstall}
            >
              {t("updater.updateAndRestart")}
            </Button>
          ) : (
            <>
              {available.mode === "install" && (
                <Button
                  size="xs"
                  variant="outline"
                  className="flex-1"
                  onClick={onInstall}
                >
                  {t("common.retry")}
                </Button>
              )}
              <Button
                size="xs"
                variant="secondary"
                className="flex-1 gap-1"
                onClick={onDownloadPage}
              >
                <span>{t("common.download")}</span>
                <ExternalLink className="size-3" />
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
