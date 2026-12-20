import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { Editor } from "@tiptap/react";
import {
  Check,
  Link as LinkIcon,
  RemoveFormatting,
  Trash2,
} from "lucide-react";
import { CompactInput, ToolbarSeparator } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import {
  BLOCK_ACTIONS,
  EDIT_LINK_SHORTCUT,
  MARK_ACTIONS,
  TABLE_ACTIONS,
  TABLE_ALIGN_ACTIONS,
  type EditorAction,
} from "./bubble-menu-actions";
import {
  setTableColumnAlignCommand,
  type TableColumnAlign,
} from "./markdown-table";

function ActionButton({
  action,
  label,
  active,
  editor,
}: {
  action: EditorAction;
  label: string;
  active: boolean;
  editor: Editor;
}) {
  const title = action.shortcut ? `${label} (${action.shortcut})` : label;
  return (
    <Toggle
      size="sm"
      pressed={active}
      aria-label={label}
      title={title}
      onMouseDown={(event) => event.preventDefault()}
      onPressedChange={() => action.toggle(editor)}
      className="size-7 min-w-7 rounded-md p-0 hover:bg-accent hover:text-accent-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
    >
      <action.icon className="size-4" />
    </Toggle>
  );
}

export function TableBubbleControls({
  editor,
  tableAlign,
}: {
  editor: Editor;
  tableAlign: TableColumnAlign;
}) {
  const { t } = useTranslation();

  return (
    <>
      {TABLE_ALIGN_ACTIONS.map((item) => {
        const label = t(`editor.bubbleMenu.${item.key}`);
        const active = tableAlign === item.align;
        const Icon = item.icon;
        return (
          <Toggle
            key={item.key}
            size="sm"
            pressed={active}
            aria-label={label}
            title={label}
            onMouseDown={(event) => event.preventDefault()}
            onPressedChange={() => {
              setTableColumnAlignCommand(editor.state, item.align, (tr) =>
                editor.view.dispatch(tr),
              );
              editor.commands.focus();
            }}
            className="size-7 min-w-7 rounded-md p-0 hover:bg-accent hover:text-accent-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          >
            <Icon className="size-3.5" />
          </Toggle>
        );
      })}
      <ToolbarSeparator />
      {TABLE_ACTIONS.map((action) => {
        const label = t(`editor.bubbleMenu.${action.key}`);
        return (
          <Button
            key={action.key}
            type="button"
            variant="ghost"
            size="xs"
            aria-label={label}
            title={label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => action.run(editor)}
            className="h-6 rounded-md px-1.5 text-xs font-normal"
          >
            {label}
          </Button>
        );
      })}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("editor.bubbleMenu.deleteTable")}
        title={t("editor.bubbleMenu.deleteTable")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().deleteTable().run()}
        className="size-7 rounded-md"
      >
        <Trash2 className="size-4" />
      </Button>
    </>
  );
}

export function LinkBubbleEditor({
  inputRef,
  url,
  onUrlChange,
  onApply,
  onRemove,
  onCancel,
  onBlurOutside,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  url: string;
  onUrlChange: (value: string) => void;
  onApply: () => void;
  onRemove: () => void;
  onCancel: () => void;
  onBlurOutside: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div
      className="flex items-center gap-0.5"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          onBlurOutside();
        }
      }}
    >
      <CompactInput
        ref={inputRef}
        surface="ghost"
        textSize="sm"
        autoFocus
        value={url}
        onChange={(event) => onUrlChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            onApply();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        placeholder="https://"
        className="h-7 w-56 border-0 px-2 shadow-none focus-visible:ring-0"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("editor.bubbleMenu.applyLink")}
        title={t("editor.bubbleMenu.applyLink")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onApply}
        className="size-7 rounded-md"
      >
        <Check className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("editor.bubbleMenu.removeLink")}
        title={t("editor.bubbleMenu.removeLink")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onRemove}
        className="size-7 rounded-md"
      >
        <Trash2 className="size-4" />
      </Button>
    </div>
  );
}

export function TextFormattingBubbleControls({
  editor,
  activeBlocks,
  activeMarks,
  linkActive,
  inTable,
  tableAlign,
  onOpenLink,
}: {
  editor: Editor;
  activeBlocks: boolean[];
  activeMarks: boolean[];
  linkActive: boolean;
  inTable: boolean;
  tableAlign: TableColumnAlign;
  onOpenLink: () => void;
}) {
  const { t } = useTranslation();
  const editLinkLabel = t("editor.bubbleMenu.editLink");
  const clearFormattingLabel = t("editor.bubbleMenu.clearFormatting");

  return (
    <>
      {!inTable && (
        <>
          {BLOCK_ACTIONS.map((action, index) => (
            <ActionButton
              key={action.key}
              action={action}
              label={t(`editor.bubbleMenu.${action.key}`)}
              active={activeBlocks[index]}
              editor={editor}
            />
          ))}
          <ToolbarSeparator />
        </>
      )}
      {MARK_ACTIONS.map((action, index) => (
        <ActionButton
          key={action.key}
          action={action}
          label={t(`editor.bubbleMenu.${action.key}`)}
          active={activeMarks[index]}
          editor={editor}
        />
      ))}
      <ToolbarSeparator />
      <Toggle
        size="sm"
        pressed={linkActive}
        aria-label={editLinkLabel}
        title={`${editLinkLabel} (${EDIT_LINK_SHORTCUT})`}
        onMouseDown={(event) => event.preventDefault()}
        onPressedChange={onOpenLink}
        className="size-7 min-w-7 rounded-md p-0 hover:bg-accent hover:text-accent-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      >
        <LinkIcon className="size-4" />
      </Toggle>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={clearFormattingLabel}
        title={clearFormattingLabel}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().unsetAllMarks().run()}
        className="size-7 rounded-md"
      >
        <RemoveFormatting className="size-4" />
      </Button>
      {inTable && (
        <>
          <ToolbarSeparator />
          <TableBubbleControls editor={editor} tableAlign={tableAlign} />
        </>
      )}
    </>
  );
}
