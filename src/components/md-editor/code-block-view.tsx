import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { TextSelection } from "@tiptap/pm/state";
import {
  NodeViewContent,
  NodeViewWrapper,
  useEditorState,
  type ReactNodeViewProps,
} from "@tiptap/react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  Rows2,
} from "lucide-react";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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
import {
  extractCodeBlockTitle,
  sanitizeCodeBlockTitleInput,
  updateCodeBlockMetaTitle,
} from "./code-block-meta";
import {
  getCachedMermaidDiagram,
  isMermaidLanguage,
  renderMermaidDiagram,
} from "./mermaid-renderer";

const FALLBACK_COMMON_LANGUAGES = Object.keys(COMMON_LANGUAGE_ALIASES).sort();
const PLAIN_OPTION_KEY = "__plain__";

function toOptionKey(value: string | null): string {
  return value ?? PLAIN_OPTION_KEY;
}

type MermaidPinnedMode = "split" | "code" | null;
type MermaidEffectiveMode = "preview" | "split" | "code";

function readDocumentDarkClass(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark")
  );
}

function subscribeDocumentDarkClass(onStoreChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-theme"],
  });
  return () => observer.disconnect();
}

const NOOP_SUBSCRIBE = () => () => {};

function useMermaidDarkAppearance(enabled: boolean): boolean {
  return useSyncExternalStore(
    enabled ? subscribeDocumentDarkClass : NOOP_SUBSCRIBE,
    readDocumentDarkClass,
    () => false,
  );
}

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
  const [selectedKey, setSelectedKey] = useState(PLAIN_OPTION_KEY);
  const [pinnedMode, setPinnedMode] = useState<MermaidPinnedMode>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const language = (node.attrs.language as string | null) ?? "";
  const rawMeta = (node.attrs.meta as string | null) ?? null;
  const codeTitle = useMemo(() => extractCodeBlockTitle(rawMeta), [rawMeta]);
  const isMermaid = isMermaidLanguage(language);
  const codeText = node.textContent;
  const trimmedCode = codeText.trim();
  const isDark = useMermaidDarkAppearance(isMermaid);
  const targetRenderKey = `${isDark ? "dark" : "light"}\u0000${trimmedCode}`;
  const cachedMermaid =
    isMermaid && trimmedCode
      ? getCachedMermaidDiagram(trimmedCode, isDark)
      : null;

  const [asyncMermaid, setAsyncMermaid] = useState<{
    key: string;
    svg: string;
    error: string | null;
  } | null>(null);

  const mermaidState = useMemo(() => {
    if (!isMermaid || !trimmedCode) {
      return { svg: "", error: null, rendering: false };
    }
    if (cachedMermaid) {
      return { svg: cachedMermaid.svg, error: null, rendering: false };
    }
    if (asyncMermaid?.key === targetRenderKey) {
      return {
        svg: asyncMermaid.svg,
        error: asyncMermaid.error,
        rendering: false,
      };
    }
    return {
      svg: asyncMermaid?.svg ?? "",
      error: null,
      rendering: true,
    };
  }, [asyncMermaid, cachedMermaid, isMermaid, targetRenderKey, trimmedCode]);

  const subscribeEditorFocus = useCallback(
    (onStoreChange: () => void) => {
      if (editor.isDestroyed) return () => {};
      editor.on("focus", onStoreChange);
      editor.on("blur", onStoreChange);
      return () => {
        editor.off("focus", onStoreChange);
        editor.off("blur", onStoreChange);
      };
    },
    [editor],
  );
  const editorFocused = useSyncExternalStore(
    isMermaid ? subscribeEditorFocus : NOOP_SUBSCRIBE,
    () => (isMermaid && !editor.isDestroyed ? editor.view.hasFocus() : false),
    () => false,
  );

  const selectionSnapshot = useEditorState({
    editor,
    selector: ({ editor: activeEditor }) => {
      const editable = activeEditor.isEditable;
      if (!isMermaid || !editable) {
        return { editable, selectionInside: false };
      }
      const pos = typeof getPos === "function" ? getPos() : undefined;
      if (typeof pos !== "number") {
        return { editable, selectionInside: false };
      }
      const blockNode = activeEditor.state.doc.nodeAt(pos);
      const size = blockNode?.nodeSize ?? node.nodeSize;
      const { from, to } = activeEditor.state.selection;
      return {
        editable,
        selectionInside: from >= pos + 1 && to <= pos + size - 1,
      };
    },
  });

  const cursorInside =
    selectionSnapshot.editable &&
    selectionSnapshot.selectionInside &&
    (editorFocused || pickerOpen);

  const effectiveMermaidMode: MermaidEffectiveMode | null = useMemo(() => {
    if (!isMermaid) return null;
    if (!selectionSnapshot.editable) {
      return trimmedCode.length > 0 ? "preview" : "code";
    }
    if (trimmedCode.length === 0) {
      return pinnedMode === "code" ? "code" : "split";
    }
    if (pinnedMode !== null) {
      return pinnedMode;
    }
    return cursorInside ? "split" : "preview";
  }, [
    cursorInside,
    isMermaid,
    pinnedMode,
    selectionSnapshot.editable,
    trimmedCode.length,
  ]);

  const hasExistingSvg = Boolean(mermaidState.svg);

  useEffect(() => {
    if (!isMermaid || !trimmedCode || cachedMermaid) return;

    let cancelled = false;
    const delayMs = hasExistingSvg ? 160 : 0;

    const timer = window.setTimeout(() => {
      void renderMermaidDiagram(trimmedCode, { dark: isDark }).then(
        (outcome) => {
          if (cancelled) return;
          if (outcome.ok) {
            setAsyncMermaid({
              key: targetRenderKey,
              svg: outcome.svg,
              error: null,
            });
          } else {
            setAsyncMermaid((prev) => ({
              key: targetRenderKey,
              svg: prev?.svg ?? "",
              error: outcome.error,
            }));
          }
        },
      );
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    cachedMermaid,
    hasExistingSvg,
    isDark,
    isMermaid,
    targetRenderKey,
    trimmedCode,
  ]);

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
    void grammarsReady;
    const listed = extension.options.lowlight.listLanguages() as string[];
    return listed.length > 0 ? [...listed].sort() : FALLBACK_COMMON_LANGUAGES;
  }, [extension, grammarsReady]);

  const plainLabel = t("editor.codeBlock.plain");

  const allOptions = useMemo(
    () => buildCodeLanguageOptions(languages, plainLabel, language),
    [language, languages, plainLabel],
  );

  const filteredOptions = useMemo(
    () => filterCodeLanguageOptions(allOptions, query),
    [allOptions, query],
  );

  const effectiveSelectedKey =
    filteredOptions.length === 0
      ? ""
      : filteredOptions.some((opt) => toOptionKey(opt.value) === selectedKey)
        ? selectedKey
        : toOptionKey(filteredOptions[0].value);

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

  const selectLanguage = useCallback(
    (nextValue: string | null) => {
      updateAttributes({ language: nextValue });
      if (!isMermaidLanguage(nextValue)) {
        setPinnedMode(null);
      }
      setPickerOpen(false);
      setQuery("");
      if (!collapsed) {
        setTimeout(() => {
          focusCodeInterior();
        }, 0);
      }
    },
    [collapsed, focusCodeInterior, updateAttributes],
  );

  const showTitleInput = editingTitle && selectionSnapshot.editable;

  useEffect(() => {
    if (!showTitleInput) return;
    const raf = requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [showTitleInput]);

  const openTitleEditor = useCallback(() => {
    if (!selectionSnapshot.editable) return;
    setTitleDraft(codeTitle);
    setEditingTitle(true);
  }, [codeTitle, selectionSnapshot.editable]);

  const commitTitle = useCallback(
    (nextRaw: string, restoreCodeFocus: boolean) => {
      const sanitized = sanitizeCodeBlockTitleInput(nextRaw);
      setEditingTitle(false);
      if (sanitized !== codeTitle) {
        updateAttributes({
          meta: updateCodeBlockMetaTitle(rawMeta, sanitized),
        });
      }
      if (restoreCodeFocus && !collapsed) {
        setTimeout(() => {
          focusCodeInterior();
        }, 0);
      }
    },
    [codeTitle, collapsed, focusCodeInterior, rawMeta, updateAttributes],
  );

  const cancelTitleEdit = useCallback(() => {
    setEditingTitle(false);
    setTitleDraft(codeTitle);
    if (!collapsed) {
      setTimeout(() => {
        focusCodeInterior();
      }, 0);
    }
  }, [codeTitle, collapsed, focusCodeInterior]);

  const lineCount = useMemo(() => {
    if (!codeText) return 1;
    return codeText.split("\n").length;
  }, [codeText]);

  const copyCode = () => {
    void navigator.clipboard.writeText(codeText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const showMermaidPreviewPanel =
    isMermaid &&
    !collapsed &&
    (effectiveMermaidMode === "preview" || effectiveMermaidMode === "split");

  // Keep raw source visible as a fallback if pure preview mode encounters invalid Mermaid syntax with no rendered SVG.
  const mermaidFallbackToSource =
    isMermaid &&
    effectiveMermaidMode === "preview" &&
    !mermaidState.svg &&
    !mermaidState.rendering &&
    Boolean(mermaidState.error);

  return (
    <NodeViewWrapper
      className="code-block"
      data-collapsed={collapsed ? "true" : "false"}
      data-mermaid={isMermaid ? "true" : undefined}
      data-mermaid-mode={effectiveMermaidMode ?? undefined}
      data-mermaid-fallback={mermaidFallbackToSource ? "true" : undefined}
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
          {selectionSnapshot.editable ? (
            <Popover
              open={pickerOpen}
              onOpenChange={(nextOpen, eventDetails) => {
                if (nextOpen) {
                  setQuery("");
                  setSelectedKey(toOptionKey(language || null));
                  setPickerOpen(true);
                } else {
                  setPickerOpen(false);
                  setQuery("");
                  if (eventDetails.reason === "escape-key" && !collapsed) {
                    setTimeout(() => {
                      focusCodeInterior();
                    }, 0);
                  }
                }
              }}
            >
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    aria-label={t("editor.codeBlock.languageAriaLabel")}
                    onMouseDown={(event) => event.preventDefault()}
                    className={cn(
                      "code-block-lang-trigger",
                      pickerOpen && "code-block-lang-trigger-open",
                    )}
                  />
                }
              >
                <span className="pointer-events-none">
                  {language || plainLabel}
                </span>
                <ChevronDown className="pointer-events-none size-3 opacity-65" />
              </PopoverTrigger>

              <PopoverContent
                side="bottom"
                align="start"
                sideOffset={4}
                initialFocus={searchInputRef}
                finalFocus={false}
                data-tauri-drag-region="false"
                className="print-hide w-56 gap-0 overflow-hidden rounded-xl border p-0 text-xs shadow-xl select-none"
              >
                <Command
                  data-testid="code-language-picker"
                  shouldFilter={false}
                  value={effectiveSelectedKey}
                  onValueChange={setSelectedKey}
                  className="p-0"
                >
                  <div className="border-b pb-1">
                    <CommandInput
                      ref={searchInputRef}
                      value={query}
                      onValueChange={setQuery}
                      spellCheck={false}
                      autoComplete="off"
                      aria-label={t(
                        "editor.codeBlock.searchLanguagePlaceholder",
                      )}
                      placeholder={t(
                        "editor.codeBlock.searchLanguagePlaceholder",
                      )}
                      className="font-mono text-xs placeholder:font-sans"
                    />
                  </div>

                  <CommandList
                    aria-label={t("editor.codeBlock.languageAriaLabel")}
                    className="max-h-52 p-1"
                  >
                    {filteredOptions.length === 0 ? (
                      <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                        {t("editor.codeBlock.noMatchingLanguage")}
                      </p>
                    ) : (
                      filteredOptions.map((option) => {
                        const key = toOptionKey(option.value);
                        const isSelected = (option.value ?? "") === language;
                        return (
                          <CommandItem
                            key={key}
                            value={key}
                            data-checked={isSelected ? "true" : undefined}
                            onSelect={() => selectLanguage(option.value)}
                            className="gap-2 rounded-lg px-2 py-1.5 font-mono text-xs data-selected:bg-accent data-selected:text-accent-foreground"
                          >
                            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                              <span className="truncate">{option.label}</span>
                              {option.aliases.length > 0 && (
                                <span className="truncate font-sans text-[10px] text-muted-foreground">
                                  {option.aliases.slice(0, 2).join(", ")}
                                </span>
                              )}
                            </span>
                          </CommandItem>
                        );
                      })
                    )}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          ) : (
            <span className="code-block-lang">{language || plainLabel}</span>
          )}
          {showTitleInput ? (
            <input
              ref={titleInputRef}
              type="text"
              data-testid="code-block-title-input"
              value={titleDraft}
              maxLength={120}
              spellCheck={false}
              autoComplete="off"
              aria-label={t("editor.codeBlock.titleAriaLabel")}
              placeholder={t("editor.codeBlock.titlePlaceholder")}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={() => commitTitle(titleDraft, false)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitTitle(titleDraft, true);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  cancelTitleEdit();
                }
              }}
              className="code-block-title-input"
            />
          ) : selectionSnapshot.editable ? (
            <button
              type="button"
              data-testid="code-block-title-trigger"
              aria-label={t("editor.codeBlock.titleAriaLabel")}
              title={codeTitle || t("editor.codeBlock.addTitle")}
              onMouseDown={(event) => event.preventDefault()}
              onClick={openTitleEditor}
              className={cn(
                "code-block-title-btn",
                !codeTitle && "code-block-title-btn-empty",
              )}
            >
              <span className="truncate">
                {codeTitle || t("editor.codeBlock.addTitle")}
              </span>
            </button>
          ) : codeTitle ? (
            <span
              data-testid="code-block-title"
              title={codeTitle}
              className="code-block-title-text"
            >
              {codeTitle}
            </span>
          ) : null}
          {collapsed && (
            <span className="code-block-line-count">
              {lineCount === 1
                ? t("editor.codeBlock.lineOne")
                : t("editor.codeBlock.lineMany", { count: lineCount })}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isMermaid && !collapsed && selectionSnapshot.editable && (
            <ToggleGroup
              data-testid="mermaid-mode-bar"
              spacing={1}
              aria-label={t("editor.mermaid.modeGroupLabel")}
              value={effectiveMermaidMode ? [effectiveMermaidMode] : []}
              onValueChange={(vals) => {
                const next = vals[0] as MermaidEffectiveMode | undefined;
                if (!next) return;
                if (next === "preview") {
                  setPinnedMode(null);
                  if (!editor.isDestroyed) {
                    editor.view.dom.blur();
                  }
                } else {
                  setPinnedMode(next);
                  focusCodeInterior();
                }
              }}
              className="mermaid-mode-bar"
            >
              <ToggleGroupItem
                value="preview"
                aria-label={t("editor.mermaid.preview")}
                title={t("editor.mermaid.preview")}
                disabled={trimmedCode.length === 0}
                onMouseDown={(event) => event.preventDefault()}
                className={cn(
                  "mermaid-mode-btn h-auto min-w-0 rounded-[0.275rem] px-[0.42rem] py-[0.16rem] text-[0.68rem] hover:bg-transparent aria-pressed:bg-background aria-pressed:text-foreground",
                  effectiveMermaidMode === "preview" &&
                    "mermaid-mode-btn-active",
                )}
              >
                <Eye className="size-3" />
                <span>{t("editor.mermaid.preview")}</span>
              </ToggleGroupItem>
              <ToggleGroupItem
                value="split"
                aria-label={t("editor.mermaid.split")}
                title={t("editor.mermaid.split")}
                onMouseDown={(event) => event.preventDefault()}
                className={cn(
                  "mermaid-mode-btn h-auto min-w-0 rounded-[0.275rem] px-[0.42rem] py-[0.16rem] text-[0.68rem] hover:bg-transparent aria-pressed:bg-background aria-pressed:text-foreground",
                  effectiveMermaidMode === "split" && "mermaid-mode-btn-active",
                )}
              >
                <Rows2 className="size-3" />
                <span>{t("editor.mermaid.split")}</span>
              </ToggleGroupItem>
              <ToggleGroupItem
                value="code"
                aria-label={t("editor.mermaid.code")}
                title={t("editor.mermaid.code")}
                onMouseDown={(event) => event.preventDefault()}
                className={cn(
                  "mermaid-mode-btn h-auto min-w-0 rounded-[0.275rem] px-[0.42rem] py-[0.16rem] text-[0.68rem] hover:bg-transparent aria-pressed:bg-background aria-pressed:text-foreground",
                  effectiveMermaidMode === "code" && "mermaid-mode-btn-active",
                )}
              >
                <Code2 className="size-3" />
                <span>{t("editor.mermaid.code")}</span>
              </ToggleGroupItem>
            </ToggleGroup>
          )}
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

      {showMermaidPreviewPanel && (
        <div
          data-testid="mermaid-preview-panel"
          className="mermaid-preview-panel"
          contentEditable={false}
        >
          {trimmedCode.length === 0 ? (
            <p className="mermaid-empty-hint">
              {t("editor.mermaid.emptyHint")}
            </p>
          ) : (
            <>
              {mermaidState.error && (
                <div
                  data-testid="mermaid-error"
                  className="mermaid-error-banner"
                  role="status"
                >
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {t("editor.mermaid.syntaxError")}
                    </p>
                    <pre className="mermaid-error-detail">
                      {mermaidState.error}
                    </pre>
                  </div>
                </div>
              )}
              {mermaidState.svg ? (
                <div
                  data-testid="mermaid-diagram"
                  title={
                    selectionSnapshot.editable &&
                    effectiveMermaidMode === "preview"
                      ? t("editor.mermaid.clickToEditHint")
                      : undefined
                  }
                  onClick={() => {
                    if (
                      selectionSnapshot.editable &&
                      effectiveMermaidMode === "preview"
                    ) {
                      focusCodeInterior();
                    }
                  }}
                  className={cn(
                    "mermaid-diagram-surface",
                    selectionSnapshot.editable &&
                      effectiveMermaidMode === "preview" &&
                      "mermaid-diagram-clickable",
                    mermaidState.error && "opacity-55",
                  )}
                  dangerouslySetInnerHTML={{ __html: mermaidState.svg }}
                />
              ) : (
                mermaidState.rendering && (
                  <p className="mermaid-empty-hint">
                    {t("editor.mermaid.rendering")}
                  </p>
                )
              )}
            </>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
}
