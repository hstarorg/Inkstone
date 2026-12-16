import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  FilePlus,
  Focus,
  FolderOpen,
  FolderPlus,
  ListTree,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import {
  ActionTooltip,
  ActionTooltipProvider,
} from "@/components/action-tooltip";
import {
  DeleteConfirmDialog,
  type DeleteTarget,
} from "@/components/delete-confirm-dialog";
import { ErrorBoundary } from "@/components/error-boundary";
import {
  FileTree,
  type FileTreeHandle,
  type InlineCreateState,
} from "@/components/file-tree";
import { FrontmatterBar } from "@/components/frontmatter-bar";
import { NoteActionsMenu } from "@/components/note-actions-menu";
import { OutlinePanel } from "@/components/outline-panel";
import {
  MdEditor,
  type JSONContent,
  type MdEditorHandle,
} from "@/components/md-editor";
import { SearchPalette } from "@/components/search-palette";
import { SettingsModal } from "@/components/settings-modal";
import { TabBar, type TabBarItem } from "@/components/tab-bar";
import {
  createDraftTabId,
  filterPersistedTabPaths,
  isDraftTabId,
  resolveTabOrderOnNewDraftTab,
  resolveTabOrderOnOpen,
} from "@/lib/tabs";
import { ThemePicker } from "@/components/theme-picker";
import { UpdateBanner } from "@/components/update-banner";
import { VaultSwitcher } from "@/components/vault-switcher";

const SourceEditor = lazy(() =>
  import("@/components/source-editor").then((mod) => ({
    default: mod.SourceEditor,
  })),
);
import { Button } from "@/components/ui/button";
import { applyCjkSpacingToDoc } from "@/lib/cjk-spacing";
import {
  computeReadingStats,
  extractOutline,
  parseMarkdownDocument,
  resolveVaultImagePath,
  resolveVaultMarkdownLink,
  serializeMarkdownDocument,
  type BlockPreservationMap,
  type LineEnding,
} from "@/lib/markdown";
import {
  applyTypographyPreferences,
  DEFAULT_PREFERENCES,
  loadPreferences,
  savePreferences,
  stepFontSize,
  type EditorPreferences,
} from "@/lib/preferences";
import {
  applyThemeToDocument,
  loadThemePreference,
  resolveTheme,
  saveThemePreference,
  selectTheme,
  setFollowSystem,
  type ThemeId,
  type ThemePreference,
} from "@/lib/theme";
import { i18n } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  INITIAL_UPDATER_STATE,
  UpdaterController,
  type UpdaterState,
} from "@/lib/updater";
import {
  buildRecentSearchHits,
  vaultApi,
  type TreeNode,
  type VaultInfo,
} from "@/lib/vault";

type ViewMode = "edit" | "source";

interface OpenTabState {
  path: string;
  contentHash: string;
  rawMarkdown: string;
  rawFrontmatter: string | null;
  frontmatterData: Record<string, unknown>;
  frontmatterError: string | null;
  lineEnding: LineEnding;
  blockMap: BlockPreservationMap;
  doc: JSONContent;
  dirty: boolean;
  externalRevision: number;
  conflict: boolean;
}

