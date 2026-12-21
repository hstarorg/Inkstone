// Collaborative editing (Yjs) is an explicit non-goal in docs/ROADMAP.md.
// `@tiptap/extension-drag-handle` statically imports these helpers only to check
// whether a Yjs sync plugin is active on EditorState; stubbing them prevents
// bundling ~350 kB of unused `yjs` + `lib0` CRDT runtime.

export const ySyncPluginKey = {
  getState: (): undefined => undefined,
};

export function isChangeOrigin(): boolean {
  return false;
}

export function absolutePositionToRelativePosition(): null {
  return null;
}

export function relativePositionToAbsolutePosition(): number {
  return 0;
}
