import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import type { EditorState as CodeMirrorState } from "@codemirror/state";
import type { EditorState as ProseMirrorState } from "@tiptap/pm/state";
import { ErrorBoundary } from "@/components/error-boundary";
import { MdEditor, type MdEditorHandle } from "@/components/md-editor";
import type { SourceEditorHandle } from "@/components/source-editor";
import { EditorSessionCache } from "@/features/editor-pane/editor-session-cache";
import { EmptyEditorState } from "@/features/editor-pane/empty-editor-state";
import { FrontmatterBar } from "@/features/editor-pane/frontmatter-bar";
import { NoteBreadcrumbs } from "@/features/editor-pane/note-breadcrumbs";
import { OutlinePanel } from "@/features/editor-pane/outline-panel";
import { useEditorBridge } from "@/features/editor-pane/use-editor-bridge";
import { useSettingsSelector } from "@/features/settings/use-settings";
import {
  useLayoutSelector,
  useWorkspaceController,
  useWorkspaceSelector,
} from "@/features/workspace/use-workspace";
import {
  computeReadingStats,
  extractOutline,
  parseMarkdownDocument,
} from "@/lib/markdown";

const SourceEditor = lazy(() =>
  import("@/components/source-editor").then((mod) => ({
    default: mod.SourceEditor,
  })),
);

