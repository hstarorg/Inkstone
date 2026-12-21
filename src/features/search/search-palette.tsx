import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FilePlus2, FileText } from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import {
  parseSearchCreateTarget,
  resolveHitHighlightTerm,
} from "@/features/search/search-utils";
import { IS_MAC } from "@/lib/platform";
import { vaultApi, type SearchHit } from "@/lib/vault";

const CREATE_NOTE_ITEM_VALUE = "__create_note__";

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
  const [query, setQuery] = useState("");
  const [queryHits, setQueryHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedValue, setSelectedValue] = useState("");
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);
  const modKeyRef = useRef(false);

  const trimmedQuery = query.trim();
  const hits = trimmedQuery ? queryHits : initialHits;
  const createTarget =
    trimmedQuery && !searching && hits.length === 0 && onCreateNote
      ? parseSearchCreateTarget(trimmedQuery)
      : null;

  const effectiveValue =
    hits.length > 0
      ? hits.some((hit) => hit.path === selectedValue)
        ? selectedValue
        : hits[0].path
      : createTarget
        ? CREATE_NOTE_ITEM_VALUE
        : "";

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
        .searchDocs(trimmedQuery, 30)
        .then((results) => {
          if (cancelled || seq !== requestSeqRef.current) return;
          setQueryHits(results);
          setSearching(false);
          setSelectedValue(results[0]?.path ?? "");
        })
        .catch(() => {
          if (cancelled || seq !== requestSeqRef.current) return;
          setQueryHits([]);
          setSearching(false);
          setSelectedValue("");
        });
    }, 80);
    return () => {
      cancelled = true;
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [trimmedQuery]);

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

  return (
    <CommandDialog
      open
      title={t("app.searchNotes")}
      description={t("search.placeholder")}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
      className="print-hide top-[14vh] max-w-xl translate-y-0 border shadow-2xl sm:max-w-xl"
    >
      <Command
        shouldFilter={false}
        value={effectiveValue}
        onValueChange={setSelectedValue}
        onKeyDownCapture={(event) => {
          modKeyRef.current = IS_MAC ? event.metaKey : event.ctrlKey;
        }}
        onPointerDownCapture={(event) => {
          modKeyRef.current = IS_MAC ? event.metaKey : event.ctrlKey;
        }}
        className="p-0"
      >
        <div className="border-b pb-1">
          <CommandInput
            autoFocus
            value={query}
            onValueChange={(next) => {
              const nextTrimmed = next.trim();
              setQuery(next);
              if (nextTrimmed === trimmedQuery) {
                return;
              }
              setQueryHits([]);
              if (!nextTrimmed) {
                setSearching(false);
                setSelectedValue("");
              } else {
                setSearching(true);
              }
            }}
            placeholder={t("search.placeholder")}
          />
        </div>

        <CommandList className="max-h-96 p-1.5">
          {hits.length === 0 ? (
            createTarget ? (
              <div className="space-y-1">
                <p className="px-3 pt-3 pb-1 text-xs text-muted-foreground">
                  {t("search.noMatches")}
                </p>
                <CommandItem
                  value={CREATE_NOTE_ITEM_VALUE}
                  onSelect={triggerCreateNote}
                  className="justify-between gap-2.5 rounded-lg px-3 py-2.5 data-selected:bg-accent data-selected:text-accent-foreground"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <FilePlus2 className="size-4 shrink-0 text-primary" />
                    <span className="truncate text-sm font-medium">
                      {t("search.createNoteAction", {
                        path: createTarget.displayPath,
                      })}
                    </span>
                  </span>
                  <CommandShortcut className="shrink-0 rounded border bg-background/80 px-1.5 py-0.5 font-sans text-[10px] tracking-normal text-muted-foreground">
                    ↵
                  </CommandShortcut>
                </CommandItem>
              </div>
            ) : searching ? null : (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                {trimmedQuery ? t("search.noMatches") : t("search.emptyVault")}
              </p>
            )
          ) : (
            hits.map((hit) => (
              <CommandItem
                key={hit.path}
                value={hit.path}
                onSelect={() => openHit(hit, modKeyRef.current)}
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
                className="items-start gap-2.5 rounded-lg px-3 py-2 data-selected:bg-accent data-selected:text-accent-foreground [&>svg:last-child]:hidden"
              >
                <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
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
              </CommandItem>
            ))
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
