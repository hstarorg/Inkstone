import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  BookOpen,
  Code2,
  FilePlus,
  FolderOpen,
  FolderPlus,
  ListTree,
  Moon,
  PanelLeft,
  Pencil,
  Search,
  Sun,
} from "lucide-react";
import { FileTree, type InlineCreateState } from "@/components/file-tree";
import { FrontmatterBar } from "@/components/frontmatter-bar";
import { OutlinePanel } from "@/components/outline-panel";
import {
  RicherEditor,
  type JSONContent,
  type RicherEditorHandle,
} from "@/components/richer-editor";
import { SearchPalette } from "@/components/search-palette";
import { SourceEditor } from "@/components/source-editor";
import { Button } from "@/components/ui/button";
import {
  computeReadingStats,
  extractOutline,
  parseMarkdownDocument,
  resolveVaultImagePath,
  serializeMarkdownDocument,
  type LineEnding,
} from "@/lib/markdown";
import { cn } from "@/lib/utils";
import { vaultApi, type TreeNode, type VaultInfo } from "@/lib/vault";

type ViewMode = "edit" | "read" | "source";

interface ActiveDocState {
  path: string;
  contentHash: string;
  rawMarkdown: string;
  rawFrontmatter: string | null;
  frontmatterData: Record<string, unknown>;
  frontmatterError: string | null;
  frontmatterDirty: boolean;
  lineEnding: LineEnding;
  doc: JSONContent;
  dirty: boolean;
  externalRevision: number;
  conflict: boolean;
}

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

function folderDisplayName(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path;
}

function findFirstFile(nodes: TreeNode[]): string | null {
  for (const node of nodes) {
    if (node.kind === "file") return node.path;
    const nested = findFirstFile(node.children);
    if (nested) return nested;
  }
  return null;
}

function treeContainsFile(nodes: TreeNode[], target: string): boolean {
  for (const node of nodes) {
    if (node.kind === "file" && node.path === target) return true;
    if (node.kind === "folder" && treeContainsFile(node.children, target)) {
      return true;
    }
  }
  return false;
}

