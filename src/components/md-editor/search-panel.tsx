import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  CaseSensitive,
  ChevronDown,
  ChevronUp,
  Regex,
  WholeWord,
  X,
} from "lucide-react";
import {
  CompactInput,
  CompactInputGroup,
  CompactInputGroupAddon,
  CompactInputGroupInput,
} from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { searchPluginKey } from "./search";

export function SearchPanel({
  editor,
  editable = true,
  initialTerm = "",
  autoFocusInput = true,
  onClose,
}: {
  editor: Editor;
  editable?: boolean;
  initialTerm?: string;
  autoFocusInput?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [term, setTerm] = useState(initialTerm);
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const findInputRef = useRef<HTMLInputElement>(null);

  const { count, active, regexError } = useEditorState({
    editor,
    selector: ({ editor }) => {
      const pluginState = searchPluginKey.getState(editor.state);
      return {
        count: pluginState?.matches.length ?? 0,
        active: pluginState?.activeIndex ?? 0,
        regexError: pluginState?.regexError ?? false,
      };
    },
  });

  useEffect(() => {
    if (autoFocusInput) {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }
  }, [autoFocusInput]);

  useEffect(() => {
    editor.commands.setSearchQuery(term, {
      caseSensitive,
      wholeWord,
      useRegex,
    });
  }, [caseSensitive, editor, term, useRegex, wholeWord]);

  useEffect(() => {
    return () => {
      editor.commands.clearSearch();
    };
  }, [editor]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) {
        editor.commands.findPrevious();
      } else {
        editor.commands.findNext();
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div
      data-testid="editor-search-panel"
      className="print-hide absolute top-2 right-4 z-30 flex items-center gap-1.5 rounded-lg border bg-popover p-1.5 text-popover-foreground shadow-md"
      onKeyDown={handleKeyDown}
    >
      <div className="flex flex-col gap-1">
        <CompactInputGroup
          surface="ghost"
          className="h-7 w-56 rounded-md"
          title={regexError ? t("editor.searchPanel.invalidRegex") : undefined}
        >
          <CompactInputGroupInput
            ref={findInputRef}
            autoFocus={autoFocusInput}
            value={term}
            aria-invalid={regexError || undefined}
            onChange={(event) => setTerm(event.target.value)}
            placeholder={t("editor.searchPanel.findPlaceholder")}
            className="h-full px-2"
          />
          <CompactInputGroupAddon align="inline-end" className="pr-1">
            <ToggleGroup
              multiple
              spacing={1}
              value={[
                ...(caseSensitive ? ["case"] : []),
                ...(wholeWord ? ["word"] : []),
                ...(useRegex ? ["regex"] : []),
              ]}
              onValueChange={(vals) => {
                setCaseSensitive(vals.includes("case"));
                setWholeWord(vals.includes("word"));
                setUseRegex(vals.includes("regex"));
              }}
            >
              <ToggleGroupItem
                value="case"
                aria-label={t("editor.searchPanel.matchCase")}
                title={t("editor.searchPanel.matchCase")}
                className="size-5 min-w-5 rounded p-0 text-muted-foreground hover:bg-accent hover:text-accent-foreground aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:ring-1 aria-pressed:ring-primary/35"
              >
                <CaseSensitive className="size-3.5" />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="word"
                aria-label={t("editor.searchPanel.wholeWord")}
                title={t("editor.searchPanel.wholeWord")}
                className="size-5 min-w-5 rounded p-0 text-muted-foreground hover:bg-accent hover:text-accent-foreground aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:ring-1 aria-pressed:ring-primary/35"
              >
                <WholeWord className="size-3.5" />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="regex"
                aria-label={t("editor.searchPanel.useRegex")}
                title={t("editor.searchPanel.useRegex")}
                className="size-5 min-w-5 rounded p-0 text-muted-foreground hover:bg-accent hover:text-accent-foreground aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:ring-1 aria-pressed:ring-primary/35"
              >
                <Regex className="size-3.5" />
              </ToggleGroupItem>
            </ToggleGroup>
          </CompactInputGroupAddon>
        </CompactInputGroup>
        {editable && (
          <CompactInput
            surface="ghost"
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                editor.commands.replaceActive(replacement);
              }
            }}
            placeholder={t("editor.searchPanel.replacePlaceholder")}
            className="h-7 w-56 rounded-md px-2"
          />
        )}
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <span
            className={cn(
              "w-12 text-center text-xs tabular-nums",
              regexError ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {count > 0 ? `${active + 1}/${count}` : "0/0"}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("editor.searchPanel.previousMatch")}
            onClick={() => editor.commands.findPrevious()}
          >
            <ChevronUp className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("editor.searchPanel.nextMatch")}
            onClick={() => editor.commands.findNext()}
          >
            <ChevronDown className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("editor.searchPanel.closeSearch")}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
        {editable && (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => editor.commands.replaceActive(replacement)}
              className="h-6 px-2 text-xs font-normal"
            >
              {t("editor.searchPanel.replace")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => editor.commands.replaceAll(replacement)}
              className="h-6 px-2 text-xs font-normal"
            >
              {t("editor.searchPanel.replaceAll")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
