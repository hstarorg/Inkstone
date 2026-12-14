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
  const { available, status, dismissedVersion, error, fallbackToDownload } =
    state;
  if (!available) return null;

  const isBusy = status === "downloading" || status === "installing";
  if (!isBusy && !error && dismissedVersion === available.version) {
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
            <>
              Downloading Inkstone v{available.version}
              {pct ? ` (${pct})` : "…"}
            </>
          ) : status === "installing" ? (
            <>Installing Inkstone v{available.version} and restarting…</>
          ) : error ? (
            <span className="text-destructive">{error}</span>
          ) : available.mode === "install" ? (
            <>Inkstone v{available.version} is available.</>
          ) : (
            <>Inkstone v{available.version} is available on GitHub Releases.</>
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
              Update &amp; Restart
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
                  Retry
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                className="h-6 gap-1 px-2.5 text-xs"
                onClick={onDownloadPage}
              >
                <span>Download</span>
                <ExternalLink className="size-3" />
              </Button>
            </>
          ))}
        {!isBusy && (
          <button
            type="button"
            aria-label="Dismiss update notification"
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
