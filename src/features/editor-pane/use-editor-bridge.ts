import { useCallback, type RefObject } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { MdEditorHandle } from "@/components/md-editor";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";
import {
  extractOutline,
  resolveVaultImagePath,
  resolveVaultMarkdownLink,
} from "@/lib/markdown";
import { isDraftTabId } from "@/lib/tabs";

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
};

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
      const ext = EXT_BY_MIME[file.type] ?? file.name.split(".").pop() ?? "png";
      return workspace.saveImageAsset(toBase64(await file.arrayBuffer()), ext);
    },
    [workspace],
  );

  const resolveAssetSrc = useCallback(
    (src: string) => {
      if (!vaultPath || !activeDocPath) return src;
      const absPath = resolveVaultImagePath(vaultPath, activeDocPath, src);
      return absPath ? convertFileSrc(absPath) : src;
    },
    [activeDocPath, vaultPath],
  );

  const scrollToHeadingAnchor = useCallback(
    (docPath: string, anchor: string) => {
      let slug: string;
      try {
        slug = decodeURIComponent(anchor).toLowerCase();
      } catch {
        slug = anchor.toLowerCase();
      }
      const targetTab = workspace.getState().tabs[docPath];
      if (!targetTab) return;
      const match = extractOutline(targetTab.doc).find(
        (h) =>
          h.text.toLowerCase().replace(/\s+/g, "-") === slug ||
          h.text.toLowerCase() === slug,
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
        void workspace.openDocument(resolved.path).then(() => {
          if (resolved.anchor) {
            requestAnimationFrame(() =>
              scrollToHeadingAnchor(resolved.path, resolved.anchor!),
            );
          }
        });
      }
    },
    [scrollToHeadingAnchor, workspace],
  );

  return {
    uploadImage,
    resolveAssetSrc,
    handleOpenRelativeLink,
  };
}
