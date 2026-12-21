import { parseMarkdownDocument } from "@/lib/markdown";
import type {
  OpenTabState,
  VaultGateway,
} from "@/features/workspace/workspace-types";

export interface SaveScheduleInput {
  vault: string;
  path: string;
  markdown: string;
  expectedHash: string;
  seq: number;
  fromSource?: boolean;
}

interface PendingSaveEntry extends SaveScheduleInput {
  timer: ReturnType<typeof setTimeout> | null;
}

interface InFlightSaveEntry {
  path: string;
  remapped: boolean;
  invalidated: boolean;
  promise: Promise<void>;
}

export interface SaveCoordinatorHost {
  writeDoc: VaultGateway["writeDoc"];
  getCurrentVaultPath: () => string | null;
  getTab: (path: string) => OpenTabState | undefined;
  getAllTabs: () => Record<string, OpenTabState>;
  remapTabKey?: (oldPath: string, newPath: string) => void;
  updateTab: (
    path: string,
    updater: (current: OpenTabState) => OpenTabState,
  ) => void;
  onWriteError: (message: string) => void;
}

export class DocumentSaveCoordinator {
  readonly #host: SaveCoordinatorHost;
  readonly #debounceMs: number;
  readonly #pendingSaves = new Map<string, PendingSaveEntry>();
  readonly #inFlightSaves = new Set<InFlightSaveEntry>();
  readonly #editSeq = new Map<string, number>();
  readonly #lastEditFromSource = new Set<string>();

  constructor(host: SaveCoordinatorHost, debounceMs = 500) {
    this.#host = host;
    this.#debounceMs = debounceMs;
  }

  bumpSeq(path: string): number {
    const next = (this.#editSeq.get(path) ?? 0) + 1;
    this.#editSeq.set(path, next);
    return next;
  }

  getSeq(path: string): number {
    return this.#editSeq.get(path) ?? 0;
  }

  clearSeq(): void {
    for (const flight of this.#inFlightSaves) {
      flight.invalidated = true;
    }
    this.#editSeq.clear();
    this.#lastEditFromSource.clear();
  }

  invalidate(path: string): void {
    for (const flight of this.#inFlightSaves) {
      if (flight.path === path) {
        flight.invalidated = true;
      }
    }
    this.#editSeq.delete(path);
    this.#lastEditFromSource.delete(path);
    this.cancel(path);
  }

  remapPath(
    matches: (path: string) => boolean,
    rewrite: (path: string) => string,
  ): void {
    for (const flight of this.#inFlightSaves) {
      if (matches(flight.path)) {
        flight.path = rewrite(flight.path);
        flight.remapped = true;
      }
    }

    const movedSeq: Array<[string, number]> = [];
    for (const [key, seq] of Array.from(this.#editSeq.entries())) {
      if (matches(key)) {
        this.#editSeq.delete(key);
        movedSeq.push([rewrite(key), seq]);
      }
    }
    const movedSource: string[] = [];
    for (const key of Array.from(this.#lastEditFromSource)) {
      if (matches(key)) {
        this.#lastEditFromSource.delete(key);
        movedSource.push(rewrite(key));
      }
    }
    for (const tabPath of Object.keys(this.#host.getAllTabs())) {
      if (matches(tabPath)) {
        const dest = rewrite(tabPath);
        this.#editSeq.delete(dest);
        this.#lastEditFromSource.delete(dest);
      }
    }
    for (const [dest, seq] of movedSeq) {
      this.#editSeq.set(dest, seq);
    }
    for (const dest of movedSource) {
      this.#lastEditFromSource.add(dest);
    }

    for (const [key, entry] of Array.from(this.#pendingSaves.entries())) {
      if (matches(key)) {
        const nextPath = rewrite(key);
        this.#pendingSaves.delete(key);
        if (entry.timer !== null) {
          clearTimeout(entry.timer);
          const nextTimer = setTimeout(() => {
            void this.flush(nextPath);
          }, this.#debounceMs);
          this.#pendingSaves.set(nextPath, {
            ...entry,
            path: nextPath,
            timer: nextTimer,
          });
        } else {
          this.#pendingSaves.set(nextPath, {
            ...entry,
            path: nextPath,
          });
        }
      }
    }
  }

  hasPendingOrInFlight(): boolean {
    return this.#pendingSaves.size > 0 || this.#inFlightSaves.size > 0;
  }

  cancel(path?: string): void {
    if (path !== undefined) {
      const pending = this.#pendingSaves.get(path);
      if (pending) {
        if (pending.timer !== null) clearTimeout(pending.timer);
        this.#pendingSaves.delete(path);
      }
      return;
    }
    for (const pending of this.#pendingSaves.values()) {
      if (pending.timer !== null) clearTimeout(pending.timer);
    }
    this.#pendingSaves.clear();
  }

  #getInFlightForPath(path: string): Promise<void> | undefined {
    for (const flight of this.#inFlightSaves) {
      if (flight.path === path) {
        return flight.promise;
      }
    }
    return undefined;
  }

  async cancelAndWait(path: string): Promise<void> {
    this.invalidate(path);
    const inflight = this.#getInFlightForPath(path);
    if (inflight) {
      await inflight.catch(() => {});
    }
  }

  #recordEditOrigin(path: string, fromSource?: boolean): void {
    if (fromSource) {
      this.#lastEditFromSource.add(path);
    } else {
      this.#lastEditFromSource.delete(path);
    }
  }

