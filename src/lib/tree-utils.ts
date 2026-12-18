import type { FileNode, SearchHit, TreeNode } from "@/lib/vault";

export function folderDisplayName(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path;
}

export function noteDisplayName(relPath: string): string {
  const file = relPath.split("/").pop() ?? relPath;
  return file.replace(/\.(md|markdown)$/i, "");
}

export function resolveParentDirectory(
  relPath: string | null | undefined,
): string {
  if (!relPath) return "";
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? "" : normalized.slice(0, idx);
}

export type FileTreeSortOrder = "name" | "modified";

function compareByNameCaseInsensitive(a: string, b: string): number {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  if (al < bl) return -1;
  if (al > bl) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortTreeNodes(
  nodes: readonly TreeNode[],
  sortOrder: FileTreeSortOrder,
): TreeNode[] {
  const folders: TreeNode[] = [];
  const files: FileNode[] = [];

  for (const node of nodes) {
    if (node.kind === "folder") {
      folders.push({
        ...node,
        children: sortTreeNodes(node.children, sortOrder),
      });
    } else {
      files.push(node);
    }
  }

  folders.sort((a, b) => compareByNameCaseInsensitive(a.name, b.name));

  if (sortOrder === "modified") {
    files.sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
      return compareByNameCaseInsensitive(a.name, b.name);
    });
  } else {
    files.sort((a, b) => compareByNameCaseInsensitive(a.name, b.name));
  }

  return [...folders, ...files];
}

export function findFirstFile(nodes: readonly TreeNode[]): string | null {
  for (const node of nodes) {
    if (node.kind === "file") return node.path;
    const nested = findFirstFile(node.children);
    if (nested) return nested;
  }
  return null;
}

export function treeContainsFile(
  nodes: readonly TreeNode[],
  target: string,
): boolean {
  return findTreeFilePathCaseInsensitive(nodes, target) === target;
}

export function findTreeFilePathCaseInsensitive(
  nodes: readonly TreeNode[],
  target: string,
): string | null {
  const lower = target.toLowerCase();
  let insensitiveMatch: string | null = null;

  const walk = (list: readonly TreeNode[]): string | null => {
    for (const node of list) {
      if (node.kind === "file") {
        if (node.path === target) return node.path;
        if (!insensitiveMatch && node.path.toLowerCase() === lower) {
          insensitiveMatch = node.path;
        }
      } else {
        const exact = walk(node.children);
        if (exact) return exact;
      }
    }
    return null;
  };

  return walk(nodes) ?? insensitiveMatch;
}

export function countFolderDescendants(
  nodes: readonly TreeNode[],
  folderPath: string,
): { notes: number; folders: number } {
  const countSubtree = (
    children: readonly TreeNode[],
  ): { notes: number; folders: number } => {
    let notes = 0;
    let folders = 0;
    for (const child of children) {
      if (child.kind === "file") {
        notes += 1;
      } else {
        folders += 1;
        const sub = countSubtree(child.children);
        notes += sub.notes;
        folders += sub.folders;
      }
    }
    return { notes, folders };
  };

  const walk = (
    list: readonly TreeNode[],
  ): { notes: number; folders: number } | null => {
    for (const node of list) {
      if (node.kind !== "folder") continue;
      if (node.path === folderPath) {
        return countSubtree(node.children);
      }
      const found = walk(node.children);
      if (found) return found;
    }
    return null;
  };

  return walk(nodes) ?? { notes: 0, folders: 0 };
}

function collectFileNodes(nodes: readonly TreeNode[], out: FileNode[]): void {
  for (const node of nodes) {
    if (node.kind === "file") {
      out.push(node);
    } else {
      collectFileNodes(node.children, out);
    }
  }
}

export function buildRecentSearchHits(
  nodes: readonly TreeNode[],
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
  nodes: readonly TreeNode[],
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
  nodes: readonly TreeNode[],
  isOpen: (path: string) => boolean,
): boolean {
  return nodes.some((node) => node.kind === "folder" && isOpen(node.path));
}
