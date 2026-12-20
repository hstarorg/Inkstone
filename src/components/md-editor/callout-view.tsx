import { useTranslation } from "react-i18next";
import {
  NodeViewContent,
  NodeViewWrapper,
  useEditorState,
  type ReactNodeViewProps,
} from "@tiptap/react";
import {
  ChevronDown,
  Flame,
  Info,
  Lightbulb,
  MessageSquareWarning,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  const editable = useEditorState({
    editor,
    selector: ({ editor: activeEditor }) => activeEditor.isEditable,
  });

  const raw = String(node.attrs.variant ?? "note");
  const variant: CalloutVariant = isCalloutVariant(raw) ? raw : "note";
  const Icon = VARIANT_ICONS[variant];
  const label = t(`editor.callout.variants.${variant}`);

  return (
    <NodeViewWrapper data-type="callout" data-variant={variant}>
      {editable ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                contentEditable={false}
                onMouseDown={(event) => event.preventDefault()}
                aria-label={t("editor.callout.ariaLabel", { label })}
                title={t("editor.callout.cycleTitle", { label })}
                className="callout-header"
              />
            }
          >
            <Icon className="size-4 shrink-0" />
            <span className="text-xs font-semibold tracking-wide uppercase">
              {label}
            </span>
            <ChevronDown className="print-hide size-3 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            sideOffset={4}
            data-tauri-drag-region="false"
            className="print-hide min-w-36 rounded-xl p-1 text-xs shadow-lg"
          >
            <DropdownMenuRadioGroup
              value={variant}
              onValueChange={(next) => {
                if (isCalloutVariant(next)) {
                  updateAttributes({ variant: next });
                }
              }}
            >
              {CALLOUT_VARIANTS.map((item) => {
                const ItemIcon = VARIANT_ICONS[item];
                return (
                  <DropdownMenuRadioItem
                    key={item}
                    value={item}
                    closeOnClick
                    className="gap-2 rounded-lg py-1.5 text-xs"
                  >
                    <ItemIcon className="size-3.5 text-muted-foreground" />
                    <span>{t(`editor.callout.variants.${item}`)}</span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <div
          contentEditable={false}
          aria-label={t("editor.callout.ariaLabel", { label })}
          className="callout-header"
        >
          <Icon className="size-4 shrink-0" />
          <span className="text-xs font-semibold tracking-wide uppercase">
            {label}
          </span>
        </div>
      )}
      <NodeViewContent className="callout-content" />
    </NodeViewWrapper>
  );
}
