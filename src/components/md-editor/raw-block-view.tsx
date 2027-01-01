import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  NodeViewWrapper,
  useEditorState,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { Code2 } from "lucide-react";

// Match only blocks composed exclusively of HTML comments so visible HTML between comments is never hidden.
export const HTML_COMMENT_RE = /^\s*(?:<!--(?:(?!-->)[\s\S])*-->\s*)+$/;

export function RawBlockView({
  node,
  editor,
  updateAttributes,
}: ReactNodeViewProps) {
  const { t } = useTranslation();
  const markdown = String(node.attrs.markdown ?? "");
  const isComment = HTML_COMMENT_RE.test(markdown);
  const [editing, setEditing] = useState(false);
  const isEditable = useEditorState({
    editor,
    selector: ({ editor: e }) => e.isEditable,
  });

  if (!isEditable) {
    if (isComment) {
      return <NodeViewWrapper className="hidden" />;
    }
    return (
      <NodeViewWrapper className="raw-block-readonly my-3">
        <pre className="overflow-x-auto rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs text-muted-foreground">
          {markdown}
        </pre>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      data-type="raw-block"
      className="my-2 rounded-md border border-dashed border-border bg-muted/30 px-3 py-2"
    >
      <div
        contentEditable={false}
        className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground select-none"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Code2 className="size-3.5" />
          {isComment
            ? t("editor.rawBlock.htmlComment")
            : t("editor.rawBlock.rawMarkdown")}
        </span>
        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          className="rounded px-1.5 py-0.5 hover:bg-accent hover:text-accent-foreground"
        >
          {editing ? t("common.done") : t("editor.rawBlock.editRaw")}
        </button>
      </div>
      {editing ? (
        <textarea
          autoFocus
          contentEditable={false}
          value={markdown}
          onChange={(event) =>
            updateAttributes({ markdown: event.target.value })
          }
          rows={Math.min(12, Math.max(2, markdown.split("\n").length))}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete="off"
          className="w-full resize-y rounded border bg-background p-2 font-mono text-xs text-foreground focus:outline-none"
        />
      ) : (
        <pre
          contentEditable={false}
          onDoubleClick={() => setEditing(true)}
          className="m-0 overflow-x-auto bg-transparent p-0 font-mono text-xs whitespace-pre-wrap text-muted-foreground"
        >
          {markdown}
        </pre>
      )}
    </NodeViewWrapper>
  );
}
