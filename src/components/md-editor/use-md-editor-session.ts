import {
  useEffect,
  useLayoutEffect,
  useRef,
  type MutableRefObject,
  type RefObject,
} from "react";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { Editor, JSONContent } from "@tiptap/react";
import {
  computeScrollRatio,
  resolveScrollTopFromRatio,
  type EditorSessionCache,
} from "@/features/editor-pane/editor-session-cache";
import type {
  PasteNativeClipboardImages,
  PickImages,
  ResolveAssetSrc,
  UploadImage,
} from "./asset-image";

export function useMdEditorSession({
  editor,
  instanceId,
  docKey,
  docKeyRef,
  defaultValue,
  externalRevision,
  externalValue,
  editable,
  focusMode,
  sessionCacheRef,
  scrollContainer,
  scrollContainerRef,
  suppressingUpdateRef,
  resolveAssetSrc,
  uploadImage,
  pasteNativeClipboardImages,
  pickImages,
}: {
  editor: Editor | null;
  instanceId: number;
  docKey: string;
  docKeyRef: RefObject<string>;
  defaultValue?: JSONContent;
  externalRevision: number;
  externalValue?: JSONContent;
  editable: boolean;
  focusMode: boolean;
  sessionCacheRef: RefObject<
    EditorSessionCache<EditorState, unknown> | undefined
  >;
  scrollContainer: HTMLDivElement | null;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  suppressingUpdateRef: MutableRefObject<boolean>;
  resolveAssetSrc: ResolveAssetSrc;
  uploadImage?: UploadImage;
  pasteNativeClipboardImages?: PasteNativeClipboardImages;
  pickImages?: PickImages;
}): void {
  const lastDocKeyRef = useRef(docKey);
  const lastExternalRevisionRef = useRef(externalRevision);

  const restoreCachedEditState = (
    cached: NonNullable<
      ReturnType<EditorSessionCache<EditorState, unknown>["getEditSnapshot"]>
    >,
  ) => {
    if (cached.ownerInstanceId === instanceId) {
      const reboundState = cached.state.reconfigure({
        plugins: editor!.state.plugins,
      });
      editor!.view.updateState(reboundState);
      return;
    }

    // When MdEditor remounted (e.g. returning from Source mode or EmptyEditorState),
    // build a fresh EditorState from the current live instance's schema & plugins so
    // no node or plugin state references a destroyed Editor instance.
    const shouldUseFreshPropDoc =
      cached.externalRevision !== lastExternalRevisionRef.current &&
      Boolean(defaultValue);
    const rawDocJson = shouldUseFreshPropDoc
      ? defaultValue!
      : (defaultValue ?? cached.state.doc.toJSON());
    const doc = editor!.schema.nodeFromJSON(rawDocJson);
    const maxPos = doc.content.size;
    const clampedFrom = Math.max(
      0,
      Math.min(cached.state.selection.from, maxPos),
    );
    const clampedTo = Math.max(
      clampedFrom,
      Math.min(cached.state.selection.to, maxPos),
    );
    let selection: TextSelection | undefined;
    try {
      selection = TextSelection.between(
        doc.resolve(clampedFrom),
        doc.resolve(clampedTo),
      ) as TextSelection;
    } catch {
      selection = undefined;
    }
    const freshState = EditorState.create({
      doc,
      selection,
      plugins: editor!.state.plugins,
    });
    editor!.view.updateState(freshState);
  };

  // Persist the outgoing tab's ProseMirror EditorState (including cursor selection & undo stack)
  // and scroll offset, and restore cached state on returning to an already-open tab.
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const cache = sessionCacheRef.current;
    const container = scrollContainerRef.current;

    const prevDocKey = lastDocKeyRef.current;
    if (prevDocKey !== docKey) {
      if (cache) {
        const prevScrollTop = container?.scrollTop ?? 0;
        const prevRatio = container
          ? computeScrollRatio(
              prevScrollTop,
              container.scrollHeight,
              container.clientHeight,
            )
          : 0;
        cache.saveEditSnapshot(prevDocKey, {
          state: editor.state,
          externalRevision: lastExternalRevisionRef.current,
          scrollTop: prevScrollTop,
          scrollRatio: prevRatio,
          ownerInstanceId: instanceId,
        });
      }

      lastDocKeyRef.current = docKey;
      lastExternalRevisionRef.current = externalRevision;
      editor.commands.setAssetSrcResolver(resolveAssetSrc);
      editor.commands.setImageUploadHandler(uploadImage);
      editor.commands.setNativeClipboardPasteHandler(
        pasteNativeClipboardImages,
      );
      editor.commands.setImagePickerHandler(pickImages);

      const cached = cache?.getEditSnapshot(docKey);
      const crossViewRatio = cache?.consumePendingCrossViewRatio(
        docKey,
        "edit",
      );

      suppressingUpdateRef.current = true;
      try {
        if (cached) {
          restoreCachedEditState(cached);
          if (
            cached.ownerInstanceId === instanceId &&
            cached.externalRevision !== externalRevision &&
            defaultValue
          ) {
            const nextDoc = editor.schema.nodeFromJSON(defaultValue);
            editor.view.dispatch(
              editor.state.tr
                .replaceWith(0, editor.state.doc.content.size, nextDoc.content)
                .setMeta("externalReload", true)
                .setMeta("addToHistory", false),
            );
          } else {
            editor.view.dispatch(
              editor.state.tr
                .setMeta("externalReload", true)
                .setMeta("addToHistory", false),
            );
          }
        } else {
          const content = defaultValue ?? {
            type: "doc",
            content: [{ type: "paragraph" }],
          };
          const nextDoc = editor.schema.nodeFromJSON(content);
          const freshState = EditorState.create({
            doc: nextDoc,
            plugins: editor.state.plugins,
          });
          editor.view.updateState(freshState);
          editor.view.dispatch(
            editor.state.tr
              .setMeta("externalReload", true)
              .setMeta("addToHistory", false),
          );
        }

        const activeFocus = editable && focusMode;
        editor.commands.setFocusMode(activeFocus);
        editor.view.dom.classList.toggle("focus-typewriter", activeFocus);
      } finally {
        suppressingUpdateRef.current = false;
      }

      if (container) {
        if (crossViewRatio !== null && crossViewRatio !== undefined) {
          container.scrollTop = resolveScrollTopFromRatio(
            crossViewRatio,
            container.scrollHeight,
            container.clientHeight,
          );
        } else if (cached) {
          container.scrollTop = cached.scrollTop;
        } else {
          container.scrollTop = 0;
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    defaultValue,
    docKey,
    editable,
    editor,
    externalRevision,
    focusMode,
    resolveAssetSrc,
    uploadImage,
  ]);

  // When `MdEditor` mounts (e.g. switching back from Source view to Edit view on the active tab),
  // restore any cached Edit state & apply cross-view scroll synchronization, and save state on unmount.
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const cache = sessionCacheRef.current;
    const initialKey = docKeyRef.current;
    const container = scrollContainerRef.current;

    if (cache) {
      const cached = cache.getEditSnapshot(initialKey);
      const crossViewRatio = cache.consumePendingCrossViewRatio(
        initialKey,
        "edit",
      );

      if (cached) {
        suppressingUpdateRef.current = true;
        try {
          restoreCachedEditState(cached);
          if (
            cached.ownerInstanceId === instanceId &&
            cached.externalRevision !== lastExternalRevisionRef.current &&
            defaultValue
          ) {
            const nextDoc = editor.schema.nodeFromJSON(defaultValue);
            editor.view.dispatch(
              editor.state.tr
                .replaceWith(0, editor.state.doc.content.size, nextDoc.content)
                .setMeta("externalReload", true)
                .setMeta("addToHistory", false),
            );
          } else {
            editor.view.dispatch(
              editor.state.tr
                .setMeta("externalReload", true)
                .setMeta("addToHistory", false),
            );
          }
        } finally {
          suppressingUpdateRef.current = false;
        }
      }

      if (container) {
        if (crossViewRatio !== null) {
          container.scrollTop = resolveScrollTopFromRatio(
            crossViewRatio,
            container.scrollHeight,
            container.clientHeight,
          );
        } else if (cached) {
          container.scrollTop = cached.scrollTop;
        }
      }
    }

    /* eslint-disable react-hooks/exhaustive-deps */
    return () => {
      const activeCache = sessionCacheRef.current;
      if (!activeCache || editor.isDestroyed) return;
      const scroller = scrollContainerRef.current;
      const top = scroller?.scrollTop ?? 0;
      const ratio = scroller
        ? computeScrollRatio(top, scroller.scrollHeight, scroller.clientHeight)
        : 0;
      activeCache.saveEditSnapshot(docKeyRef.current, {
        state: editor.state,
        externalRevision: lastExternalRevisionRef.current,
        scrollTop: top,
        scrollRatio: ratio,
        ownerInstanceId: instanceId,
      });
    };
  }, [editor]);
  /* eslint-enable react-hooks/exhaustive-deps */

  // Track live scroll ratio in the session cache so switching Edit -> Source lands at the matching position.
  useEffect(() => {
    if (!scrollContainer) return;
    const onScroll = () => {
      const cache = sessionCacheRef.current;
      if (!cache) return;
      const top = scrollContainer.scrollTop;
      const ratio = computeScrollRatio(
        top,
        scrollContainer.scrollHeight,
        scrollContainer.clientHeight,
      );
      cache.updateLiveScroll(docKeyRef.current, "edit", top, ratio);
    };
    scrollContainer.addEventListener("scroll", onScroll, { passive: true });
    return () => scrollContainer.removeEventListener("scroll", onScroll);
  }, [docKeyRef, scrollContainer, sessionCacheRef]);

  // Apply external reloads without emitting dirty change callbacks or triggering CJK auto-spacing.
  useEffect(() => {
    if (
      !editor ||
      editor.isDestroyed ||
      externalRevision === lastExternalRevisionRef.current
    ) {
      return;
    }
    lastExternalRevisionRef.current = externalRevision;
    if (!externalValue) return;
    suppressingUpdateRef.current = true;
    try {
      editor.commands.command(({ tr, dispatch }) => {
        if (!dispatch) return true;
        const nextDoc = editor.schema.nodeFromJSON(externalValue);
        tr.replaceWith(0, tr.doc.content.size, nextDoc.content);
        tr.setMeta("externalReload", true);
        tr.setMeta("addToHistory", false);
        dispatch(tr);
        return true;
      });
    } finally {
      suppressingUpdateRef.current = false;
    }
  }, [editor, externalRevision, externalValue, suppressingUpdateRef]);
}
