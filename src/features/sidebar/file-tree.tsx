import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentType,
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
import type { InlineCreateTarget } from "@/features/workspace/workspace-types";
import { resolvePlatformKind } from "@/lib/platform";
import {
  collectFolderPaths,
  hasAnyVisibleExpandedFolder,
  isImagePath,
} from "@/lib/tree-utils";
import { cn } from "@/lib/utils";
import type { TreeNode } from "@/lib/vault";

const DRAG_AUTO_EXPAND_DELAY_MS = 500;

export type InlineCreateState = InlineCreateTarget;

export interface FileTreeHandle {
  expandAll: () => void;
  collapseAll: () => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  target:
    | { kind: "root" }
    | { kind: "folder"; path: string; name: string }
    | {
        kind: "file";
        path: string;
        displayName: string;
        name: string;
        isImage: boolean;
      };
}

function stripImageExtension(fileName: string): string {
  const dotIdx = fileName.lastIndexOf(".");
  return dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
}

function parentDirectory(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

function revealLabelKey():
  | "fileTree.revealInFinder"
  | "fileTree.revealInExplorer"
  | "fileTree.revealInFileManager" {
  const kind = resolvePlatformKind();
  if (kind === "mac") return "fileTree.revealInFinder";
  if (kind === "windows") return "fileTree.revealInExplorer";
  return "fileTree.revealInFileManager";
}

function ContextMenuItem({
  icon: Icon,
  label,
  destructive = false,
  onSelect,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  destructive?: boolean;
  onSelect: () => void;
}) {
  const handledOnPointerRef = useRef(false);

  return (
    <button
      type="button"
      role="menuitem"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        handledOnPointerRef.current = true;
        onSelect();
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (handledOnPointerRef.current) {
          handledOnPointerRef.current = false;
          return;
        }
        onSelect();
      }}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors select-none",
        destructive
          ? "text-destructive hover:bg-destructive/10 active:bg-destructive/15"
          : "hover:bg-accent active:bg-accent/80",
      )}
    >
      <Icon
        className={cn(
          "pointer-events-none size-3.5 shrink-0",
          !destructive && "text-muted-foreground",
        )}
      />
      <span className="pointer-events-none min-w-0 flex-1 truncate">
        {label}
      </span>
    </button>
  );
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
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(
      null,
    );
    const menuRef = useRef<HTMLDivElement>(null);
    const draggingPathRef = useRef<string | null>(null);
    const nodesRef = useRef(nodes);

    useEffect(() => {
      nodesRef.current = nodes;
    }, [nodes]);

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

    useEffect(() => {
      if (!contextMenu) return;
      const close = () => setContextMenu(null);
      const onPointerDown = (event: PointerEvent) => {
        if (!menuRef.current?.contains(event.target as Node)) close();
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") close();
      };
      document.addEventListener("pointerdown", onPointerDown);
      document.addEventListener("keydown", onKeyDown);
      window.addEventListener("resize", close);
      return () => {
        document.removeEventListener("pointerdown", onPointerDown);
        document.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("resize", close);
      };
    }, [contextMenu]);

    const openContextMenu = (
      event: React.MouseEvent,
      target: ContextMenuState["target"],
    ) => {
      event.preventDefault();
      event.stopPropagation();
      const menuWidth = 208;
      const menuHeight =
        target.kind === "folder" ? 260 : target.kind === "file" ? 232 : 140;
      const x = Math.min(event.clientX, window.innerWidth - menuWidth - 8);
      const y = Math.min(event.clientY, window.innerHeight - menuHeight - 8);
      setContextMenu({ x: Math.max(8, x), y: Math.max(8, y), target });
    };

    const revealedAncestors = useMemo(() => {
      const pathsToReveal: string[] = [];
      if (activePath) pathsToReveal.push(parentDirectory(activePath));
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

    const toggleFolder = (path: string) => {
      setUserExpanded((prev) => {
        const next = new Map(prev);
        next.set(path, !isFolderOpen(path));
        return next;
      });
    };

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
        onCancelCreate();
        return;
      }
      onCommitCreate(inlineCreate.parentDir, inlineCreate.kind, trimmed);
    };

    const clearDragState = () => {
      draggingPathRef.current = null;
      setDragOverFolder(null);
    };

    const canAcceptInternalDrag = (
      event: React.DragEvent,
      targetFolder: string,
    ): boolean => {
      const dragged = draggingPathRef.current;
      if (!dragged) return false;
      if (!event.dataTransfer.types.includes("text/inkstone-path"))
        return false;
      if (dragged === targetFolder) return false;
      if (targetFolder && targetFolder.startsWith(`${dragged}/`)) return false;
      if (parentDirectory(dragged) === targetFolder) return false;
      return true;
    };

    const renderInlineCreateInput = (parentDir: string) => {
      if (!inlineCreate || inlineCreate.parentDir !== parentDir) return null;
      const isFolder = inlineCreate.kind === "folder";
      return (
        <div
          className={cn(
            "flex h-7 items-center gap-1.5 pr-1.5",
            isFolder ? "pl-1.5" : "pl-[26px]",
          )}
        >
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

    const renderNodes = (list: TreeNode[]) =>
      list.map((node) => {
        if (node.kind === "folder") {
          const isOpen = isFolderOpen(node.path);
          const isRenaming = renamingPath === node.path;
          const isDropTarget = dragOverFolder === node.path;

          return (
            <div key={node.path}>
              <div
                draggable={!isRenaming}
                onContextMenu={(event) =>
                  openContextMenu(event, {
                    kind: "folder",
                    path: node.path,
                    name: node.name,
                  })
                }
                onDragStart={(event) => {
                  draggingPathRef.current = node.path;
                  event.dataTransfer.setData("text/inkstone-path", node.path);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={clearDragState}
                onDragOver={(event) => {
                  if (canAcceptInternalDrag(event, node.path)) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (dragOverFolder !== node.path) {
                      setDragOverFolder(node.path);
                    }
                  }
                }}
                onDragLeave={(event) => {
                  if (
                    event.currentTarget.contains(
                      event.relatedTarget as Node | null,
                    )
                  ) {
                    return;
                  }
                  if (dragOverFolder === node.path) setDragOverFolder(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const dragged = draggingPathRef.current;
                  const payload =
                    event.dataTransfer.getData("text/inkstone-path");
                  clearDragState();
                  if (
                    dragged &&
                    payload === dragged &&
                    dragged !== node.path &&
                    !node.path.startsWith(`${dragged}/`) &&
                    parentDirectory(dragged) !== node.path
                  ) {
                    onMove(dragged, node.path);
                  }
                }}
                className={cn(
                  "flex h-7 items-center rounded-md px-1.5 text-sidebar-foreground transition-colors duration-100 hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground",
                  isDropTarget &&
                    "bg-sidebar-accent ring-1 ring-ring/70 ring-inset",
                )}
              >
                {isRenaming ? (
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <ChevronRight
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground/75 transition-transform duration-150",
                        isOpen && "rotate-90",
                      )}
                    />
                    <input
                      autoFocus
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
                    onClick={() => toggleFolder(node.path)}
                    className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left focus:outline-none"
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
                <div className="mt-0.5 ml-3 space-y-0.5 border-l border-sidebar-border/75 pl-1.5">
                  {renderInlineCreateInput(node.path)}
                  {renderNodes(node.children)}
                </div>
              )}
            </div>
          );
        }

        const isImage = isImagePath(node.path);
        const active = !isImage && node.path === activePath;
        const isRenaming = renamingPath === node.path;

        return (
          <div
            key={node.path}
            draggable={!isRenaming}
            onContextMenu={(event) =>
              openContextMenu(event, {
                kind: "file",
                path: node.path,
                displayName: node.displayName,
                name: baseName(node.path),
                isImage,
              })
            }
            onDragStart={(event) => {
              draggingPathRef.current = node.path;
              event.dataTransfer.setData("text/inkstone-path", node.path);
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={clearDragState}
            className={cn(
              "flex h-7 items-center rounded-md pr-2 transition-colors duration-100",
              isImage ? "pl-1.5" : "pl-[26px]",
              active
                ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                : "text-sidebar-foreground/85 hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground",
            )}
          >
            {isRenaming ? (
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {isImage && (
                  <ImageIcon className="size-3.5 shrink-0 text-muted-foreground/75" />
                )}
                <input
                  autoFocus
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
                onClick={(event) => {
                  if (isImage) {
                    onPreviewImage?.(node.path);
                    return;
                  }
                  onSelectFile(node.path, {
                    newTab: event.metaKey || event.ctrlKey,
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
                  "flex h-full min-w-0 flex-1 items-center text-left focus:outline-none",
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
      <div
        className={cn(
          "flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-2 py-1.5 [scrollbar-gutter:stable]",
          dragOverFolder === "" && "bg-sidebar-accent/30",
        )}
        onContextMenu={(event) => openContextMenu(event, { kind: "root" })}
        onDragOver={(event) => {
          if (canAcceptInternalDrag(event, "")) {
            event.preventDefault();
            if (dragOverFolder !== "") setDragOverFolder("");
          }
        }}
        onDragLeave={(event) => {
          if (
            event.currentTarget.contains(event.relatedTarget as Node | null)
          ) {
            return;
          }
          if (dragOverFolder === "") setDragOverFolder(null);
        }}
        onDrop={(event) => {
          event.preventDefault();
          const dragged = draggingPathRef.current;
          const payload = event.dataTransfer.getData("text/inkstone-path");
          clearDragState();
          if (
            dragged &&
            payload === dragged &&
            parentDirectory(dragged) !== ""
          ) {
            onMove(dragged, "");
          }
        }}
      >
        {renderInlineCreateInput("")}
        {nodes.length === 0 && !inlineCreate ? (
          <p className="px-2 py-8 text-center text-xs text-muted-foreground">
            {t("fileTree.empty")}
          </p>
        ) : (
          renderNodes(nodes)
        )}

        {contextMenu &&
          createPortal(
            <div
              ref={menuRef}
              role="menu"
              data-tauri-drag-region="false"
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              className="print-hide fixed z-[80] w-52 rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-xl select-none"
            >
              {(contextMenu.target.kind === "root" ||
                contextMenu.target.kind === "folder") && (
                <>
                  <ContextMenuItem
                    icon={FilePlus}
                    label={t("fileTree.newNote")}
                    onSelect={() => {
                      const dir =
                        contextMenu.target.kind === "folder"
                          ? contextMenu.target.path
                          : "";
                      setContextMenu(null);
                      setCreateValue("");
                      onStartCreateInFolder(dir, "file");
                    }}
                  />
                  <ContextMenuItem
                    icon={FolderPlus}
                    label={
                      contextMenu.target.kind === "folder"
                        ? t("fileTree.newSubfolder")
                        : t("fileTree.newFolder")
                    }
                    onSelect={() => {
                      const dir =
                        contextMenu.target.kind === "folder"
                          ? contextMenu.target.path
                          : "";
                      setContextMenu(null);
                      setCreateValue("");
                      onStartCreateInFolder(dir, "folder");
                    }}
                  />
                  <div className="my-1 h-px bg-border" />
                </>
              )}

              {contextMenu.target.kind === "file" && (
                <>
                  {contextMenu.target.isImage ? (
                    <ContextMenuItem
                      icon={Eye}
                      label={t("fileTree.previewImage")}
                      onSelect={() => {
                        const target = contextMenu.target;
                        setContextMenu(null);
                        if (target.kind === "file") {
                          onPreviewImage?.(target.path);
                        }
                      }}
                    />
                  ) : (
                    <ContextMenuItem
                      icon={Plus}
                      label={t("fileTree.openInNewTab")}
                      onSelect={() => {
                        const target = contextMenu.target;
                        setContextMenu(null);
                        if (target.kind === "file") {
                          onSelectFile(target.path, { newTab: true });
                        }
                      }}
                    />
                  )}
                  <div className="my-1 h-px bg-border" />
                </>
              )}

              {contextMenu.target.kind !== "root" && (
                <>
                  <ContextMenuItem
                    icon={Pencil}
                    label={t("common.rename")}
                    onSelect={() => {
                      const target = contextMenu.target;
                      setContextMenu(null);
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
                    }}
                  />
                  <ContextMenuItem
                    icon={Copy}
                    label={t("fileTree.copyRelativePath")}
                    onSelect={() => {
                      const target = contextMenu.target;
                      setContextMenu(null);
                      if (target.kind !== "root") {
                        void navigator.clipboard.writeText(target.path);
                      }
                    }}
                  />
                </>
              )}

              <ContextMenuItem
                icon={FolderSearch}
                label={t(revealLabelKey())}
                onSelect={() => {
                  const target = contextMenu.target;
                  setContextMenu(null);
                  onReveal(target.kind === "root" ? undefined : target.path);
                }}
              />

              {contextMenu.target.kind !== "root" && (
                <>
                  <div className="my-1 h-px bg-border" />
                  <ContextMenuItem
                    icon={Trash2}
                    label={t("common.moveToTrash")}
                    destructive
                    onSelect={() => {
                      const target = contextMenu.target;
                      setContextMenu(null);
                      if (target.kind === "folder") {
                        onDelete(target.path, target.name, true);
                      } else if (target.kind === "file") {
                        onDelete(target.path, target.name, false);
                      }
                    }}
                  />
                </>
              )}
            </div>,
            document.body,
          )}
      </div>
    );
  },
);
