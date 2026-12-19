import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { TextSelection } from "@tiptap/pm/state";
import {
  NodeViewContent,
  NodeViewWrapper,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { Check, ChevronDown, ChevronRight, Copy, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  areCodeBlockGrammarsLoaded,
  loadCodeBlockGrammars,
} from "./code-block-highlight";
import {
  buildCodeLanguageOptions,
  COMMON_LANGUAGE_ALIASES,
  filterCodeLanguageOptions,
} from "./code-block-languages";

const FALLBACK_COMMON_LANGUAGES = Object.keys(COMMON_LANGUAGE_ALIASES).sort();

export function CodeBlockView({
  node,
  editor,
  getPos,
  updateAttributes,
  extension,
}: ReactNodeViewProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [grammarsReady, setGrammarsReady] = useState(() =>
    areCodeBlockGrammarsLoaded(),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [dropdownRect, setDropdownRect] = useState<{
    left: number;
    top?: number;
    bottom?: number;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (grammarsReady) return;
    let cancelled = false;
    void loadCodeBlockGrammars().then(() => {
      if (!cancelled && areCodeBlockGrammarsLoaded()) {
        setGrammarsReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [grammarsReady]);

  const languages = useMemo(() => {
    const listed = extension.options.lowlight.listLanguages() as string[];
    return listed.length > 0 ? [...listed].sort() : FALLBACK_COMMON_LANGUAGES;
  }, [extension, grammarsReady]);

  const language = (node.attrs.language as string | null) ?? "";
  const plainLabel = t("editor.codeBlock.plain");

  const allOptions = useMemo(
    () => buildCodeLanguageOptions(languages, plainLabel, language),
    [language, languages, plainLabel],
  );

  const filteredOptions = useMemo(
    () => filterCodeLanguageOptions(allOptions, query),
    [allOptions, query],
  );

  const clampedIdx =
    filteredOptions.length === 0
      ? 0
      : Math.min(highlightedIdx, filteredOptions.length - 1);

  const updateDropdownPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = 208;
    const estimatedHeight = 264;
    const left = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - menuWidth - 8),
    );
    const spaceBelow = window.innerHeight - rect.bottom;
    if (spaceBelow < estimatedHeight && rect.top > spaceBelow) {
      setDropdownRect({
        left,
        bottom: window.innerHeight - rect.top + 4,
      });
    } else {
      setDropdownRect({
        left,
        top: rect.bottom + 4,
      });
    }
  }, []);

  const focusCodeInterior = useCallback(() => {
    if (editor.isDestroyed || !editor.isEditable) return;
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos === "number") {
      try {
        const blockNode = editor.state.doc.nodeAt(pos);
        const blockSize = blockNode?.nodeSize ?? node.nodeSize;
        const currentSel = editor.state.selection;
        const blockStart = pos + 1;
        const blockEnd = Math.max(blockStart, pos + blockSize - 1);
        const targetPos =
          currentSel.from >= blockStart && currentSel.to <= blockEnd
            ? currentSel.from
            : blockStart;
        editor.view.dispatch(
          editor.state.tr.setSelection(
            TextSelection.create(editor.state.doc, targetPos),
          ),
        );
        editor.view.dom.focus({ preventScroll: true });
        editor.view.focus();
        return;
      } catch {
        editor.view.dom.focus({ preventScroll: true });
        editor.view.focus();
        return;
      }
    }
    editor.view.dom.focus({ preventScroll: true });
    editor.view.focus();
  }, [editor, getPos, node.nodeSize]);

  const closePicker = useCallback(
    (restoreCodeFocus: boolean) => {
      setPickerOpen(false);
      setQuery("");
      if (restoreCodeFocus) {
        setTimeout(() => {
          focusCodeInterior();
        }, 0);
      }
    },
    [focusCodeInterior],
  );

  const selectLanguage = useCallback(
    (nextValue: string | null) => {
      updateAttributes({ language: nextValue });
      if (collapsed) {
        setPickerOpen(false);
        setQuery("");
      } else {
        closePicker(true);
      }
    },
    [closePicker, collapsed, updateAttributes],
  );

  const openPicker = () => {
    const activeIndex = Math.max(
      0,
      allOptions.findIndex((opt) => (opt.value ?? "") === language),
    );
    setQuery("");
    setHighlightedIdx(activeIndex);
    updateDropdownPosition();
    setPickerOpen(true);
  };

  useLayoutEffect(() => {
    if (!pickerOpen) return;
    updateDropdownPosition();
    searchInputRef.current?.focus();
  }, [pickerOpen, updateDropdownPosition]);

  useEffect(() => {
    if (!pickerOpen) return;
    optionRefs.current[clampedIdx]?.scrollIntoView({ block: "nearest" });
  }, [clampedIdx, filteredOptions, pickerOpen]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (popoverRef.current?.contains(target) ||
          triggerRef.current?.contains(target))
      ) {
        return;
      }
      setPickerOpen(false);
      setQuery("");
    };
    const onScrollOrResize = (event: Event) => {
      if (
        event.target instanceof Node &&
        popoverRef.current?.contains(event.target)
      ) {
        return;
      }
      updateDropdownPosition();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [pickerOpen, updateDropdownPosition]);

  const lineCount = useMemo(() => {
    const text = node.textContent;
    if (!text) return 1;
    return text.split("\n").length;
  }, [node.textContent]);

  const copyCode = () => {
    void navigator.clipboard.writeText(node.textContent).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <NodeViewWrapper
      className="code-block"
      data-collapsed={collapsed ? "true" : "false"}
    >
      <div className="code-block-header" contentEditable={false}>
        <div className="code-block-header-left">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={
              collapsed
                ? t("editor.codeBlock.expand")
                : t("editor.codeBlock.collapse")
            }
            aria-expanded={!collapsed}
            className="code-block-fold"
          >
            {collapsed ? (
              <ChevronRight className="size-3.5" />
            ) : (
              <ChevronDown className="size-3.5" />
            )}
          </button>
          {editor.isEditable ? (
            <>
              <button
                ref={triggerRef}
                type="button"
                aria-label={t("editor.codeBlock.languageAriaLabel")}
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (pickerOpen) {
                    closePicker(false);
                  } else {
                    openPicker();
                  }
                }}
                className={cn(
                  "code-block-lang-trigger",
                  pickerOpen && "code-block-lang-trigger-open",
                )}
              >
                <span className="pointer-events-none">
                  {language || plainLabel}
                </span>
                <ChevronDown className="pointer-events-none size-3 opacity-65" />
              </button>

              {pickerOpen &&
                dropdownRect &&
                createPortal(
                  <div
                    ref={popoverRef}
                    data-slot="code-language-picker"
                    data-tauri-drag-region="false"
                    style={{
                      left: dropdownRect.left,
                      top: dropdownRect.top,
                      bottom: dropdownRect.bottom,
                    }}
                    className="print-hide fixed z-[80] flex w-52 flex-col overflow-hidden rounded-xl border bg-popover text-xs text-popover-foreground shadow-xl select-none"
                  >
                    <div className="flex items-center gap-1.5 border-b px-2.5 py-1.5">
                      <Search className="size-3.5 shrink-0 text-muted-foreground" />
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={query}
                        spellCheck={false}
                        autoComplete="off"
                        aria-label={t(
                          "editor.codeBlock.searchLanguagePlaceholder",
                        )}
                        placeholder={t(
                          "editor.codeBlock.searchLanguagePlaceholder",
                        )}
                        onChange={(event) => {
                          setQuery(event.target.value);
                          setHighlightedIdx(0);
                        }}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing) return;
                          if (event.key === "ArrowDown") {
                            event.preventDefault();
                            event.stopPropagation();
                            if (filteredOptions.length > 0) {
                              setHighlightedIdx(
                                (idx) => (idx + 1) % filteredOptions.length,
                              );
                            }
                          } else if (event.key === "ArrowUp") {
                            event.preventDefault();
                            event.stopPropagation();
                            if (filteredOptions.length > 0) {
                              setHighlightedIdx(
                                (idx) =>
                                  (idx - 1 + filteredOptions.length) %
                                  filteredOptions.length,
                              );
                            }
                          } else if (event.key === "Enter") {
                            event.preventDefault();
                            event.stopPropagation();
                            const picked = filteredOptions[clampedIdx];
                            if (picked) {
                              selectLanguage(picked.value);
                            }
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            closePicker(!collapsed);
                          }
                        }}
                        className="h-6 min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground placeholder:font-sans placeholder:text-muted-foreground focus:outline-none"
                      />
                    </div>

                    <div
                      role="listbox"
                      aria-label={t("editor.codeBlock.languageAriaLabel")}
                      className="max-h-52 overflow-y-auto p-1"
                    >
                      {filteredOptions.length === 0 ? (
                        <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                          {t("editor.codeBlock.noMatchingLanguage")}
                        </p>
                      ) : (
                        filteredOptions.map((option, idx) => {
                          const isSelected = (option.value ?? "") === language;
                          const isHighlighted = idx === clampedIdx;
                          return (
                            <button
                              key={option.value ?? "__plain__"}
                              ref={(el) => {
                                optionRefs.current[idx] = el;
                              }}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onMouseEnter={() => setHighlightedIdx(idx)}
                              onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                event.preventDefault();
                                event.stopPropagation();
                                selectLanguage(option.value);
                              }}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (event.detail === 0) {
                                  selectLanguage(option.value);
                                }
                              }}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left font-mono text-xs transition-colors",
                                isHighlighted
                                  ? "bg-accent text-accent-foreground"
                                  : "text-popover-foreground hover:bg-accent/60",
                              )}
                            >
                              <span className="pointer-events-none flex min-w-0 flex-1 items-baseline gap-1.5">
                                <span className="truncate">{option.label}</span>
                                {option.aliases.length > 0 && (
                                  <span className="truncate font-sans text-[10px] text-muted-foreground">
                                    {option.aliases.slice(0, 2).join(", ")}
                                  </span>
                                )}
                              </span>
                              {isSelected && (
                                <Check className="pointer-events-none size-3.5 shrink-0 text-primary" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>,
                  document.body,
                )}
            </>
          ) : (
            <span className="code-block-lang">{language || plainLabel}</span>
          )}
          {collapsed && (
            <span className="code-block-line-count">
              {lineCount === 1
                ? t("editor.codeBlock.lineOne")
                : t("editor.codeBlock.lineMany", { count: lineCount })}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={copyCode}
          aria-label={t("editor.codeBlock.copy")}
          title={t("editor.codeBlock.copy")}
          className="code-block-copy"
        >
          {copied ? (
            <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </button>
      </div>
      <div className="code-block-body">
        <div
          className="code-block-gutter"
          aria-hidden="true"
          contentEditable={false}
        >
          {Array.from({ length: lineCount }, (_, idx) => (
            <span key={idx}>{idx + 1}</span>
          ))}
        </div>
        <div className="code-block-scroll">
          <NodeViewContent<"pre">
            as="pre"
            spellCheck={false}
            style={{ whiteSpace: "pre" }}
          />
        </div>
      </div>
    </NodeViewWrapper>
  );
}
