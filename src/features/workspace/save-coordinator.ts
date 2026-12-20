import { parseMarkdownDocument } from "@/lib/markdown";
import type {
  OpenTabState,
  VaultGateway,
  ViewMode,
} from "@/features/workspace/workspace-types";

export interface SaveScheduleInput {
  vault: string;
  path: string;
  markdown: string;
  expectedHash: string;
  seq: number;
}

interface PendingSaveEntry extends SaveScheduleInput {
  timer: ReturnType<typeof setTimeout> | null;
}

export interface SaveCoordinatorHost {
  writeDoc: VaultGateway["writeDoc"];
  getCurrentVaultPath: () => string | null;
  getCurrentViewMode: () => ViewMode;
  getTab: (path: string) => OpenTabState | undefined;
  getAllTabs: () => Record<string, OpenTabState>;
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
  readonly #inFlightSaves = new Map<string, Promise<void>>();
  readonly #inFlightRemap = new Map<string, string>();
  readonly #editSeq = new Map<string, number>();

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
    this.#editSeq.clear();
    this.#inFlightRemap.clear();
  }

  remapPath(
    matches: (path: string) => boolean,
    rewrite: (path: string) => string,
  ): void {
    for (const [origKey, mappedKey] of Array.from(
      this.#inFlightRemap.entries(),
    )) {
      if (matches(mappedKey)) {
        this.#inFlightRemap.set(origKey, rewrite(mappedKey));
      }
    }
    for (const key of this.#inFlightSaves.keys()) {
      if (!this.#inFlightRemap.has(key) && matches(key)) {
        this.#inFlightRemap.set(key, rewrite(key));
      }
    }
    for (const [key, seq] of Array.from(this.#editSeq.entries())) {
      if (matches(key)) {
        this.#editSeq.delete(key);
        this.#editSeq.set(rewrite(key), seq);
      }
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
    const direct = this.#inFlightSaves.get(path);
    if (direct) return direct;
    for (const [origKey, mappedKey] of this.#inFlightRemap.entries()) {
      if (mappedKey === path) {
        return this.#inFlightSaves.get(origKey);
      }
    }
    return undefined;
  }

  async cancelAndWait(path: string): Promise<void> {
    this.bumpSeq(path);
    this.cancel(path);
    const inflight = this.#getInFlightForPath(path);
    if (inflight) {
      await inflight.catch(() => {});
    }
  }

  schedule(input: SaveScheduleInput): void {
    this.cancel(input.path);
    const timer = setTimeout(() => {
      void this.flush(input.path);
    }, this.#debounceMs);
    this.#pendingSaves.set(input.path, { ...input, timer });
  }

  primeImmediate(input: SaveScheduleInput): void {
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
        };
      }
    }

    if (!pending || !vault) {
      return;
    }

    if (pending.timer !== null) clearTimeout(pending.timer);
    this.#pendingSaves.delete(path);
    const savePayload = pending;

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
        if (this.#host.getCurrentVaultPath() !== vault) return;

        const targetPath = this.#inFlightRemap.get(path) ?? result.path;
        const stillLatest = this.getSeq(targetPath) === savePayload.seq;
        const wasSourceMode = this.#host.getCurrentViewMode() === "source";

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
        if (this.#host.getCurrentVaultPath() !== vault) return;
        const targetPath = this.#inFlightRemap.get(path) ?? savePayload.path;
        if (this.getSeq(targetPath) !== savePayload.seq) return;
        const message = String(writeError);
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

    const promise = runSave();
    this.#inFlightSaves.set(path, promise);
    try {
      await promise;
    } finally {
      if (this.#inFlightSaves.get(path) === promise) {
        this.#inFlightSaves.delete(path);
        this.#inFlightRemap.delete(path);
      }
    }
  }

  async flushAll(): Promise<void> {
    const allPaths = new Set([
      ...Array.from(
        this.#inFlightSaves.keys(),
        (key) => this.#inFlightRemap.get(key) ?? key,
      ),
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
