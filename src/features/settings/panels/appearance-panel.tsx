import { useTranslation } from "react-i18next";
import { InkSwitch } from "@/components/form-controls";
import {
  SegmentedRow,
  ThemeSwatchCard,
} from "@/features/settings/settings-primitives";
import { changeLanguage, locales, type Language } from "@/i18n";
import {
  THEME_PRESETS,
  type ThemeId,
  type ThemePreference,
  type ThemePreset,
} from "@/lib/theme";

export function AppearanceSectionPanel({
  themePreference,
  activeTheme,
  onSelectTheme,
  onToggleFollowSystem,
}: {
  themePreference: ThemePreference;
  activeTheme: ThemePreset;
  onSelectTheme: (id: ThemeId) => void;
  onToggleFollowSystem: (follow: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const currentLanguage = (locales.find(
    ({ code }) => code === i18n.resolvedLanguage || code === i18n.language,
  )?.code ?? locales[0].code) as Language;
  const languageOptions = locales.map(({ code, label }) => ({
    value: code,
    label,
  }));

  return (
    <div className="space-y-5">
      <div className="overflow-hidden rounded-xl border bg-card/40">
        <SegmentedRow
          label={t("settings.general.language")}
          value={currentLanguage}
          options={languageOptions}
          onChange={(language) => void changeLanguage(language)}
        />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4 px-1">
          <span className="text-sm font-medium text-foreground">
            {t("theme.heading")}
          </span>
          <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors select-none hover:bg-accent/50 hover:text-foreground">
            <span>{t("theme.followSystem")}</span>
            <InkSwitch
              size="sm"
              aria-label={t("theme.followSystem")}
              checked={themePreference.followSystem}
              onCheckedChange={onToggleFollowSystem}
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {THEME_PRESETS.map((preset) => (
            <ThemeSwatchCard
              key={preset.id}
              preset={preset}
              name={t(`theme.presets.${preset.id}.name`)}
              subtitle={t(`theme.presets.${preset.id}.subtitle`)}
              selected={activeTheme.id === preset.id}
              onSelect={() => onSelectTheme(preset.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
