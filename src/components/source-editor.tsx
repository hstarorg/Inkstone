export function SourceEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <textarea
        value={value}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Tab" &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            const target = event.currentTarget;
            // Use execCommand first so native textarea undo/redo history stays intact.
            if (document.execCommand("insertText", false, "  ")) {
              return;
            }
            const start = target.selectionStart;
            const end = target.selectionEnd;
            const next = `${value.slice(0, start)}  ${value.slice(end)}`;
            onChange(next);
            requestAnimationFrame(() => {
              target.selectionStart = start + 2;
              target.selectionEnd = start + 2;
            });
          }
        }}
        placeholder="Write raw Markdown…"
        style={{
          maxWidth: "var(--editor-max-width, 70ch)",
          fontSize: "calc(var(--editor-font-size, 16px) * 0.875)",
          lineHeight: "var(--editor-line-height, 1.75)",
        }}
        className="mx-auto h-full w-full flex-1 resize-none bg-transparent px-8 py-8 font-mono text-foreground focus:outline-none"
      />
    </div>
  );
}
