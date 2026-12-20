import { useTranslation } from "react-i18next";
import { useEditorState, type Editor } from "@tiptap/react";

export function StatsBadge({
  editor,
  readingMinutes,
}: {
  editor: Editor;
  readingMinutes?: number;
}) {
  const { t } = useTranslation();
  const { words, characters } = useEditorState({
    editor,
    selector: ({ editor }) => ({
      words: editor.storage.characterCount.words(),
      characters: editor.storage.characterCount.characters(),
    }),
  });

  return (
    <div className="print-hide pointer-events-none absolute right-4 bottom-2.5 z-20 flex items-center gap-2 rounded-md bg-background/85 px-2 py-0.5 text-[11px] text-muted-foreground backdrop-blur-xs">
      <span>{t("editor.stats.words", { count: words })}</span>
      <span className="opacity-40">·</span>
      <span>{t("editor.stats.chars", { count: characters })}</span>
      {readingMinutes !== undefined && readingMinutes > 0 && (
        <>
          <span className="opacity-40">·</span>
          <span>{t("editor.stats.minRead", { count: readingMinutes })}</span>
        </>
      )}
    </div>
  );
}
