import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";
import { InkSlider } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import {
  SegmentedRow,
  ToggleRow,
} from "@/features/settings/settings-primitives";
import {
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  stepFontSize,
  type EditorPreferences,
  type LineHeightPreset,
  type PageWidthPreset,
} from "@/lib/preferences";

const LINE_HEIGHT_PRESETS: readonly LineHeightPreset[] = [
  "compact",
  "comfortable",
  "relaxed",
];

const PAGE_WIDTH_PRESETS: readonly PageWidthPreset[] = [
  "narrow",
  "standard",
  "wide",
  "full",
];

export function TypographySectionPanel({
  preferences,
  onUpdate,
}: {
  preferences: EditorPreferences;
  onUpdate: (patch: Partial<EditorPreferences>) => void;
}) {
  const { t } = useTranslation();
  const lineHeightOptions = LINE_HEIGHT_PRESETS.map((value) => ({
    value,
    label: t(`settings.typography.lineHeight.${value}`),
  }));
  const pageWidthOptions = PAGE_WIDTH_PRESETS.map((value) => ({
    value,
    label: t(`settings.typography.pageWidthOptions.${value}`),
  }));

  return (
    <div className="divide-y overflow-hidden rounded-xl border bg-card/40">
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <span className="text-sm font-medium text-foreground">
          {t("settings.typography.fontSize")}
        </span>
        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-7"
            disabled={preferences.fontSize <= MIN_FONT_SIZE}
            onClick={() =>
              onUpdate({
                fontSize: stepFontSize(preferences.fontSize, -1),
              })
            }
          >
            <Minus className="size-3.5" />
          </Button>
          <InkSlider
            min={MIN_FONT_SIZE}
            max={MAX_FONT_SIZE}
            step={1}
            value={[preferences.fontSize]}
            onValueChange={(val) => {
              const next = Array.isArray(val) ? val[0] : val;
              if (typeof next === "number") {
                onUpdate({ fontSize: next });
              }
            }}
            aria-label={t("settings.typography.fontSize")}
            className="w-36"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-7"
            disabled={preferences.fontSize >= MAX_FONT_SIZE}
            onClick={() =>
              onUpdate({
                fontSize: stepFontSize(preferences.fontSize, 1),
              })
            }
          >
            <Plus className="size-3.5" />
          </Button>
          <span className="w-11 text-right font-mono text-sm font-medium text-foreground">
            {preferences.fontSize}px
          </span>
        </div>
      </div>

      <SegmentedRow
        label={t("settings.typography.lineSpacing")}
        value={preferences.lineHeight}
        options={lineHeightOptions}
        onChange={(lineHeight) => onUpdate({ lineHeight })}
      />

      <SegmentedRow
        label={t("settings.typography.pageWidth")}
        value={preferences.pageWidth}
        options={pageWidthOptions}
        onChange={(pageWidth) => onUpdate({ pageWidth })}
      />
    </div>
  );
}

export function WritingSectionPanel({
  preferences,
  onUpdate,
}: {
  preferences: EditorPreferences;
  onUpdate: (patch: Partial<EditorPreferences>) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="divide-y overflow-hidden rounded-xl border bg-card/40">
      <ToggleRow
        label={t("settings.writing.smartTypography")}
        description={t("settings.writing.smartTypographyDesc")}
        checked={preferences.smartTypography}
        onChange={(smartTypography) => onUpdate({ smartTypography })}
      />
      <ToggleRow
        label={t("settings.writing.autoCjkSpacing")}
        description={t("settings.writing.autoCjkSpacingDesc")}
        checked={preferences.autoCjkSpacing}
        onChange={(autoCjkSpacing) => onUpdate({ autoCjkSpacing })}
      />
      <ToggleRow
        label={t("settings.writing.slashMenu")}
        description={t("settings.writing.slashMenuDesc")}
        checked={preferences.enableSlashMenu}
        onChange={(enableSlashMenu) => onUpdate({ enableSlashMenu })}
      />
      <ToggleRow
        label={t("settings.writing.bubbleMenu")}
        description={t("settings.writing.bubbleMenuDesc")}
        checked={preferences.enableBubbleMenu}
        onChange={(enableBubbleMenu) => onUpdate({ enableBubbleMenu })}
      />
      <ToggleRow
        label={t("settings.writing.typewriterFocus")}
        description={t("settings.writing.typewriterFocusDesc")}
        checked={preferences.typewriterFocus}
        onChange={(typewriterFocus) => onUpdate({ typewriterFocus })}
      />
      <ToggleRow
        label={t("settings.writing.showStats")}
        description={t("settings.writing.showStatsDesc")}
        checked={preferences.showStats}
        onChange={(showStats) => onUpdate({ showStats })}
      />
    </div>
  );
}

export function CodeAndMarkdownSectionPanel({
  preferences,
  onUpdate,
}: {
  preferences: EditorPreferences;
  onUpdate: (patch: Partial<EditorPreferences>) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="divide-y overflow-hidden rounded-xl border bg-card/40">
      <ToggleRow
        label={t("settings.codeAndMarkdown.codeLineNumbers")}
        description={t("settings.codeAndMarkdown.codeLineNumbersDesc")}
        checked={preferences.showCodeLineNumbers}
        onChange={(showCodeLineNumbers) => onUpdate({ showCodeLineNumbers })}
      />
      <ToggleRow
        label={t("settings.codeAndMarkdown.collapsibleCodeBlocks")}
        description={t("settings.codeAndMarkdown.collapsibleCodeBlocksDesc")}
        checked={preferences.collapsibleCodeBlocks}
        onChange={(collapsibleCodeBlocks) =>
          onUpdate({ collapsibleCodeBlocks })
        }
      />
      <ToggleRow
        label={t("settings.codeAndMarkdown.preserveUntouchedBlocks")}
        description={t("settings.codeAndMarkdown.preserveUntouchedBlocksDesc")}
        checked={preferences.preserveUntouchedBlocks}
        onChange={(preserveUntouchedBlocks) =>
          onUpdate({ preserveUntouchedBlocks })
        }
      />
    </div>
  );
}
