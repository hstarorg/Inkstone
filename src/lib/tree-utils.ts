import type { TreeNode } from "@/lib/vault";

export function folderDisplayName(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path;
}

export function noteDisplayName(relPath: string): string {
  const file = relPath.split("/").pop() ?? relPath;
  return file.replace(/\.(md|markdown)$/i, "");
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
  for (const node of nodes) {
    if (node.kind === "file" && node.path === target) return true;
    if (node.kind === "folder" && treeContainsFile(node.children, target)) {
      return true;
    }
  }
  return false;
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
