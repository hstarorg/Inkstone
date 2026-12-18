import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FilePlus2, FileText, SearchIcon } from "lucide-react";
import { useBackdropDismiss } from "@/hooks/use-backdrop-dismiss";
import { cn } from "@/lib/utils";
import { vaultApi, type SearchHit } from "@/lib/vault";

export interface SearchCreateTarget {
  parentDir: string;
  fileName: string;
  displayPath: string;
}

const INVALID_CREATE_SEGMENT_RE = /[<>:"|?*]/;
const WINDOWS_RESERVED_STEM_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function parseSearchCreateTarget(
  rawQuery: string,
): SearchCreateTarget | null {
  const normalized = rawQuery
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!normalized || normalized.length > 160) return null;

  const segments = normalized.split("/");
  for (const seg of segments) {
    const cleanSeg = seg.trim();
    if (
      !cleanSeg ||
      cleanSeg === "." ||
      cleanSeg === ".." ||
      cleanSeg.startsWith(".") ||
      INVALID_CREATE_SEGMENT_RE.test(cleanSeg)
    ) {
      return null;
    }
    const stem = cleanSeg.replace(/\.(md|markdown)$/i, "");
    if (!stem || WINDOWS_RESERVED_STEM_RE.test(stem)) {
      return null;
    }
  }

  const normalizedSegments = segments.map((s) => s.trim());
  const rawLast = normalizedSegments[normalizedSegments.length - 1];
  const fileName = /\.(md|markdown)$/i.test(rawLast)
    ? rawLast
    : `${rawLast}.md`;
  const parentDir = normalizedSegments.slice(0, -1).join("/");
  const displayPath = parentDir ? `${parentDir}/${fileName}` : fileName;

  return { parentDir, fileName, displayPath };
}

export function resolveHitHighlightTerm(
  hit: SearchHit,
  rawQuery: string,
): string | undefined {
  if (hit.matchKind !== "content") return undefined;
  const candidate = (hit.snippetMatch || rawQuery).trim();
  return candidate.length > 0 ? candidate : undefined;
}

export function SearchPalette({
  initialHits,
  onOpen,
  onCreateNote,
  onClose,
}: {
  initialHits: SearchHit[];
  onOpen: (
    path: string,
    options?: { newTab?: boolean; highlightTerm?: string },
  ) => void;
  onCreateNote?: (parentDir: string, fileName: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const backdropDismiss = useBackdropDismiss(onClose);
  const [query, setQuery] = useState("");
  const [queryHits, setQueryHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const trimmedQuery = query.trim();
  const hits = trimmedQuery ? queryHits : initialHits;
  const createTarget =
    trimmedQuery && !searching && hits.length === 0 && onCreateNote
      ? parseSearchCreateTarget(trimmedQuery)
      : null;

  useEffect(() => {
    itemRefs.current[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected, hits]);

  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current);
    const seq = ++requestSeqRef.current;
    if (!trimmedQuery) {
      return;
    }
    let cancelled = false;
    debounce.current = setTimeout(() => {
      setSearching(true);
      vaultApi
        .searchDocs(query, 30)
        .then((results) => {
          if (cancelled || seq !== requestSeqRef.current) return;
          setQueryHits(results);
          setSearching(false);
          setSelected(0);
        })
        .catch(() => {
          if (cancelled || seq !== requestSeqRef.current) return;
          setQueryHits([]);
          setSearching(false);
        });
    }, 80);
    return () => {
      cancelled = true;
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [query, trimmedQuery]);

  const openHit = (hit: SearchHit | undefined, newTab = false) => {
    if (!hit) return;
    onOpen(hit.path, {
      newTab,
      highlightTerm: resolveHitHighlightTerm(hit, trimmedQuery),
    });
    onClose();
  };

  const triggerCreateNote = () => {
    if (!createTarget || !onCreateNote) return;
    void onCreateNote(createTarget.parentDir, createTarget.fileName);
    onClose();
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((current) =>
        hits.length === 0 ? 0 : Math.min(current + 1, hits.length - 1),
      );
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((current) => Math.max(current - 1, 0));
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (hits.length > 0) {
        openHit(hits[selected], event.metaKey || event.ctrlKey);
      } else if (createTarget) {
        triggerCreateNote();
      }
    }
  };

  return (
    <div
      className="print-hide fixed inset-0 z-[60] flex items-start justify-center bg-black/25 pt-[14vh]"
      onPointerDown={backdropDismiss.onPointerDown}
      onClick={backdropDismiss.onClick}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl"
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 border-b px-3.5">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              if (!next.trim()) {
                setSearching(false);
                setSelected(0);
              } else {
                setSearching(true);
              }
            }}
            placeholder={t("search.placeholder")}
            className="h-11 flex-1 bg-transparent text-sm focus:outline-none"
          />
          <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            ESC
          </kbd>
        </div>
        <div className="max-h-96 overflow-y-auto p-1.5">
          {hits.length === 0 ? (
            createTarget ? (
              <div className="space-y-1">
                <p className="px-3 pt-3 pb-1 text-xs text-muted-foreground">
                  {t("search.noMatches")}
                </p>
                <button
                  type="button"
                  onPointerDown={(event) => {
                    if (event.button === 0) {
                      event.preventDefault();
                      triggerCreateNote();
                    }
                  }}
                  onClick={(event) => {
                    if (event.detail === 0) {
                      triggerCreateNote();
                    }
                  }}
                  className="flex w-full items-center justify-between gap-2.5 rounded-lg bg-accent px-3 py-2.5 text-left text-accent-foreground transition-colors"
                >
                  <span className="pointer-events-none flex min-w-0 items-center gap-2.5">
                    <FilePlus2 className="size-4 shrink-0 text-primary" />
                    <span className="truncate text-sm font-medium">
                      {t("search.createNoteAction", {
                        path: createTarget.displayPath,
                      })}
                    </span>
                  </span>
                  <kbd className="pointer-events-none shrink-0 rounded border bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    ↵
                  </kbd>
                </button>
              </div>
            ) : (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                {trimmedQuery ? t("search.noMatches") : t("search.emptyVault")}
              </p>
            )
          ) : (
            hits.map((hit, index) => (
              <button
                key={hit.path}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                onPointerDown={(event) => {
                  if (event.button === 0) {
                    event.preventDefault();
                    openHit(hit, event.metaKey || event.ctrlKey);
                  }
                }}
                onClick={(event) => {
                  if (event.detail === 0) {
                    openHit(hit, event.metaKey || event.ctrlKey);
                  }
                }}
                onMouseDown={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                  }
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                    openHit(hit, true);
                  }
                }}
                onMouseEnter={() => setSelected(index)}
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition-colors",
                  index === selected && "bg-accent text-accent-foreground",
                )}
              >
                <FileText className="pointer-events-none mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="pointer-events-none min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-medium">
                      {hit.displayName}
                    </span>
                    {hit.folder && (
                      <span className="truncate text-[11px] text-muted-foreground">
                        {hit.folder}
                      </span>
                    )}
                  </span>
                  {(hit.snippetPrefix ||
                    hit.snippetMatch ||
                    hit.snippetSuffix) && (
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {hit.snippetPrefix}
                      {hit.snippetMatch && (
                        <mark className="rounded-xs bg-amber-300/40 px-0.5 font-semibold text-foreground dark:bg-amber-400/25">
                          {hit.snippetMatch}
                        </mark>
                      )}
                      {hit.snippetSuffix}
                    </span>
                  )}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
