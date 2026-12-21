import type { FileNode, SearchHit, TreeNode } from "@/lib/vault";

export const VAULT_IMAGE_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "avif",
  "bmp",
  "ico",
] as const;

const IMAGE_FILE_RE = new RegExp(
  `\\.(${VAULT_IMAGE_EXTENSIONS.join("|")})$`,
  "i",
);
const MARKDOWN_FILE_RE = /\.(md|markdown)$/i;

export function isMarkdownPath(relPath: string): boolean {
  return MARKDOWN_FILE_RE.test(relPath);
}

export function isImagePath(relPath: string): boolean {
  return IMAGE_FILE_RE.test(relPath);
}

export function resolveRenamedFileName(
  oldPath: string,
  newName: string,
  isFolder: boolean,
): string {
  if (isFolder) return newName;
  const oldFile = oldPath.split("/").pop() ?? oldPath;
  const dotIdx = oldFile.lastIndexOf(".");
  const origExt = dotIdx === -1 ? "" : oldFile.slice(dotIdx);
  if (isImagePath(oldPath)) {
    return isImagePath(newName) ? newName : `${newName}${origExt}`;
  }
  const fallbackExt = origExt && isMarkdownPath(oldFile) ? origExt : ".md";
  return isMarkdownPath(newName) ? newName : `${newName}${fallbackExt}`;
}

export function folderDisplayName(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path;
}

export function trimTrailingPathSeparators(raw: string): string {
  const trimmed = raw.trim();
  if (/^[A-Za-z]:[\\/]+$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}\\`;
  }
  if (/^\/+$/.test(trimmed)) {
    return "/";
  }
  return trimmed.replace(/[\\/]+$/, "");
}

export function isSameVaultPath(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return trimTrailingPathSeparators(a) === trimTrailingPathSeparators(b);
}

export function parentDirectoryOfVaultPath(
  vaultPath: string | null | undefined,
): string | null {
  if (!vaultPath) return null;
  const cleaned = trimTrailingPathSeparators(vaultPath);
  if (!cleaned || cleaned === "/" || /^[A-Za-z]:\\?$/.test(cleaned)) {
    return null;
  }
  const lastSlash = Math.max(
    cleaned.lastIndexOf("/"),
    cleaned.lastIndexOf("\\"),
  );
  if (lastSlash < 0) return null;
  if (lastSlash === 0) return "/";
  const parent = cleaned.slice(0, lastSlash);
  if (/^[A-Za-z]:$/.test(parent)) {
    const sep = cleaned[lastSlash] ?? "\\";
    return `${parent}${sep}`;
  }
  return parent;
}

export function noteDisplayName(relPath: string): string {
  const file = relPath.split("/").pop() ?? relPath;
  return file.replace(MARKDOWN_FILE_RE, "");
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
    if (node.kind === "file") {
      if (isMarkdownPath(node.path)) return node.path;
      continue;
    }
    const nested = findFirstFile(node.children);
    if (nested) return nested;
  }
  return null;
}

export function treeContainsFile(
  nodes: readonly TreeNode[],
  target: string,
): boolean {
  return (
    isMarkdownPath(target) &&
    findTreeFilePathCaseInsensitive(nodes, target) === target
  );
}

export function findTreeFilePathCaseInsensitive(
  nodes: readonly TreeNode[],
  target: string,
): string | null {
  if (!isMarkdownPath(target)) return null;
  const lower = target.toLowerCase();
  let insensitiveMatch: string | null = null;

  const walk = (list: readonly TreeNode[]): string | null => {
    for (const node of list) {
      if (node.kind === "file") {
        if (!isMarkdownPath(node.path)) continue;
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
): { notes: number; images: number; folders: number } {
  const countSubtree = (
    children: readonly TreeNode[],
  ): { notes: number; images: number; folders: number } => {
    let notes = 0;
    let images = 0;
    let folders = 0;
    for (const child of children) {
      if (child.kind === "file") {
        if (isImagePath(child.path)) {
          images += 1;
        } else {
          notes += 1;
        }
      } else {
        folders += 1;
        const sub = countSubtree(child.children);
        notes += sub.notes;
        images += sub.images;
        folders += sub.folders;
      }
    }
    return { notes, images, folders };
  };

  const walk = (
    list: readonly TreeNode[],
  ): { notes: number; images: number; folders: number } | null => {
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

  return walk(nodes) ?? { notes: 0, images: 0, folders: 0 };
}

function collectMarkdownFileNodes(
  nodes: readonly TreeNode[],
  out: FileNode[],
): void {
  for (const node of nodes) {
    if (node.kind === "file") {
      if (isMarkdownPath(node.path)) {
        out.push(node);
      }
    } else {
      collectMarkdownFileNodes(node.children, out);
    }
  }
}

export function buildRecentSearchHits(
  nodes: readonly TreeNode[],
  limit = 30,
): SearchHit[] {
  const files: FileNode[] = [];
  collectMarkdownFileNodes(nodes, files);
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

export const MICRO_DRAG_CLICK_SLOP_PX = 8;
export const MICRO_DRAG_CLICK_MAX_MS = 350;

export interface TreeClickGestureSample {
  path: string;
  startedAt: number;
  maxDistance: number;
}

export function shouldRecoverMicroDragClick(
  gesture: TreeClickGestureSample | null,
  finishedPath: string,
  nowMs: number,
): boolean {
  if (!gesture || gesture.path !== finishedPath) return false;
  if (gesture.maxDistance >= MICRO_DRAG_CLICK_SLOP_PX) return false;
  if (nowMs - gesture.startedAt > MICRO_DRAG_CLICK_MAX_MS) return false;
  return true;
}
