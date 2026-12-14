import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  NodeViewContent,
  NodeViewWrapper,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";

export function CodeBlockView({
  node,
  editor,
  updateAttributes,
  extension,
}: ReactNodeViewProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const languages = useMemo(
    () => (extension.options.lowlight.listLanguages() as string[]).sort(),
    [extension],
  );
  const language = (node.attrs.language as string | null) ?? "";
  const isCustomLanguage = language.length > 0 && !languages.includes(language);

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
            <select
              value={language || "auto"}
              aria-label={t("editor.codeBlock.languageAriaLabel")}
              onChange={(event) =>
                updateAttributes({
                  language:
                    event.target.value === "auto" ? null : event.target.value,
                })
              }
            >
              <option value="auto">{t("editor.codeBlock.plain")}</option>
              {isCustomLanguage && <option value={language}>{language}</option>}
              {languages.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          ) : (
            <span className="code-block-lang">
              {language || t("editor.codeBlock.plain")}
            </span>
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
