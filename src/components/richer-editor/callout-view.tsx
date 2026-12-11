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

const VARIANT_META: Record<
  CalloutVariant,
  { icon: LucideIcon; label: string }
> = {
  note: { icon: Info, label: "Note" },
  tip: { icon: Lightbulb, label: "Tip" },
  important: { icon: MessageSquareWarning, label: "Important" },
  warning: { icon: TriangleAlert, label: "Warning" },
  caution: { icon: Flame, label: "Caution" },
};

export function CalloutView({
  node,
  editor,
  updateAttributes,
}: ReactNodeViewProps) {
  const raw = String(node.attrs.variant ?? "note");
  const variant: CalloutVariant = isCalloutVariant(raw) ? raw : "note";
  const { icon: Icon, label } = VARIANT_META[variant];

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
        aria-label={`Alert: ${label}`}
        title={
          editor.isEditable ? `${label} — click to cycle alert type` : label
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