  schedule(input: SaveScheduleInput): void {
    this.#recordEditOrigin(input.path, input.fromSource);
    this.cancel(input.path);
    const timer = setTimeout(() => {
      void this.flush(input.path);
    }, this.#debounceMs);
    this.#pendingSaves.set(input.path, { ...input, timer });
  }

  primeImmediate(input: SaveScheduleInput): void {
    this.#recordEditOrigin(input.path, input.fromSource);
    this.cancel(input.path);
    this.#pendingSaves.set(input.path, { ...input, timer: null });
  }

  async flush(path: string, forceOverwrite = false): Promise<void> {
    const existing = this.#getInFlightForPath(path);
    if (existing) {
      await existing;
    }

    let pending = this.#pendingSaves.get(path);
    const vault = this.#host.getCurrentVaultPath();
    if (pending && pending.vault !== vault) {
      if (pending.timer !== null) clearTimeout(pending.timer);
      this.#pendingSaves.delete(path);
      pending = undefined;
    }

    // Retry still-dirty tabs whose previous write failed transiently (e.g. on Cmd+S or close).
    if (!pending && vault) {
      const dirtyTab = this.#host.getTab(path);
      if (
        dirtyTab &&
        dirtyTab.dirty &&
        (!dirtyTab.conflict || forceOverwrite)
      ) {
        pending = {
          timer: null,
          vault,
          path: dirtyTab.path,
          markdown: dirtyTab.rawMarkdown,
          expectedHash: dirtyTab.contentHash,
          seq: this.getSeq(dirtyTab.path),
          fromSource: this.#lastEditFromSource.has(dirtyTab.path),
        };
      }
    }

    if (!pending || !vault) {
      return;
    }

    if (pending.timer !== null) clearTimeout(pending.timer);
    this.#pendingSaves.delete(path);
    const savePayload = pending;
    const flight: InFlightSaveEntry = {
      path,
      remapped: false,
      invalidated: false,
      promise: Promise.resolve(),
    };

    const runSave = async () => {
      const expectedHash = forceOverwrite
        ? null
        : (this.#host.getTab(savePayload.path)?.contentHash ??
          savePayload.expectedHash);

      try {
        const result = await this.#host.writeDoc(
          vault,
          savePayload.path,
          savePayload.markdown,
          expectedHash,
        );
        if (this.#host.getCurrentVaultPath() !== vault || flight.invalidated) {
          return;
        }

        if (!flight.remapped && result.path !== flight.path) {
          this.#host.remapTabKey?.(flight.path, result.path);
          flight.path = result.path;
        }
        const targetPath = flight.path;
        const stillLatest = this.getSeq(targetPath) === savePayload.seq;
        const wasSourceMode = Boolean(savePayload.fromSource);

        if (!stillLatest) {
          this.#host.updateTab(targetPath, (current) =>
            current.conflict
              ? current
              : {
                  ...current,
                  contentHash: result.contentHash,
                  savedMarkdown: savePayload.markdown,
                },
          );
          return;
        }

        // Refresh parsed doc & block snapshots from the saved markdown so Source-mode
        // autosaves stay in sync and subsequent edits preserve minimal diffs.
        const reparsed = parseMarkdownDocument(savePayload.markdown);
        const hasLineBreak = /[\r\n]/.test(savePayload.markdown);

        this.#host.updateTab(targetPath, (current) => ({
          ...current,
          contentHash: result.contentHash,
          savedMarkdown: savePayload.markdown,
          rawMarkdown: savePayload.markdown,
          rawFrontmatter: reparsed.rawFrontmatter,
          frontmatterData: reparsed.frontmatterData,
          frontmatterError: reparsed.frontmatterError,
          lineEnding: hasLineBreak ? reparsed.lineEnding : current.lineEnding,
          blockMap: reparsed.blockMap,
          doc: reparsed.doc,
          dirty: false,
          conflict: false,
          externalRevision: wasSourceMode
            ? current.externalRevision + 1
            : current.externalRevision,
        }));
      } catch (writeError) {
        if (this.#host.getCurrentVaultPath() !== vault || flight.invalidated) {
          return;
        }
        const targetPath = flight.path;
        const message = String(writeError);
        if (
          flight.remapped &&
          targetPath !== savePayload.path &&
          message.includes("deleted or moved externally")
        ) {
          if (
            !this.#pendingSaves.has(targetPath) &&
            this.getSeq(targetPath) === savePayload.seq
          ) {
            this.schedule({
              ...savePayload,
              path: targetPath,
            });
          }
          return;
        }
        if (message.includes("CONFLICT:")) {
          this.#host.updateTab(targetPath, (current) => ({
            ...current,
            conflict: true,
            dirty: true,
          }));
        } else {
          this.#host.onWriteError(message);
        }
      }
    };

    flight.promise = runSave();
    this.#inFlightSaves.add(flight);
    try {
      await flight.promise;
    } finally {
      this.#inFlightSaves.delete(flight);
    }
  }

  async flushAll(): Promise<void> {
    const allPaths = new Set([
      ...Array.from(this.#inFlightSaves, (flight) => flight.path),
      ...this.#pendingSaves.keys(),
      ...Object.values(this.#host.getAllTabs())
        .filter((tab) => tab.dirty && !tab.conflict)
        .map((tab) => tab.path),
    ]);

    await Promise.all(
      Array.from(allPaths).map(async (path) => {
        const active = this.#getInFlightForPath(path);
        if (active) await active;
        const tab = this.#host.getTab(path);
        if (
          this.#pendingSaves.has(path) ||
          (tab && tab.dirty && !tab.conflict)
        ) {
          await this.flush(path);
        }
      }),
    );
  }
}
