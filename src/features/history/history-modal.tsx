import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BookmarkPlus,
  Check,
  FileText,
  History,
  Loader2,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useStore } from "@/hooks/use-store";
import { formatArchiveSize } from "@/lib/backup";
import {
  HistoryController,
  type DiffHunk,
  type HistoryModalTab,
  type SnapshotSource,
} from "@/lib/history";
import { noteDisplayName } from "@/lib/tree-utils";
import type { InstallSafetyGate } from "@/lib/updater";
import { cn } from "@/lib/utils";
import type { DocPayload } from "@/lib/vault";

function sourceBadgeClass(source: SnapshotSource): string {
  switch (source) {
    case "manual":
      return "border-primary/30 bg-primary/12 text-primary";
    case "before_external":
    case "before_restore":
      return "border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300";
    case "external":
      return "border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300";
    case "restored":
      return "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300";
    case "baseline":
    case "auto_save":
      return "border-border bg-muted/65 text-muted-foreground";
  }
}

function DiffHunksView({ hunks }: { hunks: readonly DiffHunk[] }) {
  return (
    <div className="space-y-3 font-mono text-xs leading-relaxed">
      {hunks.map((hunk, hunkIdx) => (
        <div
          key={`${hunk.oldStart}-${hunk.newStart}-${hunkIdx}`}
          className="overflow-hidden rounded-lg border bg-background/60"
        >
          <div className="border-b bg-muted/45 px-3 py-1 text-[11px] text-muted-foreground select-none">
            {`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`}
          </div>
          <div className="divide-y divide-border/30 overflow-x-auto">
            {hunk.lines.map((line, lineIdx) => {
              const isDelete = line.kind === "delete";
              const isInsert = line.kind === "insert";
              return (
                <div
                  key={lineIdx}
                  className={cn(
                    "flex min-w-full items-stretch",
                    isDelete && "bg-rose-500/[0.09] dark:bg-rose-500/[0.13]",
                    isInsert &&
                      "bg-emerald-500/[0.09] dark:bg-emerald-500/[0.13]",
                  )}
                >
                  <span className="w-10 shrink-0 border-r border-border/35 px-1.5 py-0.5 text-right text-[10px] text-muted-foreground/70 select-none">
                    {line.oldLineNo ?? ""}
                  </span>
                  <span className="w-10 shrink-0 border-r border-border/35 px-1.5 py-0.5 text-right text-[10px] text-muted-foreground/70 select-none">
                    {line.newLineNo ?? ""}
                  </span>
                  <span
                    className={cn(
                      "w-5 shrink-0 py-0.5 text-center select-none",
                      isDelete
                        ? "text-rose-600 dark:text-rose-400"
                        : isInsert
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-muted-foreground/50",
                    )}
                  >
                    {isDelete ? "−" : isInsert ? "+" : " "}
                  </span>
                  <span className="min-w-0 flex-1 py-0.5 pr-3 whitespace-pre-wrap break-words">
                    {line.segments.length === 0
                      ? " "
                      : line.segments.map((seg, segIdx) => (
                          <span
                            key={segIdx}
                            className={cn(
                              seg.emphasized &&
                                isDelete &&
                                "rounded-2xs bg-rose-500/25 px-0.5 text-rose-950 dark:bg-rose-400/30 dark:text-rose-100",
                              seg.emphasized &&
                                isInsert &&
                                "rounded-2xs bg-emerald-500/25 px-0.5 text-emerald-950 dark:bg-emerald-400/30 dark:text-emerald-100",
                            )}
                          >
                            {seg.text}
                          </span>
                        ))}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function HistoryModal({
  vaultPath,
  docPath,
  currentContent,
  currentContentHash,
  initialTab,
  getSafetyGate,
  onFlushActiveForSnapshot,
  onApplyRestored,
  onToast,
  onClose,
}: {
  vaultPath: string;
  docPath: string | null;
  currentContent: string;
  currentContentHash: string | null;
  initialTab: HistoryModalTab;
  getSafetyGate: () => InstallSafetyGate;
  onFlushActiveForSnapshot: () => Promise<{
    content: string;
    contentHash: string | null;
  }>;
  onApplyRestored: (payload: DocPayload) => Promise<void>;
  onToast?: (message: string) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [controller] = useState(() => new HistoryController());
  const state = useStore(controller, (s) => s);
  const [snapshotLabel, setSnapshotLabel] = useState("");
  const snapshotLabelInputRef = useRef<HTMLInputElement>(null);
  const timelineRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const deletedRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const liveDocRef = useRef({ currentContent, currentContentHash });

  useEffect(() => {
    liveDocRef.current = { currentContent, currentContentHash };
    void controller.syncLiveDocument(currentContent, currentContentHash);
  }, [controller, currentContent, currentContentHash]);

  useEffect(() => {
    void controller.openForContext({
      vaultPath,
      docPath,
      currentContent: liveDocRef.current.currentContent,
      currentContentHash: liveDocRef.current.currentContentHash,
      initialTab,
    });
    return () => {
      controller.cancelPendingRequests();
    };
  }, [controller, vaultPath, docPath, initialTab]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (
        (event.key === "ArrowDown" || event.key === "ArrowUp") &&
        !(document.activeElement instanceof HTMLInputElement)
      ) {
        event.preventDefault();
        void controller.stepSelection(event.key === "ArrowDown" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controller]);

  useEffect(() => {
    if (state.activeTab === "document" && state.selectedSnapshotId) {
      timelineRefs.current
        .get(state.selectedSnapshotId)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [state.activeTab, state.selectedSnapshotId]);

  useEffect(() => {
    const selectedDeletedPath = state.selectedDeletedDoc?.path;
    if (state.activeTab === "deleted" && selectedDeletedPath) {
      deletedRefs.current
        .get(selectedDeletedPath)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [state.activeTab, state.selectedDeletedDoc?.path]);

  const submitManualSnapshot = () => {
    void controller
      .createManualSnapshot(onFlushActiveForSnapshot, snapshotLabel)
      .then((created) => {
        if (created) {
          setSnapshotLabel("");
          onToast?.(t("history.snapshotSavedToast"));
        }
      });
  };

  const formatTimestamp = (ms: number) =>
    new Intl.DateTimeFormat(i18n.resolvedLanguage || i18n.language || "en", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(ms));

  const selectedSnapshot =
    state.snapshots.find((s) => s.id === state.selectedSnapshotId) ?? null;

  const isSelectedIdentical =
    state.detailMode === "diff" && state.selectedDiff
      ? state.selectedDiff.identical && !state.selectedDiff.lineEndingChanged
      : Boolean(
          selectedSnapshot &&
          state.currentContentHash &&
          selectedSnapshot.contentHash === state.currentContentHash,
        );

  const errorText = state.errorKey
    ? t(`history.errors.${state.errorKey}`)
    : state.error;

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-label={t("history.title")}
        className="print-hide flex h-[min(640px,86vh)] w-full max-w-[920px] flex-col gap-0 overflow-hidden rounded-2xl border p-0 shadow-2xl sm:max-w-[920px]"
      >
        <div className="flex h-13 shrink-0 items-center justify-between gap-4 border-b px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <History className="size-4 shrink-0 text-primary" />
              <h2 className="truncate text-sm font-semibold tracking-tight text-foreground">
                {t("history.title")}
                {docPath && state.activeTab === "document"
                  ? ` · ${noteDisplayName(docPath)}`
                  : ""}
              </h2>
            </div>

            <Tabs
              value={state.activeTab}
              onValueChange={(next) => {
                if (next === "document" || next === "deleted") {
                  void controller.setActiveTab(next);
                }
              }}
              className="shrink-0 gap-0"
            >
              <TabsList
                aria-label={t("history.title")}
                className="h-auto rounded-lg border bg-muted/50 p-0.5 group-data-horizontal/tabs:h-auto"
              >
                <TabsTrigger
                  value="document"
                  className="h-auto rounded-md border-0 px-2.5 py-1 text-xs font-normal text-muted-foreground hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-xs data-active:bg-background data-active:font-medium data-active:text-foreground dark:data-active:border-transparent dark:data-active:bg-background"
                >
                  {t("history.tabs.document")}
                </TabsTrigger>
                <TabsTrigger
                  value="deleted"
                  className="h-auto rounded-md border-0 px-2.5 py-1 text-xs font-normal text-muted-foreground hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-xs data-active:bg-background data-active:font-medium data-active:text-foreground dark:data-active:border-transparent dark:data-active:bg-background"
                >
                  {t("history.tabs.deleted")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                aria-label={t("history.closeAriaLabel")}
              />
            }
          >
            <X className="size-4" />
          </DialogClose>
        </div>

        {errorText && (
          <div className="border-b border-destructive/20 bg-destructive/10 px-5 py-2 text-xs text-destructive">
            {errorText}
          </div>
        )}

        {state.activeTab === "document" ? (
          !docPath ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
              <History className="size-8 opacity-35" />
              <p>{t("history.noActiveNote")}</p>
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => void controller.setActiveTab("deleted")}
              >
                {t("history.tabs.deleted")}
              </Button>
            </div>
          ) : (
            <div className="flex min-h-0 min-w-0 flex-1">
              <aside className="flex w-64 shrink-0 flex-col border-r bg-sidebar/55">
                <div className="space-y-1.5 border-b p-2.5">
                  <Input
                    ref={snapshotLabelInputRef}
                    type="text"
                    value={snapshotLabel}
                    maxLength={80}
                    disabled={state.creatingSnapshot}
                    onChange={(event) => setSnapshotLabel(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === "Enter") {
                        event.preventDefault();
                        submitManualSnapshot();
                      }
                    }}
                    placeholder={t("history.snapshotLabelPlaceholder")}
                    aria-label={t("history.snapshotLabelPlaceholder")}
                    className="h-7 bg-background/80 px-2.5 text-xs md:text-xs dark:bg-background/80"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={state.creatingSnapshot}
                    onClick={submitManualSnapshot}
                    className="h-8 w-full justify-center gap-1.5 text-xs"
                  >
                    {state.creatingSnapshot ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <BookmarkPlus className="size-3.5" />
                    )}
                    <span>
                      {state.creatingSnapshot
                        ? t("history.savingSnapshot")
                        : t("history.saveSnapshot")}
                    </span>
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto p-2">
                  {state.loadingSnapshots ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" />
                      <span>{t("history.loading")}</span>
                    </div>
                  ) : state.snapshots.length === 0 ? (
                    <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                      {t("history.emptySnapshots")}
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {state.snapshots.map((snap) => {
                        const selected = snap.id === state.selectedSnapshotId;
                        return (
                          <button
                            key={snap.id}
                            ref={(node) => {
                              if (node) {
                                timelineRefs.current.set(snap.id, node);
                              } else {
                                timelineRefs.current.delete(snap.id);
                              }
                            }}
                            type="button"
                            onClick={() =>
                              void controller.selectSnapshot(snap.id)
                            }
                            className={cn(
                              "flex w-full flex-col gap-1.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                              selected
                                ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs"
                                : "text-sidebar-foreground/85 hover:bg-sidebar-accent/55",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "h-auto rounded px-1.5 py-0.5 text-[10px]",
                                  sourceBadgeClass(snap.source),
                                )}
                              >
                                {t(`history.sources.${snap.source}`)}
                              </Badge>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {formatArchiveSize(snap.byteSize)}
                              </span>
                            </div>
                            <span className="text-xs font-medium">
                              {formatTimestamp(snap.createdAtMs)}
                            </span>
                            {snap.label && (
                              <span className="truncate text-[11px] text-muted-foreground">
                                {snap.label}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </aside>

              <div className="flex min-w-0 flex-1 flex-col bg-popover">
                <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4">
                  <div className="flex items-center gap-3">
                    <Tabs
                      value={state.detailMode}
                      onValueChange={(next) => {
                        if (next === "diff" || next === "preview") {
                          void controller.setDetailMode(next);
                        }
                      }}
                      className="gap-0"
                    >
                      <TabsList
                        aria-label={t("history.modes.diff")}
                        className="h-auto rounded-lg border bg-muted/50 p-0.5 group-data-horizontal/tabs:h-auto"
                      >
                        <TabsTrigger
                          value="diff"
                          className="h-auto rounded-md border-0 px-2.5 py-1 text-xs font-normal text-muted-foreground hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-xs data-active:bg-background data-active:font-medium data-active:text-foreground dark:data-active:border-transparent dark:data-active:bg-background"
                        >
                          {t("history.modes.diff")}
                        </TabsTrigger>
                        <TabsTrigger
                          value="preview"
                          className="h-auto rounded-md border-0 px-2.5 py-1 text-xs font-normal text-muted-foreground hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-xs data-active:bg-background data-active:font-medium data-active:text-foreground dark:data-active:border-transparent dark:data-active:bg-background"
                        >
                          {t("history.modes.preview")}
                        </TabsTrigger>
                      </TabsList>
                    </Tabs>

                    {state.detailMode === "diff" && state.selectedDiff && (
                      <div className="flex items-center gap-1.5 font-mono text-xs">
                        <span className="text-emerald-600 dark:text-emerald-400">
                          +{state.selectedDiff.addedLines}
                        </span>
                        <span className="text-rose-600 dark:text-rose-400">
                          −{state.selectedDiff.removedLines}
                        </span>
                      </div>
                    )}
                  </div>

                  {selectedSnapshot && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={state.restoring || isSelectedIdentical}
                      onClick={() => {
                        void controller
                          .restoreSelectedSnapshot(
                            getSafetyGate(),
                            onApplyRestored,
                          )
                          .then((restored) => {
                            if (restored) {
                              onClose();
                            }
                          });
                      }}
                      className="h-7 gap-1.5 px-3 text-xs"
                    >
                      {state.restoring ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : isSelectedIdentical ? (
                        <Check className="size-3.5" />
                      ) : (
                        <RotateCcw className="size-3.5" />
                      )}
                      <span>
                        {state.restoring
                          ? t("history.restoring")
                          : t("history.restoreVersion")}
                      </span>
                    </Button>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto p-4">
                  {state.loadingDetail ? (
                    <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" />
                      <span>{t("history.loading")}</span>
                    </div>
                  ) : state.detailMode === "diff" ? (
                    !state.selectedDiff ? null : state.selectedDiff.hunks
                        .length === 0 ? (
                      <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                        <Check className="size-6 opacity-45" />
                        <p>
                          {state.selectedDiff.lineEndingChanged
                            ? t("history.lineEndingChangedOnly")
                            : t("history.identicalContent")}
                        </p>
                      </div>
                    ) : (
                      <DiffHunksView hunks={state.selectedDiff.hunks} />
                    )
                  ) : (
                    <pre className="overflow-x-auto rounded-lg border bg-background/60 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground">
                      {state.selectedPreview ?? ""}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          )
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1">
            <aside className="flex w-72 shrink-0 flex-col border-r bg-sidebar/55">
              <div className="border-b p-2.5">
                <InputGroup className="h-8 bg-background/75 dark:bg-background/75">
                  <InputGroupAddon>
                    <Search className="size-3.5 shrink-0 text-muted-foreground" />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="text"
                    value={state.deletedQuery}
                    onChange={(event) =>
                      void controller.setDeletedQuery(event.target.value)
                    }
                    placeholder={t("history.deleted.searchPlaceholder")}
                    className="text-xs md:text-xs"
                  />
                </InputGroup>
              </div>

              <div className="flex-1 overflow-y-auto p-2">
                {state.loadingDeleted ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>{t("history.loading")}</span>
                  </div>
                ) : state.deletedDocs.length === 0 ? (
                  <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                    {t("history.deleted.empty")}
                  </p>
                ) : (
                  <div className="space-y-1">
                    {state.deletedDocs.map((entry) => {
                      const selected =
                        state.selectedDeletedDoc?.path === entry.path;
                      return (
                        <button
                          key={entry.path}
                          ref={(node) => {
                            if (node) {
                              deletedRefs.current.set(entry.path, node);
                            } else {
                              deletedRefs.current.delete(entry.path);
                            }
                          }}
                          type="button"
                          onClick={() =>
                            void controller.selectDeletedDoc(entry)
                          }
                          className={cn(
                            "flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors",
                            selected
                              ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs"
                              : "text-sidebar-foreground/85 hover:bg-sidebar-accent/55",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium text-foreground">
                              {entry.displayName}
                            </span>
                            <span className="shrink-0 text-[10px] text-muted-foreground">
                              {entry.snapshotCount === 1
                                ? t("history.deleted.snapshotCountOne")
                                : t("history.deleted.snapshotCountMany", {
                                    count: entry.snapshotCount,
                                  })}
                            </span>
                          </div>
                          <span className="truncate font-mono text-[10px] text-muted-foreground">
                            {entry.path}
                          </span>
                          <span className="text-[10px] text-muted-foreground/80">
                            {formatTimestamp(entry.lastUpdatedAtMs)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>

            <div className="flex min-w-0 flex-1 flex-col bg-popover">
              {state.selectedDeletedDoc ? (
                <>
                  <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4">
                    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                      <FileText className="size-3.5 shrink-0" />
                      <span className="truncate font-mono">
                        {state.selectedDeletedDoc.path}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={state.restoring}
                      onClick={() => {
                        const target = state.selectedDeletedDoc!;
                        void controller
                          .restoreDeletedDoc(
                            target,
                            getSafetyGate(),
                            onApplyRestored,
                          )
                          .then((restored) => {
                            if (restored) {
                              onClose();
                            }
                          });
                      }}
                      className="h-7 shrink-0 gap-1.5 px-3 text-xs"
                    >
                      {state.restoring ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="size-3.5" />
                      )}
                      <span>
                        {state.restoring
                          ? t("history.restoring")
                          : t("history.deleted.restoreNote")}
                      </span>
                    </Button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-4">
                    {state.loadingDeletedPreview ? (
                      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="size-4 animate-spin" />
                        <span>{t("history.loading")}</span>
                      </div>
                    ) : (
                      <pre className="overflow-x-auto rounded-lg border bg-background/60 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground">
                        {state.selectedDeletedPreview ?? ""}
                      </pre>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                  {t("history.deleted.empty")}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
