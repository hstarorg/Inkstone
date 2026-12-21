import { useCallback, type RefObject } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { MdEditorHandle } from "@/components/md-editor";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";
import { i18n } from "@/i18n";
import {
  IMPORTABLE_IMAGE_EXTENSIONS,
  inferImageExtension,
} from "@/lib/clipboard-images";
import {
  extractOutline,
  findOutlineHeadingByAnchor,
  resolveVaultImagePath,
  resolveVaultMarkdownLink,
  resolveVaultRelativeImagePath,
} from "@/lib/markdown";
import { isDraftTabId } from "@/lib/tabs";
import { normalizeDialogDirectoryPath } from "@/lib/vault";

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function useEditorBridge({
  workspace,
  vaultPath,
  activeDocPath,
  editorRef,
}: {
  workspace: WorkspaceController;
  vaultPath: string | null;
  activeDocPath: string | null;
  editorRef: RefObject<MdEditorHandle | null>;
}) {
  const uploadImage = useCallback(
    async (file: File) => {
      const snap = workspace.getState();
      const origVault = snap.vaultInfo?.path ?? undefined;
      const docPath = snap.activeTabPath ?? undefined;
      const ext = inferImageExtension(file) ?? "png";
      const rel = await workspace.saveImageAsset(
        toBase64(await file.arrayBuffer()),
        ext,
        docPath,
        origVault,
      );
      const latest = workspace.getState();
      return (origVault && latest.vaultInfo?.path !== origVault) ||
        (docPath && latest.activeTabPath !== docPath)
        ? ""
        : rel;
    },
    [workspace],
  );

  const pasteNativeClipboardImages = useCallback(() => {
    const snap = workspace.getState();
    return workspace.pasteNativeClipboardImages(
      snap.activeTabPath ?? undefined,
      snap.vaultInfo?.path ?? undefined,
    );
  }, [workspace]);

  const pickImages = useCallback(async (): Promise<string[]> => {
    const snap = workspace.getState();
    const origVault = snap.vaultInfo?.path;
    const docPath = snap.activeTabPath;
    if (!origVault || !docPath || isDraftTabId(docPath)) return [];
    const selected = await openDialog({
      multiple: true,
      directory: false,
      filters: [
        {
          name: i18n.t("editor.image.dialogFilterName"),
          extensions: [...IMPORTABLE_IMAGE_EXTENSIONS],
        },
      ],
    });
    if (!selected) return [];
    const paths = (Array.isArray(selected) ? selected : [selected])
      .map(normalizeDialogDirectoryPath)
      .filter((p): p is string => Boolean(p));
    if (paths.length === 0) return [];
    return workspace.importImageAssets(paths, docPath, origVault);
  }, [workspace]);

  const resolveAssetSrc = useCallback(
    (src: string) => {
      if (!vaultPath || !activeDocPath) return src;
      const absPath = resolveVaultImagePath(vaultPath, activeDocPath, src);
      return absPath ? convertFileSrc(absPath) : src;
    },
    [activeDocPath, vaultPath],
  );

  const canRevealImage = useCallback(
    (src: string): boolean => {
      if (!vaultPath || !activeDocPath) return false;
      return resolveVaultRelativeImagePath(activeDocPath, src) !== null;
    },
    [activeDocPath, vaultPath],
  );

  const handleRevealImage = useCallback(
    (src: string) => {
      if (!vaultPath || !activeDocPath) return;
      const relPath = resolveVaultRelativeImagePath(activeDocPath, src);
      if (relPath) {
        workspace.revealEntry(relPath);
      }
    },
    [activeDocPath, vaultPath, workspace],
  );

  const scrollToHeadingAnchor = useCallback(
    (docPath: string, anchor: string) => {
      const targetTab = workspace.getState().tabs[docPath];
      if (!targetTab) return;
      const match = findOutlineHeadingByAnchor(
        extractOutline(targetTab.doc),
        anchor,
      );
      if (match) {
        editorRef.current?.scrollToHeading(match.index);
      }
    },
    [editorRef, workspace],
  );

  const handleOpenRelativeLink = useCallback(
    (href: string) => {
      const wsState = workspace.getState();
      const docPath = wsState.activeTabPath;
      if (!wsState.vaultInfo || !docPath || isDraftTabId(docPath)) return;

      const trimmed = href.trim();
      if (trimmed.startsWith("#")) {
        scrollToHeadingAnchor(docPath, trimmed.slice(1));
        return;
      }

      const resolved = resolveVaultMarkdownLink(docPath, trimmed);
      if (resolved) {
        void workspace.openLinkedDocument(resolved.path).then((openedPath) => {
          if (openedPath && resolved.anchor) {
            requestAnimationFrame(() =>
              scrollToHeadingAnchor(openedPath, resolved.anchor!),
            );
          }
        });
      }
    },
    [scrollToHeadingAnchor, workspace],
  );

  return {
    uploadImage,
    pasteNativeClipboardImages,
    pickImages,
    resolveAssetSrc,
    canRevealImage,
    handleRevealImage,
    handleOpenRelativeLink,
  };
}
