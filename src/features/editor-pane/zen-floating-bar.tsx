import { useTranslation } from "react-i18next";
import { Focus, Lock, LockOpen, Minimize2 } from "lucide-react";
import { ActionTooltip } from "@/components/action-tooltip";
import {
  useSettingsController,
  useSettingsSelector,
} from "@/features/settings/use-settings";
import {
  useLayoutController,
  useLayoutSelector,
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import { IS_MAC_OVERLAY } from "@/lib/platform";
import { cn } from "@/lib/utils";

export function ZenFloatingBar({
  onFocusEditor,
}: {
  onFocusEditor: () => void;
}) {
  const { t } = useTranslation();
  const settings = useSettingsController();
  const typewriterFocus = useSettingsSelector(
    (s) => s.preferences.typewriterFocus,
  );

  const layout = useLayoutController();
  const zenMode = useLayoutSelector((s) => s.zenMode);

  const workspace = useWorkspaceController();
  const { hasActiveDoc, viewMode, noteLocked } = useWorkspaceSelector((s) => ({
    hasActiveDoc: Boolean(s.activeTabPath && s.tabs[s.activeTabPath]),
    viewMode: s.viewMode,
    noteLocked: s.noteLocked,
  }));

  if (!zenMode || !hasActiveDoc) return null;

  return (
    <>
      {IS_MAC_OVERLAY && (
        <div
          data-tauri-drag-region
          className="print-hide fixed top-0 right-56 left-0 z-30 h-9"
        />
      )}
      <div className="print-hide fixed top-3 right-4 z-40 flex items-center gap-1.5 rounded-lg border bg-popover/90 px-2 py-1 text-xs opacity-25 shadow-sm backdrop-blur-xs transition-opacity hover:opacity-100 focus-within:opacity-100">
        <ActionTooltip
          label={
            noteLocked ? t("app.unlockNoteTooltip") : t("app.lockNoteTooltip")
          }
        >
          <button
            type="button"
            aria-pressed={noteLocked}
            onClick={workspace.toggleNoteLocked}
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              noteLocked && "bg-accent text-accent-foreground",
            )}
          >
            {noteLocked ? (
              <>
                <Lock className="size-3" />
                <span>{t("app.locked")}</span>
              </>
            ) : (
              <>
                <LockOpen className="size-3" />
                <span>{t("app.unlocked")}</span>
              </>
            )}
          </button>
        </ActionTooltip>
        {viewMode === "edit" && !noteLocked && (
          <>
            <div className="h-3.5 w-px bg-border" />
            <ActionTooltip label={t("app.focusTooltip")}>
              <button
                type="button"
                aria-pressed={typewriterFocus}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const next = !typewriterFocus;
                  settings.updatePreferences({
                    typewriterFocus: next,
                  });
                  if (next) {
                    onFocusEditor();
                  }
                }}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                  typewriterFocus && "bg-accent text-accent-foreground",
                )}
              >
                <Focus className="size-3" />
                <span>{t("app.focus")}</span>
              </button>
            </ActionTooltip>
          </>
        )}
        <div className="h-3.5 w-px bg-border" />
        <ActionTooltip
          label={t("app.exitExpandedTooltip")}
          shortcut="Esc"
          align="end"
        >
          <button
            type="button"
            onClick={layout.toggleZenMode}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Minimize2 className="size-3" />
            <span>{t("app.exit")}</span>
          </button>
        </ActionTooltip>
      </div>
    </>
  );
}
