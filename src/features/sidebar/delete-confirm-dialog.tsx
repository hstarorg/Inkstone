import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DeleteEntryTarget } from "@/features/workspace/workspace-types";
import { useBackdropDismiss } from "@/hooks/use-backdrop-dismiss";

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
  const backdropDismiss = useBackdropDismiss(onCancel, !deleting);

  const isNonEmptyFolder =
    target.isFolder &&
    (target.nestedNoteCount > 0 ||
      target.nestedImageCount > 0 ||
      target.nestedFolderCount > 0);
  const nameMatches = typedName.trim() === target.displayName;
  const canConfirm = !deleting && (!isNonEmptyFolder || nameMatches);

  useEffect(() => {
    if (isNonEmptyFolder) {
      nameInputRef.current?.focus();
    } else {
      // Focus the safe Cancel action by default so an accidental Enter never deletes a note.
      cancelButtonRef.current?.focus();
    }
  }, [isNonEmptyFolder]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleting, onCancel]);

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
    <div
      className="print-hide fixed inset-0 z-[70] flex items-center justify-center bg-black/35 p-4"
      onPointerDown={backdropDismiss.onPointerDown}
      onClick={backdropDismiss.onClick}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-confirm-title"
        aria-describedby="delete-confirm-desc"
        className="w-full max-w-md overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl"
      >
        <div className="space-y-3 px-5 pt-5 pb-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <Trash2 className="size-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h2
                id="delete-confirm-title"
                className="text-sm font-semibold text-foreground"
              >
                {target.isFolder
                  ? t("dialogs.delete.titleFolder")
                  : target.isImage
                    ? t("dialogs.delete.titleImage")
                    : t("dialogs.delete.titleNote")}
              </h2>
              <p
                id="delete-confirm-desc"
                className="text-xs leading-relaxed text-muted-foreground"
              >
                {target.isFolder
                  ? t("dialogs.delete.descriptionFolder")
                  : target.isImage
                    ? t("dialogs.delete.descriptionImage")
                    : t("dialogs.delete.descriptionNote")}
              </p>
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
              <label
                htmlFor="delete-confirm-folder-input"
                className="block text-xs text-muted-foreground"
              >
                {t("dialogs.delete.typeToConfirmBefore")}{" "}
                <span className="font-mono font-medium text-foreground">
                  {target.displayName}
                </span>{" "}
                {t("dialogs.delete.typeToConfirmAfter")}
              </label>
              <input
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
                className="w-full rounded-lg border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-muted-foreground/50 focus:ring-2 focus:ring-ring/40 focus:outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t bg-muted/20 px-5 py-3">
          <Button
            ref={cancelButtonRef}
            type="button"
            variant="outline"
            size="sm"
            disabled={deleting}
            onClick={onCancel}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={!canConfirm}
            onClick={onConfirm}
          >
            {deleting ? t("common.moving") : t("common.moveToTrash")}
          </Button>
        </div>
      </div>
    </div>
  );
}
