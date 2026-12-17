import { cn } from "@/lib/utils";

export function NoteBreadcrumbs({
  docPath,
  hasRawFrontmatter,
  zenMode,
}: {
  docPath: string;
  hasRawFrontmatter: boolean;
  zenMode: boolean;
}) {
  const segments = docPath.split("/");
  if (zenMode || segments.length <= 1) return null;

  return (
    <div
      data-slot="note-breadcrumbs"
      className={cn(
        "print-hide inkstone-prose-measure mx-auto flex items-center gap-1.5 px-8 pt-6 text-xs text-muted-foreground/80",
        !hasRawFrontmatter && "-mb-5",
      )}
    >
      {segments.map((segment, index) => (
        <span
          key={`${segment}-${index}`}
          className="flex min-w-0 items-center gap-1.5"
        >
          {index > 0 && <span className="opacity-45">/</span>}
          <span className="truncate">{segment}</span>
        </span>
      ))}
    </div>
  );
}
