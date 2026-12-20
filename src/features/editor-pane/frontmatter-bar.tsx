import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Code2, Tag } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

function safeJsonStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(value, (_key, nested: unknown) => {
      if (typeof nested === "object" && nested !== null) {
        if (seen.has(nested)) return "[Circular]";
        seen.add(nested);
      }
      return nested;
    });
  } catch {
    return "[Unserializable]";
  }
}

function formatPropertyValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value.map((item) => formatPropertyValue(item)).join(", ");
  }
  if (typeof value === "object") {
    return safeJsonStringify(value);
  }
  try {
    return String(value);
  } catch {
    return "[Unserializable]";
  }
}

export function FrontmatterBar({
  data,
  hasRawFrontmatter,
  parseError,
  compactTop = false,
  onEditInSource,
}: {
  data: Record<string, unknown>;
  hasRawFrontmatter: boolean;
  parseError: string | null;
  compactTop?: boolean;
  onEditInSource?: () => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  if (!hasRawFrontmatter) {
    return null;
  }

  const entries = Object.entries(data);

  return (
    <div
      className={`print-hide inkstone-prose-measure mx-auto px-8 ${compactTop ? "pt-2.5" : "pt-6"}`}
    >
      <Collapsible
        open={expanded}
        onOpenChange={setExpanded}
        className="rounded-lg border bg-muted/25 text-xs"
      >
        <div className="flex items-center justify-between gap-2 pr-2">
          <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-1.5 px-3 py-2 text-left text-muted-foreground hover:text-foreground">
            {expanded ? (
              <ChevronDown className="size-3.5 shrink-0" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" />
            )}
            <Tag className="size-3 shrink-0" />
            <span className="font-medium">
              {entries.length > 0
                ? t("frontmatter.propertiesWithCount", {
                    count: entries.length,
                  })
                : t("frontmatter.properties")}
            </span>
            {parseError && (
              <Badge
                variant="outline"
                className="ml-2 h-auto max-w-48 truncate border-amber-500/35 bg-amber-500/10 px-1.5 py-0 text-[10px] text-amber-700 dark:text-amber-400"
              >
                {t("frontmatter.invalidYamlBadge")}
              </Badge>
            )}
          </CollapsibleTrigger>

          {expanded && onEditInSource && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onEditInSource}
              className="h-6 shrink-0 gap-1 rounded px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
            >
              <Code2 className="size-3" />
              <span>{t("frontmatter.editInSource")}</span>
            </Button>
          )}
        </div>

        <CollapsibleContent className="space-y-1.5 border-t px-3 py-2.5">
          {parseError ? (
            <p className="text-muted-foreground">
              {t("frontmatter.invalidYamlDescription", { error: parseError })}
            </p>
          ) : entries.length === 0 ? (
            <p className="text-muted-foreground">
              {t("frontmatter.emptyBlock")}
            </p>
          ) : (
            entries.map(([key, value]) => (
              <div key={key} className="flex items-start gap-2">
                <span className="w-28 shrink-0 truncate pt-0.5 font-mono text-[11px] text-muted-foreground">
                  {key}
                </span>
                <span className="min-w-0 flex-1 break-words text-foreground">
                  {Array.isArray(value) ? (
                    <span className="flex flex-wrap gap-1">
                      {value.map((item, idx) => (
                        <Badge
                          key={idx}
                          variant="secondary"
                          className="h-auto rounded bg-accent px-1.5 py-0.5 text-[11px] font-normal text-foreground"
                        >
                          {formatPropertyValue(item)}
                        </Badge>
                      ))}
                    </span>
                  ) : (
                    formatPropertyValue(value)
                  )}
                </span>
              </div>
            ))
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
