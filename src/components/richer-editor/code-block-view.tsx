import { useState } from "react";
import {
  NodeViewContent,
  NodeViewWrapper,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { Check, Copy } from "lucide-react";

export function CodeBlockView({
  node,
  editor,
  updateAttributes,
  extension,
}: ReactNodeViewProps) {
  const [copied, setCopied] = useState(false);
  const languages = (
    extension.options.lowlight.listLanguages() as string[]
  ).sort();
  const language = (node.attrs.language as string | null) ?? "";

  const copyCode = () => {
    void navigator.clipboard.writeText(node.textContent).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <NodeViewWrapper className="code-block">
      <div className="code-block-controls" contentEditable={false}>
        {editor.isEditable ? (
          <select
            value={language || "auto"}
            aria-label="Code language"
            onChange={(event) =>
              updateAttributes({
                language:
                  event.target.value === "auto" ? null : event.target.value,
              })
            }
          >
            <option value="auto">plain</option>
            {languages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>
        ) : (
          language && <span className="code-block-lang">{language}</span>
        )}
        <button
          type="button"
          onClick={copyCode}
          aria-label="Copy code"
          className="code-block-copy"
        >
          {copied ? (
            <Check className="size-3.5 text-emerald-400" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </button>
      </div>
      <pre spellCheck={false}>
        <NodeViewContent<"code"> as="code" />
      </pre>
    </NodeViewWrapper>
  );
}
