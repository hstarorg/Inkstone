import type { HistoryModalTab } from "@/features/history/history-controller";
import { ExternalStore } from "@/lib/store";
import type { FileTreeSortOrder } from "@/lib/tree-utils";
import type { InlineCreateTarget } from "@/features/workspace/workspace-types";

export const SIDEBAR_WIDTH_KEY = "inkstone:sidebar-width";
export const FILE_TREE_SORT_KEY = "inkstone:file-tree-sort";
export const DEFAULT_SIDEBAR_WIDTH = 256;
export const MIN_SIDEBAR_WIDTH = 180;
export const MAX_SIDEBAR_WIDTH = 440;

export interface LayoutState {
  sidebarOpen: boolean;
  sidebarWidth: number;
  resizingSidebar: boolean;
  outlineOpen: boolean;
  zenMode: boolean;
  searchOpen: boolean;
  historyOpen: boolean;
  historyInitialTab: HistoryModalTab;
  wechatExportOpen: boolean;
  vaultManagerOpen: boolean;
  anyFolderExpanded: boolean;
  fileTreeSort: FileTreeSortOrder;
  inlineCreate: InlineCreateTarget | null;
}

export interface LayoutControllerDeps {
  storage?: Pick<Storage, "getItem" | "setItem">;
}

export function clampSidebarWidth(value: number): number {
  return Math.min(
    MAX_SIDEBAR_WIDTH,
    Math.max(MIN_SIDEBAR_WIDTH, Math.round(value)),
  );
}

export function loadSidebarWidth(storage?: Pick<Storage, "getItem">): number {
  try {
    const target =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return DEFAULT_SIDEBAR_WIDTH;
    const raw = Number(target.getItem(SIDEBAR_WIDTH_KEY));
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

export function loadFileTreeSort(
  storage?: Pick<Storage, "getItem">,
): FileTreeSortOrder {
  try {
    const target =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    const raw = target?.getItem(FILE_TREE_SORT_KEY);
    if (raw === "modified" || raw === "name") {
      return raw;
    }
  } catch {
    // Ignore storage read errors.
  }
  return "name";
}

export class LayoutController extends ExternalStore<LayoutState> {
  readonly #storage?: Pick<Storage, "getItem" | "setItem">;
  #preZenPanels = { sidebar: true, outline: false };

  constructor(deps: LayoutControllerDeps = {}) {
    super({
      sidebarOpen: true,
      sidebarWidth: loadSidebarWidth(deps.storage),
      resizingSidebar: false,
      outlineOpen: false,
      zenMode: false,
      searchOpen: false,
      historyOpen: false,
      historyInitialTab: "document",
      wechatExportOpen: false,
      vaultManagerOpen: false,
      anyFolderExpanded: false,
      fileTreeSort: loadFileTreeSort(deps.storage),
      inlineCreate: null,
    });
    this.#storage = deps.storage;
  }

  setSidebarOpen = (open: boolean): void => {
    this.setState({ sidebarOpen: open });
  };

  toggleSidebar = (): void => {
    const current = this.getState();
    if (current.zenMode) {
      this.setState({
        zenMode: false,
        sidebarOpen: true,
        outlineOpen: this.#preZenPanels.outline,
      });
      return;
    }
    this.setState({ sidebarOpen: !current.sidebarOpen });
  };

  setSidebarWidth = (width: number): void => {
    const clamped = clampSidebarWidth(width);
    this.setState({ sidebarWidth: clamped });
    if (!this.getState().resizingSidebar) {
      this.#persistSidebarWidth(clamped);
    }
  };

  setResizingSidebar = (resizing: boolean): void => {
    const wasResizing = this.getState().resizingSidebar;
    this.setState({ resizingSidebar: resizing });
    if (wasResizing && !resizing) {
      this.#persistSidebarWidth(this.getState().sidebarWidth);
    }
  };

  setOutlineOpen = (open: boolean): void => {
    this.setState({ outlineOpen: open });
  };

  toggleOutline = (): void => {
    const current = this.getState();
    if (current.zenMode) {
      this.setState({
        zenMode: false,
        sidebarOpen: this.#preZenPanels.sidebar,
        outlineOpen: true,
      });
      return;
    }
    this.setState({ outlineOpen: !current.outlineOpen });
  };

  toggleZenMode = (): void => {
    const current = this.getState();
    if (!current.zenMode) {
      this.#preZenPanels = {
        sidebar: current.sidebarOpen,
        outline: current.outlineOpen,
      };
      this.setState({ zenMode: true });
    } else {
      this.setState({
        zenMode: false,
        sidebarOpen: this.#preZenPanels.sidebar,
        outlineOpen: this.#preZenPanels.outline,
      });
    }
  };

  exitZenModeSilently = (): void => {
    if (this.getState().zenMode) {
      this.setState({ zenMode: false });
    }
  };

  setSearchOpen = (open: boolean): void => {
    this.setState({ searchOpen: open });
  };

  toggleSearchOpen = (): void => {
    this.setState({ searchOpen: !this.getState().searchOpen });
  };

  openHistory = (tab: HistoryModalTab = "document"): void => {
    this.setState({ historyOpen: true, historyInitialTab: tab });
  };

  closeHistory = (): void => {
    this.setState({ historyOpen: false });
  };

  toggleHistory = (defaultTab: HistoryModalTab = "document"): void => {
    const currentlyOpen = this.getState().historyOpen;
    this.setState({
      historyOpen: !currentlyOpen,
      ...(!currentlyOpen ? { historyInitialTab: defaultTab } : {}),
    });
  };

  openWeChatExport = (): void => {
    this.setState({ wechatExportOpen: true });
  };

  closeWeChatExport = (): void => {
    this.setState({ wechatExportOpen: false });
  };

  toggleWeChatExport = (): void => {
    this.setState({ wechatExportOpen: !this.getState().wechatExportOpen });
  };

  openVaultManager = (): void => {
    this.setState({ vaultManagerOpen: true });
  };

  closeVaultManager = (): void => {
    this.setState({ vaultManagerOpen: false });
  };

  setAnyFolderExpanded = (expanded: boolean): void => {
    this.setState({ anyFolderExpanded: expanded });
  };

  setFileTreeSort = (sortOrder: FileTreeSortOrder): void => {
    if (this.getState().fileTreeSort === sortOrder) return;
    this.setState({ fileTreeSort: sortOrder });
    try {
      const target =
        this.#storage ??
        (typeof localStorage !== "undefined" ? localStorage : null);
      target?.setItem(FILE_TREE_SORT_KEY, sortOrder);
    } catch {
      // Ignore storage write errors.
    }
  };

  toggleFileTreeSort = (): void => {
    this.setFileTreeSort(
      this.getState().fileTreeSort === "name" ? "modified" : "name",
    );
  };

  setInlineCreate = (inlineCreate: InlineCreateTarget | null): void => {
    this.setState({ inlineCreate });
  };

  startCreateNoteFromShortcut = (parentDir = ""): void => {
    this.setState({
      zenMode: false,
      sidebarOpen: true,
      inlineCreate: { parentDir, kind: "file" },
    });
  };

  dispose = (): void => {
    this.clearListeners();
  };

  #persistSidebarWidth(width: number): void {
    try {
      const target =
        this.#storage ??
        (typeof localStorage !== "undefined" ? localStorage : null);
      target?.setItem(SIDEBAR_WIDTH_KEY, String(width));
    } catch {
      // Ignore storage write errors.
    }
  }
}