export function EditorPane({
  editorRef,
}: {
  editorRef: RefObject<MdEditorHandle | null>;
}) {
  const { t } = useTranslation();
  const preferences = useSettingsSelector((s) => s.preferences);
  const { zenMode, outlineOpen, sidebarOpen } = useLayoutSelector((s) => ({
    zenMode: s.zenMode,
    outlineOpen: s.outlineOpen,
    sidebarOpen: s.sidebarOpen,
  }));

  const workspace = useWorkspaceController();
  const {
    vaultPath,
    tabOrder,
    activeDoc,
    pendingSearchHighlight,
    viewMode,
    noteLocked,
    activeHeadingIdx,
  } = useWorkspaceSelector((s) => ({
    vaultPath: s.vaultInfo?.path ?? null,
    tabOrder: s.tabOrder,
    activeDoc: s.activeTabPath ? (s.tabs[s.activeTabPath] ?? null) : null,
    pendingSearchHighlight: s.pendingSearchHighlight,
    viewMode: s.viewMode,
    noteLocked: s.noteLocked,
    activeHeadingIdx: s.activeHeadingIdx,
  }));

  const [sessionCache] = useState(
    () => new EditorSessionCache<ProseMirrorState, CodeMirrorState>(),
  );
  const sourceEditorRef = useRef<SourceEditorHandle>(null);
  const activeDocKey =
    vaultPath && activeDoc ? `${vaultPath}:${activeDoc.path}` : null;
  const prevViewModeRef = useRef(viewMode);

  // Flag cross-view scroll synchronization whenever the user toggles between Edit and Source on an open note.
  useLayoutEffect(() => {
    if (prevViewModeRef.current !== viewMode) {
      prevViewModeRef.current = viewMode;
      if (activeDocKey) {
        sessionCache.notifyViewModeSwitch(activeDocKey, viewMode);
      }
    }
  }, [activeDocKey, sessionCache, viewMode]);

  // Evict closed/replaced tab states from cache so memory stays strictly bounded to currently open tabs.
  useEffect(() => {
    if (!vaultPath) {
      sessionCache.clear();
      return;
    }
    sessionCache.retainOnly(tabOrder.map((path) => `${vaultPath}:${path}`));
  }, [sessionCache, tabOrder, vaultPath]);

  const activeHighlight =
    activeDoc &&
    pendingSearchHighlight &&
    pendingSearchHighlight.path === activeDoc.path
      ? pendingSearchHighlight
      : null;

  useEffect(() => {
    if (viewMode !== "edit" || !activeHighlight) return;
    const { term, seq } = activeHighlight;
    const rafId = requestAnimationFrame(() => {
      editorRef.current?.revealSearchTerm(term);
      workspace.clearPendingSearchHighlight(seq);
    });
    return () => cancelAnimationFrame(rafId);
  }, [activeDocKey, activeHighlight, editorRef, viewMode, workspace]);

  const {
    uploadImage,
    pasteNativeClipboardImages,
    pickImages,
    resolveAssetSrc,
    canRevealImage,
    handleRevealImage,
    handleOpenRelativeLink,
  } = useEditorBridge({
    workspace,
    vaultPath,
    activeDocPath: activeDoc?.path ?? null,
    editorRef,
  });

  const headings = useMemo(() => {
    if (!outlineOpen || !activeDoc) return [];
    if (viewMode === "source") {
      return extractOutline(parseMarkdownDocument(activeDoc.rawMarkdown).doc);
    }
    return extractOutline(activeDoc.doc);
  }, [activeDoc, outlineOpen, viewMode]);

  const readingStats = useMemo(
    () =>
      preferences.showStats && activeDoc
        ? computeReadingStats(activeDoc.rawMarkdown)
        : undefined,
    [activeDoc, preferences.showStats],
  );

  if (!vaultPath) return null;

  const hasBreadcrumbs = Boolean(
    activeDoc && !zenMode && (activeDoc.path.includes("/") || !sidebarOpen),
  );

  return (
    <div className="flex min-h-0 flex-1">
      <main className="min-w-0 flex-1">
        {activeDoc ? (
          <ErrorBoundary
            resetKey={`${vaultPath}:${activeDoc.path}:${viewMode}`}
            title={t("errorBoundary.noteTitle")}
            description={t("errorBoundary.noteDescription")}
            actionLabel={
              viewMode !== "source"
                ? t("errorBoundary.openInSource")
                : undefined
            }
            onAction={
              viewMode !== "source"
                ? () => workspace.switchViewMode("source")
                : undefined
            }
          >
            {viewMode === "source" ? (
              <Suspense fallback={null}>
                <SourceEditor
                  ref={sourceEditorRef}
                  docKey={`${vaultPath}:${activeDoc.path}`}
                  value={activeDoc.rawMarkdown}
                  lineEnding={activeDoc.lineEnding}
                  typographyKey={`${preferences.fontSize}:${preferences.lineHeight}:${preferences.pageWidth}`}
                  editable={!noteLocked}
                  showStats={preferences.showStats}
                  readingStats={readingStats}
                  uploadImage={uploadImage}
                  pasteNativeClipboardImages={pasteNativeClipboardImages}
                  sessionCache={sessionCache}
                  pendingHighlight={activeHighlight}
                  onConsumeHighlight={workspace.clearPendingSearchHighlight}
                  onActiveHeadingChange={workspace.setActiveHeadingIdx}
                  onChange={workspace.handleSourceChange}
                />
              </Suspense>
            ) : (
              <MdEditor
                ref={editorRef}
                docKey={`${vaultPath}:${activeDoc.path}`}
                defaultValue={activeDoc.doc}
                externalRevision={activeDoc.externalRevision}
                externalValue={activeDoc.doc}
                editable={!noteLocked}
                showStats={preferences.showStats}
                smartTypography={preferences.smartTypography}
                autoCjkSpacing={preferences.autoCjkSpacing}
                enableSlashMenu={preferences.enableSlashMenu}
                focusMode={preferences.typewriterFocus}
                readingMinutes={readingStats?.readingMinutes}
                onChange={workspace.handleEditorChange}
                onActiveHeadingChange={workspace.setActiveHeadingIdx}
                uploadImage={uploadImage}
                pasteNativeClipboardImages={pasteNativeClipboardImages}
                pickImages={pickImages}
                resolveAssetSrc={resolveAssetSrc}
                canRevealImage={canRevealImage}
                onRevealImage={handleRevealImage}
                onOpenLink={handleOpenRelativeLink}
                sessionCache={sessionCache}
                topSlot={
                  <>
                    <NoteBreadcrumbs
                      key={`breadcrumbs:${activeDoc.path}`}
                      docPath={activeDoc.path}
                      hasRawFrontmatter={activeDoc.rawFrontmatter !== null}
                      zenMode={zenMode}
                      showWhenRoot={!sidebarOpen}
                      onRename={
                        !noteLocked
                          ? (newName) =>
                              void workspace.renameEntry(
                                activeDoc.path,
                                newName,
                                false,
                              )
                          : undefined
                      }
                    />
                    <FrontmatterBar
                      key={`frontmatter:${activeDoc.path}`}
                      data={activeDoc.frontmatterData}
                      hasRawFrontmatter={activeDoc.rawFrontmatter !== null}
                      parseError={activeDoc.frontmatterError}
                      compactTop={hasBreadcrumbs}
                      onEditInSource={() => workspace.switchViewMode("source")}
                    />
                  </>
                }
              />
            )}
          </ErrorBoundary>
        ) : (
          <EmptyEditorState />
        )}
      </main>

      {!zenMode && activeDoc && outlineOpen && (
        <ErrorBoundary
          resetKey={`${vaultPath}:${activeDoc.path}:outline`}
          title={t("errorBoundary.outlineTitle")}
          description={t("errorBoundary.outlineDescription")}
        >
          <OutlinePanel
            headings={headings}
            activeIndex={activeHeadingIdx}
            onSelect={(idx) => {
              if (viewMode === "source") {
                sourceEditorRef.current?.scrollToHeading(idx);
              } else {
                editorRef.current?.scrollToHeading(idx);
              }
            }}
          />
        </ErrorBoundary>
      )}
    </div>
  );
}
