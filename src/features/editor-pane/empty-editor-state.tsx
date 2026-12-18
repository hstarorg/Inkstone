import { useTranslation } from "react-i18next";
import { FilePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLayoutController } from "@/features/workspace/use-workspace";
import { formatModShortcut } from "@/lib/platform";

export function EmptyEditorState() {
  const { t } = useTranslation();
  const layout = useLayoutController();

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <img
        src="/logo.svg"
        alt={t("app.brand")}
        className="size-14 rounded-2xl opacity-85"
      />
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">
          {t("app.emptyStateTitle")}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("app.emptyStateHint", {
            shortcut: formatModShortcut("K"),
          })}
        </p>
      </div>
      <Button onClick={() => layout.startCreateNoteFromShortcut()}>
        <FilePlus className="size-4" />
        {t("app.newNote")}
      </Button>
    </div>
  );
}
