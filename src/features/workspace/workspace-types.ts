import type { JSONContent } from "@/components/md-editor";
import {
  parseMarkdownDocument,
  type BlockPreservationMap,
  type LineEnding,
} from "@/lib/markdown";
import type {
  DocPayload,
  FsChangedEvent,
  RemoveRecentVaultResult,
  TreeNode,
  VaultInfo,
  VaultSessionSnapshot,
  WriteResult,
} from "@/lib/vault";

export type ViewMode = "edit" | "source";

export interface InlineCreateTarget {
  parentDir: string;
  kind: "file" | "folder";
}

export interface DeleteEntryTarget {
  path: string;
  displayName: string;
  isFolder: boolean;
  isImage: boolean;
  nestedNoteCount: number;
  nestedImageCount: number;
  nestedFolderCount: number;
  hasUnsavedChanges: boolean;
}

export interface OpenTabState {
  path: string;
  contentHash: string;
  savedMarkdown: string;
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

export interface StartupMetrics {
  rustBootstrapMs: number | null;
  bootstrapResolvedMs: number | null;
  firstPaintMs: number | null;
}

export interface PendingSearchHighlight {
  path: string;
  term: string;
  seq: number;
}

export interface MissingLinkTarget {
  path: string;
}

export interface WorkspaceState {
  bootstrapping: boolean;
  vaultInfo: VaultInfo | null;
  recentVaults: string[];
  tree: TreeNode[];
  tabs: Record<string, OpenTabState>;
  tabOrder: string[];
  activeTabPath: string | null;
  pendingOpenPath: string | null;
  pendingSearchHighlight: PendingSearchHighlight | null;
  missingLinkTarget: MissingLinkTarget | null;
  viewMode: ViewMode;
  noteLocked: boolean;
  activeHeadingIdx: number;
  pendingDelete: DeleteEntryTarget | null;
  deletingEntry: boolean;
  error: string | null;
}

export interface VaultGateway {
  bootstrap(): Promise<VaultSessionSnapshot>;
  open(path: string): Promise<VaultSessionSnapshot>;
  create?(parentDir: string, name: string): Promise<VaultSessionSnapshot>;
  close?(): Promise<VaultSessionSnapshot>;
  recent(): Promise<string[]>;
  removeRecent?(path: string): Promise<RemoveRecentVaultResult>;
  revealVault?(path: string): Promise<void>;
  getLastDoc(vault: string): Promise<string | null>;
  setLastDoc(vault: string, path: string | null): Promise<void>;
  getOpenTabs(vault: string): Promise<string[]>;
  setOpenTabs(vault: string, paths: string[]): Promise<void>;
  listTree(vault: string): Promise<TreeNode[]>;
  readDoc(vault: string, path: string): Promise<DocPayload>;
  writeDoc(
    vault: string,
    path: string,
    content: string,
    expectedHash?: string | null,
  ): Promise<WriteResult>;
  createDoc(
    vault: string,
    path: string,
    initialContent?: string,
  ): Promise<DocPayload>;
  createFolder(vault: string, path: string): Promise<string>;
  renameEntry(vault: string, oldPath: string, newPath: string): Promise<string>;
  deleteEntry(vault: string, path: string): Promise<void>;
  revealEntry(vault: string, path?: string | null): Promise<void>;
  resolveEntryPath?(vault: string, path?: string | null): Promise<string>;
  saveAsset(
    vault: string,
    docPath: string,
    data: string,
    ext: string,
  ): Promise<string>;
  pasteClipboardAssets?(vault: string, docPath: string): Promise<string[]>;
  importAssetFiles?(
    vault: string,
    docPath: string,
    filePaths: string[],
  ): Promise<string[]>;
  onFsChanged(handler: (event: FsChangedEvent) => void): Promise<() => void>;
}

export function buildTabState(
  path: string,
  content: string,
  contentHash: string,
  externalRevision = 0,
): OpenTabState {
  const parsed = parseMarkdownDocument(content);
  return {
    path,
    contentHash,
    savedMarkdown: content,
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
