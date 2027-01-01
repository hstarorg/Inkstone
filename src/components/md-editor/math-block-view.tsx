import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  NodeViewWrapper,
  useEditorState,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { AlertCircle, Check } from "lucide-react";
import { hasPrimaryModifier } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { getMountedEditorDom } from "./focus-mode";
import { getCachedKatexHtml, renderKatexHtml } from "./katex-renderer";

export function MathBlockView({
  node,
  editor,
  updateAttributes,
  selected,
}: ReactNodeViewProps) {
  const { t } = useTranslation();
  const latex = String(node.attrs.latex ?? "");
  const trimmed = latex.trim();
  const [editing, setEditing] = useState(() => trimmed.length === 0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const allowInitialAutoFocusRef = useRef(
    trimmed.length === 0 &&
      Boolean(
        editor.isFocused ||
        getMountedEditorDom(editor)?.contains(document.activeElement),
      ),
  );
  const pendingFocusRef = useRef(false);

  useEffect(() => {
    if (!allowInitialAutoFocusRef.current) return;
    const timer = window.setTimeout(() => {
      allowInitialAutoFocusRef.current = false;
    }, 150);
    return () => window.clearTimeout(timer);
  }, []);

  const editable = useEditorState({
    editor,
    selector: ({ editor: activeEditor }) => activeEditor.isEditable,
  });

  const cachedHtml = trimmed ? getCachedKatexHtml(trimmed, true) : null;
  const [asyncRender, setAsyncRender] = useState<{
    source: string;
    html: string;
    error: string | null;
  } | null>(null);

  const renderState = useMemo(() => {
    if (!trimmed) {
      return { html: "", error: null };
    }
    if (cachedHtml !== null) {
      return { html: cachedHtml, error: null };
    }
    if (asyncRender?.source === trimmed) {
      return { html: asyncRender.html, error: asyncRender.error };
    }
    return { html: asyncRender?.html ?? "", error: null };
  }, [asyncRender, cachedHtml, trimmed]);

  useEffect(() => {
    if (!trimmed || cachedHtml !== null) return;
    let cancelled = false;
    void renderKatexHtml(trimmed, true).then((outcome) => {
      if (cancelled) return;
      if (outcome.ok) {
        setAsyncRender({ source: trimmed, html: outcome.html, error: null });
      } else {
        setAsyncRender((prev) => ({
          source: trimmed,
          html: prev?.html ?? "",
          error: outcome.error,
        }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cachedHtml, trimmed]);

  const showSourceEditor = editable && (editing || trimmed.length === 0);

  useEffect(() => {
    if (!showSourceEditor) return;
    const shouldFocus =
      pendingFocusRef.current ||
      (allowInitialAutoFocusRef.current && selected && trimmed.length === 0);
    if (!shouldFocus) return;
    pendingFocusRef.current = false;
    allowInitialAutoFocusRef.current = false;
    const el = textareaRef.current;
    if (el && document.activeElement !== el) {
      el.focus();
    }
  }, [selected, showSourceEditor, trimmed.length]);

  const finishEditing = () => {
    if (trimmed.length === 0) return;
    setEditing(false);
  };

  return (
    <NodeViewWrapper
      data-type="math-block"
      data-editing={showSourceEditor ? "true" : "false"}
      className={cn(
        "inkstone-math-block",
        showSourceEditor && "inkstone-math-block-editing",
        selected && !showSourceEditor && "inkstone-math-block-selected",
      )}
    >
      {showSourceEditor && (
        <div
          className="print-hide inkstone-math-block-editor"
          contentEditable={false}
        >
          <div className="inkstone-math-block-header">
            <span className="inkstone-math-block-badge">
              $$ · {t("editor.math.blockLabel")}
            </span>
            <button
              type="button"
              disabled={trimmed.length === 0}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                finishEditing();
                if (!editor.isDestroyed) {
                  editor.view.focus();
                }
              }}
              className="inkstone-math-done-btn"
            >
              <Check className="size-3" />
              <span>{t("common.done")}</span>
            </button>
          </div>
          <textarea
            ref={textareaRef}
            data-testid="math-block-input"
            value={latex}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            placeholder={t("editor.math.blockPlaceholder")}
            rows={Math.min(10, Math.max(2, latex.split("\n").length))}
            onChange={(event) =>
              updateAttributes({ latex: event.target.value })
            }
            onBlur={(event) => {
              const next = event.relatedTarget as Node | null;
              if (next && event.currentTarget.parentElement?.contains(next)) {
                return;
              }
              if (trimmed.length > 0) {
                setEditing(false);
              }
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              const mod = hasPrimaryModifier(event);
              if (
                (event.key === "Escape" || (mod && event.key === "Enter")) &&
                trimmed.length > 0
              ) {
                event.preventDefault();
                event.stopPropagation();
                setEditing(false);
                if (!editor.isDestroyed) {
                  editor.view.focus();
                }
              }
            }}
            className="inkstone-math-textarea"
          />
        </div>
      )}

      <div
        data-testid="math-block-display"
        contentEditable={false}
        title={
          editable && !showSourceEditor
            ? t("editor.math.clickToEditHint")
            : undefined
        }
        onClick={() => {
          if (editable && !showSourceEditor) {
            pendingFocusRef.current = true;
            setEditing(true);
          }
        }}
        className={cn(
          "inkstone-math-display-surface",
          editable && !showSourceEditor && "inkstone-math-display-clickable",
        )}
      >
        {editable && !showSourceEditor && (
          <span className="print-hide inkstone-math-hover-badge">$$</span>
        )}
        {trimmed.length === 0 ? (
          <p className="inkstone-math-empty-hint">
            {t("editor.math.emptyHint")}
          </p>
        ) : (
          <>
            {renderState.error && (
              <div
                data-testid="math-block-error"
                className="inkstone-math-error"
                role="status"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t("editor.math.syntaxError")}</p>
                  <pre className="inkstone-math-error-detail">
                    {renderState.error}
                  </pre>
                  {!showSourceEditor && !renderState.html && (
                    <pre className="inkstone-math-raw-fallback">{latex}</pre>
                  )}
                </div>
              </div>
            )}
            {renderState.html && (
              <div
                className={cn(
                  "inkstone-math-katex-output",
                  renderState.error && "opacity-55",
                )}
                dangerouslySetInnerHTML={{ __html: renderState.html }}
              />
            )}
          </>
        )}
      </div>
    </NodeViewWrapper>
  );
}
