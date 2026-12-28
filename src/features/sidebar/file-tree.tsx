import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ChevronRight,
  Copy,
  Eye,
  FilePlus,
  FolderPlus,
  FolderSearch,
  Image as ImageIcon,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { InlineCreateTarget } from "@/features/workspace/workspace-types";
import { hasPrimaryModifier, revealInFileManagerKey } from "@/lib/platform";
import { startPointerDrag, type PointerDragHandle } from "@/lib/pointer-drag";
import {
  TREE_DRAG_THRESHOLD_PX,
  canAcceptTreeDrop,
  collectFolderPaths,
  hasAnyVisibleExpandedFolder,
  isImagePath,
  resolveParentDirectory,
} from "@/lib/tree-utils";
import { cn } from "@/lib/utils";
import type { TreeNode } from "@/lib/vault";

const DRAG_AUTO_EXPAND_DELAY_MS = 500;
const INDENT_STEP_PX = 18;
const GUIDE_BASE_LEFT_PX = 12;

interface DragPreviewState {
  path: string;
  label: string;
  x: number;
  y: number;
}

export type InlineCreateState = InlineCreateTarget;

export interface FileTreeHandle {
  expandAll: () => void;
  collapseAll: () => void;
}

type ContextMenuTarget =
  | { kind: "root" }
  | { kind: "folder"; path: string; name: string }
  | {
      kind: "file";
      path: string;
      displayName: string;
      name: string;
      isImage: boolean;
    };

function stripImageExtension(fileName: string): string {
  const dotIdx = fileName.lastIndexOf(".");
  return dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
}

function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

export interface FileTreeProps {
  nodes: TreeNode[];
  activePath: string | null;
  inlineCreate: InlineCreateState | null;
  onAnyExpandedChange?: (expanded: boolean) => void;
  onCancelCreate: () => void;
  onCommitCreate: (
    parentDir: string,
    kind: "file" | "folder",
    name: string,
  ) => void;
  onSelectFile: (path: string, options?: { newTab?: boolean }) => void;
  onPreviewImage?: (path: string) => void;
  onStartCreateInFolder: (parentDir: string, kind: "file" | "folder") => void;
  onRename: (oldPath: string, newName: string, isFolder: boolean) => void;
  onMove: (oldPath: string, targetFolder: string) => void;
  onDelete: (path: string, displayName: string, isFolder: boolean) => void;
  onReveal: (path?: string) => void;
  onCopyFullPath?: (path?: string) => void;
}

