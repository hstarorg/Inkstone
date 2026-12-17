import { useTranslation } from "react-i18next";
import { ListTree } from "lucide-react";
import type { HeadingItem } from "@/lib/markdown";
import { cn } from "@/lib/utils";

export function OutlinePanel({
  headings,
  activeIndex,
  onSelect,
}: {
  headings: HeadingItem[];
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  const { t } = useTranslation();
  const minLevel =
    headings.length > 0
      ? headings.reduce((min, h) => (h.level < min ? h.level : min), Infinity)
      : 1;

  return (
    <aside className="flex w-56 shrink-0 flex-col border-l bg-sidebar/50">
      <div className="flex h-11 items-center gap-2 border-b px-3.5 text-xs font-medium text-muted-foreground">
        <ListTree className="size-3.5" />
        <span>{t("outline.title")}</span>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-2.5">
        {headings.length === 0 ? (
          <p className="px-2 py-4 text-xs text-muted-foreground">
            {t("outline.empty")}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {headings.map((heading) => {
              const indent = Math.max(0, heading.level - minLevel);
              const active = heading.index === activeIndex;
              return (
                <li key={heading.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(heading.index)}
                    style={{ paddingLeft: `${0.5 + indent * 0.75}rem` }}
                    className={cn(
                      "block w-full truncate rounded-md py-1 pr-2 text-left text-xs transition-colors",
                      active
                        ? "bg-accent font-medium text-accent-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    )}
                    title={heading.text}
                  >
                    {heading.text}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>
    </aside>
  );
}
