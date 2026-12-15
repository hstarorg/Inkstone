import { useTranslation } from "react-i18next";
import {
  NodeViewContent,
  NodeViewWrapper,
  type ReactNodeViewProps,
} from "@tiptap/react";
import {
  Flame,
  Info,
  Lightbulb,
  MessageSquareWarning,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import {
  CALLOUT_VARIANTS,
  isCalloutVariant,
  type CalloutVariant,
} from "./callout-variants";

const VARIANT_ICONS: Record<CalloutVariant, LucideIcon> = {
  note: Info,
  tip: Lightbulb,
  important: MessageSquareWarning,
  warning: TriangleAlert,
  caution: Flame,
};

export function CalloutView({
  node,
  editor,
  updateAttributes,
}: ReactNodeViewProps) {
  const { t } = useTranslation();
  const raw = String(node.attrs.variant ?? "note");
  const variant: CalloutVariant = isCalloutVariant(raw) ? raw : "note";
  const Icon = VARIANT_ICONS[variant];
  const label = t(`editor.callout.variants.${variant}`);

  const cycleVariant = () => {
    if (!editor.isEditable) return;
    const index = CALLOUT_VARIANTS.indexOf(variant);
    const next = CALLOUT_VARIANTS[(index + 1) % CALLOUT_VARIANTS.length];
    updateAttributes({ variant: next });
  };

  return (
    <NodeViewWrapper data-type="callout" data-variant={variant}>
      <button
        type="button"
        contentEditable={false}
        onClick={cycleVariant}
        disabled={!editor.isEditable}
        aria-label={t("editor.callout.ariaLabel", { label })}
        title={
          editor.isEditable ? t("editor.callout.cycleTitle", { label }) : label
        }
        className="callout-header"
      >
        <Icon className="size-4 shrink-0" />
        <span className="text-xs font-semibold tracking-wide uppercase">
          {label}
        </span>
      </button>
      <NodeViewContent className="callout-content" />
    </NodeViewWrapper>
  );
}
