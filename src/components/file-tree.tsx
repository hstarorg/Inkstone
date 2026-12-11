import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Pencil,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { TreeNode } from "@/lib/vault";

export interface InlineCreateState {
  parentDir: string;
  kind: "file" | "folder";
}

interface ContextMenuState {
  x: number;
  y: number;
  target:
    | { kind: "root" }
    | { kind: "folder"; path: string; name: string }
    | { kind: "file"; path: string; displayName: string; name: string };
}

function parentDirectory(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

function revealLabel(): string {
  const platform = navigator.platform || "";
  if (/Mac/i.test(platform)) return "Reveal in Finder";
  if (/Win/i.test(platform)) return "Show in Explorer";
  return "Show in file manager";
}

export function FileTree({
  nodes,
  activePath,
  inlineCreate,
  onCancelCreate,
  onCommitCreate,
  onSelectFile,
  onStartCreateInFolder,
  onRename,
  onMove,
  onDelete,
  onReveal,
}: {
  nodes: TreeNode[];
  activePath: string | null;
  inlineCreate: InlineCreateState | null;
  onCancelCreate: () => void;
  onCommitCreate: (
    parentDir: string,
    kind: "file" | "folder",
    name: string,
  ) => void;
  onSelectFile: (path: string) => void;
  onStartCreateInFolder: (parentDir: string, kind: "file" | "folder") => void;
  onRename: (oldPath: string, newName: string, isFolder: boolean) => void;
  onMove: (oldPath: string, targetFolder: string) => void;
  onDelete: (path: string, displayName: string, isFolder: boolean) => void;
  onReveal: (path?: string) => void;
}) {
  const [userExpanded, setUserExpanded] = useState<Map<string, boolean>>(
    () => new Map(),
  );
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [createValue, setCreateValue] = useState("");
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onPointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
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
      target.kind === "folder" ? 260 : target.kind === "file" ? 196 : 140;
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

  const isFolderOpen = (path: string) => {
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
  };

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

  const renderInlineCreateInput = (parentDir: string, depth: number) => {
    if (!inlineCreate || inlineCreate.parentDir !== parentDir) return null;
    return (
      <div
        style={{ paddingLeft: `${0.5 + depth * 0.85}rem` }}
        className="flex items-center gap-1.5 py-1 pr-2"
      >
        {inlineCreate.kind === "folder" ? (
          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <FileText className="size-3.5 shrink-0 text-muted-foreground" />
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
            inlineCreate.kind === "folder" ? "Folder name…" : "Note name…"
          }
          className="h-6 min-w-0 flex-1 rounded border bg-background px-1.5 text-xs focus:outline-none"
        />
      </div>
    );
  };

  const renderNodes = (list: TreeNode[], depth: number) =>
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
                event.dataTransfer.setData("text/inkstone-path", node.path);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes("text/inkstone-path")) {
                  event.preventDefault();
                  event.stopPropagation();
                  setDragOverFolder(node.path);
                }
              }}
              onDragLeave={() => {
                if (dragOverFolder === node.path) setDragOverFolder(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setDragOverFolder(null);
                const dragged =
                  event.dataTransfer.getData("text/inkstone-path");
                if (
                  dragged &&
                  dragged !== node.path &&
                  !node.path.startsWith(`${dragged}/`) &&
                  parentDirectory(dragged) !== node.path
                ) {
                  onMove(dragged, node.path);
                }
              }}
              style={{ paddingLeft: `${0.35 + depth * 0.85}rem` }}
              className={cn(
                "group flex items-center gap-1 rounded-md py-1 pr-1 text-sm text-sidebar-foreground hover:bg-sidebar-accent/60",
                isDropTarget && "bg-sidebar-accent ring-1 ring-ring",
              )}
            >
              {isRenaming ? (
                <div className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                  {isOpen ? (
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  {isOpen ? (
                    <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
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
                    className="h-5 min-w-0 flex-1 rounded border bg-background px-1 text-xs focus:outline-none"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => toggleFolder(node.path)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  {isOpen ? (
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  {isOpen ? (
                    <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate text-[13px] font-medium">
                    {node.name}
                  </span>
                </button>
              )}
              {!isRenaming && (
                <div className="hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
                  <button
                    type="button"
                    aria-label="New note in folder"
                    title="New note in folder"
                    onClick={(event) => {
                      event.stopPropagation();
                      setCreateValue("");
                      onStartCreateInFolder(node.path, "file");
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                  >
                    <FilePlus className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="New subfolder"
                    title="New subfolder"
                    onClick={(event) => {
                      event.stopPropagation();
                      setCreateValue("");
                      onStartCreateInFolder(node.path, "folder");
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                  >
                    <FolderPlus className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="Rename folder"
                    title="Rename"
                    onClick={(event) => {
                      event.stopPropagation();
                      startRename(node.path, node.name);
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                  >
                    <Pencil className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="Move folder to Trash"
                    title="Move to Trash"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(node.path, node.name, true);
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-destructive"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              )}
            </div>
            {isOpen && (
              <div>
                {renderInlineCreateInput(node.path, depth + 1)}
                {renderNodes(node.children, depth + 1)}
              </div>
            )}
          </div>
        );
      }

      const active = node.path === activePath;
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
            })
          }
          onDragStart={(event) => {
            event.dataTransfer.setData("text/inkstone-path", node.path);
            event.dataTransfer.effectAllowed = "move";
          }}
          style={{ paddingLeft: `${1.35 + depth * 0.85}rem` }}
          className={cn(
            "group flex items-center gap-1 rounded-md py-1 pr-1 text-sm",
            active
              ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
              : "text-sidebar-foreground/90 hover:bg-sidebar-accent/50",
          )}
        >
          {isRenaming ? (
            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
              <FileText className="size-3.5 shrink-0 text-muted-foreground/80" />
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
                className="h-5 min-w-0 flex-1 rounded border bg-background px-1 text-xs font-normal focus:outline-none"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onSelectFile(node.path)}
              onDoubleClick={() => startRename(node.path, node.displayName)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <FileText className="size-3.5 shrink-0 text-muted-foreground/80" />
              <span className="truncate text-[13px]">{node.displayName}</span>
            </button>
          )}
          {!isRenaming && (
            <div className="hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
              <button
                type="button"
                aria-label="Rename note"
                title="Rename"
                onClick={(event) => {
                  event.stopPropagation();
                  startRename(node.path, node.displayName);
                }}
                className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <Pencil className="size-3" />
              </button>
              <button
                type="button"
                aria-label="Move note to Trash"
                title="Move to Trash"
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(node.path, baseName(node.path), false);
                }}
                className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-destructive"
              >
                <Trash2 className="size-3" />
              </button>
            </div>
          )}
        </div>
      );
    });

  return (
    <div
      className={cn(
        "flex-1 overflow-y-auto px-2 py-1.5",
        dragOverFolder === "" && "bg-sidebar-accent/30",
      )}
      onContextMenu={(event) => openContextMenu(event, { kind: "root" })}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("text/inkstone-path")) {
          event.preventDefault();
          setDragOverFolder("");
        }
      }}
      onDragLeave={() => {
        if (dragOverFolder === "") setDragOverFolder(null);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragOverFolder(null);
        const dragged = event.dataTransfer.getData("text/inkstone-path");
        if (dragged && parentDirectory(dragged) !== "") {
          onMove(dragged, "");
        }
      }}
    >
      {renderInlineCreateInput("", 0)}
      {nodes.length === 0 && !inlineCreate ? (
        <p className="px-2 py-8 text-center text-xs text-muted-foreground">
          No Markdown notes yet
        </p>
      ) : (
        renderNodes(nodes, 0)
      )}

      {contextMenu && (
        <div
          ref={menuRef}
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-[60] w-52 rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-xl"
        >
          {(contextMenu.target.kind === "root" ||
            contextMenu.target.kind === "folder") && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const dir =
                    contextMenu.target.kind === "folder"
                      ? contextMenu.target.path
                      : "";
                  setContextMenu(null);
                  setCreateValue("");
                  onStartCreateInFolder(dir, "file");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-accent"
              >
                <FilePlus className="size-3.5 text-muted-foreground" />
                <span>New note</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const dir =
                    contextMenu.target.kind === "folder"
                      ? contextMenu.target.path
                      : "";
                  setContextMenu(null);
                  setCreateValue("");
                  onStartCreateInFolder(dir, "folder");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-accent"
              >
                <FolderPlus className="size-3.5 text-muted-foreground" />
                <span>
                  {contextMenu.target.kind === "folder"
                    ? "New subfolder"
                    : "New folder"}
                </span>
              </button>
              <div className="my-1 h-px bg-border" />
            </>
          )}

          {contextMenu.target.kind !== "root" && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.target;
                  setContextMenu(null);
                  if (target.kind === "folder") {
                    startRename(target.path, target.name);
                  } else if (target.kind === "file") {
                    startRename(target.path, target.displayName);
                  }
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-accent"
              >
                <Pencil className="size-3.5 text-muted-foreground" />
                <span>Rename</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.target;
                  setContextMenu(null);
                  if (target.kind !== "root") {
                    void navigator.clipboard.writeText(target.path);
                  }
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-accent"
              >
                <Copy className="size-3.5 text-muted-foreground" />
                <span>Copy relative path</span>
              </button>
            </>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = contextMenu.target;
              setContextMenu(null);
              onReveal(target.kind === "root" ? undefined : target.path);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-accent"
          >
            <FolderSearch className="size-3.5 text-muted-foreground" />
            <span>{revealLabel()}</span>
          </button>

          {contextMenu.target.kind !== "root" && (
            <>
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.target;
                  setContextMenu(null);
                  if (target.kind === "folder") {
                    onDelete(target.path, target.name, true);
                  } else if (target.kind === "file") {
                    onDelete(target.path, target.name, false);
                  }
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="size-3.5" />
                <span>Move to Trash</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
