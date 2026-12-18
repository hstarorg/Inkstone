import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileText, SearchIcon } from "lucide-react";
import { useBackdropDismiss } from "@/hooks/use-backdrop-dismiss";
import { cn } from "@/lib/utils";
import { vaultApi, type SearchHit } from "@/lib/vault";

export function SearchPalette({
  initialHits,
  onOpen,
  onClose,
}: {
  initialHits: SearchHit[];
  onOpen: (path: string, options?: { newTab?: boolean }) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const backdropDismiss = useBackdropDismiss(onClose);
  const [query, setQuery] = useState("");
  const [queryHits, setQueryHits] = useState<SearchHit[]>([]);
  const [selected, setSelected] = useState(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const trimmedQuery = query.trim();
  const hits = trimmedQuery ? queryHits : initialHits;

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
      vaultApi
        .searchDocs(query, 30)
        .then((results) => {
          if (cancelled || seq !== requestSeqRef.current) return;
          setQueryHits(results);
          setSelected(0);
        })
        .catch(() => {
          if (cancelled || seq !== requestSeqRef.current) return;
          setQueryHits([]);
        });
    }, 80);
    return () => {
      cancelled = true;
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [query, trimmedQuery]);

  const openHit = (hit: SearchHit | undefined, newTab = false) => {
    if (!hit) return;
    onOpen(hit.path, { newTab });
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
      openHit(hits[selected], event.metaKey || event.ctrlKey);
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
                setSelected(0);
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
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {query.trim() ? t("search.noMatches") : t("search.emptyVault")}
            </p>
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