function getInitialDarkTheme(): boolean {
  const stored = localStorage.getItem("inkstone:theme");
  if (stored === "dark") return true;
  if (stored === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function App() {
  const [vaultInfo, setVaultInfo] = useState<VaultInfo | null>(null);
  const [recentVaults, setRecentVaults] = useState<string[]>([]);
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [activeDoc, setActiveDoc] = useState<ActiveDocState | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("edit");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [activeHeadingIdx, setActiveHeadingIdx] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [inlineCreate, setInlineCreate] = useState<InlineCreateState | null>(
    null,
  );
  const [darkMode, setDarkMode] = useState(getInitialDarkTheme);
  const [error, setError] = useState<string | null>(null);

  const editorRef = useRef<RicherEditorHandle>(null);
  const activeDocRef = useRef<ActiveDocState | null>(activeDoc);
  const vaultRef = useRef<string | null>(vaultInfo?.path ?? null);

  useEffect(() => {
    activeDocRef.current = activeDoc;
  }, [activeDoc]);

  useEffect(() => {
    vaultRef.current = vaultInfo?.path ?? null;
  }, [vaultInfo]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem("inkstone:theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  const pendingSaveRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    path: string;
    markdown: string;
    expectedHash: string;
  } | null>(null);

  const cancelPendingSave = useCallback(() => {
    if (pendingSaveRef.current) {
      clearTimeout(pendingSaveRef.current.timer);
      pendingSaveRef.current = null;
    }
  }, []);

  const flushPendingSave = useCallback(async (forceOverwrite = false) => {
    const pending = pendingSaveRef.current;
    const vault = vaultRef.current;
    if (!pending || !vault) return;

    clearTimeout(pending.timer);
    pendingSaveRef.current = null;

    try {
      const result = await vaultApi.writeDoc(
        vault,
        pending.path,
        pending.markdown,
        forceOverwrite ? null : pending.expectedHash,
      );
      setActiveDoc((current) =>
        current && current.path === result.path
          ? {
              ...current,
              contentHash: result.contentHash,
              rawMarkdown: pending.markdown,
              dirty: false,
              conflict: false,
            }
          : current,
      );
    } catch (writeError) {
      const message = String(writeError);
      if (message.includes("CONFLICT:")) {
        setActiveDoc((current) =>
          current && current.path === pending.path
            ? { ...current, conflict: true, dirty: true }
            : current,
        );
      } else {
        setError(message);
      }
    }
  }, []);

  const scheduleSave = useCallback(
    (path: string, markdown: string, expectedHash: string) => {
      cancelPendingSave();
      pendingSaveRef.current = {
        path,
        markdown,
        expectedHash,
        timer: setTimeout(() => {
          void flushPendingSave();
        }, 500),
      };
    },
    [cancelPendingSave, flushPendingSave],
  );

  // Flush any dirty edit before allowing the desktop window to close.
  const flushRef = useRef(flushPendingSave);
  useEffect(() => {
    flushRef.current = flushPendingSave;
  }, [flushPendingSave]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault();
        await flushRef.current();
        await getCurrentWindow().destroy();
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => unlisten?.();
  }, []);

  const refreshTree = useCallback(async (vaultPath: string) => {
    try {
      const nextTree = await vaultApi.listTree(vaultPath);
      setTree(nextTree);
      return nextTree;
    } catch (listError) {
      setError(String(listError));
      return [];
    }
  }, []);

  const openDocument = useCallback(
    async (vaultPath: string, relPath: string) => {
      if (
        activeDocRef.current?.path === relPath &&
        !activeDocRef.current.conflict
      ) {
        return;
      }
      await flushPendingSave();
      setError(null);
      try {
        const payload = await vaultApi.readDoc(vaultPath, relPath);
        const parsed = parseMarkdownDocument(payload.content);
        setActiveDoc({
          path: payload.path,
          contentHash: payload.contentHash,
          rawMarkdown: payload.content,
          rawFrontmatter: parsed.rawFrontmatter,
          frontmatterData: parsed.frontmatterData,
          frontmatterError: parsed.frontmatterError,
          frontmatterDirty: false,
          lineEnding: parsed.lineEnding,
          doc: parsed.doc,
          dirty: false,
          externalRevision: 0,
          conflict: false,
        });
        setActiveHeadingIdx(0);
        void vaultApi.setLastDoc(vaultPath, payload.path);
      } catch (readError) {
        setError(String(readError));
      }
    },
    [flushPendingSave],
  );

  const openVault = useCallback(
    async (path: string) => {
      await flushPendingSave();
      setError(null);
      try {
        const info = await vaultApi.open(path);
        const nextTree = await vaultApi.listTree(info.path);
        const recent = await vaultApi.recent();
        setVaultInfo(info);
        setTree(nextTree);
        setRecentVaults(recent);
        setActiveDoc(null);

        const lastDoc = await vaultApi.getLastDoc(info.path);
        const initialDoc =
          lastDoc && treeContainsFile(nextTree, lastDoc)
            ? lastDoc
            : findFirstFile(nextTree);
        if (initialDoc) {
          await openDocument(info.path, initialDoc);
        }
      } catch (openError) {
        setError(`Could not open folder: ${String(openError)}`);
      }
    },
    [flushPendingSave, openDocument],
  );

  // Restore last opened vault on startup.
  useEffect(() => {
    vaultApi
      .recent()
      .then((recent) => {
        setRecentVaults(recent);
        if (recent[0]) {
          return openVault(recent[0]);
        }
        return undefined;
      })
      .catch((recentError) => {
        setError(String(recentError));
      });
  }, [openVault]);

  // Listen for external filesystem changes (AI agents, external editors, git).
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void vaultApi
      .onFsChanged((event) => {
        const vaultPath = vaultRef.current;
        if (!vaultPath) return;

        if (event.structural) {
          void refreshTree(vaultPath);
        }

        const current = activeDocRef.current;
        if (!current) return;
        if (!event.changedPaths.includes(current.path)) return;

        void vaultApi
          .readDoc(vaultPath, current.path)
          .then((diskDoc) => {
            if (diskDoc.contentHash === current.contentHash) return;

            if (!current.dirty) {
              const parsed = parseMarkdownDocument(diskDoc.content);
              setActiveDoc((prev) =>
                prev && prev.path === diskDoc.path
                  ? {
                      ...prev,
                      contentHash: diskDoc.contentHash,
                      rawMarkdown: diskDoc.content,
                      rawFrontmatter: parsed.rawFrontmatter,
                      frontmatterData: parsed.frontmatterData,
                      frontmatterError: parsed.frontmatterError,
                      frontmatterDirty: false,
                      lineEnding: parsed.lineEnding,
                      doc: parsed.doc,
                      dirty: false,
                      conflict: false,
                      externalRevision: prev.externalRevision + 1,
                    }
                  : prev,
              );
            } else {
              setActiveDoc((prev) =>
                prev && prev.path === diskDoc.path
                  ? { ...prev, conflict: true }
                  : prev,
              );
            }
          })
          .catch(() => {
            // File was likely deleted externally.
            if (!current.dirty) {
              setActiveDoc(null);
            } else {
              setActiveDoc((prev) =>
                prev && prev.path === current.path
                  ? { ...prev, conflict: true }
                  : prev,
              );
            }
          });
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => unlisten?.();
  }, [refreshTree]);

  // Global cross-platform keyboard shortcuts (Cmd on macOS, Ctrl on Windows/Linux).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();

      if (key === "k" && vaultRef.current) {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (key === "e" && activeDocRef.current) {
        event.preventDefault();
        setViewMode((prev) => (prev === "read" ? "edit" : "read"));
      } else if (key === "\\" && vaultRef.current) {
        event.preventDefault();
        setSidebarOpen((open) => !open);
      } else if (key === "o" && event.shiftKey && activeDocRef.current) {
        event.preventDefault();
        setOutlineOpen((open) => !open);
      } else if (key === "n" && vaultRef.current) {
        event.preventDefault();
        setSidebarOpen(true);
        setInlineCreate({ parentDir: "", kind: "file" });
      } else if (key === "s" && activeDocRef.current) {
        event.preventDefault();
        void flushPendingSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flushPendingSave]);

  const pickFolder = async () => {
    setError(null);
    try {
      const selected = await openDialog({ directory: true });
      if (typeof selected === "string") {
        await openVault(selected);
      }
    } catch (pickError) {
      setError(String(pickError));
    }
  };

  const switchMode = (nextMode: ViewMode) => {
    if (nextMode === viewMode) return;
    const current = activeDocRef.current;

    if (current && viewMode === "source" && nextMode !== "source") {
      // Sync edits made in raw Source mode back into ProseMirror doc without losing dirty state.
      const parsed = parseMarkdownDocument(current.rawMarkdown);
      setActiveDoc((prev) =>
        prev
          ? {
              ...prev,
              rawFrontmatter: parsed.rawFrontmatter,
              frontmatterData: parsed.frontmatterData,
              frontmatterError: parsed.frontmatterError,
              frontmatterDirty: false,
              lineEnding: parsed.lineEnding,
              doc: parsed.doc,
              externalRevision: prev.externalRevision + 1,
            }
          : prev,
      );
    } else if (current && viewMode !== "source" && nextMode === "source") {
      // Refresh rawMarkdown only if document is dirty; clean files show exact disk bytes.
      if (current.dirty) {
        const serialized = serializeMarkdownDocument({
          doc: current.doc,
          rawFrontmatter: current.rawFrontmatter,
          frontmatterData: current.frontmatterData,
          frontmatterDirty: current.frontmatterDirty,
          lineEnding: current.lineEnding,
        });
        setActiveDoc((prev) =>
          prev ? { ...prev, rawMarkdown: serialized } : prev,
        );
      }
    }

    setViewMode(nextMode);
  };

  const handleEditorChange = useCallback(
    (nextDoc: JSONContent) => {
      const current = activeDocRef.current;
      if (!current) return;

      const serialized = serializeMarkdownDocument({
        doc: nextDoc,
        rawFrontmatter: current.rawFrontmatter,
        frontmatterData: current.frontmatterData,
        frontmatterDirty: current.frontmatterDirty,
        lineEnding: current.lineEnding,
      });

      setActiveDoc((prev) =>
        prev && prev.path === current.path
          ? {
              ...prev,
              doc: nextDoc,
              rawMarkdown: serialized,
              dirty: true,
            }
          : prev,
      );

      scheduleSave(current.path, serialized, current.contentHash);
    },
    [scheduleSave],
  );

  const handleFrontmatterChange = useCallback(
    (nextData: Record<string, unknown>) => {
      const current = activeDocRef.current;
      if (!current) return;

      const serialized = serializeMarkdownDocument({
        doc: current.doc,
        rawFrontmatter: current.rawFrontmatter,
        frontmatterData: nextData,
        frontmatterDirty: true,
        lineEnding: current.lineEnding,
      });

      setActiveDoc((prev) =>
        prev && prev.path === current.path
          ? {
              ...prev,
              frontmatterData: nextData,
              frontmatterDirty: true,
              rawMarkdown: serialized,
              dirty: true,
            }
          : prev,
      );

      scheduleSave(current.path, serialized, current.contentHash);
    },
    [scheduleSave],
  );

  const handleSourceChange = useCallback(
    (nextRaw: string) => {
      const current = activeDocRef.current;
      if (!current) return;

      setActiveDoc((prev) =>
        prev && prev.path === current.path
          ? {
              ...prev,
              rawMarkdown: nextRaw,
              dirty: true,
            }
          : prev,
      );

      scheduleSave(current.path, nextRaw, current.contentHash);
    },
    [scheduleSave],
  );

  const reloadActiveFromDisk = async () => {
    const vault = vaultRef.current;
    const current = activeDocRef.current;
    if (!vault || !current) return;

    cancelPendingSave();
    try {
      const diskDoc = await vaultApi.readDoc(vault, current.path);
      const parsed = parseMarkdownDocument(diskDoc.content);
      setActiveDoc({
        path: diskDoc.path,
        contentHash: diskDoc.contentHash,
        rawMarkdown: diskDoc.content,
        rawFrontmatter: parsed.rawFrontmatter,
        frontmatterData: parsed.frontmatterData,
        frontmatterError: parsed.frontmatterError,
        frontmatterDirty: false,
        lineEnding: parsed.lineEnding,
        doc: parsed.doc,
        dirty: false,
        conflict: false,
        externalRevision: current.externalRevision + 1,
      });
    } catch (readError) {
      setError(String(readError));
    }
  };

  const overwriteDiskWithLocal = async () => {
    const current = activeDocRef.current;
    if (!current) return;

    pendingSaveRef.current = {
      path: current.path,
      markdown: current.rawMarkdown,
      expectedHash: current.contentHash,
      timer: setTimeout(() => {}, 0),
    };
    await flushPendingSave(true);
  };

  const handleCommitCreate = async (
    parentDir: string,
    kind: "file" | "folder",
    name: string,
  ) => {
    setInlineCreate(null);
    const vault = vaultRef.current;
    if (!vault) return;
    setError(null);

    const rel = parentDir ? `${parentDir}/${name}` : name;
    try {
      if (kind === "folder") {
        await vaultApi.createFolder(vault, rel);
        await refreshTree(vault);
      } else {
        const stem = name.replace(/\.(md|markdown)$/i, "");
        const created = await vaultApi.createDoc(vault, rel, `# ${stem}\n\n`);
        await refreshTree(vault);
        await openDocument(vault, created.path);
        setViewMode("edit");
      }
    } catch (createError) {
      setError(String(createError));
    }
  };

  const handleRenameEntry = async (
    oldPath: string,
    newName: string,
    isFolder: boolean,
  ) => {
    const vault = vaultRef.current;
    if (!vault) return;
    setError(null);

    const slash = oldPath.lastIndexOf("/");
    const parent = slash === -1 ? "" : oldPath.slice(0, slash);
    const finalName =
      isFolder || /\.(md|markdown)$/i.test(newName) ? newName : `${newName}.md`;
    const newPath = parent ? `${parent}/${finalName}` : finalName;
    if (newPath === oldPath) return;

    await flushPendingSave();
    try {
      const renamed = await vaultApi.renameEntry(vault, oldPath, newPath);
      await refreshTree(vault);

      const current = activeDocRef.current;
      if (current) {
        if (current.path === oldPath) {
          setActiveDoc((prev) => (prev ? { ...prev, path: renamed } : prev));
          void vaultApi.setLastDoc(vault, renamed);
        } else if (isFolder && current.path.startsWith(`${oldPath}/`)) {
          const updatedPath = `${renamed}${current.path.slice(oldPath.length)}`;
          setActiveDoc((prev) =>
            prev ? { ...prev, path: updatedPath } : prev,
          );
          void vaultApi.setLastDoc(vault, updatedPath);
        }
      }
    } catch (renameError) {
      setError(String(renameError));
    }
  };

  const handleMoveEntry = async (oldPath: string, targetFolder: string) => {
    const vault = vaultRef.current;
    if (!vault) return;
    setError(null);

    const name = oldPath.split("/").pop() ?? oldPath;
    const newPath = targetFolder ? `${targetFolder}/${name}` : name;
    if (newPath === oldPath) return;

    await flushPendingSave();
    try {
      const moved = await vaultApi.renameEntry(vault, oldPath, newPath);
      await refreshTree(vault);
      const current = activeDocRef.current;
      if (current) {
        if (current.path === oldPath) {
          setActiveDoc((prev) => (prev ? { ...prev, path: moved } : prev));
          void vaultApi.setLastDoc(vault, moved);
        } else if (current.path.startsWith(`${oldPath}/`)) {
          const updatedPath = `${moved}${current.path.slice(oldPath.length)}`;
          setActiveDoc((prev) =>
            prev ? { ...prev, path: updatedPath } : prev,
          );
          void vaultApi.setLastDoc(vault, updatedPath);
        }
      }
    } catch (moveError) {
      setError(String(moveError));
    }
  };

  const handleDeleteEntry = async (
    path: string,
    displayName: string,
    isFolder: boolean,
  ) => {
    const vault = vaultRef.current;
    if (!vault) return;
    const confirmed = window.confirm(
      `Move ${isFolder ? "folder" : "note"} "${displayName}" to Trash?`,
    );
    if (!confirmed) return;

    const current = activeDocRef.current;
    if (
      current &&
      (current.path === path ||
        (isFolder && current.path.startsWith(`${path}/`)))
    ) {
      cancelPendingSave();
    }

    setError(null);
    try {
      await vaultApi.deleteEntry(vault, path);
      await refreshTree(vault);
      if (
        current &&
        (current.path === path ||
          (isFolder && current.path.startsWith(`${path}/`)))
      ) {
        setActiveDoc(null);
        void vaultApi.setLastDoc(vault, null);
      }
    } catch (deleteError) {
      setError(String(deleteError));
    }
  };

  const uploadImage = useCallback(async (file: File) => {
    const vault = vaultRef.current;
    const current = activeDocRef.current;
    if (!vault || !current) throw new Error("No active document");
    const ext = EXT_BY_MIME[file.type] ?? file.name.split(".").pop() ?? "png";
    return vaultApi.saveAsset(
      vault,
      current.path,
      toBase64(await file.arrayBuffer()),
      ext,
    );
  }, []);

  const resolveAssetSrc = useCallback(
    (src: string) => {
      const vault = vaultInfo?.path;
      const docPath = activeDoc?.path;
      if (!vault || !docPath) return src;
      const absPath = resolveVaultImagePath(vault, docPath, src);
      return absPath ? convertFileSrc(absPath) : src;
    },
    [vaultInfo?.path, activeDoc?.path],
  );

  const headings = useMemo(() => {
    if (!activeDoc) return [];
    if (viewMode === "source") {
      return extractOutline(parseMarkdownDocument(activeDoc.rawMarkdown).doc);
    }
    return extractOutline(activeDoc.doc);
  }, [activeDoc, viewMode]);

  const readingStats = useMemo(
    () => (activeDoc ? computeReadingStats(activeDoc.rawMarkdown) : undefined),
    [activeDoc],
  );

  // Welcome screen when no folder is open.
  if (!vaultInfo) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-6 bg-background px-6 text-foreground">
        <div className="flex flex-col items-center gap-3 text-center">
          <img
            src="/logo.svg"
            alt="Inkstone"
            className="size-16 rounded-2xl shadow-sm"
          />
          <h1 className="text-xl font-semibold tracking-tight">Inkstone</h1>
          <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
            Open any folder of Markdown files. Zero hidden metadata, clean
            reading &amp; writing, ready for Git and AI tools.
          </p>
        </div>

        <Button onClick={() => void pickFolder()} className="gap-2">
          <FolderOpen className="size-4" />
          Open folder
        </Button>

        {recentVaults.length > 0 && (
          <div className="w-full max-w-sm space-y-1.5">
            <p className="px-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              Recent folders
            </p>
            <div className="rounded-lg border bg-card/50 p-1">
              {recentVaults.map((path) => (
                <button
                  key={path}
                  type="button"
                  onClick={() => void openVault(path)}
                  className="flex w-full flex-col rounded-md px-2.5 py-2 text-left hover:bg-accent"
                >
                  <span className="truncate text-sm font-medium">
                    {folderDisplayName(path)}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {path}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p className="max-w-md text-center text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    );
  }

  const breadcrumbs = activeDoc ? activeDoc.path.split("/") : [];

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      {searchOpen && (
        <SearchPalette
          onOpen={(path) => void openDocument(vaultInfo.path, path)}
          onClose={() => setSearchOpen(false)}
        />
      )}

      {sidebarOpen && (
        <aside className="flex w-64 shrink-0 flex-col border-r bg-sidebar select-none">
          <div className="flex h-11 items-center gap-1.5 border-b px-3">
            <img src="/logo.svg" alt="" className="size-5 shrink-0 rounded" />
            <span
              className="min-w-0 flex-1 truncate text-sm font-semibold"
              title={vaultInfo.path}
            >
              {vaultInfo.name}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="New note"
              title="New note (Cmd/Ctrl+N)"
              onClick={() => setInlineCreate({ parentDir: "", kind: "file" })}
            >
              <FilePlus className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="New folder"
              title="New folder"
              onClick={() => setInlineCreate({ parentDir: "", kind: "folder" })}
            >
              <FolderPlus className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Open another folder"
              title="Open another folder"
              onClick={() => void pickFolder()}
            >
              <FolderOpen className="size-3.5" />
            </Button>
          </div>

          <div className="px-2 pt-2 pb-1">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex w-full items-center gap-2 rounded-md border bg-background/70 px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground"
            >
              <Search className="size-3.5" />
              <span className="flex-1 text-left">Search notes…</span>
              <kbd className="rounded bg-muted px-1 py-0.5 text-[10px]">⌘K</kbd>
            </button>
          </div>

          <FileTree
            nodes={tree}
            activePath={activeDoc?.path ?? null}
            inlineCreate={inlineCreate}
            onCancelCreate={() => setInlineCreate(null)}
            onCommitCreate={(parentDir, kind, name) =>
              void handleCommitCreate(parentDir, kind, name)
            }
            onSelectFile={(path) => void openDocument(vaultInfo.path, path)}
            onStartCreateInFolder={(parentDir, kind) =>
              setInlineCreate({ parentDir, kind })
            }
            onRename={(oldPath, newName, isFolder) =>
              void handleRenameEntry(oldPath, newName, isFolder)
            }
            onMove={(oldPath, targetFolder) =>
              void handleMoveEntry(oldPath, targetFolder)
            }
            onDelete={(path, name, isFolder) =>
              void handleDeleteEntry(path, name, isFolder)
            }
          />

          {error && (
            <div className="flex items-start justify-between gap-2 border-t bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="shrink-0 underline"
              >
                Dismiss
              </button>
            </div>
          )}
        </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b bg-background/80 px-3 backdrop-blur-xs">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="size-7 shrink-0"
              aria-label="Toggle sidebar"
              title="Toggle sidebar (Cmd/Ctrl+\)"
              onClick={() => setSidebarOpen((open) => !open)}
            >
              <PanelLeft className="size-4" />
            </Button>
            {activeDoc ? (
              <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                {breadcrumbs.map((segment, index) => (
                  <span
                    key={`${segment}-${index}`}
                    className="flex min-w-0 items-center gap-1.5"
                  >
                    {index > 0 && <span className="opacity-40">/</span>}
                    <span
                      className={cn(
                        "truncate",
                        index === breadcrumbs.length - 1 &&
                          "font-medium text-foreground",
                      )}
                    >
                      {segment}
                    </span>
                  </span>
                ))}
                {activeDoc.dirty && (
                  <span
                    className="ml-1 size-1.5 shrink-0 rounded-full bg-amber-500"
                    title="Unsaved changes"
                  />
                )}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">
                {vaultInfo.name}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {activeDoc && (
              <div
                role="tablist"
                aria-label="View mode"
                className="flex items-center rounded-lg border bg-muted/50 p-0.5 text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "read"}
                  onClick={() => switchMode("read")}
                  title="Reading view (Cmd/Ctrl+E)"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                    viewMode === "read"
                      ? "bg-background font-medium text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <BookOpen className="size-3.5" />
                  <span>Read</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "edit"}
                  onClick={() => switchMode("edit")}
                  title="Edit view (Cmd/Ctrl+E)"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                    viewMode === "edit"
                      ? "bg-background font-medium text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Pencil className="size-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "source"}
                  onClick={() => switchMode("source")}
                  title="Raw Markdown source"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                    viewMode === "source"
                      ? "bg-background font-medium text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Code2 className="size-3.5" />
                  <span>Source</span>
                </button>
              </div>
            )}

            {activeDoc && (
              <Button
                variant={outlineOpen ? "secondary" : "ghost"}
                size="icon"
                className="size-7"
                aria-label="Toggle outline"
                title="Toggle outline (Cmd/Ctrl+Shift+O)"
                onClick={() => setOutlineOpen((open) => !open)}
              >
                <ListTree className="size-4" />
              </Button>
            )}

            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Toggle color theme"
              title={
                darkMode ? "Switch to light theme" : "Switch to dark theme"
              }
              onClick={() => setDarkMode((d) => !d)}
            >
              {darkMode ? (
                <Sun className="size-4" />
              ) : (
                <Moon className="size-4" />
              )}
            </Button>
          </div>
        </header>

        {activeDoc?.conflict && (
          <div className="flex items-center justify-between gap-3 border-b bg-amber-500/15 px-4 py-2 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" />
              <span>
                This file changed on disk outside Inkstone while you had unsaved
                edits.
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => void reloadActiveFromDisk()}
              >
                Reload from disk
              </Button>
              <Button
                variant="destructive"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => void overwriteDiskWithLocal()}
              >
                Keep my edits
              </Button>
            </div>
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <main className="min-w-0 flex-1">
            {activeDoc ? (
              viewMode === "source" ? (
                <SourceEditor
                  value={activeDoc.rawMarkdown}
                  onChange={handleSourceChange}
                />
              ) : (
                <RicherEditor
                  key={activeDoc.path}
                  ref={editorRef}
                  defaultValue={activeDoc.doc}
                  externalRevision={activeDoc.externalRevision}
                  externalValue={activeDoc.doc}
                  editable={viewMode === "edit"}
                  autofocus={viewMode === "edit"}
                  readingMinutes={readingStats?.readingMinutes}
                  onChange={handleEditorChange}
                  onActiveHeadingChange={setActiveHeadingIdx}
                  uploadImage={uploadImage}
                  resolveAssetSrc={resolveAssetSrc}
                  topSlot={
                    <FrontmatterBar
                      data={activeDoc.frontmatterData}
                      hasRawFrontmatter={activeDoc.rawFrontmatter !== null}
                      parseError={activeDoc.frontmatterError}
                      editable={viewMode === "edit"}
                      onChange={handleFrontmatterChange}
                    />
                  }
                />
              )
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
                <img
                  src="/logo.svg"
                  alt="Inkstone"
                  className="size-14 rounded-2xl opacity-85"
                />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    Select a note or create a new one
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Press ⌘K to search across all Markdown files
                  </p>
                </div>
                <Button
                  onClick={() => {
                    setSidebarOpen(true);
                    setInlineCreate({ parentDir: "", kind: "file" });
                  }}
                >
                  <FilePlus className="size-4" />
                  New note
                </Button>
              </div>
            )}
          </main>

          {activeDoc && outlineOpen && (
            <OutlinePanel
              headings={headings}
              activeIndex={activeHeadingIdx}
              onSelect={(idx) => {
                if (viewMode === "source") {
                  switchMode("read");
                  setTimeout(() => editorRef.current?.scrollToHeading(idx), 50);
                } else {
                  editorRef.current?.scrollToHeading(idx);
                }
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
