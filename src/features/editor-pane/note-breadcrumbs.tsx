import { useState } from "react";
import { useTranslation } from "react-i18next";
import { noteDisplayName } from "@/lib/tree-utils";
import { cn } from "@/lib/utils";

export function NoteBreadcrumbs({
  docPath,
  hasRawFrontmatter,
  zenMode,
  showWhenRoot = false,
  onRename,
}: {
  docPath: string;
  hasRawFrontmatter: boolean;
  zenMode: boolean;
  showWhenRoot?: boolean;
  onRename?: (newName: string) => void;
}) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");

  const segments = docPath.split("/");
  if (zenMode || (segments.length <= 1 && !showWhenRoot)) return null;

  const commit = () => {
    const trimmed = draftName.trim();
    setRenaming(false);
    if (!trimmed || trimmed === noteDisplayName(docPath)) return;
    onRename?.(trimmed);
  };

  return (
    <div
      data-testid="note-breadcrumbs"
      className={cn(
        "print-hide inkstone-prose-measure mx-auto flex items-center gap-1.5 px-8 pt-6 text-xs text-muted-foreground/80",
        !hasRawFrontmatter && "-mb-5",
      )}
    >
      {segments.map((segment, index) => {
        const isLast = index === segments.length - 1;
        return (
          <span
            key={`${segment}-${index}`}
            className="flex min-w-0 items-center gap-1.5"
          >
            {index > 0 && <span className="opacity-45">/</span>}
            {isLast && onRename ? (
              renaming ? (
                <input
                  autoFocus
                  value={draftName}
                  aria-label={t("common.rename")}
                  onChange={(event) => setDraftName(event.target.value)}
                  onFocus={(event) => event.currentTarget.select()}
                  onBlur={commit}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commit();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setRenaming(false);
                    }
                  }}
                  className="h-5 min-w-28 rounded border border-ring/60 bg-background px-1.5 text-xs text-foreground focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  title={t("common.rename")}
                  onClick={() => {
                    setDraftName(noteDisplayName(docPath));
                    setRenaming(true);
                  }}
                  className="truncate rounded px-1 -mx-1 transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {segment}
                </button>
              )
            ) : (
              <span className="truncate">{segment}</span>
            )}
          </span>
        );
      })}
    </div>
  );
}
