import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  Copy,
  FileCode2,
  Focus,
  MoreHorizontal,
  Printer,
  Sparkles,
} from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function NoteActionsMenu({
  canCopyRichText,
  canToggleFocus,
  canEditNote = true,
  typewriterFocus,
  onToggleTypewriterFocus,
  onCopyRichText,
  onCopyMarkdown,
  onFormatCjkSpacing,
  onPrintPdf,
}: {
  canCopyRichText: boolean;
  canToggleFocus: boolean;
  canEditNote?: boolean;
  typewriterFocus: boolean;
  onToggleTypewriterFocus: () => void;
  onCopyRichText: () => Promise<void>;
  onCopyMarkdown: () => Promise<void>;
  onFormatCjkSpacing: () => void;
  onPrintPdf: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const showFeedback = (label: string) => {
    setFeedback(label);
    setTimeout(() => {
      setFeedback(null);
      setOpen(false);
    }, 650);
  };

  return (
    <div ref={containerRef} className="relative">
      <ActionTooltip label={t("noteActions.title")} align="end" disabled={open}>
        <Button
          variant={open ? "secondary" : "ghost"}
          size="icon"
          className={cn(
            "size-7 transition-colors",
            open
              ? "text-foreground"
              : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
          )}
          aria-label={t("noteActions.ariaLabel")}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </ActionTooltip>

      {open && (
        <div
          role="menu"
          data-tauri-drag-region="false"
          className="absolute top-9 right-0 z-50 w-56 rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-xl"
        >
          {canToggleFocus && (
            <>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={typewriterFocus}
                onClick={() => {
                  onToggleTypewriterFocus();
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-accent"
              >
                <Focus className="size-3.5 text-muted-foreground" />
                <span className="flex-1">
                  {t("noteActions.typewriterFocus")}
                </span>
                {typewriterFocus && <Check className="size-3.5 text-primary" />}
              </button>
              <div className="my-1 h-px bg-border" />
            </>
          )}
          {canCopyRichText && (
            <button
              type="button"
              role="menuitem"
              onClick={() =>
                void onCopyRichText().then(() => showFeedback("rich"))
              }
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-accent"
            >
              {feedback === "rich" ? (
                <Check className="size-3.5 text-emerald-500" />
              ) : (
                <Copy className="size-3.5 text-muted-foreground" />
              )}
              <span>
                {feedback === "rich"
                  ? t("noteActions.copiedRichText")
                  : t("noteActions.copyRichText")}
              </span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => void onCopyMarkdown().then(() => showFeedback("md"))}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-accent"
          >
            {feedback === "md" ? (
              <Check className="size-3.5 text-emerald-500" />
            ) : (
              <FileCode2 className="size-3.5 text-muted-foreground" />
            )}
            <span>
              {feedback === "md"
                ? t("noteActions.copiedMarkdown")
                : t("noteActions.copyMarkdown")}
            </span>
          </button>
          {canEditNote && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onFormatCjkSpacing();
                showFeedback("cjk");
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-accent"
            >
              {feedback === "cjk" ? (
                <Check className="size-3.5 text-emerald-500" />
              ) : (
                <Sparkles className="size-3.5 text-muted-foreground" />
              )}
              <span>
                {feedback === "cjk"
                  ? t("noteActions.formattedCjkSpacing")
                  : t("noteActions.formatCjkSpacing")}
              </span>
            </button>
          )}
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onPrintPdf();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-accent"
          >
            <Printer className="size-3.5 text-muted-foreground" />
            <span>{t("noteActions.printPdf")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
