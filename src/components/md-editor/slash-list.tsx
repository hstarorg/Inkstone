import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { Editor, Range } from "@tiptap/core";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type SlashCommandKey =
  | "text"
  | "h1"
  | "h2"
  | "h3"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "table"
  | "image"
  | "quote"
  | "codeBlock"
  | "mermaid"
  | "mathBlock"
  | "callout"
  | "divider";

export interface SlashCommandItem {
  key: SlashCommandKey;
  keywords: string;
  icon: LucideIcon;
  run: (editor: Editor, range: Range) => void;
}

export interface SlashListProps {
  items: SlashCommandItem[];
  command: (item: SlashCommandItem) => void;
}

export interface SlashListRef {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export const SlashList = forwardRef<SlashListRef, SlashListProps>(
  function SlashList({ items, command }, ref) {
    const { t } = useTranslation();
    const [selected, setSelected] = useState(0);
    const listRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      setSelected(0);
    }, [items]);

    useEffect(() => {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-slash-index="${selected}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }, [selected]);

    useImperativeHandle(ref, () => ({
      onKeyDown: (event) => {
        if (event.isComposing || event.keyCode === 229 || items.length === 0) {
          return false;
        }
        if (event.key === "ArrowDown") {
          setSelected((current) => (current + 1) % items.length);
          return true;
        }
        if (event.key === "ArrowUp") {
          setSelected((current) => (current - 1 + items.length) % items.length);
          return true;
        }
        if (event.key === "Enter") {
          if (items[selected]) command(items[selected]);
          return true;
        }
        return false;
      },
    }));

    if (items.length === 0) {
      return (
        <div className="rounded-lg border bg-popover px-3 py-2 text-sm text-muted-foreground shadow-md">
          {t("editor.slashMenu.noResults")}
        </div>
      );
    }

    return (
      <div
        ref={listRef}
        className="max-h-72 w-48 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md select-none"
      >
        {items.map((item, index) => (
          <button
            key={item.key}
            type="button"
            data-slash-index={index}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => command(item)}
            onMouseEnter={() => setSelected(index)}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
              index === selected && "bg-accent text-accent-foreground",
            )}
          >
            <item.icon className="pointer-events-none size-4 shrink-0" />
            <span className="pointer-events-none">
              {t(`editor.slashMenu.${item.key}`)}
            </span>
          </button>
        ))}
      </div>
    );
  },
);
