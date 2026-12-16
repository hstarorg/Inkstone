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

export interface BootstrapPayload {
  recentVaults: string[];
  vault: VaultInfo | null;
  tree: TreeNode[];
  openTabs: string[];
  activeDoc: DocPayload | null;
  rustElapsedMs: number;
}

export const vaultApi = {
  bootstrap: () => invoke<BootstrapPayload>("vault_bootstrap"),
  open: (path: string) => invoke<VaultInfo>("vault_open", { path }),
  recent: () => invoke<string[]>("vault_recent"),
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
  saveAsset: (vault: string, docPath: string, data: string, ext: string) =>
    invoke<string>("asset_save", { vault, docPath, data, ext }),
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

function collectFileNodes(nodes: TreeNode[], out: FileNode[]): void {
  for (const node of nodes) {
    if (node.kind === "file") {
      out.push(node);
    } else {
      collectFileNodes(node.children, out);
    }
  }
}

export function buildRecentSearchHits(
  nodes: TreeNode[],
  limit = 30,
): SearchHit[] {
  const files: FileNode[] = [];
  collectFileNodes(nodes, files);
  files.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    const aPath = a.path.toLowerCase();
    const bPath = b.path.toLowerCase();
    return aPath < bPath ? -1 : aPath > bPath ? 1 : 0;
  });

  return files.slice(0, limit).map((file) => {
    const slash = file.path.lastIndexOf("/");
    return {
      path: file.path,
      displayName: file.displayName,
      folder: slash === -1 ? "" : file.path.slice(0, slash),
      matchKind: "recent",
      snippetPrefix: "",
      snippetMatch: "",
      snippetSuffix: "",
      mtimeMs: file.mtimeMs,
    };
  });
}

export function collectFolderPaths(
  nodes: TreeNode[],
  out: string[] = [],
): string[] {
  for (const node of nodes) {
    if (node.kind === "folder") {
      out.push(node.path);
      collectFolderPaths(node.children, out);
    }
  }
  return out;
}

export function hasAnyVisibleExpandedFolder(
  nodes: TreeNode[],
  isOpen: (path: string) => boolean,
): boolean {
  return nodes.some((node) => node.kind === "folder" && isOpen(node.path));
}
