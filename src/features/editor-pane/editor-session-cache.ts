export function computeScrollRatio(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const maxScroll = scrollHeight - clientHeight;
  if (maxScroll <= 0 || scrollTop <= 0) return 0;
  return Math.min(1, Math.max(0, scrollTop / maxScroll));
}

export function resolveScrollTopFromRatio(
  ratio: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const maxScroll = scrollHeight - clientHeight;
  if (maxScroll <= 0 || ratio <= 0) return 0;
  return Math.round(Math.min(1, Math.max(0, ratio)) * maxScroll);
}

export interface CachedEditViewSnapshot<TEditorState = unknown> {
  state: TEditorState;
  externalRevision: number;
  scrollTop: number;
  scrollRatio: number;
  ownerInstanceId?: number;
}

export interface CachedSourceViewSnapshot<TSourceState = unknown> {
  state: TSourceState;
  rawMarkdown: string;
  scrollTop: number;
  scrollRatio: number;
  ownerInstanceId?: number;
}

interface TabSessionRecord<TEditorState, TSourceState> {
  edit?: CachedEditViewSnapshot<TEditorState>;
  source?: CachedSourceViewSnapshot<TSourceState>;
  lastActiveView?: "edit" | "source";
  lastScrollRatio: number;
  crossViewSyncPendingFor?: "edit" | "source";
}

export class EditorSessionCache<
  TEditorState = unknown,
  TSourceState = unknown,
> {
  readonly #records = new Map<
    string,
    TabSessionRecord<TEditorState, TSourceState>
  >();

  saveEditSnapshot(
    docKey: string,
    snapshot: CachedEditViewSnapshot<TEditorState>,
  ): void {
    const prev = this.#records.get(docKey);
    this.#records.set(docKey, {
      ...prev,
      edit: snapshot,
      lastActiveView: "edit",
      lastScrollRatio: snapshot.scrollRatio,
      crossViewSyncPendingFor:
        prev?.crossViewSyncPendingFor === "edit"
          ? undefined
          : prev?.crossViewSyncPendingFor,
    });
  }

  getEditSnapshot(
    docKey: string,
  ): CachedEditViewSnapshot<TEditorState> | undefined {
    return this.#records.get(docKey)?.edit;
  }

  saveSourceSnapshot(
    docKey: string,
    snapshot: CachedSourceViewSnapshot<TSourceState>,
  ): void {
    const prev = this.#records.get(docKey);
    this.#records.set(docKey, {
      ...prev,
      source: snapshot,
      lastActiveView: "source",
      lastScrollRatio: snapshot.scrollRatio,
      crossViewSyncPendingFor:
        prev?.crossViewSyncPendingFor === "source"
          ? undefined
          : prev?.crossViewSyncPendingFor,
    });
  }

  getSourceSnapshot(
    docKey: string,
  ): CachedSourceViewSnapshot<TSourceState> | undefined {
    return this.#records.get(docKey)?.source;
  }

  updateLiveScroll(
    docKey: string,
    view: "edit" | "source",
    scrollTop: number,
    scrollRatio: number,
  ): void {
    const record = this.#records.get(docKey);
    if (!record) {
      this.#records.set(docKey, {
        lastActiveView: view,
        lastScrollRatio: scrollRatio,
      });
      return;
    }
    record.lastActiveView = view;
    record.lastScrollRatio = scrollRatio;
    if (view === "edit" && record.edit) {
      record.edit = { ...record.edit, scrollTop, scrollRatio };
    } else if (view === "source" && record.source) {
      record.source = { ...record.source, scrollTop, scrollRatio };
    }
  }

  notifyViewModeSwitch(docKey: string, targetView: "edit" | "source"): void {
    const record = this.#records.get(docKey);
    if (!record) return;
    if (record.lastActiveView && record.lastActiveView !== targetView) {
      record.crossViewSyncPendingFor = targetView;
    }
  }

  consumePendingCrossViewRatio(
    docKey: string,
    targetView: "edit" | "source",
  ): number | null {
    const record = this.#records.get(docKey);
    if (!record || record.crossViewSyncPendingFor !== targetView) {
      return null;
    }
    record.crossViewSyncPendingFor = undefined;
    return record.lastScrollRatio;
  }

  retainOnly(activeDocKeys: Iterable<string>): void {
    const allowed = new Set(activeDocKeys);
    for (const key of this.#records.keys()) {
      if (!allowed.has(key)) {
        this.#records.delete(key);
      }
    }
  }

  clear(): void {
    this.#records.clear();
  }
}