interface PendingSave {
  timer: ReturnType<typeof setTimeout>;
  vault: string;
  path: string;
  markdown: string;
  expectedHash: string;
  seq: number;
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

function noteDisplayName(relPath: string): string {
  const file = relPath.split("/").pop() ?? relPath;
  return file.replace(/\.(md|markdown)$/i, "");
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

function countFolderDescendants(
  nodes: TreeNode[],
  folderPath: string,
): { notes: number; folders: number } {
  const countSubtree = (
    children: TreeNode[],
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
    list: TreeNode[],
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

function buildTabState(
  path: string,
  content: string,
  contentHash: string,
  externalRevision = 0,
): OpenTabState {
  const parsed = parseMarkdownDocument(content);
  return {
    path,
    contentHash,
    rawMarkdown: content,
    rawFrontmatter: parsed.rawFrontmatter,
    frontmatterData: parsed.frontmatterData,
    frontmatterError: parsed.frontmatterError,
    lineEnding: parsed.lineEnding,
    blockMap: parsed.blockMap,
    doc: parsed.doc,
    dirty: false,
    externalRevision,
    conflict: false,
  };
}

const IS_MAC =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
const IS_TAURI =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const IS_MAC_OVERLAY = IS_MAC && IS_TAURI;

const SIDEBAR_WIDTH_KEY = "inkstone:sidebar-width";
const DEFAULT_SIDEBAR_WIDTH = 256;
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 440;

const SIDEBAR_ICON_BTN_CLASS =
  "size-7 shrink-0 text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:bg-sidebar-accent/80";
const HEADER_ICON_BTN_CLASS =
  "size-7 shrink-0 text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]";

function loadSidebarWidth(): number {
  try {
    const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (
      !Number.isNaN(raw) &&
      raw >= MIN_SIDEBAR_WIDTH &&
      raw <= MAX_SIDEBAR_WIDTH
    ) {
      return Math.round(raw);
    }
  } catch {
    // Ignore storage read errors.
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function App() {
  const { t } = useTranslation();
  const [vaultInfo, setVaultInfo] = useState<VaultInfo | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const startupMetricsRef = useRef<{
    rustBootstrapMs: number | null;
    bootstrapResolvedMs: number | null;
    firstPaintMs: number | null;
  }>({
    rustBootstrapMs: null,
    bootstrapResolvedMs: null,
    firstPaintMs: null,
  });
  const windowRevealedRef = useRef(false);
  const [recentVaults, setRecentVaults] = useState<string[]>([]);
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [tabs, setTabs] = useState<Record<string, OpenTabState>>({});
  const [tabOrder, setTabOrder] = useState<string[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [pendingOpenPath, setPendingOpenPath] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("edit");
  const [noteLocked, setNoteLocked] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(loadSidebarWidth);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [activeHeadingIdx, setActiveHeadingIdx] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<DeleteTarget | null>(null);
  const [deletingEntry, setDeletingEntry] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [anyFolderExpanded, setAnyFolderExpanded] = useState(false);
  const [inlineCreate, setInlineCreate] = useState<InlineCreateState | null>(
    null,
  );
  const [themePref, setThemePref] = useState<ThemePreference>(() =>
    loadThemePreference(),
  );
  const [preferences, setPreferences] = useState<EditorPreferences>(() =>
    loadPreferences(),
  );
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [isWindowFullscreen, setIsWindowFullscreen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updaterState, setUpdaterState] = useState<UpdaterState>(
    INITIAL_UPDATER_STATE,
  );

  const updaterControllerRef = useRef<UpdaterController | null>(null);

  const editorRef = useRef<MdEditorHandle>(null);
  const fileTreeRef = useRef<FileTreeHandle>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tabsRef = useRef<Record<string, OpenTabState>>(tabs);
  const tabOrderRef = useRef<string[]>(tabOrder);
  const activeTabPathRef = useRef<string | null>(activeTabPath);
  const vaultRef = useRef<string | null>(vaultInfo?.path ?? null);
  const viewModeRef = useRef<ViewMode>(viewMode);
  const noteLockedRef = useRef<boolean>(noteLocked);
  const zenModeRef = useRef<boolean>(zenMode);
  const searchOpenRef = useRef<boolean>(searchOpen);
  const settingsOpenRef = useRef<boolean>(settingsOpen);
  const preferencesRef = useRef<EditorPreferences>(preferences);
  const preZenPanelsRef = useRef<{ sidebar: boolean; outline: boolean }>({
    sidebar: true,
    outline: false,
  });

  const activeDoc = activeTabPath ? (tabs[activeTabPath] ?? null) : null;

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  const vaultHydratingRef = useRef(false);

  useEffect(() => {
    tabOrderRef.current = tabOrder;
    const vaultPath = vaultRef.current;
    if (vaultPath && !vaultHydratingRef.current) {
      void vaultApi.setOpenTabs(vaultPath, filterPersistedTabPaths(tabOrder));
    }
  }, [tabOrder]);

  useEffect(() => {
    activeTabPathRef.current = activeTabPath;
  }, [activeTabPath]);

  useEffect(() => {
    vaultRef.current = vaultInfo?.path ?? null;
  }, [vaultInfo]);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    noteLockedRef.current = noteLocked;
  }, [noteLocked]);

  useEffect(() => {
    zenModeRef.current = zenMode;
  }, [zenMode]);

  useEffect(() => {
    searchOpenRef.current = searchOpen;
  }, [searchOpen]);

  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  useEffect(() => {
    preferencesRef.current = preferences;
    applyTypographyPreferences(preferences);
    savePreferences(preferences);
  }, [preferences]);

  const updatePreferences = useCallback((patch: Partial<EditorPreferences>) => {
    setPreferences((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetPreferences = useCallback(() => {
    setPreferences(DEFAULT_PREFERENCES);
  }, []);

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Smooth horizontal drag resize for the file tree sidebar.
  useEffect(() => {
    if (!resizingSidebar) return;
    const handleMouseMove = (event: MouseEvent) => {
      const next = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, Math.round(event.clientX)),
      );
      setSidebarWidth(next);
    };
    const handleMouseUp = () => {
      setResizingSidebar(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [resizingSidebar]);

  useEffect(() => {
    if (resizingSidebar) return;
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      // Ignore storage write errors.
    }
  }, [sidebarWidth, resizingSidebar]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    if (!IS_MAC_OVERLAY) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const win = getCurrentWindow();
    const syncFullscreen = () => {
      void win
        .isFullscreen()
        .then((full) => {
          if (!disposed) setIsWindowFullscreen(full);
        })
        .catch(() => {});
    };
    syncFullscreen();
    void win
      .onResized(() => {
        syncFullscreen();
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const hasTrafficLightInset = IS_MAC_OVERLAY && !isWindowFullscreen;

  const activeTheme = useMemo(
    () => resolveTheme(themePref, systemDark),
    [themePref, systemDark],
  );

  useEffect(() => {
    applyThemeToDocument(activeTheme);
    saveThemePreference(themePref);
    if ("__TAURI_INTERNALS__" in window) {
      void vaultApi
        .setWindowTheme(activeTheme.id, themePref.followSystem)
        .catch(() => {});
    }
  }, [activeTheme, themePref]);

  const handleSelectTheme = useCallback((id: ThemeId) => {
    setThemePref((prev) => selectTheme(prev, id));
  }, []);

  const handleToggleFollowSystem = useCallback(
    (follow: boolean) => {
      setThemePref((prev) => setFollowSystem(prev, follow, systemDark));
    },
    [systemDark],
  );

  const toggleZenMode = useCallback(() => {
    if (!zenModeRef.current) {
      preZenPanelsRef.current = {
        sidebar: sidebarOpen,
        outline: outlineOpen,
      };
      zenModeRef.current = true;
      setZenMode(true);
    } else {
      setSidebarOpen(preZenPanelsRef.current.sidebar);
      setOutlineOpen(preZenPanelsRef.current.outline);
      zenModeRef.current = false;
      setZenMode(false);
    }
  }, [sidebarOpen, outlineOpen]);

  const pendingSavesRef = useRef<Map<string, PendingSave>>(new Map());
  const inFlightSavesRef = useRef<Map<string, Promise<void>>>(new Map());
  const editSeqRef = useRef<Map<string, number>>(new Map());
  const openVaultGenRef = useRef(0);
  const openDocGenRef = useRef(0);

  const bumpEditSeq = useCallback((path: string): number => {
    const next = (editSeqRef.current.get(path) ?? 0) + 1;
    editSeqRef.current.set(path, next);
    return next;
  }, []);

  const cancelPendingSave = useCallback((path?: string) => {
    if (path) {
      const pending = pendingSavesRef.current.get(path);
      if (pending) {
        clearTimeout(pending.timer);
        pendingSavesRef.current.delete(path);
      }
      return;
    }
    for (const pending of pendingSavesRef.current.values()) {
      clearTimeout(pending.timer);
    }
    pendingSavesRef.current.clear();
  }, []);

  const flushTabSave = useCallback(
    async (path: string, forceOverwrite = false) => {
      const existing = inFlightSavesRef.current.get(path);
      if (existing) {
        await existing;
      }

      let pending = pendingSavesRef.current.get(path);
      const vault = vaultRef.current;
      if (pending && pending.vault !== vault) {
        clearTimeout(pending.timer);
        pendingSavesRef.current.delete(path);
        pending = undefined;
      }
      // Retry still-dirty tabs whose previous write failed transiently (e.g. on Cmd+S or close).
      if (!pending && vault) {
        const dirtyTab = tabsRef.current[path];
        if (
          dirtyTab &&
          dirtyTab.dirty &&
          (!dirtyTab.conflict || forceOverwrite)
        ) {
          pending = {
            timer: setTimeout(() => {}, 0),
            vault,
            path: dirtyTab.path,
            markdown: dirtyTab.rawMarkdown,
            expectedHash: dirtyTab.contentHash,
            seq: editSeqRef.current.get(dirtyTab.path) ?? 0,
          };
        }
      }
      if (!pending || !vault) {
        return;
      }

      clearTimeout(pending.timer);
      pendingSavesRef.current.delete(path);
      const savePayload = pending;

      const runSave = async () => {
        const expectedHash = forceOverwrite
          ? null
          : (tabsRef.current[savePayload.path]?.contentHash ??
            savePayload.expectedHash);

        try {
          const result = await vaultApi.writeDoc(
            vault,
            savePayload.path,
            savePayload.markdown,
            expectedHash,
          );
          if (vaultRef.current !== vault) return;

          const stillLatest =
            (editSeqRef.current.get(result.path) ?? 0) === savePayload.seq;
          // Refresh parsed doc & block snapshots from the saved markdown so Source-mode
          // autosaves stay in sync and subsequent edits preserve minimal diffs.
          const reparsed = parseMarkdownDocument(savePayload.markdown);
          const wasSourceMode = viewModeRef.current === "source";

          const applySuccess = (current: OpenTabState): OpenTabState => {
            if (!stillLatest) {
              return { ...current, contentHash: result.contentHash };
            }
            return {
              ...current,
              contentHash: result.contentHash,
              rawMarkdown: savePayload.markdown,
              rawFrontmatter: reparsed.rawFrontmatter,
              frontmatterData: reparsed.frontmatterData,
              frontmatterError: reparsed.frontmatterError,
              lineEnding: reparsed.lineEnding,
              blockMap: reparsed.blockMap,
              doc: reparsed.doc,
              dirty: false,
              conflict: false,
              externalRevision: wasSourceMode
                ? current.externalRevision + 1
                : current.externalRevision,
            };
          };

          // Sync tabsRef immediately so chained saves see the fresh contentHash.
          const refCurrent = tabsRef.current[result.path];
          if (refCurrent) {
            tabsRef.current = {
              ...tabsRef.current,
              [result.path]: applySuccess(refCurrent),
            };
          }

          setTabs((prev) => {
            const current = prev[result.path];
            if (!current) return prev;
            return {
              ...prev,
              [result.path]: applySuccess(current),
            };
          });
        } catch (writeError) {
          if (vaultRef.current !== vault) return;
          const message = String(writeError);
          if (message.includes("CONFLICT:")) {
            if (tabsRef.current[savePayload.path]) {
              tabsRef.current = {
                ...tabsRef.current,
                [savePayload.path]: {
                  ...tabsRef.current[savePayload.path],
                  conflict: true,
                  dirty: true,
                },
              };
            }
            setTabs((prev) => {
              const current = prev[savePayload.path];
              if (!current) return prev;
              return {
                ...prev,
                [savePayload.path]: { ...current, conflict: true, dirty: true },
              };
            });
          } else {
            setError(message);
          }
        }
      };

      const promise = runSave();
      inFlightSavesRef.current.set(path, promise);
      try {
        await promise;
      } finally {
        if (inFlightSavesRef.current.get(path) === promise) {
          inFlightSavesRef.current.delete(path);
        }
      }
    },
    [],
  );

  const flushAllPendingSaves = useCallback(async () => {
    const allPaths = new Set([
      ...inFlightSavesRef.current.keys(),
      ...pendingSavesRef.current.keys(),
      ...Object.values(tabsRef.current)
        .filter((tab) => tab.dirty && !tab.conflict)
        .map((tab) => tab.path),
    ]);
    await Promise.all(
      Array.from(allPaths).map(async (path) => {
        const active = inFlightSavesRef.current.get(path);
        if (active) await active;
        const tab = tabsRef.current[path];
        if (
          pendingSavesRef.current.has(path) ||
          (tab && tab.dirty && !tab.conflict)
        ) {
          await flushTabSave(path);
        }
      }),
    );
  }, [flushTabSave]);

  useEffect(() => {
    const controller = new UpdaterController();
    updaterControllerRef.current = controller;
    const unsubscribe = controller.subscribe(setUpdaterState);
    void controller.loadCapability();
    const timer = setTimeout(() => {
      void controller.checkForUpdates({ silent: true });
    }, 3000);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      controller.dispose();
      if (updaterControllerRef.current === controller) {
        updaterControllerRef.current = null;
      }
    };
  }, []);

  const handleCheckForUpdates = useCallback(() => {
    void updaterControllerRef.current?.checkForUpdates({ silent: false });
  }, []);

  const handleOpenReleasePage = useCallback(() => {
    void updaterControllerRef.current?.openReleasePage();
  }, []);

  const handleDismissUpdateBanner = useCallback(() => {
    updaterControllerRef.current?.dismissBanner();
  }, []);

  const handleInstallUpdate = useCallback(() => {
    void updaterControllerRef.current?.installAndRelaunch({
      hasConflict: () =>
        Object.values(tabsRef.current).some((tab) => tab.conflict),
      flushAllPendingSaves,
      hasUnsavedChanges: () =>
        pendingSavesRef.current.size > 0 ||
        inFlightSavesRef.current.size > 0 ||
        Object.values(tabsRef.current).some((tab) => tab.dirty),
    });
  }, [flushAllPendingSaves]);

  const scheduleSave = useCallback(
    (path: string, markdown: string, expectedHash: string, seq: number) => {
      const vault = vaultRef.current;
      if (!vault) return;
      cancelPendingSave(path);
      const timer = setTimeout(() => {
        void flushTabSave(path);
      }, 500);
      pendingSavesRef.current.set(path, {
        timer,
        vault,
        path,
        markdown,
        expectedHash,
        seq,
      });
    },
    [cancelPendingSave, flushTabSave],
  );

  // Flush every dirty tab before allowing the desktop window to close.
  const flushAllRef = useRef(flushAllPendingSaves);
  useEffect(() => {
    flushAllRef.current = flushAllPendingSaves;
  }, [flushAllPendingSaves]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault();
        let shouldDestroy = true;
        try {
          await flushAllRef.current();
          const unsaved = Object.values(tabsRef.current).filter(
            (tab) => tab.conflict || tab.dirty,
          );
          if (unsaved.length > 0) {
            const names = unsaved
              .map((tab) => `"${noteDisplayName(tab.path)}"`)
              .join(", ");
            const hasConflict = unsaved.some((tab) => tab.conflict);
            const message = hasConflict
              ? unsaved.length === 1
                ? i18n.t("app.confirmQuitConflictOne", { names })
                : i18n.t("app.confirmQuitConflictMany", { names })
              : i18n.t("app.confirmQuitSaveFailed", { names });
            const confirmed = window.confirm(message);
            if (!confirmed) {
              shouldDestroy = false;
              setActiveTabPath(unsaved[0].path);
            }
          }
        } finally {
          if (shouldDestroy) {
            await getCurrentWindow().destroy();
          }
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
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

  const syncSourceTabBeforeLeaving = useCallback((path: string | null) => {
    if (!path || viewModeRef.current !== "source") return;
    const current = tabsRef.current[path];
    if (!current) return;
    const parsed = parseMarkdownDocument(current.rawMarkdown);
    const synced: OpenTabState = {
      ...current,
      rawFrontmatter: parsed.rawFrontmatter,
      frontmatterData: parsed.frontmatterData,
      frontmatterError: parsed.frontmatterError,
      lineEnding: parsed.lineEnding,
      blockMap: parsed.blockMap,
      doc: parsed.doc,
      externalRevision: current.externalRevision + 1,
    };
    tabsRef.current = { ...tabsRef.current, [path]: synced };
    setTabs((prev) => {
      const tab = prev[path];
      if (!tab) return prev;
      return {
        ...prev,
        [path]: {
          ...tab,
          rawFrontmatter: parsed.rawFrontmatter,
          frontmatterData: parsed.frontmatterData,
          frontmatterError: parsed.frontmatterError,
          lineEnding: parsed.lineEnding,
          blockMap: parsed.blockMap,
          doc: parsed.doc,
          externalRevision: tab.externalRevision + 1,
        },
      };
    });
  }, []);

  const draftTabSeqRef = useRef(0);

  const openNewBlankTab = useCallback(async () => {
    if (!vaultRef.current) return;
    setPendingOpenPath(null);
    const currentActive = activeTabPathRef.current;
    if (currentActive && !isDraftTabId(currentActive)) {
      syncSourceTabBeforeLeaving(currentActive);
      await flushTabSave(currentActive);
    }
    if (zenModeRef.current) {
      zenModeRef.current = false;
      setZenMode(false);
    }
    const draftId = createDraftTabId(++draftTabSeqRef.current);
    const { nextOrder, nextActive } = resolveTabOrderOnNewDraftTab(
      tabOrderRef.current,
      draftId,
    );
    tabOrderRef.current = nextOrder;
    activeTabPathRef.current = nextActive;
    setTabOrder(nextOrder);
    setActiveTabPath(nextActive);
    setActiveHeadingIdx(0);
  }, [flushTabSave, syncSourceTabBeforeLeaving]);

  const openDocument = useCallback(
    async (
      vaultPath: string,
      relPath: string,
      options?: { newTab?: boolean },
    ) => {
      const currentActive = activeTabPathRef.current;
      if (tabsRef.current[relPath] && tabOrderRef.current.includes(relPath)) {
        setPendingOpenPath(null);
        if (currentActive === relPath) return;
        if (currentActive && !isDraftTabId(currentActive)) {
          syncSourceTabBeforeLeaving(currentActive);
          await flushTabSave(currentActive);
        }
        const { nextOrder } = resolveTabOrderOnOpen(
          tabOrderRef.current,
          activeTabPathRef.current,
          relPath,
          { newTab: options?.newTab },
        );
        tabOrderRef.current = nextOrder;
        activeTabPathRef.current = relPath;
        setTabOrder(nextOrder);
        setActiveTabPath(relPath);
        setActiveHeadingIdx(0);
        void vaultApi.setLastDoc(vaultPath, relPath);
        return;
      }

      const docGen = ++openDocGenRef.current;
      setPendingOpenPath(relPath);
      const shouldFlushPrevious = Boolean(
        currentActive &&
        currentActive !== relPath &&
        !isDraftTabId(currentActive),
      );
      if (shouldFlushPrevious && currentActive) {
        syncSourceTabBeforeLeaving(currentActive);
      }

      setError(null);
      try {
        const [, payload] = await Promise.all([
          shouldFlushPrevious && currentActive
            ? flushTabSave(currentActive)
            : Promise.resolve(),
          vaultApi.readDoc(vaultPath, relPath),
        ]);
        if (
          vaultRef.current !== vaultPath ||
          docGen !== openDocGenRef.current
        ) {
          return;
        }

        const tabState = buildTabState(
          payload.path,
          payload.content,
          payload.contentHash,
        );
        const latestActive = activeTabPathRef.current;
        const activeState =
          latestActive && !isDraftTabId(latestActive)
            ? tabsRef.current[latestActive]
            : undefined;
        const preserveActive = Boolean(
          activeState?.conflict || activeState?.dirty,
        );
        const { nextOrder, evictedPath } = resolveTabOrderOnOpen(
          tabOrderRef.current,
          latestActive,
          payload.path,
          {
            newTab: options?.newTab,
            preserveActive,
          },
        );

        const nextTabs = { ...tabsRef.current, [payload.path]: tabState };
        if (evictedPath && evictedPath !== payload.path) {
          cancelPendingSave(evictedPath);
          delete nextTabs[evictedPath];
        }
        tabsRef.current = nextTabs;
        tabOrderRef.current = nextOrder;
        activeTabPathRef.current = payload.path;
        setTabs(nextTabs);
        setTabOrder(nextOrder);
        setActiveTabPath(payload.path);
        setPendingOpenPath(null);
        setActiveHeadingIdx(0);
        void vaultApi.setLastDoc(vaultPath, payload.path);
      } catch (readError) {
        if (
          vaultRef.current === vaultPath &&
          docGen === openDocGenRef.current
        ) {
          setPendingOpenPath(null);
          setError(String(readError));
        }
      }
    },
    [cancelPendingSave, flushTabSave, syncSourceTabBeforeLeaving],
  );

  const activateTab = useCallback(
    async (path: string) => {
      const vault = vaultRef.current;
      const currentActive = activeTabPathRef.current;
      setPendingOpenPath(null);
      if (isDraftTabId(path)) {
        if (currentActive === path) return;
        if (currentActive && !isDraftTabId(currentActive)) {
          syncSourceTabBeforeLeaving(currentActive);
          await flushTabSave(currentActive);
        }
        activeTabPathRef.current = path;
        setActiveTabPath(path);
        setActiveHeadingIdx(0);
        return;
      }
      if (!tabsRef.current[path]) {
        if (vault) {
          await openDocument(vault, path);
        }
        return;
      }
      if (currentActive === path) return;
      if (currentActive && !isDraftTabId(currentActive)) {
        syncSourceTabBeforeLeaving(currentActive);
        await flushTabSave(currentActive);
      }
      activeTabPathRef.current = path;
      setActiveTabPath(path);
      setActiveHeadingIdx(0);
      if (vault) {
        void vaultApi.setLastDoc(vault, path);
      }
    },
    [flushTabSave, openDocument, syncSourceTabBeforeLeaving],
  );

  const closeTab = useCallback(
    async (path: string, skipConflictPrompt = false) => {
      const closingDraft = isDraftTabId(path);
      if (!closingDraft) {
        await flushTabSave(path);
        const tab = tabsRef.current[path];
        if (!skipConflictPrompt && (tab?.conflict || tab?.dirty)) {
          const message = tab.conflict
            ? i18n.t("app.confirmCloseTabConflict", {
                name: noteDisplayName(path),
              })
            : i18n.t("app.confirmCloseTabSaveFailed", {
                name: noteDisplayName(path),
              });
          const confirmed = window.confirm(message);
          if (!confirmed) {
            setActiveTabPath(path);
            return;
          }
          cancelPendingSave(path);
        }
      }

      const order = tabOrderRef.current;
      const idx = order.indexOf(path);
      if (idx === -1) return;

      const nextOrder = order.filter((p) => p !== path);
      tabOrderRef.current = nextOrder;
      if (!closingDraft) {
        const nextTabsRef = { ...tabsRef.current };
        delete nextTabsRef[path];
        tabsRef.current = nextTabsRef;
        setTabs((prev) => {
          const next = { ...prev };
          delete next[path];
          return next;
        });
      }

      setTabOrder(nextOrder);

      if (activeTabPathRef.current === path) {
        const nextActive =
          nextOrder[Math.min(idx, nextOrder.length - 1)] ?? null;
        activeTabPathRef.current = nextActive;
        setActiveTabPath(nextActive);
        setActiveHeadingIdx(0);
        if (vaultRef.current) {
          if (nextActive && !isDraftTabId(nextActive)) {
            void vaultApi.setLastDoc(vaultRef.current, nextActive);
            if (!tabsRef.current[nextActive]) {
              void openDocument(vaultRef.current, nextActive);
            }
          } else if (!nextActive) {
            void vaultApi.setLastDoc(vaultRef.current, null);
          }
        }
        if ((!nextActive || isDraftTabId(nextActive)) && zenModeRef.current) {
          zenModeRef.current = false;
          setZenMode(false);
        }
      }
    },
    [cancelPendingSave, flushTabSave, openDocument],
  );

  const openVault = useCallback(
    async (path: string) => {
      const gen = ++openVaultGenRef.current;
      await flushAllPendingSaves();
      if (gen !== openVaultGenRef.current) return;

      const unsaved = Object.values(tabsRef.current).filter(
        (tab) => tab.conflict || tab.dirty,
      );
      if (unsaved.length > 0) {
        const hasConflict = unsaved.some((tab) => tab.conflict);
        const message = hasConflict
          ? unsaved.length === 1
            ? i18n.t("app.confirmSwitchVaultConflictOne")
            : i18n.t("app.confirmSwitchVaultConflictMany", {
                count: unsaved.length,
              })
          : unsaved.length === 1
            ? i18n.t("app.confirmSwitchVaultSaveFailedOne")
            : i18n.t("app.confirmSwitchVaultSaveFailedMany", {
                count: unsaved.length,
              });
        const confirmed = window.confirm(message);
        if (!confirmed) {
          setActiveTabPath(unsaved[0].path);
          return;
        }
        cancelPendingSave();
      }
      setError(null);
      vaultHydratingRef.current = true;
      try {
        const info = await vaultApi.open(path);
        if (gen !== openVaultGenRef.current) return;

        const [nextTree, recent, savedTabs, lastDoc] = await Promise.all([
          vaultApi.listTree(info.path),
          vaultApi.recent(),
          vaultApi.getOpenTabs(info.path),
          vaultApi.getLastDoc(info.path),
        ]);
        if (gen !== openVaultGenRef.current) return;

        editSeqRef.current.clear();
        vaultRef.current = info.path;
        setVaultInfo(info);
        setTree(nextTree);
        setRecentVaults(recent);
        zenModeRef.current = false;
        setZenMode(false);
        setPendingDelete(null);

        const validSavedTabs = Array.from(
          new Set(savedTabs.filter((p) => treeContainsFile(nextTree, p))),
        );
        if (
          lastDoc &&
          treeContainsFile(nextTree, lastDoc) &&
          !validSavedTabs.includes(lastDoc)
        ) {
          validSavedTabs.push(lastDoc);
        }

        if (validSavedTabs.length > 0) {
          const initialActive =
            lastDoc && validSavedTabs.includes(lastDoc)
              ? lastDoc
              : validSavedTabs[0];

          // Only read and parse the active document immediately; background tabs hydrate lazily on demand.
          let activeTabState: OpenTabState | null = null;
          try {
            const payload = await vaultApi.readDoc(info.path, initialActive);
            if (gen !== openVaultGenRef.current) return;
            activeTabState = buildTabState(
              payload.path,
              payload.content,
              payload.contentHash,
            );
          } catch {
            if (gen !== openVaultGenRef.current) return;
          }

          const restoredTabs: Record<string, OpenTabState> = activeTabState
            ? { [activeTabState.path]: activeTabState }
            : {};
          const resolvedActive = activeTabState?.path ?? null;
          tabsRef.current = restoredTabs;
          tabOrderRef.current = validSavedTabs;
          activeTabPathRef.current = resolvedActive;
          setTabs(restoredTabs);
          setTabOrder(validSavedTabs);
          setActiveTabPath(resolvedActive);
          setActiveHeadingIdx(0);
          void vaultApi.setOpenTabs(info.path, validSavedTabs);
          void vaultApi.setLastDoc(info.path, resolvedActive);
        } else {
          // Reset refs synchronously so openDocument never mistakes a tab from the previous vault as already open.
          tabsRef.current = {};
          tabOrderRef.current = [];
          activeTabPathRef.current = null;
          setTabs({});
          setTabOrder([]);
          setActiveTabPath(null);
          const first = findFirstFile(nextTree);
          if (first) {
            await openDocument(info.path, first);
          }
        }
      } catch (openError) {
        if (gen === openVaultGenRef.current) {
          setError(
            i18n.t("app.couldNotOpenFolder", { detail: String(openError) }),
          );
        }
      } finally {
        if (gen === openVaultGenRef.current) {
          vaultHydratingRef.current = false;
        }
      }
    },
    [cancelPendingSave, flushAllPendingSaves, openDocument],
  );

  // Restore last opened vault on startup via a single prefetched Rust bootstrap IPC.
  useEffect(() => {
    const gen = ++openVaultGenRef.current;
    vaultHydratingRef.current = true;
    vaultApi
      .bootstrap()
      .then((payload) => {
        if (gen !== openVaultGenRef.current) return;
        startupMetricsRef.current.rustBootstrapMs = payload.rustElapsedMs;
        startupMetricsRef.current.bootstrapResolvedMs = Math.round(
          performance.now(),
        );
        setRecentVaults(payload.recentVaults);
        if (!payload.vault) return;

        editSeqRef.current.clear();
        vaultRef.current = payload.vault.path;
        setVaultInfo(payload.vault);
        setTree(payload.tree);
        zenModeRef.current = false;
        setZenMode(false);
        setPendingDelete(null);

        const initialTabs: Record<string, OpenTabState> = {};
        if (payload.activeDoc) {
          initialTabs[payload.activeDoc.path] = buildTabState(
            payload.activeDoc.path,
            payload.activeDoc.content,
            payload.activeDoc.contentHash,
          );
        }
        const initialActive = payload.activeDoc?.path ?? null;
        tabsRef.current = initialTabs;
        tabOrderRef.current = payload.openTabs;
        activeTabPathRef.current = initialActive;
        setTabs(initialTabs);
        setTabOrder(payload.openTabs);
        setActiveTabPath(initialActive);
        setActiveHeadingIdx(0);
      })
      .catch((bootstrapError) => {
        if (gen === openVaultGenRef.current) {
          setError(String(bootstrapError));
        }
      })
      .finally(() => {
        if (gen === openVaultGenRef.current) {
          vaultHydratingRef.current = false;
        }
        setBootstrapping(false);
      });
  }, []);

  // Record first painted workspace frame timings for startup profiling.
  useEffect(() => {
    if (bootstrapping || windowRevealedRef.current) return;
    const rafId = requestAnimationFrame(() => {
      if (windowRevealedRef.current) return;
      windowRevealedRef.current = true;
      const firstPaintMs = Math.round(performance.now());
      startupMetricsRef.current.firstPaintMs = firstPaintMs;
      (
        window as unknown as {
          __INKSTONE_STARTUP__?: typeof startupMetricsRef.current;
        }
      ).__INKSTONE_STARTUP__ = { ...startupMetricsRef.current };
      if (import.meta.env.DEV) {
        console.debug("[inkstone:startup]", startupMetricsRef.current);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [bootstrapping]);

  // Listen for external filesystem changes across all open tabs.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void vaultApi
      .onFsChanged((event) => {
        const vaultPath = vaultRef.current;
        if (!vaultPath) return;

        if (event.structural) {
          void refreshTree(vaultPath);
        }

        const openMap = tabsRef.current;
        for (const changedPath of event.changedPaths) {
          const tab = openMap[changedPath];
          if (!tab) continue;

          void vaultApi
            .readDoc(vaultPath, changedPath)
            .then((diskDoc) => {
              if (vaultRef.current !== vaultPath) return;
              const latestTab = tabsRef.current[changedPath];
              if (!latestTab || diskDoc.contentHash === latestTab.contentHash) {
                return;
              }

              if (!latestTab.dirty) {
                const reloaded = buildTabState(
                  diskDoc.path,
                  diskDoc.content,
                  diskDoc.contentHash,
                  latestTab.externalRevision + 1,
                );
                tabsRef.current = {
                  ...tabsRef.current,
                  [diskDoc.path]: reloaded,
                };
                setTabs((prev) =>
                  prev[diskDoc.path]
                    ? { ...prev, [diskDoc.path]: reloaded }
                    : prev,
                );
              } else {
                setTabs((prev) =>
                  prev[diskDoc.path]
                    ? {
                        ...prev,
                        [diskDoc.path]: {
                          ...prev[diskDoc.path],
                          conflict: true,
                        },
                      }
                    : prev,
                );
              }
            })
            .catch(() => {
              if (vaultRef.current !== vaultPath) return;
              const latestTab = tabsRef.current[changedPath];
              if (!latestTab) return;
              if (!latestTab.dirty) {
                void closeTab(changedPath);
              } else {
                setTabs((prev) =>
                  prev[changedPath]
                    ? {
                        ...prev,
                        [changedPath]: {
                          ...prev[changedPath],
                          conflict: true,
                        },
                      }
                    : prev,
                );
              }
            });
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [closeTab, refreshTree]);

  const switchMode = useCallback((nextMode: ViewMode) => {
    const prevMode = viewModeRef.current;
    if (nextMode === prevMode) return;
    const activePath = activeTabPathRef.current;
    const current = activePath ? tabsRef.current[activePath] : null;

    if (current && prevMode === "source" && nextMode !== "source") {
      const parsed = parseMarkdownDocument(current.rawMarkdown);
      const updatedTab: OpenTabState = {
        ...current,
        rawFrontmatter: parsed.rawFrontmatter,
        frontmatterData: parsed.frontmatterData,
        frontmatterError: parsed.frontmatterError,
        lineEnding: parsed.lineEnding,
        blockMap: parsed.blockMap,
        doc: parsed.doc,
        externalRevision: current.externalRevision + 1,
      };
      tabsRef.current = { ...tabsRef.current, [current.path]: updatedTab };
      setTabs((prev) => {
        const tab = prev[current.path];
        if (!tab) return prev;
        return {
          ...prev,
          [current.path]: {
            ...tab,
            rawFrontmatter: parsed.rawFrontmatter,
            frontmatterData: parsed.frontmatterData,
            frontmatterError: parsed.frontmatterError,
            lineEnding: parsed.lineEnding,
            blockMap: parsed.blockMap,
            doc: parsed.doc,
            externalRevision: tab.externalRevision + 1,
          },
        };
      });
    } else if (current && prevMode !== "source" && nextMode === "source") {
      if (current.dirty) {
        const serialized = serializeMarkdownDocument({
          doc: current.doc,
          rawFrontmatter: current.rawFrontmatter,
          lineEnding: current.lineEnding,
          blockMap: preferencesRef.current.preserveUntouchedBlocks
            ? current.blockMap
            : null,
        });
        tabsRef.current = {
          ...tabsRef.current,
          [current.path]: { ...current, rawMarkdown: serialized },
        };
        setTabs((prev) =>
          prev[current.path]
            ? {
                ...prev,
                [current.path]: {
                  ...prev[current.path],
                  rawMarkdown: serialized,
                },
              }
            : prev,
        );
      }
    }

    viewModeRef.current = nextMode;
    setViewMode(nextMode);
  }, []);

  // Global cross-platform keyboard shortcuts (Cmd on macOS, Ctrl on Windows/Linux).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;

      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        zenModeRef.current &&
        !searchOpenRef.current &&
        !settingsOpenRef.current
      ) {
        event.preventDefault();
        toggleZenMode();
        return;
      }

      // Ctrl+Tab / Ctrl+Shift+Tab cycles open tabs on every platform.
      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key === "Tab"
      ) {
        const order = tabOrderRef.current;
        if (order.length > 1 && activeTabPathRef.current) {
          event.preventDefault();
          const idx = order.indexOf(activeTabPathRef.current);
          const delta = event.shiftKey ? -1 : 1;
          const nextIdx = (idx + delta + order.length) % order.length;
          void activateTab(order[nextIdx]);
        }
        return;
      }

      const mod = IS_MAC
        ? event.metaKey && !event.ctrlKey && !event.altKey
        : event.ctrlKey && !event.metaKey && !event.altKey;
      if (!mod) return;

      if (event.key === "," && !event.shiftKey) {
        event.preventDefault();
        setSettingsOpen((open) => !open);
        return;
      }

      if (
        event.key === "=" ||
        event.key === "+" ||
        event.code === "Equal" ||
        event.code === "NumpadAdd"
      ) {
        event.preventDefault();
        setPreferences((prev) => ({
          ...prev,
          fontSize: stepFontSize(prev.fontSize, 1),
        }));
        return;
      }

      if (
        event.key === "-" ||
        event.key === "_" ||
        event.code === "Minus" ||
        event.code === "NumpadSubtract"
      ) {
        event.preventDefault();
        setPreferences((prev) => ({
          ...prev,
          fontSize: stepFontSize(prev.fontSize, -1),
        }));
        return;
      }

      if (
        !event.shiftKey &&
        (event.key === "0" ||
          event.code === "Digit0" ||
          event.code === "Numpad0")
      ) {
        event.preventDefault();
        setPreferences((prev) => ({
          ...prev,
          fontSize: DEFAULT_PREFERENCES.fontSize,
        }));
        return;
      }

      const key = event.key.toLowerCase();

      const hasActiveDoc = Boolean(
        activeTabPathRef.current &&
        !isDraftTabId(activeTabPathRef.current) &&
        tabsRef.current[activeTabPathRef.current],
      );

      if (key === "enter" && event.shiftKey && hasActiveDoc) {
        event.preventDefault();
        toggleZenMode();
      } else if (
        key === "o" &&
        event.shiftKey &&
        hasActiveDoc &&
        !zenModeRef.current
      ) {
        event.preventDefault();
        setOutlineOpen((open) => !open);
      } else if (
        key === "t" &&
        event.shiftKey &&
        hasActiveDoc &&
        viewModeRef.current === "edit" &&
        !noteLockedRef.current
      ) {
        event.preventDefault();
        setPreferences((prev) => ({
          ...prev,
          typewriterFocus: !prev.typewriterFocus,
        }));
      } else if (key === "l" && event.shiftKey && hasActiveDoc) {
        event.preventDefault();
        setNoteLocked((locked) => !locked);
      } else if (event.shiftKey) {
        return;
      } else if (
        (event.key === "/" || event.code === "Slash") &&
        hasActiveDoc
      ) {
        event.preventDefault();
        switchMode(viewModeRef.current === "source" ? "edit" : "source");
      } else if (key === "k" && vaultRef.current) {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (key === "t" && vaultRef.current) {
        event.preventDefault();
        void openNewBlankTab();
      } else if (key === "e" && hasActiveDoc) {
        event.preventDefault();
        setNoteLocked((locked) => !locked);
      } else if (key === "\\" && vaultRef.current && !zenModeRef.current) {
        event.preventDefault();
        setSidebarOpen((open) => !open);
      } else if (key === "n" && vaultRef.current) {
        event.preventDefault();
        if (zenModeRef.current) {
          zenModeRef.current = false;
          setZenMode(false);
        }
        setSidebarOpen(true);
        setInlineCreate({ parentDir: "", kind: "file" });
      } else if (key === "w" && activeTabPathRef.current) {
        event.preventDefault();
        void closeTab(activeTabPathRef.current);
      } else if (key === "s" && hasActiveDoc && activeTabPathRef.current) {
        event.preventDefault();
        void flushTabSave(activeTabPathRef.current);
      } else if (/^[1-9]$/.test(key) && tabOrderRef.current.length > 0) {
        event.preventDefault();
        const order = tabOrderRef.current;
        const idx = key === "9" ? order.length - 1 : Number(key) - 1;
        if (order[idx]) {
          void activateTab(order[idx]);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activateTab,
    closeTab,
    flushTabSave,
    openNewBlankTab,
    switchMode,
    toggleZenMode,
  ]);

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

  const handleEditorChange = useCallback(
    (nextDoc: JSONContent) => {
      const path = activeTabPathRef.current;
      const current = path ? tabsRef.current[path] : null;
      if (!current) return;

      const serialized = serializeMarkdownDocument({
        doc: nextDoc,
        rawFrontmatter: current.rawFrontmatter,
        lineEnding: current.lineEnding,
        blockMap: preferencesRef.current.preserveUntouchedBlocks
          ? current.blockMap
          : null,
      });

      const seq = bumpEditSeq(current.path);
      tabsRef.current = {
        ...tabsRef.current,
        [current.path]: {
          ...current,
          doc: nextDoc,
          rawMarkdown: serialized,
          dirty: true,
        },
      };
      setTabs((prev) =>
        prev[current.path]
          ? {
              ...prev,
              [current.path]: {
                ...prev[current.path],
                doc: nextDoc,
                rawMarkdown: serialized,
                dirty: true,
              },
            }
          : prev,
      );

      scheduleSave(current.path, serialized, current.contentHash, seq);
    },
    [bumpEditSeq, scheduleSave],
  );

  const handleSourceChange = useCallback(
    (nextRaw: string) => {
      const path = activeTabPathRef.current;
      const current = path ? tabsRef.current[path] : null;
      if (!current) return;

      const seq = bumpEditSeq(current.path);
      tabsRef.current = {
        ...tabsRef.current,
        [current.path]: {
          ...current,
          rawMarkdown: nextRaw,
          dirty: true,
        },
      };
      setTabs((prev) =>
        prev[current.path]
          ? {
              ...prev,
              [current.path]: {
                ...prev[current.path],
                rawMarkdown: nextRaw,
                dirty: true,
              },
            }
          : prev,
      );

      scheduleSave(current.path, nextRaw, current.contentHash, seq);
    },
    [bumpEditSeq, scheduleSave],
  );

  const handleCopyRichText = useCallback(async () => {
    const html = editorRef.current?.getHTML();
    const path = activeTabPathRef.current;
    const current = path ? tabsRef.current[path] : null;
    if (!html || !current) return;

    if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
      try {
        const item = new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([current.rawMarkdown], { type: "text/plain" }),
        });
        await navigator.clipboard.write([item]);
        return;
      } catch {
        // Fallback to plain text if ClipboardItem HTML write is restricted.
      }
    }
    await navigator.clipboard.writeText(current.rawMarkdown);
  }, []);

  const handleCopyMarkdown = useCallback(async () => {
    const path = activeTabPathRef.current;
    const current = path ? tabsRef.current[path] : null;
    if (!current) return;
    await navigator.clipboard.writeText(current.rawMarkdown);
  }, []);

  const handleFormatCjkSpacing = useCallback(() => {
    if (noteLockedRef.current) return;
    const path = activeTabPathRef.current;
    const current = path ? tabsRef.current[path] : null;
    if (!current) return;

    const fromSource = viewModeRef.current === "source";
    const parsedSource = fromSource
      ? parseMarkdownDocument(current.rawMarkdown)
      : null;
    const sourceDoc = parsedSource ? parsedSource.doc : current.doc;
    const { doc: spacedDoc, changed } = applyCjkSpacingToDoc(sourceDoc);
    if (!changed) return;

    const rawFrontmatter = parsedSource
      ? parsedSource.rawFrontmatter
      : current.rawFrontmatter;
    const frontmatterData = parsedSource
      ? parsedSource.frontmatterData
      : current.frontmatterData;
    const frontmatterError = parsedSource
      ? parsedSource.frontmatterError
      : current.frontmatterError;
    const lineEnding = parsedSource
      ? parsedSource.lineEnding
      : current.lineEnding;
    const blockMap = parsedSource ? parsedSource.blockMap : current.blockMap;

    const serialized = serializeMarkdownDocument({
      doc: spacedDoc,
      rawFrontmatter,
      lineEnding,
      blockMap: preferencesRef.current.preserveUntouchedBlocks
        ? blockMap
        : null,
    });

    const seq = bumpEditSeq(current.path);
    const updatedTab: OpenTabState = {
      ...current,
      rawFrontmatter,
      frontmatterData,
      frontmatterError,
      lineEnding,
      blockMap,
      doc: spacedDoc,
      rawMarkdown: serialized,
      dirty: true,
      externalRevision: current.externalRevision + 1,
    };
    tabsRef.current = { ...tabsRef.current, [current.path]: updatedTab };
    setTabs((prev) =>
      prev[current.path]
        ? {
            ...prev,
            [current.path]: {
              ...prev[current.path],
              rawFrontmatter,
              frontmatterData,
              frontmatterError,
              lineEnding,
              blockMap,
              doc: spacedDoc,
              rawMarkdown: serialized,
              dirty: true,
              externalRevision: prev[current.path].externalRevision + 1,
            },
          }
        : prev,
    );
    scheduleSave(current.path, serialized, current.contentHash, seq);
  }, [bumpEditSeq, scheduleSave]);

  const handlePrintPdf = useCallback(() => {
    if (viewModeRef.current === "source") {
      switchMode("edit");
      setTimeout(() => window.print(), 80);
    } else {
      window.print();
    }
  }, [switchMode]);

  const reloadActiveFromDisk = async () => {
    const vault = vaultRef.current;
    const path = activeTabPathRef.current;
    const current = path ? tabsRef.current[path] : null;
    if (!vault || !current) return;

    cancelPendingSave(current.path);
    try {
      const diskDoc = await vaultApi.readDoc(vault, current.path);
      const reloaded = buildTabState(
        diskDoc.path,
        diskDoc.content,
        diskDoc.contentHash,
        current.externalRevision + 1,
      );
      setTabs((prev) => ({ ...prev, [diskDoc.path]: reloaded }));
    } catch (readError) {
      setError(String(readError));
    }
  };

  const overwriteDiskWithLocal = async () => {
    const vault = vaultRef.current;
    const path = activeTabPathRef.current;
    const current = path ? tabsRef.current[path] : null;
    if (!vault || !current) return;

    const seq = bumpEditSeq(current.path);
    cancelPendingSave(current.path);
    pendingSavesRef.current.set(current.path, {
      vault,
      path: current.path,
      markdown: current.rawMarkdown,
      expectedHash: current.contentHash,
      seq,
      timer: setTimeout(() => {}, 0),
    });
    await flushTabSave(current.path, true);
  };

  const remapOpenTabsPath = useCallback(
    (oldPath: string, newPath: string, isFolder: boolean) => {
      const vault = vaultRef.current;
      const matches = (p: string) =>
        p === oldPath || (isFolder && p.startsWith(`${oldPath}/`));
      const rewrite = (p: string) =>
        p === oldPath ? newPath : `${newPath}${p.slice(oldPath.length)}`;

      setTabs((prev) => {
        const next: Record<string, OpenTabState> = {};
        for (const [key, tab] of Object.entries(prev)) {
          if (matches(key)) {
            const updated = rewrite(key);
            next[updated] = { ...tab, path: updated };
          } else {
            next[key] = tab;
          }
        }
        return next;
      });
      setTabOrder((prev) => prev.map((p) => (matches(p) ? rewrite(p) : p)));
      if (activeTabPathRef.current && matches(activeTabPathRef.current)) {
        const updatedActive = rewrite(activeTabPathRef.current);
        setActiveTabPath(updatedActive);
        if (vault) void vaultApi.setLastDoc(vault, updatedActive);
      }
    },
    [],
  );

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
        setNoteLocked(false);
        requestAnimationFrame(() => {
          editorRef.current?.focus();
        });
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

    await flushAllPendingSaves();
    try {
      const renamed = await vaultApi.renameEntry(vault, oldPath, newPath);
      await refreshTree(vault);
      remapOpenTabsPath(oldPath, renamed, isFolder);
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

    await flushAllPendingSaves();
    try {
      const moved = await vaultApi.renameEntry(vault, oldPath, newPath);
      await refreshTree(vault);
      const isFolder = !/\.(md|markdown)$/i.test(oldPath);
      remapOpenTabsPath(oldPath, moved, isFolder);
    } catch (moveError) {
      setError(String(moveError));
    }
  };

  const requestDeleteEntry = (
    path: string,
    displayName: string,
    isFolder: boolean,
  ) => {
    if (!vaultRef.current) return;
    const counts = isFolder
      ? countFolderDescendants(tree, path)
      : { notes: 0, folders: 0 };
    const hasUnsavedChanges = tabOrderRef.current.some(
      (p) =>
        (p === path || (isFolder && p.startsWith(`${path}/`))) &&
        Boolean(tabsRef.current[p]?.dirty),
    );
    setPendingDelete({
      path,
      displayName,
      isFolder,
      nestedNoteCount: counts.notes,
      nestedFolderCount: counts.folders,
      hasUnsavedChanges,
    });
  };

  const confirmDeleteEntry = async () => {
    const vault = vaultRef.current;
    const target = pendingDelete;
    if (!vault || !target || deletingEntry) return;

    const { path, displayName, isFolder } = target;
    const affected = tabOrderRef.current.filter(
      (p) => p === path || (isFolder && p.startsWith(`${path}/`)),
    );
    for (const p of affected) {
      cancelPendingSave(p);
    }

    setDeletingEntry(true);
    setError(null);
    try {
      await vaultApi.deleteEntry(vault, path);
      setPendingDelete(null);
      await refreshTree(vault);
      if (affected.length > 0) {
        const affectedSet = new Set(affected);
        const remaining = tabOrderRef.current.filter(
          (p) => !affectedSet.has(p),
        );
        const nextTabs = { ...tabsRef.current };
        for (const p of affected) delete nextTabs[p];
        tabsRef.current = nextTabs;
        tabOrderRef.current = remaining;
        setTabOrder(remaining);
        setTabs(nextTabs);
        if (
          activeTabPathRef.current &&
          affectedSet.has(activeTabPathRef.current)
        ) {
          const nextActive = remaining[0] ?? null;
          activeTabPathRef.current = nextActive;
          setActiveTabPath(nextActive);
          if (nextActive && !isDraftTabId(nextActive)) {
            void vaultApi.setLastDoc(vault, nextActive);
            if (!tabsRef.current[nextActive]) {
              void openDocument(vault, nextActive);
            }
          } else if (!nextActive) {
            void vaultApi.setLastDoc(vault, null);
          }
        }
      }
      showToast(i18n.t("app.movedToTrashToast", { name: displayName }));
    } catch (deleteError) {
      setPendingDelete(null);
      setError(String(deleteError));
    } finally {
      setDeletingEntry(false);
    }
  };

  const uploadImage = useCallback(async (file: File) => {
    const vault = vaultRef.current;
    const docPath = activeTabPathRef.current;
    if (!vault || !docPath) throw new Error(i18n.t("app.noActiveDocument"));
    const ext = EXT_BY_MIME[file.type] ?? file.name.split(".").pop() ?? "png";
    return vaultApi.saveAsset(
      vault,
      docPath,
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

  const scrollToHeadingAnchor = useCallback(
    (docPath: string, anchor: string) => {
      let slug: string;
      try {
        slug = decodeURIComponent(anchor).toLowerCase();
      } catch {
        slug = anchor.toLowerCase();
      }
      const targetTab = tabsRef.current[docPath];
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
    [],
  );

  const handleOpenRelativeLink = useCallback(
    (href: string) => {
      const vault = vaultRef.current;
      const docPath = activeTabPathRef.current;
      if (!vault || !docPath) return;

      const trimmed = href.trim();
      if (trimmed.startsWith("#")) {
        scrollToHeadingAnchor(docPath, trimmed.slice(1));
        return;
      }

      const resolved = resolveVaultMarkdownLink(docPath, trimmed);
      if (resolved) {
        void openDocument(vault, resolved.path).then(() => {
          if (resolved.anchor) {
            requestAnimationFrame(() =>
              scrollToHeadingAnchor(resolved.path, resolved.anchor!),
            );
          }
        });
      }
    },
    [openDocument, scrollToHeadingAnchor],
  );

  const headings = useMemo(() => {
    if (!outlineOpen || !activeDoc) return [];
    if (viewMode === "source") {
      return extractOutline(parseMarkdownDocument(activeDoc.rawMarkdown).doc);
    }
    return extractOutline(activeDoc.doc);
  }, [activeDoc, outlineOpen, viewMode]);

  const readingStats = useMemo(
    () =>
      preferences.showStats && activeDoc
        ? computeReadingStats(activeDoc.rawMarkdown)
        : undefined,
    [activeDoc, preferences.showStats],
  );

  const tabBarItems: TabBarItem[] = useMemo(
    () =>
      tabOrder.map((path) => {
        if (isDraftTabId(path)) {
          return {
            path,
            displayName: t("tabs.newTab"),
            dirty: false,
            conflict: false,
            isDraft: true,
          };
        }
        const tab = tabs[path];
        return {
          path,
          displayName: noteDisplayName(path),
          dirty: tab?.dirty ?? false,
          conflict: tab?.conflict ?? false,
        };
      }),
    [t, tabOrder, tabs],
  );

  const recentSearchHits = useMemo(
    () => buildRecentSearchHits(tree, 30),
    [tree],
  );
  const hasFolders = useMemo(
    () => tree.some((node) => node.kind === "folder"),
    [tree],
  );

  // Avoid flashing the welcome screen while initial bootstrap resolves the last opened vault.
  if (!vaultInfo && bootstrapping) {
    return <div className="h-screen bg-background" />;
  }

  // Welcome screen when no folder is open.
  if (!vaultInfo) {
    return (
      <ActionTooltipProvider>
        <div className="relative flex h-screen flex-col items-center justify-center gap-6 bg-background px-6 text-foreground">
          {settingsOpen && (
            <SettingsModal
              preferences={preferences}
              updater={updaterState}
              onUpdate={updatePreferences}
              onReset={resetPreferences}
              onCheckForUpdates={handleCheckForUpdates}
              onInstallUpdate={handleInstallUpdate}
              onOpenReleasePage={handleOpenReleasePage}
              onClose={() => setSettingsOpen(false)}
            />
          )}
          {IS_MAC_OVERLAY && (
            <div
              data-tauri-drag-region
              className="print-hide fixed inset-x-0 top-0 z-10 h-10"
            />
          )}
          <div className="absolute top-1.5 right-3 z-20 flex items-center gap-1">
            <ThemePicker
              preference={themePref}
              activePreset={activeTheme}
              onSelectTheme={handleSelectTheme}
              onToggleFollowSystem={handleToggleFollowSystem}
            />
            <ActionTooltip
              label={t("app.preferences")}
              shortcut={IS_MAC ? "⌘," : "Ctrl+,"}
              align="end"
            >
              <Button
                variant="ghost"
                size="icon"
                className={HEADER_ICON_BTN_CLASS}
                aria-label={t("app.preferences")}
                onClick={() => setSettingsOpen(true)}
              >
                <Settings className="size-4" />
              </Button>
            </ActionTooltip>
          </div>
          <div className="flex flex-col items-center gap-3 text-center">
            <img
              src="/logo.svg"
              alt={t("app.brand")}
              className="size-16 rounded-2xl shadow-sm"
            />
            <h1 className="text-xl font-semibold tracking-tight">
              {t("app.brand")}
            </h1>
            <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
              {t("app.welcomeTagline")}
            </p>
          </div>

          <Button onClick={() => void pickFolder()} className="gap-2">
            <FolderOpen className="size-4" />
            {t("app.openFolder")}
          </Button>

          {recentVaults.length > 0 && (
            <div className="w-full max-w-sm space-y-1.5">
              <p className="px-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                {t("app.recentFolders")}
              </p>
              <div className="rounded-lg border bg-card/50 p-1">
                {recentVaults.map((path) => (
                  <button
                    key={path}
                    type="button"
                    onClick={() => void openVault(path)}
                    className="flex w-full flex-col rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent"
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
      </ActionTooltipProvider>
    );
  }

  const breadcrumbs = activeDoc ? activeDoc.path.split("/") : [];

  return (
    <ActionTooltipProvider>
      <div className="relative flex h-screen overflow-hidden bg-background text-foreground">
        {searchOpen && (
          <SearchPalette
            initialHits={recentSearchHits}
            onOpen={(path, options) =>
              void openDocument(vaultInfo.path, path, options)
            }
            onClose={() => setSearchOpen(false)}
          />
        )}

        {settingsOpen && (
          <SettingsModal
            preferences={preferences}
            updater={updaterState}
            onUpdate={updatePreferences}
            onReset={resetPreferences}
            onCheckForUpdates={handleCheckForUpdates}
            onInstallUpdate={handleInstallUpdate}
            onOpenReleasePage={handleOpenReleasePage}
            onClose={() => setSettingsOpen(false)}
          />
        )}

        {pendingDelete && (
          <DeleteConfirmDialog
            key={pendingDelete.path}
            target={pendingDelete}
            deleting={deletingEntry}
            onConfirm={() => void confirmDeleteEntry()}
            onCancel={() => {
              if (!deletingEntry) setPendingDelete(null);
            }}
          />
        )}

        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className="print-hide pointer-events-none fixed bottom-4 left-1/2 z-[65] -translate-x-1/2 rounded-lg border bg-popover/95 px-3.5 py-2 text-xs text-popover-foreground shadow-lg backdrop-blur-xs"
          >
            {toastMessage}
          </div>
        )}

        {!zenMode && sidebarOpen && (
          <aside
            style={{ width: sidebarWidth }}
            className="relative z-40 flex shrink-0 flex-col border-r bg-sidebar select-none"
          >
            <div
              data-tauri-drag-region="deep"
              className={cn(
                "flex h-10 items-center gap-1 border-b pr-2",
                hasTrafficLightInset ? "justify-end pl-20" : "pl-2",
              )}
            >
              {!hasTrafficLightInset && (
                <VaultSwitcher
                  current={vaultInfo}
                  recentVaults={recentVaults}
                  onSwitchVault={(targetPath) => void openVault(targetPath)}
                  onPickFolder={() => void pickFolder()}
                  onRevealCurrent={() => {
                    void vaultApi
                      .revealEntry(vaultInfo.path)
                      .catch((err) => setError(String(err)));
                  }}
                />
              )}
              <ActionTooltip
                label={t("app.newNote")}
                shortcut={IS_MAC ? "⌘N" : "Ctrl+N"}
              >
                <Button
                  variant="ghost"
                  size="icon"
                  className={SIDEBAR_ICON_BTN_CLASS}
                  aria-label={t("app.newNote")}
                  onClick={() =>
                    setInlineCreate({ parentDir: "", kind: "file" })
                  }
                >
                  <FilePlus className="size-3.5" />
                </Button>
              </ActionTooltip>
              <ActionTooltip label={t("app.newFolder")}>
                <Button
                  variant="ghost"
                  size="icon"
                  className={SIDEBAR_ICON_BTN_CLASS}
                  aria-label={t("app.newFolder")}
                  onClick={() =>
                    setInlineCreate({ parentDir: "", kind: "folder" })
                  }
                >
                  <FolderPlus className="size-3.5" />
                </Button>
              </ActionTooltip>
              <ActionTooltip
                label={
                  anyFolderExpanded
                    ? t("app.collapseAllFolders")
                    : t("app.expandAllFolders")
                }
                disabled={!hasFolders}
              >
                <Button
                  variant="ghost"
                  size="icon"
                  className={SIDEBAR_ICON_BTN_CLASS}
                  disabled={!hasFolders}
                  aria-label={
                    anyFolderExpanded
                      ? t("app.collapseAllFolders")
                      : t("app.expandAllFolders")
                  }
                  onClick={() => {
                    if (anyFolderExpanded) {
                      fileTreeRef.current?.collapseAll();
                    } else {
                      fileTreeRef.current?.expandAll();
                    }
                  }}
                >
                  {anyFolderExpanded ? (
                    <ChevronsDownUp className="size-3.5" />
                  ) : (
                    <ChevronsUpDown className="size-3.5" />
                  )}
                </Button>
              </ActionTooltip>
            </div>

            <div className="space-y-1.5 px-2 pt-2 pb-1">
              {hasTrafficLightInset && (
                <VaultSwitcher
                  current={vaultInfo}
                  recentVaults={recentVaults}
                  fullWidth
                  onSwitchVault={(targetPath) => void openVault(targetPath)}
                  onPickFolder={() => void pickFolder()}
                  onRevealCurrent={() => {
                    void vaultApi
                      .revealEntry(vaultInfo.path)
                      .catch((err) => setError(String(err)));
                  }}
                />
              )}
              <ActionTooltip
                label={t("app.searchNotesTooltip")}
                shortcut={IS_MAC ? "⌘K" : "Ctrl+K"}
              >
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  className="group flex w-full items-center gap-2 rounded-md border bg-background/70 px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-sidebar-ring/35 hover:bg-background hover:text-foreground active:bg-sidebar-accent/50"
                >
                  <Search className="size-3.5 transition-colors group-hover:text-foreground" />
                  <span className="flex-1 text-left">
                    {t("app.searchNotes")}
                  </span>
                  <kbd className="rounded bg-muted px-1 py-0.5 text-[10px]">
                    {IS_MAC ? "⌘K" : "Ctrl+K"}
                  </kbd>
                </button>
              </ActionTooltip>
            </div>

            <FileTree
              ref={fileTreeRef}
              key={vaultInfo.path}
              nodes={tree}
              activePath={pendingOpenPath ?? activeDoc?.path ?? null}
              inlineCreate={inlineCreate}
              onAnyExpandedChange={setAnyFolderExpanded}
              onCancelCreate={() => setInlineCreate(null)}
              onCommitCreate={(parentDir, kind, name) =>
                void handleCommitCreate(parentDir, kind, name)
              }
              onSelectFile={(path, options) =>
                void openDocument(vaultInfo.path, path, options)
              }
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
                requestDeleteEntry(path, name, isFolder)
              }
              onReveal={(path) => {
                void vaultApi
                  .revealEntry(vaultInfo.path, path)
                  .catch((err) => setError(String(err)));
              }}
            />

            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("app.resizeSidebar")}
              title={t("app.resizeSidebarTitle")}
              onMouseDown={(event) => {
                event.preventDefault();
                setResizingSidebar(true);
              }}
              onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
              className={cn(
                "print-hide absolute top-0 right-[-2px] bottom-0 z-30 w-1 cursor-col-resize transition-colors hover:bg-primary/45",
                resizingSidebar && "bg-primary/60",
              )}
            />
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {!zenMode && (
            <header
              data-tauri-drag-region="deep"
              className={cn(
                "relative z-50 flex h-10 shrink-0 items-center justify-between gap-2 bg-[var(--tabbar)] pr-3",
                hasTrafficLightInset && !sidebarOpen ? "pl-20" : "pl-2",
              )}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-px bg-[var(--tabbar-border)]"
              />

              <div className="flex h-full min-w-0 flex-1 items-center">
                <ActionTooltip
                  label={t("app.toggleSidebar")}
                  shortcut={IS_MAC ? "⌘\\" : "Ctrl+\\"}
                  align="start"
                >
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn("relative z-20", HEADER_ICON_BTN_CLASS)}
                    aria-label={t("app.toggleSidebar")}
                    onClick={() => setSidebarOpen((open) => !open)}
                  >
                    <PanelLeft className="size-4" />
                  </Button>
                </ActionTooltip>

                {tabBarItems.length > 0 ? (
                  <TabBar
                    tabs={tabBarItems}
                    activePath={activeTabPath}
                    isMac={IS_MAC}
                    onSelect={(path) => void activateTab(path)}
                    onClose={(path) => void closeTab(path)}
                    onNewTab={() => void openNewBlankTab()}
                  />
                ) : (
                  <div className="relative z-20 flex items-center gap-1 pl-2">
                    <span className="truncate text-xs text-muted-foreground">
                      {vaultInfo.name}
                    </span>
                    <ActionTooltip
                      label={t("tabs.newTabTooltip")}
                      shortcut={IS_MAC ? "⌘T" : "Ctrl+T"}
                    >
                      <Button
                        variant="ghost"
                        size="icon"
                        className={HEADER_ICON_BTN_CLASS}
                        aria-label={t("tabs.newTabTooltip")}
                        onClick={() => void openNewBlankTab()}
                      >
                        <Plus className="size-4" />
                      </Button>
                    </ActionTooltip>
                  </div>
                )}
              </div>

              <div className="relative z-20 flex shrink-0 items-center gap-1.5">
                {activeDoc && (
                  <div
                    role="tablist"
                    aria-label={t("app.viewMode")}
                    className="flex items-center rounded-lg border border-[var(--tabbar-border)] bg-background/40 p-0.5 text-xs dark:bg-white/[0.04]"
                  >
                    <ActionTooltip
                      label={t("app.editViewTooltip")}
                      shortcut={IS_MAC ? "⌘/" : "Ctrl+/"}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === "edit"}
                        onClick={() => switchMode("edit")}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                          viewMode === "edit"
                            ? "bg-background font-medium text-foreground shadow-xs"
                            : "text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-white/[0.06]",
                        )}
                      >
                        <Pencil className="size-3.5" />
                        <span>{t("app.edit")}</span>
                      </button>
                    </ActionTooltip>
                    <ActionTooltip
                      label={t("app.sourceViewTooltip")}
                      shortcut={IS_MAC ? "⌘/" : "Ctrl+/"}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === "source"}
                        onClick={() => switchMode("source")}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                          viewMode === "source"
                            ? "bg-background font-medium text-foreground shadow-xs"
                            : "text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-white/[0.06]",
                        )}
                      >
                        <Code2 className="size-3.5" />
                        <span>{t("app.source")}</span>
                      </button>
                    </ActionTooltip>
                  </div>
                )}

                {activeDoc && (
                  <>
                    <ActionTooltip
                      label={
                        noteLocked
                          ? t("app.unlockNoteTooltip")
                          : t("app.lockNoteTooltip")
                      }
                      shortcut={IS_MAC ? "⇧⌘L" : "Ctrl+Shift+L"}
                    >
                      <Button
                        variant={noteLocked ? "secondary" : "ghost"}
                        size="icon"
                        className={cn(
                          "size-7 transition-colors",
                          noteLocked
                            ? "text-primary"
                            : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
                        )}
                        aria-label={
                          noteLocked ? t("app.unlockNote") : t("app.lockNote")
                        }
                        aria-pressed={noteLocked}
                        onClick={() => setNoteLocked((locked) => !locked)}
                      >
                        {noteLocked ? (
                          <Lock className="size-3.5" />
                        ) : (
                          <LockOpen className="size-3.5" />
                        )}
                      </Button>
                    </ActionTooltip>
                    <ActionTooltip
                      label={t("app.toggleOutline")}
                      shortcut={IS_MAC ? "⇧⌘O" : "Ctrl+Shift+O"}
                    >
                      <Button
                        variant={outlineOpen ? "secondary" : "ghost"}
                        size="icon"
                        className={cn(
                          "size-7 transition-colors",
                          outlineOpen
                            ? "text-foreground"
                            : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
                        )}
                        aria-label={t("app.toggleOutline")}
                        onClick={() => setOutlineOpen((open) => !open)}
                      >
                        <ListTree className="size-4" />
                      </Button>
                    </ActionTooltip>
                    <ActionTooltip
                      label={t("app.expandEditor")}
                      shortcut={IS_MAC ? "⇧⌘↵" : "Ctrl+Shift+Enter"}
                    >
                      <Button
                        variant="ghost"
                        size="icon"
                        className={HEADER_ICON_BTN_CLASS}
                        aria-label={t("app.expandEditor")}
                        onClick={toggleZenMode}
                      >
                        <Maximize2 className="size-3.5" />
                      </Button>
                    </ActionTooltip>
                    <NoteActionsMenu
                      canCopyRichText={viewMode !== "source"}
                      canToggleFocus={viewMode === "edit" && !noteLocked}
                      canEditNote={!noteLocked}
                      typewriterFocus={preferences.typewriterFocus}
                      onToggleTypewriterFocus={() =>
                        updatePreferences({
                          typewriterFocus: !preferences.typewriterFocus,
                        })
                      }
                      onCopyRichText={handleCopyRichText}
                      onCopyMarkdown={handleCopyMarkdown}
                      onFormatCjkSpacing={handleFormatCjkSpacing}
                      onPrintPdf={handlePrintPdf}
                    />
                  </>
                )}

                <ThemePicker
                  preference={themePref}
                  activePreset={activeTheme}
                  onSelectTheme={handleSelectTheme}
                  onToggleFollowSystem={handleToggleFollowSystem}
                />

                <ActionTooltip
                  label={t("app.preferences")}
                  shortcut={IS_MAC ? "⌘," : "Ctrl+,"}
                  align="end"
                >
                  <Button
                    variant={settingsOpen ? "secondary" : "ghost"}
                    size="icon"
                    className={cn(
                      "size-7 transition-colors",
                      settingsOpen
                        ? "text-foreground"
                        : "text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground active:bg-foreground/[0.12] dark:hover:bg-foreground/[0.10] dark:active:bg-foreground/[0.14]",
                    )}
                    aria-label={t("app.preferences")}
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Settings className="size-4" />
                  </Button>
                </ActionTooltip>
              </div>
            </header>
          )}

          {zenMode && activeDoc && (
            <>
              {IS_MAC_OVERLAY && (
                <div
                  data-tauri-drag-region
                  className="print-hide fixed top-0 right-56 left-0 z-30 h-9"
                />
              )}
              <div className="print-hide fixed top-3 right-4 z-40 flex items-center gap-1.5 rounded-lg border bg-popover/90 px-2 py-1 text-xs opacity-25 shadow-sm backdrop-blur-xs transition-opacity hover:opacity-100 focus-within:opacity-100">
                <ActionTooltip
                  label={
                    noteLocked
                      ? t("app.unlockNoteTooltip")
                      : t("app.lockNoteTooltip")
                  }
                  shortcut={IS_MAC ? "⇧⌘L" : "Ctrl+Shift+L"}
                >
                  <button
                    type="button"
                    aria-pressed={noteLocked}
                    onClick={() => setNoteLocked((locked) => !locked)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                      noteLocked && "bg-accent text-accent-foreground",
                    )}
                  >
                    {noteLocked ? (
                      <>
                        <Lock className="size-3" />
                        <span>{t("app.locked")}</span>
                      </>
                    ) : (
                      <>
                        <LockOpen className="size-3" />
                        <span>{t("app.unlocked")}</span>
                      </>
                    )}
                  </button>
                </ActionTooltip>
                {viewMode === "edit" && !noteLocked && (
                  <>
                    <div className="h-3.5 w-px bg-border" />
                    <ActionTooltip
                      label={t("app.focusTooltip")}
                      shortcut={IS_MAC ? "⇧⌘T" : "Ctrl+Shift+T"}
                    >
                      <button
                        type="button"
                        aria-pressed={preferences.typewriterFocus}
                        onClick={() =>
                          updatePreferences({
                            typewriterFocus: !preferences.typewriterFocus,
                          })
                        }
                        className={cn(
                          "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                          preferences.typewriterFocus &&
                            "bg-accent text-accent-foreground",
                        )}
                      >
                        <Focus className="size-3" />
                        <span>{t("app.focus")}</span>
                      </button>
                    </ActionTooltip>
                  </>
                )}
                <div className="h-3.5 w-px bg-border" />
                <ActionTooltip
                  label={t("app.exitExpandedTooltip")}
                  shortcut="Esc"
                  align="end"
                >
                  <button
                    type="button"
                    onClick={toggleZenMode}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <Minimize2 className="size-3" />
                    <span>{t("app.exit")}</span>
                  </button>
                </ActionTooltip>
              </div>
            </>
          )}

          {!zenMode && (
            <UpdateBanner
              state={updaterState}
              onInstall={handleInstallUpdate}
              onDownloadPage={handleOpenReleasePage}
              onDismiss={handleDismissUpdateBanner}
            />
          )}

          {error && (
            <div className="print-hide flex items-center justify-between gap-3 border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="shrink-0 font-medium underline"
              >
                {t("common.dismiss")}
              </button>
            </div>
          )}

          {activeDoc?.conflict && (
            <div className="print-hide flex items-center justify-between gap-3 border-b bg-amber-500/15 px-4 py-2 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="size-4 shrink-0" />
                <span>{t("app.conflictBanner")}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => void reloadActiveFromDisk()}
                >
                  {t("app.reloadFromDisk")}
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => void overwriteDiskWithLocal()}
                >
                  {t("app.keepMyEdits")}
                </Button>
              </div>
            </div>
          )}

          <div className="flex min-h-0 flex-1">
            <main className="min-w-0 flex-1">
              {activeDoc ? (
                <ErrorBoundary
                  resetKey={`${vaultInfo.path}:${activeDoc.path}:${viewMode}`}
                  title={t("errorBoundary.noteTitle")}
                  description={t("errorBoundary.noteDescription")}
                  actionLabel={
                    viewMode !== "source"
                      ? t("errorBoundary.openInSource")
                      : undefined
                  }
                  onAction={
                    viewMode !== "source"
                      ? () => switchMode("source")
                      : undefined
                  }
                >
                  {viewMode === "source" ? (
                    <Suspense fallback={null}>
                      <SourceEditor
                        key={`${vaultInfo.path}:${activeDoc.path}`}
                        value={activeDoc.rawMarkdown}
                        lineEnding={activeDoc.lineEnding}
                        typographyKey={`${preferences.fontSize}:${preferences.lineHeight}:${preferences.pageWidth}`}
                        editable={!noteLocked}
                        onChange={handleSourceChange}
                      />
                    </Suspense>
                  ) : (
                    <MdEditor
                      ref={editorRef}
                      docKey={`${vaultInfo.path}:${activeDoc.path}`}
                      defaultValue={activeDoc.doc}
                      externalRevision={activeDoc.externalRevision}
                      externalValue={activeDoc.doc}
                      editable={!noteLocked}
                      showStats={preferences.showStats}
                      smartTypography={preferences.smartTypography}
                      autoCjkSpacing={preferences.autoCjkSpacing}
                      enableSlashMenu={preferences.enableSlashMenu}
                      focusMode={preferences.typewriterFocus}
                      readingMinutes={readingStats?.readingMinutes}
                      onChange={handleEditorChange}
                      onActiveHeadingChange={setActiveHeadingIdx}
                      uploadImage={uploadImage}
                      resolveAssetSrc={resolveAssetSrc}
                      onOpenLink={handleOpenRelativeLink}
                      topSlot={
                        <>
                          {!zenMode && breadcrumbs.length > 1 && (
                            <div
                              data-slot="note-breadcrumbs"
                              className={cn(
                                "print-hide inkstone-prose-measure mx-auto flex items-center gap-1.5 px-8 pt-6 text-xs text-muted-foreground/80",
                                activeDoc.rawFrontmatter === null && "-mb-5",
                              )}
                            >
                              {breadcrumbs.map((segment, index) => (
                                <span
                                  key={`${segment}-${index}`}
                                  className="flex min-w-0 items-center gap-1.5"
                                >
                                  {index > 0 && (
                                    <span className="opacity-45">/</span>
                                  )}
                                  <span className="truncate">{segment}</span>
                                </span>
                              ))}
                            </div>
                          )}
                          <FrontmatterBar
                            key={activeDoc.path}
                            data={activeDoc.frontmatterData}
                            hasRawFrontmatter={
                              activeDoc.rawFrontmatter !== null
                            }
                            parseError={activeDoc.frontmatterError}
                            compactTop={!zenMode && breadcrumbs.length > 1}
                            onEditInSource={() => switchMode("source")}
                          />
                        </>
                      }
                    />
                  )}
                </ErrorBoundary>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
                  <img
                    src="/logo.svg"
                    alt={t("app.brand")}
                    className="size-14 rounded-2xl opacity-85"
                  />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-foreground">
                      {t("app.emptyStateTitle")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("app.emptyStateHint", {
                        shortcut: IS_MAC ? "⌘K" : "Ctrl+K",
                      })}
                    </p>
                  </div>
                  <Button
                    onClick={() => {
                      setSidebarOpen(true);
                      setInlineCreate({ parentDir: "", kind: "file" });
                    }}
                  >
                    <FilePlus className="size-4" />
                    {t("app.newNote")}
                  </Button>
                </div>
              )}
            </main>

            {!zenMode && activeDoc && outlineOpen && (
              <ErrorBoundary
                resetKey={`${vaultInfo.path}:${activeDoc.path}:outline`}
                title={t("errorBoundary.outlineTitle")}
                description={t("errorBoundary.outlineDescription")}
              >
                <OutlinePanel
                  headings={headings}
                  activeIndex={activeHeadingIdx}
                  onSelect={(idx) => {
                    if (viewMode === "source") {
                      switchMode("edit");
                      setTimeout(
                        () => editorRef.current?.scrollToHeading(idx),
                        50,
                      );
                    } else {
                      editorRef.current?.scrollToHeading(idx);
                    }
                  }}
                />
              </ErrorBoundary>
            )}
          </div>
        </div>
      </div>
    </ActionTooltipProvider>
  );
}

export default App;