export const FileTree = forwardRef<FileTreeHandle, FileTreeProps>(
  function FileTree(
    {
      nodes,
      activePath,
      inlineCreate,
      onAnyExpandedChange,
      onCancelCreate,
      onCommitCreate,
      onSelectFile,
      onPreviewImage,
      onStartCreateInFolder,
      onRename,
      onMove,
      onDelete,
      onReveal,
      onCopyFullPath,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const [userExpanded, setUserExpanded] = useState<Map<string, boolean>>(
      () => new Map(),
    );
    const [renamingPath, setRenamingPath] = useState<string | null>(null);
    const [renameValue, setRenameValue] = useState("");
    const [createValue, setCreateValue] = useState("");
    const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
    const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(
      null,
    );
    const [menuTarget, setMenuTarget] = useState<ContextMenuTarget>({
      kind: "root",
    });
    const treeRootRef = useRef<HTMLDivElement | null>(null);
    const dragHandleRef = useRef<PointerDragHandle | null>(null);
    const pressingRowRef = useRef(false);
    const deferredCancelCleanupRef = useRef<(() => void) | null>(null);
    const onCancelCreateRef = useRef(onCancelCreate);
    const onMoveRef = useRef(onMove);
    const nodesRef = useRef(nodes);

    useEffect(() => {
      nodesRef.current = nodes;
    }, [nodes]);

    useEffect(() => {
      onCancelCreateRef.current = onCancelCreate;
    }, [onCancelCreate]);

    useEffect(() => {
      onMoveRef.current = onMove;
    }, [onMove]);

    useEffect(
      () => () => {
        dragHandleRef.current?.cancel();
        deferredCancelCleanupRef.current?.();
      },
      [],
    );

    useImperativeHandle(
      ref,
      () => ({
        expandAll() {
          const next = new Map<string, boolean>();
          for (const folderPath of collectFolderPaths(nodesRef.current)) {
            next.set(folderPath, true);
          }
          setUserExpanded(next);
        },
        collapseAll() {
          const next = new Map<string, boolean>();
          for (const folderPath of collectFolderPaths(nodesRef.current)) {
            next.set(folderPath, false);
          }
          setUserExpanded(next);
        },
      }),
      [],
    );

    const revealedAncestors = useMemo(() => {
      const pathsToReveal: string[] = [];
      if (activePath) pathsToReveal.push(resolveParentDirectory(activePath));
      if (inlineCreate?.parentDir) pathsToReveal.push(inlineCreate.parentDir);

      const ancestors = new Set<string>();
      for (const dir of pathsToReveal) {
        if (!dir) continue;
        const parts = dir.split("/");
        let acc = "";
        for (const part of parts) {
          acc = acc ? `${acc}/${part}` : part;
          ancestors.add(acc);
        }
      }
      return ancestors;
    }, [activePath, inlineCreate]);

    const isFolderOpen = useCallback(
      (path: string) => {
        if (
          inlineCreate?.parentDir &&
          (inlineCreate.parentDir === path ||
            inlineCreate.parentDir.startsWith(`${path}/`))
        ) {
          return true;
        }
        const explicit = userExpanded.get(path);
        if (explicit !== undefined) return explicit;
        return revealedAncestors.has(path);
      },
      [inlineCreate, revealedAncestors, userExpanded],
    );

    const anyVisibleExpanded = useMemo(
      () => hasAnyVisibleExpandedFolder(nodes, isFolderOpen),
      [nodes, isFolderOpen],
    );

    useEffect(() => {
      onAnyExpandedChange?.(anyVisibleExpanded);
    }, [anyVisibleExpanded, onAnyExpandedChange]);

    // Auto-expand a collapsed folder when dragging an entry over it for 500ms.
    useEffect(() => {
      if (!dragOverFolder || isFolderOpen(dragOverFolder)) return;
      const targetPath = dragOverFolder;
      const timer = setTimeout(() => {
        setUserExpanded((prev) => {
          const next = new Map(prev);
          next.set(targetPath, true);
          return next;
        });
      }, DRAG_AUTO_EXPAND_DELAY_MS);
      return () => clearTimeout(timer);
    }, [dragOverFolder, isFolderOpen]);

    const toggleFolder = useCallback(
      (path: string) => {
        setUserExpanded((prev) => {
          const next = new Map(prev);
          next.set(path, !isFolderOpen(path));
          return next;
        });
      },
      [isFolderOpen],
    );

    const startRename = (path: string, initialName: string) => {
      setRenamingPath(path);
      setRenameValue(initialName);
    };

    const commitRename = (path: string, isFolder: boolean) => {
      const trimmed = renameValue.trim();
      setRenamingPath(null);
      if (!trimmed) return;
      onRename(path, trimmed, isFolder);
    };

    const submitCreate = () => {
      if (!inlineCreate) return;
      const trimmed = createValue.trim();
      setCreateValue("");
      if (!trimmed) {
        // Defer removing the empty create row until button release when the user
        // pressed directly onto a tree item below it; removing the 28px row during
        // mousedown would shift sibling rows upward before click completes.
        if (pressingRowRef.current) {
          deferredCancelCleanupRef.current?.();
          let timeoutId: number | null = null;
          const onRelease = () => {
            window.removeEventListener("pointerup", onRelease, true);
            window.removeEventListener("pointercancel", onRelease, true);
            timeoutId = window.setTimeout(() => {
              deferredCancelCleanupRef.current = null;
              onCancelCreateRef.current();
            }, 0);
          };
          window.addEventListener("pointerup", onRelease, true);
          window.addEventListener("pointercancel", onRelease, true);
          deferredCancelCleanupRef.current = () => {
            window.removeEventListener("pointerup", onRelease, true);
            window.removeEventListener("pointercancel", onRelease, true);
            if (timeoutId !== null) window.clearTimeout(timeoutId);
            deferredCancelCleanupRef.current = null;
          };
          return;
        }
        onCancelCreate();
        return;
      }
      onCommitCreate(inlineCreate.parentDir, inlineCreate.kind, trimmed);
    };

    const resolveDropFolderAtPoint = (
      draggedPath: string,
      clientX: number,
      clientY: number,
    ): string | null => {
      const rootEl = treeRootRef.current;
      if (!rootEl) return null;
      const hit = document.elementFromPoint(clientX, clientY);
      if (!hit || !rootEl.contains(hit)) return null;
      const branch = (hit as HTMLElement).closest<HTMLElement>(
        "[data-folder-branch]",
      );
      const candidate = branch
        ? (branch.getAttribute("data-folder-branch") ?? "")
        : "";
      return canAcceptTreeDrop(draggedPath, candidate) ? candidate : null;
    };

    const cancelDragGesture = () => {
      dragHandleRef.current?.cancel();
      dragHandleRef.current = null;
      pressingRowRef.current = false;
      setDragPreview(null);
      setDragOverFolder(null);
    };

    const beginRowDrag = (
      event: React.PointerEvent<HTMLButtonElement>,
      path: string,
      label: string,
    ) => {
      cancelDragGesture();
      const handle = startPointerDrag({
        event,
        thresholdPx: TREE_DRAG_THRESHOLD_PX,
        onMove: (moveEvent) => {
          setDragPreview({
            path,
            label,
            x: moveEvent.clientX,
            y: moveEvent.clientY,
          });
          const nextDropFolder = resolveDropFolderAtPoint(
            path,
            moveEvent.clientX,
            moveEvent.clientY,
          );
          setDragOverFolder((prev) =>
            prev === nextDropFolder ? prev : nextDropFolder,
          );
        },
        onEnd: (upEvent) => {
          dragHandleRef.current = null;
          pressingRowRef.current = false;
          const dropFolder = resolveDropFolderAtPoint(
            path,
            upEvent.clientX,
            upEvent.clientY,
          );
          setDragPreview(null);
          setDragOverFolder(null);
          if (canAcceptTreeDrop(path, dropFolder)) {
            onMoveRef.current(path, dropFolder);
          }
        },
        onCancel: () => {
          dragHandleRef.current = null;
          pressingRowRef.current = false;
          setDragPreview(null);
          setDragOverFolder(null);
        },
      });
      if (!handle) return;
      dragHandleRef.current = handle;
      pressingRowRef.current = true;
      const clearPressing = () => {
        pressingRowRef.current = false;
        window.removeEventListener("pointerup", clearPressing, true);
        window.removeEventListener("pointercancel", clearPressing, true);
        window.removeEventListener("blur", clearPressing);
      };
      window.addEventListener("pointerup", clearPressing, true);
      window.addEventListener("pointercancel", clearPressing, true);
      window.addEventListener("blur", clearPressing);
    };

    const runAfterMenuClose = (action: () => void) => {
      window.setTimeout(action, 0);
    };

    const renderIndentGuides = (depth: number) =>
      depth > 0
        ? Array.from({ length: depth }, (_, level) => (
            <span
              key={level}
              aria-hidden="true"
              style={{
                left: `${GUIDE_BASE_LEFT_PX + level * INDENT_STEP_PX}px`,
              }}
              className="pointer-events-none absolute inset-y-0 w-px bg-sidebar-border/75"
            />
          ))
        : null;

    const renderInlineCreateInput = (parentDir: string, depth: number) => {
      if (!inlineCreate || inlineCreate.parentDir !== parentDir) return null;
      const isFolder = inlineCreate.kind === "folder";
      const baseLeft = isFolder ? 6 : 26;
      return (
        <div
          style={
            depth > 0
              ? { paddingLeft: `${baseLeft + depth * INDENT_STEP_PX}px` }
              : undefined
          }
          className={cn(
            "relative flex h-7 items-center gap-1.5 pr-1.5",
            depth === 0 && (isFolder ? "pl-1.5" : "pl-[26px]"),
          )}
        >
          {renderIndentGuides(depth)}
          {isFolder && (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" />
          )}
          <input
            autoFocus
            value={createValue}
            onChange={(event) => setCreateValue(event.target.value)}
            onBlur={submitCreate}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                submitCreate();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setCreateValue("");
                onCancelCreate();
              }
            }}
            placeholder={
              isFolder
                ? t("fileTree.folderNamePlaceholder")
                : t("fileTree.noteNamePlaceholder")
            }
            className="h-6 min-w-0 flex-1 rounded border border-ring/60 bg-background px-1.5 text-[13px] text-foreground focus:outline-none"
          />
        </div>
      );
    };

    const renderNodes = (list: TreeNode[], depth = 0) =>
      list.map((node) => {
        if (node.kind === "folder") {
          const isOpen = isFolderOpen(node.path);
          const isRenaming = renamingPath === node.path;
          const isDropTarget = dragOverFolder === node.path;
          const isDraggingSource = dragPreview?.path === node.path;
          const indentStyle =
            depth > 0
              ? { paddingLeft: `${6 + depth * INDENT_STEP_PX}px` }
              : undefined;

          return (
            <div key={node.path} data-folder-branch={node.path}>
              <div
                data-tree-row={node.path}
                onContextMenuCapture={() => {
                  cancelDragGesture();
                  setMenuTarget({
                    kind: "folder",
                    path: node.path,
                    name: node.name,
                  });
                }}
                className={cn(
                  "relative flex h-7 items-center rounded-md text-sidebar-foreground transition-colors duration-100 hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground",
                  isDropTarget &&
                    "bg-sidebar-accent ring-1 ring-ring/70 ring-inset",
                  isDraggingSource && "opacity-55",
                )}
              >
                {renderIndentGuides(depth)}
                {isRenaming ? (
                  <div
                    style={indentStyle}
                    className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5"
                  >
                    <ChevronRight
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground/75 transition-transform duration-150",
                        isOpen && "rotate-90",
                      )}
                    />
                    <input
                      autoFocus
                      aria-label={t("common.rename")}
                      value={renameValue}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onBlur={() => commitRename(node.path, true)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitRename(node.path, true);
                        }
                        if (event.key === "Escape") {
                          event.preventDefault();
                          setRenamingPath(null);
                        }
                      }}
                      className="h-6 min-w-0 flex-1 rounded border border-ring/60 bg-background px-1.5 text-[13px] font-medium text-foreground focus:outline-none"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    style={indentStyle}
                    onPointerDown={(event) =>
                      beginRowDrag(event, node.path, node.name)
                    }
                    onClick={() => toggleFolder(node.path)}
                    className="relative flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left after:absolute after:inset-x-0 after:-inset-y-px after:content-[''] focus:outline-none"
                  >
                    <ChevronRight
                      className={cn(
                        "pointer-events-none size-3.5 shrink-0 text-muted-foreground/75 transition-transform duration-150",
                        isOpen && "rotate-90",
                      )}
                    />
                    <span className="pointer-events-none truncate text-[13px] font-medium">
                      {node.name}
                    </span>
                  </button>
                )}
              </div>
              {isOpen && (
                <div className="mt-0.5 space-y-0.5">
                  {renderInlineCreateInput(node.path, depth + 1)}
                  {renderNodes(node.children, depth + 1)}
                </div>
              )}
            </div>
          );
        }

        const isImage = isImagePath(node.path);
        const active = !isImage && node.path === activePath;
        const isRenaming = renamingPath === node.path;
        const isDraggingSource = dragPreview?.path === node.path;
        const filePaddingClass = cn("pr-2", isImage ? "pl-1.5" : "pl-[26px]");
        const baseLeft = isImage ? 6 : 26;
        const indentStyle =
          depth > 0
            ? { paddingLeft: `${baseLeft + depth * INDENT_STEP_PX}px` }
            : undefined;

        return (
          <div
            key={node.path}
            data-tree-row={node.path}
            onContextMenuCapture={() => {
              cancelDragGesture();
              setMenuTarget({
                kind: "file",
                path: node.path,
                displayName: node.displayName,
                name: baseName(node.path),
                isImage,
              });
            }}
            className={cn(
              "relative flex h-7 items-center rounded-md transition-colors duration-100",
              active
                ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                : "text-sidebar-foreground/85 hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground",
              isDraggingSource && "opacity-55",
            )}
          >
            {renderIndentGuides(depth)}
            {isRenaming ? (
              <div
                style={indentStyle}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-1.5",
                  filePaddingClass,
                )}
              >
                {isImage && (
                  <ImageIcon className="size-3.5 shrink-0 text-muted-foreground/75" />
                )}
                <input
                  autoFocus
                  aria-label={t("common.rename")}
                  value={renameValue}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => setRenameValue(event.target.value)}
                  onBlur={() => commitRename(node.path, false)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitRename(node.path, false);
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setRenamingPath(null);
                    }
                  }}
                  className="h-6 min-w-0 flex-1 rounded border border-ring/60 bg-background px-1.5 text-[13px] font-normal text-foreground focus:outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                aria-current={active ? "page" : undefined}
                style={indentStyle}
                onPointerDown={(event) =>
                  beginRowDrag(event, node.path, node.displayName)
                }
                onClick={(event) => {
                  if (isImage) {
                    onPreviewImage?.(node.path);
                    return;
                  }
                  onSelectFile(node.path, {
                    newTab: hasPrimaryModifier(event),
                  });
                }}
                onMouseDown={(event) => {
                  if (event.button === 1 && !isImage) {
                    event.preventDefault();
                  }
                }}
                onAuxClick={(event) => {
                  if (event.button === 1 && !isImage) {
                    event.preventDefault();
                    onSelectFile(node.path, { newTab: true });
                  }
                }}
                className={cn(
                  "relative flex h-full min-w-0 flex-1 items-center rounded-md text-left after:absolute after:inset-x-0 after:-inset-y-px after:content-[''] focus:outline-none",
                  filePaddingClass,
                  isImage && "gap-1.5",
                )}
              >
                {isImage && (
                  <ImageIcon className="pointer-events-none size-3.5 shrink-0 text-muted-foreground/75" />
                )}
                <span className="pointer-events-none truncate text-[13px]">
                  {node.displayName}
                </span>
              </button>
            )}
          </div>
        );
      });

    return (
      <>
        <ContextMenu>
          <ContextMenuTrigger
            ref={treeRootRef}
            render={
              <div
                className={cn(
                  "flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-2 py-1.5 [scrollbar-gutter:stable]",
                  dragOverFolder === "" && "bg-sidebar-accent/30",
                )}
                onContextMenuCapture={(event) => {
                  if ((event.target as HTMLElement).closest("input")) {
                    event.stopPropagation();
                    return;
                  }
                  cancelDragGesture();
                  setMenuTarget({ kind: "root" });
                }}
              />
            }
          >
            {renderInlineCreateInput("", 0)}
            {nodes.length === 0 && !inlineCreate ? (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                {t("fileTree.empty")}
              </p>
            ) : (
              renderNodes(nodes, 0)
            )}
          </ContextMenuTrigger>

          <ContextMenuContent
            finalFocus={false}
            data-tauri-drag-region="false"
            className="print-hide w-52 rounded-xl p-1.5 text-xs shadow-xl"
          >
            {(menuTarget.kind === "root" || menuTarget.kind === "folder") && (
              <>
                <ContextMenuItem
                  className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                  onClick={() => {
                    const dir =
                      menuTarget.kind === "folder" ? menuTarget.path : "";
                    runAfterMenuClose(() => {
                      setCreateValue("");
                      onStartCreateInFolder(dir, "file");
                    });
                  }}
                >
                  <FilePlus className="size-3.5 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("fileTree.newNote")}
                  </span>
                </ContextMenuItem>
                <ContextMenuItem
                  className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                  onClick={() => {
                    const dir =
                      menuTarget.kind === "folder" ? menuTarget.path : "";
                    runAfterMenuClose(() => {
                      setCreateValue("");
                      onStartCreateInFolder(dir, "folder");
                    });
                  }}
                >
                  <FolderPlus className="size-3.5 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {menuTarget.kind === "folder"
                      ? t("fileTree.newSubfolder")
                      : t("fileTree.newFolder")}
                  </span>
                </ContextMenuItem>
                <ContextMenuSeparator />
              </>
            )}

            {menuTarget.kind === "file" && (
              <>
                {menuTarget.isImage ? (
                  <ContextMenuItem
                    className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                    onClick={() => {
                      onPreviewImage?.(menuTarget.path);
                    }}
                  >
                    <Eye className="size-3.5 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("fileTree.previewImage")}
                    </span>
                  </ContextMenuItem>
                ) : (
                  <ContextMenuItem
                    className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                    onClick={() => {
                      onSelectFile(menuTarget.path, { newTab: true });
                    }}
                  >
                    <Plus className="size-3.5 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("fileTree.openInNewTab")}
                    </span>
                  </ContextMenuItem>
                )}
                <ContextMenuSeparator />
              </>
            )}

            {menuTarget.kind !== "root" && (
              <>
                <ContextMenuItem
                  className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                  onClick={() => {
                    const target = menuTarget;
                    runAfterMenuClose(() => {
                      if (target.kind === "folder") {
                        startRename(target.path, target.name);
                      } else if (target.kind === "file") {
                        startRename(
                          target.path,
                          target.isImage
                            ? stripImageExtension(target.name)
                            : target.displayName,
                        );
                      }
                    });
                  }}
                >
                  <Pencil className="size-3.5 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("common.rename")}
                  </span>
                </ContextMenuItem>
                <ContextMenuItem
                  className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                  onClick={() => {
                    void navigator.clipboard.writeText(menuTarget.path);
                  }}
                >
                  <Copy className="size-3.5 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("fileTree.copyRelativePath")}
                  </span>
                </ContextMenuItem>
              </>
            )}

            {onCopyFullPath && (
              <ContextMenuItem
                className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                onClick={() => {
                  onCopyFullPath(
                    menuTarget.kind === "root" ? undefined : menuTarget.path,
                  );
                }}
              >
                <Copy className="size-3.5 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">
                  {t("fileTree.copyFullPath")}
                </span>
              </ContextMenuItem>
            )}

            <ContextMenuItem
              className="gap-2 rounded-lg px-2.5 py-2 text-xs"
              onClick={() => {
                onReveal(
                  menuTarget.kind === "root" ? undefined : menuTarget.path,
                );
              }}
            >
              <FolderSearch className="size-3.5 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                {t(revealInFileManagerKey())}
              </span>
            </ContextMenuItem>

            {menuTarget.kind !== "root" && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  variant="destructive"
                  className="gap-2 rounded-lg px-2.5 py-2 text-xs"
                  onClick={() => {
                    const target = menuTarget;
                    runAfterMenuClose(() => {
                      if (target.kind === "folder") {
                        onDelete(target.path, target.name, true);
                      } else if (target.kind === "file") {
                        onDelete(target.path, target.name, false);
                      }
                    });
                  }}
                >
                  <Trash2 className="size-3.5" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("common.moveToTrash")}
                  </span>
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
        {dragPreview &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              data-testid="file-tree-drag-preview"
              style={{
                transform: `translate3d(${dragPreview.x + 12}px, ${dragPreview.y + 10}px, 0)`,
              }}
              className="print-hide pointer-events-none fixed top-0 left-0 z-50 max-w-48 truncate rounded-md border bg-popover/95 px-2 py-1 text-xs font-medium text-popover-foreground shadow-md"
            >
              {dragPreview.label}
            </div>,
            document.body,
          )}
      </>
    );
  },
);
