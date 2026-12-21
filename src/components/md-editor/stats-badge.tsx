import { useTranslation } from "react-i18next";
import type { ReadingStats } from "@/lib/markdown";

export function StatsBadge({
  stats,
  testId,
}: {
  stats: ReadingStats;
  testId?: string;
}) {
  const { t } = useTranslation();

  return (
    <div
      data-testid={testId}
      className="print-hide pointer-events-none absolute right-4 bottom-2.5 z-20 flex items-center gap-2 rounded-md bg-background/85 px-2 py-0.5 text-[11px] text-muted-foreground backdrop-blur-xs"
    >
      <span>{t("editor.stats.words", { count: stats.words })}</span>
      <span className="opacity-40">·</span>
      <span>{t("editor.stats.chars", { count: stats.characters })}</span>
      {stats.readingMinutes > 0 && (
        <>
          <span className="opacity-40">·</span>
          <span>
            {t("editor.stats.minRead", { count: stats.readingMinutes })}
          </span>
        </>
      )}
    </div>
  );
}
