import { lazy, Suspense, useMemo, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ErrorBoundary } from "@/components/error-boundary";
import { MdEditor, type MdEditorHandle } from "@/components/md-editor";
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
  const { zenMode, outlineOpen } = useLayoutSelector((s) => ({
    zenMode: s.zenMode,
    outlineOpen: s.outlineOpen,
  }));

  const workspace = useWorkspaceController();
  const { vaultPath, activeDoc, viewMode, noteLocked, activeHeadingIdx } =
    useWorkspaceSelector((s) => ({
      vaultPath: s.vaultInfo?.path ?? null,
      activeDoc: s.activeTabPath ? (s.tabs[s.activeTabPath] ?? null) : null,
      viewMode: s.viewMode,
      noteLocked: s.noteLocked,
      activeHeadingIdx: s.activeHeadingIdx,
    }));

  const { uploadImage, resolveAssetSrc, handleOpenRelativeLink } =
    useEditorBridge({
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
    activeDoc && !zenMode && activeDoc.path.includes("/"),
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
                  key={`${vaultPath}:${activeDoc.path}`}
                  value={activeDoc.rawMarkdown}
                  lineEnding={activeDoc.lineEnding}
                  typographyKey={`${preferences.fontSize}:${preferences.lineHeight}:${preferences.pageWidth}`}
                  editable={!noteLocked}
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
                resolveAssetSrc={resolveAssetSrc}
                onOpenLink={handleOpenRelativeLink}
                topSlot={
                  <>
                    <NoteBreadcrumbs
                      docPath={activeDoc.path}
                      hasRawFrontmatter={activeDoc.rawFrontmatter !== null}
                      zenMode={zenMode}
                    />
                    <FrontmatterBar
                      key={activeDoc.path}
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
                workspace.switchViewMode("edit");
                setTimeout(() => editorRef.current?.scrollToHeading(idx), 50);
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
