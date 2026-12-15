import { useTranslation } from "react-i18next";
import { ArrowDownToLine, ExternalLink, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { UpdaterState } from "@/lib/updater";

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
  if (!available) return null;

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
      className="print-hide flex items-center justify-between gap-3 border-b bg-accent/45 px-4 py-1.5 text-xs text-foreground"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {isBusy ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : (
          <ArrowDownToLine className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate">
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
            <span className="text-destructive">{errorText}</span>
          ) : available.mode === "install" ? (
            t("updater.availableInstall", { version: available.version })
          ) : (
            t("updater.availableDownload", { version: available.version })
          )}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {!isBusy &&
          (available.mode === "install" && !fallbackToDownload ? (
            <Button
              size="sm"
              variant="secondary"
              className="h-6 px-2.5 text-xs"
              onClick={onInstall}
            >
              {t("updater.updateAndRestart")}
            </Button>
          ) : (
            <>
              {available.mode === "install" && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={onInstall}
                >
                  {t("common.retry")}
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                className="h-6 gap-1 px-2.5 text-xs"
                onClick={onDownloadPage}
              >
                <span>{t("common.download")}</span>
                <ExternalLink className="size-3" />
              </Button>
            </>
          ))}
        {!isBusy && (
          <button
            type="button"
            aria-label={t("updater.dismissAriaLabel")}
            onClick={onDismiss}
            className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
