import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DeleteEntryTarget } from "@/features/workspace/workspace-types";

export type DeleteTarget = DeleteEntryTarget;

export function DeleteConfirmDialog({
  target,
  deleting,
  onConfirm,
  onCancel,
}: {
  target: DeleteTarget;
  deleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [typedName, setTypedName] = useState("");
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const isNonEmptyFolder =
    target.isFolder &&
    (target.nestedNoteCount > 0 ||
      target.nestedImageCount > 0 ||
      target.nestedFolderCount > 0);
  const nameMatches = typedName.trim() === target.displayName;
  const canConfirm = !deleting && (!isNonEmptyFolder || nameMatches);

  const notesLabel =
    target.nestedNoteCount === 0
      ? ""
      : target.nestedNoteCount === 1
        ? t("dialogs.delete.noteOne")
        : t("dialogs.delete.noteMany", { count: target.nestedNoteCount });
  const imagesLabel =
    target.nestedImageCount === 0
      ? ""
      : target.nestedImageCount === 1
        ? t("dialogs.delete.imageOne")
        : t("dialogs.delete.imageMany", { count: target.nestedImageCount });
  const foldersLabel =
    target.nestedFolderCount === 0
      ? ""
      : target.nestedFolderCount === 1
        ? t("dialogs.delete.subfolderOne")
        : t("dialogs.delete.subfolderMany", {
            count: target.nestedFolderCount,
          });
  const summaryParts = [notesLabel, imagesLabel, foldersLabel].filter(Boolean);
  const folderSummary =
    summaryParts.length === 3
      ? t("dialogs.delete.listJoinThree", {
          first: summaryParts[0],
          second: summaryParts[1],
          third: summaryParts[2],
        })
      : summaryParts.length === 2
        ? t("dialogs.delete.listJoin", {
            notes: summaryParts[0],
            folders: summaryParts[1],
          })
        : (summaryParts[0] ?? "");

  return (
    <AlertDialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !deleting) {
          onCancel();
        }
      }}
    >
      <AlertDialogContent
        initialFocus={isNonEmptyFolder ? nameInputRef : cancelButtonRef}
        className="print-hide max-w-md gap-0 overflow-hidden rounded-xl border p-0 shadow-2xl data-[size=default]:max-w-md data-[size=default]:sm:max-w-md"
      >
        <div className="space-y-3 px-5 pt-5 pb-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <Trash2 className="size-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <AlertDialogTitle className="text-sm font-semibold text-foreground">
                {target.isFolder
                  ? t("dialogs.delete.titleFolder")
                  : target.isImage
                    ? t("dialogs.delete.titleImage")
                    : t("dialogs.delete.titleNote")}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-xs leading-relaxed text-muted-foreground">
                {target.isFolder
                  ? t("dialogs.delete.descriptionFolder")
                  : target.isImage
                    ? t("dialogs.delete.descriptionImage")
                    : t("dialogs.delete.descriptionNote")}
              </AlertDialogDescription>
            </div>
          </div>

          <div className="rounded-lg border bg-muted/40 px-3 py-2 font-mono text-xs break-all text-foreground">
            {target.path}
          </div>

          {isNonEmptyFolder && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {t("dialogs.delete.containsPrefix")}{" "}
                <strong>{folderSummary}</strong>.
              </span>
            </div>
          )}

          {target.hasUnsavedChanges && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {target.isFolder
                  ? t("dialogs.delete.unsavedFolder")
                  : t("dialogs.delete.unsavedNote")}
              </span>
            </div>
          )}

          {isNonEmptyFolder && (
            <div className="space-y-1.5 pt-1">
              <Label
                htmlFor="delete-confirm-folder-input"
                className="inline-block text-xs leading-normal font-normal text-muted-foreground"
              >
                {t("dialogs.delete.typeToConfirmBefore")}{" "}
                <span className="font-mono font-medium text-foreground">
                  {target.displayName}
                </span>{" "}
                {t("dialogs.delete.typeToConfirmAfter")}
              </Label>
              <Input
                id="delete-confirm-folder-input"
                ref={nameInputRef}
                type="text"
                value={typedName}
                disabled={deleting}
                autoComplete="off"
                spellCheck={false}
                placeholder={target.displayName}
                onChange={(event) => setTypedName(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.nativeEvent.isComposing &&
                    canConfirm
                  ) {
                    event.preventDefault();
                    onConfirm();
                  }
                }}
                className="h-8 bg-background font-mono text-xs md:text-xs dark:bg-background"
              />
            </div>
          )}
        </div>

        <AlertDialogFooter className="mx-0 mb-0 flex-row items-center justify-end gap-2 border-t bg-muted/20 px-5 py-3">
          <AlertDialogCancel
            ref={cancelButtonRef}
            size="sm"
            disabled={deleting}
          >
            {t("common.cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            size="sm"
            disabled={!canConfirm}
            onClick={onConfirm}
          >
            {deleting ? t("common.moving") : t("common.moveToTrash")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
