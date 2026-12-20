import { useTranslation } from "react-i18next";
import { AlertTriangle, FilePlus2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";

export function WorkspaceErrorBanner() {
  const { t } = useTranslation();
  const workspace = useWorkspaceController();
  const error = useWorkspaceSelector((s) => s.error);

  if (!error) return null;

  return (
    <div className="print-hide flex items-center justify-between gap-3 border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
      <span className="min-w-0 flex-1 break-words">{error}</span>
      <Button
        type="button"
        variant="link"
        size="xs"
        onClick={() => workspace.setError(null)}
        className="h-auto shrink-0 px-0 text-xs font-medium text-destructive underline"
      >
        {t("common.dismiss")}
      </Button>
    </div>
  );
}

export function MissingLinkBanner({
  onCreatedNoteFocus,
}: {
  onCreatedNoteFocus?: () => void;
}) {
  const { t } = useTranslation();
  const workspace = useWorkspaceController();
  const missingTarget = useWorkspaceSelector((s) => s.missingLinkTarget);

  if (!missingTarget) return null;

  return (
    <div className="print-hide flex items-center justify-between gap-3 border-b bg-muted/60 px-4 py-2 text-xs text-foreground">
      <div className="flex min-w-0 items-center gap-2">
        <FilePlus2 className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">
          {t("app.missingLinkBanner", { path: missingTarget.path })}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant="default"
          size="sm"
          className="h-6 px-2.5 text-xs"
          onClick={() => {
            void workspace.createMissingLinkedNote().then((created) => {
              if (created) {
                onCreatedNoteFocus?.();
              }
            });
          }}
        >
          {t("app.createLinkedNote")}
        </Button>
        <Button
          type="button"
          variant="link"
          size="xs"
          onClick={() => workspace.clearMissingLinkTarget()}
          className="h-auto shrink-0 px-0 text-xs font-normal text-muted-foreground underline hover:text-foreground"
        >
          {t("common.dismiss")}
        </Button>
      </div>
    </div>
  );
}

export function ConflictBanner() {
  const { t } = useTranslation();
  const workspace = useWorkspaceController();
  const hasConflict = useWorkspaceSelector((s) =>
    Boolean(s.activeTabPath && s.tabs[s.activeTabPath]?.conflict),
  );

  if (!hasConflict) return null;

  return (
    <div className="print-hide flex items-center justify-between gap-3 border-b bg-amber-500/15 px-4 py-2 text-xs text-amber-900 dark:text-amber-200">
      <div className="flex items-center gap-2">
        <AlertTriangle className="size-4 shrink-0" />
        <span>{t("app.conflictBanner")}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={() => void workspace.reloadActiveFromDisk()}
        >
          {t("app.reloadFromDisk")}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={() => void workspace.overwriteDiskWithLocal()}
        >
          {t("app.keepMyEdits")}
        </Button>
      </div>
    </div>
  );
}
