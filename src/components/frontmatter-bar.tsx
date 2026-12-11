import { useState } from "react";
import { ChevronDown, ChevronRight, Plus, Tag, X } from "lucide-react";

function formatPropertyValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function parsePropertyValue(raw: string, previous?: unknown): unknown {
  const trimmed = raw.trim();
  if (Array.isArray(previous)) {
    return trimmed
      ? trimmed
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
  }
  if (typeof previous === "boolean" || previous === undefined) {
    if (trimmed.toLowerCase() === "true") return true;
    if (trimmed.toLowerCase() === "false") return false;
  }
  if (
    (typeof previous === "number" || previous === undefined) &&
    /^-?\d+(?:\.\d+)?$/.test(trimmed)
  ) {
    return Number(trimmed);
  }
  return trimmed;
}

export function FrontmatterBar({
  data,
  hasRawFrontmatter,
  parseError,
  editable,
  onChange,
}: {
  data: Record<string, unknown>;
  hasRawFrontmatter: boolean;
  parseError: string | null;
  editable: boolean;
  onChange: (nextData: Record<string, unknown>) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [addingKey, setAddingKey] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const commitFieldDraft = (key: string, previous: unknown) => {
    const draft = drafts[key];
    if (draft === undefined) return;
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const parsed = parsePropertyValue(draft, previous);
    if (formatPropertyValue(parsed) === formatPropertyValue(previous)) return;
    onChange({ ...data, [key]: parsed });
  };

  const commitNewProperty = () => {
    const key = newKey.trim();
    if (!key) return;
    const val =
      key === "tags"
        ? newValue
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : parsePropertyValue(newValue, undefined);
    onChange({ ...data, [key]: val });
    setNewKey("");
    setNewValue("");
    setAddingKey(false);
  };

  const entries = Object.entries(data);

  if (!hasRawFrontmatter && entries.length === 0) {
    if (!editable) return null;
    return (
      <div className="print-hide inkstone-prose-measure mx-auto px-8 pt-6">
        {!addingKey ? (
          <button
            type="button"
            onClick={() => {
              setAddingKey(true);
              setExpanded(true);
            }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground/70 hover:bg-accent hover:text-foreground"
          >
            <Plus className="size-3" />
            Add property
          </button>
        ) : (
          <div className="rounded-lg border bg-muted/25 p-3 text-xs">
            <div className="flex items-center gap-2">
              <input
                autoFocus
                value={newKey}
                onChange={(event) => setNewKey(event.target.value)}
                placeholder="key (e.g. tags)"
                className="w-32 rounded border bg-background px-2 py-1 text-xs focus:outline-none"
              />
              <input
                value={newValue}
                onChange={(event) => setNewValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter" && newKey.trim()) {
                    event.preventDefault();
                    commitNewProperty();
                  }
                  if (event.key === "Escape") {
                    setAddingKey(false);
                  }
                }}
                placeholder="value"
                className="flex-1 rounded border bg-background px-2 py-1 text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={commitNewProperty}
                className="rounded bg-primary px-2 py-1 text-primary-foreground"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setAddingKey(false)}
                className="rounded p-1 text-muted-foreground hover:bg-accent"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="print-hide inkstone-prose-measure mx-auto px-8 pt-6">
      <div className="rounded-lg border bg-muted/25 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-muted-foreground hover:text-foreground"
        >
          {expanded ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
          <Tag className="size-3" />
          <span className="font-medium">
            Properties{entries.length > 0 ? ` (${entries.length})` : ""}
          </span>
          {parseError && (
            <span className="ml-2 text-amber-600 dark:text-amber-400">
              Invalid YAML (preserved verbatim)
            </span>
          )}
        </button>

        {expanded && (
          <div className="space-y-1.5 border-t px-3 py-2.5">
            {parseError ? (
              <p className="text-muted-foreground">
                YAML frontmatter could not be parsed ({parseError}). It will be
                preserved untouched; switch to Source mode to edit it directly.
              </p>
            ) : (
              <>
                {entries.map(([key, value]) => (
                  <div key={key} className="flex items-center gap-2">
                    <span className="w-28 shrink-0 truncate font-mono text-[11px] text-muted-foreground">
                      {key}
                    </span>
                    {editable ? (
                      <>
                        <input
                          value={drafts[key] ?? formatPropertyValue(value)}
                          onChange={(event) => {
                            const nextRaw = event.target.value;
                            setDrafts((prev) => ({ ...prev, [key]: nextRaw }));
                          }}
                          onBlur={() => commitFieldDraft(key, value)}
                          onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing) return;
                            if (event.key === "Enter") {
                              event.preventDefault();
                              commitFieldDraft(key, value);
                              event.currentTarget.blur();
                            }
                            if (event.key === "Escape") {
                              event.preventDefault();
                              setDrafts((prev) => {
                                const next = { ...prev };
                                delete next[key];
                                return next;
                              });
                              event.currentTarget.blur();
                            }
                          }}
                          className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-foreground hover:border-border focus:border-border focus:bg-background focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label={`Remove property ${key}`}
                          onClick={() => {
                            const next = { ...data };
                            delete next[key];
                            onChange(next);
                          }}
                          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-destructive"
                        >
                          <X className="size-3" />
                        </button>
                      </>
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-foreground">
                        {Array.isArray(value) ? (
                          <span className="flex flex-wrap gap-1">
                            {value.map((item, idx) => (
                              <span
                                key={idx}
                                className="rounded bg-accent px-1.5 py-0.5 text-[11px]"
                              >
                                {String(item)}
                              </span>
                            ))}
                          </span>
                        ) : (
                          formatPropertyValue(value)
                        )}
                      </span>
                    )}
                  </div>
                ))}

                {editable && (
                  <div className="pt-1">
                    {addingKey ? (
                      <div className="flex items-center gap-2">
                        <input
                          autoFocus
                          value={newKey}
                          onChange={(event) => setNewKey(event.target.value)}
                          placeholder="property name"
                          className="w-28 rounded border bg-background px-1.5 py-0.5 text-xs focus:outline-none"
                        />
                        <input
                          value={newValue}
                          onChange={(event) => setNewValue(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing) return;
                            if (event.key === "Enter" && newKey.trim()) {
                              event.preventDefault();
                              commitNewProperty();
                            }
                            if (event.key === "Escape") setAddingKey(false);
                          }}
                          placeholder="value"
                          className="flex-1 rounded border bg-background px-1.5 py-0.5 text-xs focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setAddingKey(false)}
                          className="rounded p-0.5 text-muted-foreground hover:bg-accent"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setAddingKey(true)}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <Plus className="size-3" />
                        Add property
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
