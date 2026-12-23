import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface VaultInfo {
  path: string;
  name: string;
}

export interface FolderNode {
  kind: "folder";
  name: string;
  path: string;
  children: TreeNode[];
}

export interface FileNode {
  kind: "file";
  name: string;
  displayName: string;
  path: string;
  mtimeMs: number;
}

export type TreeNode = FolderNode | FileNode;

export interface DocPayload {
  path: string;
  content: string;
  mtimeMs: number;
  contentHash: string;
}

export interface WriteResult {
  path: string;
  mtimeMs: number;
  contentHash: string;
}

export interface SearchHit {
  path: string;
  displayName: string;
  folder: string;
  matchKind: string;
  snippetPrefix: string;
  snippetMatch: string;
  snippetSuffix: string;
  mtimeMs: number;
}

export interface FsChangedEvent {
  changedPaths: string[];
  structural: boolean;
}

export interface VaultSessionSnapshot {
  recentVaults: string[];
  vault: VaultInfo | null;
  tree: TreeNode[];
  openTabs: string[];
  activeDoc: DocPayload | null;
  rustElapsedMs: number;
}

export interface RemoveRecentVaultResult {
  sessionChanged: boolean;
  recentVaults: string[];
  snapshot: VaultSessionSnapshot | null;
}

export function normalizeDialogDirectoryPath(selected: unknown): string | null {
  const raw = Array.isArray(selected) ? selected[0] : selected;
  const value =
    typeof raw === "string"
      ? raw
      : raw &&
          typeof raw === "object" &&
          "path" in raw &&
          typeof (raw as { path: unknown }).path === "string"
        ? (raw as { path: string }).path
        : null;
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("file://")) {
    try {
      const url = new URL(trimmed);
      let pathname = decodeURIComponent(url.pathname);
      if (/^\/[A-Za-z]:\//.test(pathname)) {
        pathname = pathname.slice(1);
      }
      return pathname || null;
    } catch {
      return null;
    }
  }
  return trimmed;
}

export const vaultApi = {
  bootstrap: () => invoke<VaultSessionSnapshot>("vault_bootstrap"),
  open: (path: string) => invoke<VaultSessionSnapshot>("vault_open", { path }),
  create: (parentDir: string, name: string) =>
    invoke<VaultSessionSnapshot>("vault_create", { parentDir, name }),
  close: () => invoke<VaultSessionSnapshot>("vault_close"),
  recent: () => invoke<string[]>("vault_recent"),
  removeRecent: (path: string) =>
    invoke<RemoveRecentVaultResult>("vault_remove_recent", { path }),
  revealVault: (path: string) => invoke<void>("vault_reveal", { path }),
  getLastDoc: (vault: string) =>
    invoke<string | null>("vault_get_last_doc", { vault }),
  setLastDoc: (vault: string, path: string | null) =>
    invoke<void>("vault_set_last_doc", { vault, path }),
  getOpenTabs: (vault: string) =>
    invoke<string[]>("vault_get_open_tabs", { vault }),
  setOpenTabs: (vault: string, paths: string[]) =>
    invoke<void>("vault_set_open_tabs", { vault, paths }),
  listTree: (vault: string) => invoke<TreeNode[]>("vault_list_tree", { vault }),
  readDoc: (vault: string, path: string) =>
    invoke<DocPayload>("doc_read", { vault, path }),
  writeDoc: (
    vault: string,
    path: string,
    content: string,
    expectedHash?: string | null,
  ) =>
    invoke<WriteResult>("doc_write", {
      vault,
      path,
      content,
      expectedHash: expectedHash ?? null,
    }),
  createDoc: (vault: string, path: string, initialContent?: string) =>
    invoke<DocPayload>("doc_create", {
      vault,
      path,
      initialContent: initialContent ?? null,
    }),
  createFolder: (vault: string, path: string) =>
    invoke<string>("folder_create", { vault, path }),
  renameEntry: (vault: string, oldPath: string, newPath: string) =>
    invoke<string>("entry_rename", { vault, oldPath, newPath }),
  deleteEntry: (vault: string, path: string) =>
    invoke<void>("entry_delete", { vault, path }),
  revealEntry: (vault: string, path?: string | null) =>
    invoke<void>("entry_reveal", { vault, path: path ?? null }),
  resolveEntryPath: (vault: string, path?: string | null) =>
    invoke<string>("entry_resolve_path", { vault, path: path ?? null }),
  saveAsset: (vault: string, docPath: string, data: string, ext: string) =>
    invoke<string>("asset_save", { vault, docPath, data, ext }),
  pasteClipboardAssets: (vault: string, docPath: string) =>
    invoke<string[]>("asset_paste_clipboard", { vault, docPath }),
  importAssetFiles: (vault: string, docPath: string, filePaths: string[]) =>
    invoke<string[]>("asset_import_files", { vault, docPath, filePaths }),
  searchDocs: (query: string, limit = 30) =>
    invoke<SearchHit[]>("search_docs", { query, limit }),
  setWindowTheme: (theme: string, followSystem = false) =>
    invoke<void>("app_set_window_theme", { theme, followSystem }),
  onFsChanged: (
    handler: (event: FsChangedEvent) => void,
  ): Promise<UnlistenFn> =>
    listen<FsChangedEvent>("vault:fs-changed", (event) =>
      handler(event.payload),
    ),
};

export {
  buildRecentSearchHits,
  collectFolderPaths,
  hasAnyVisibleExpandedFolder,
} from "@/lib/tree-utils";
