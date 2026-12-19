# Why Inkstone & Editor Craft

Inkstone is built on a simple conviction: **in the AI and Git era, plain `.md` files in real folders are the most durable knowledge medium ever created** — provided your editor treats them with surgical respect.

Below is a look at the engineering decisions that set Inkstone apart from typical WYSIWYG wrappers and heavy note-taking suites.

---

## 1. Block-Level Minimal Git Diffs (LCS Preservation)

### The Problem with Typical WYSIWYG Markdown Editors

Most rich-text Markdown editors parse an entire `.md` document into an internal tree and serialize the entire tree back on save. Fixing a single typo on line 40 often produces a 200-line `git diff` because the serializer normalized `* item` to `- item`, collapsed extra blank lines, or re-indented untouched tables.

### How Inkstone Solves It

Inkstone owns a custom **`remark` (`mdast`) ↔ `ProseMirror Doc`** bidirectional converter with **Longest Common Subsequence (LCS) block preservation**:

1. On load, Inkstone records the exact byte slice, leading/trailing whitespace, and inter-block separators of every top-level Markdown block.
2. On save, untouched blocks — even if you dragged and reordered paragraphs above them — are emitted **using their original raw text slices**, while original `CRLF` or `LF` line endings are preserved.
3. Only the specific block you actually edited is re-serialized.

```diff
  ---
  title: Architecture Notes
  # Hand-written YAML comments stay untouched!
  tags: [rust, markdown]
  ---

  * Existing list using asterisks stays with asterisks
  * Untouched spacing and formatting remain byte-identical

- Old paragraph before your edit.
+ Updated paragraph with surgical precision.
```

Furthermore, **Dirty-Only Write** guarantees that opening, reading, scrolling, or switching tabs never touches disk — `git status` remains 100% clean until you make an intentional edit.

---

## 2. Four Iron Laws of Markdown First-Class Citizenship

Every feature in Inkstone's Tiptap v3 editor is governed by four non-negotiable engineering invariants:

1. **Schema Locked to Pure Markdown**: Only nodes and marks cleanly expressible in CommonMark + GFM exist in the schema. Table cells are strictly constrained to single-line inline content (`inline*`) so tables can never be corrupted into unserializable multi-block HTML, and non-Markdown rich-text bloat (font colors, arbitrary alignments, multi-column layouts) is banned at the schema level.
2. **Strict YAML Frontmatter Isolation**: Frontmatter is split out before body parsing, rendered as a clean collapsible properties bar, and spliced back byte-for-byte when untouched.
3. **Zero Silent Data Loss**: Unrecognized Markdown extensions, inline HTML, and `<!-- HTML comments -->` are captured in dedicated `RawBlock` / `RawInline` preservation nodes — visible and editable when needed, hidden cleanly in Read-Only mode, and never silently stripped.
4. **CI Golden Corpus Idempotency**: Every build runs 26+ complex real-world `.md` documents through round-trip assertions enforcing strict idempotency:
   ```ts
   serialize(parse(serialize(parse(raw)))) === serialize(parse(raw));
   ```

---

## 3. Dual-Engine Session Cache & Zero-Shift Read-Only Lock

Instead of splitting the screen into cramped left/right panes, Inkstone unifies **Edit View (Tiptap WYSIWYG)**, **Source View (CodeMirror 6)**, and **Read-Only Lock**:

- **Per-Tab State Retention**: `EditorSessionCache` retains live ProseMirror and CodeMirror `EditorState` snapshots per open tab (strictly bounded to open tabs and evicted on close). Switching tabs preserves your cursor selection, scroll offset, and independent Undo/Redo stack.
- **Cross-View Proportional Scroll Sync**: Switching from Edit to Source (or back) maps your live scroll ratio so you land at the exact same passage.
- **Fenced Code Cards in Source Mode**: Even in raw Markdown mode, CodeMirror decorations render fenced code blocks as subtle bordered cards with syntax highlighting and custom-drawn cursors (avoiding macOS WebKit's oversized CJK caret bug).
- **Zero-Jitter Read-Only Lock**: Locking a note toggles editability in place without remounting the DOM — zero pixel jump, instant protection against stray keystrokes, one-click link opening, and full-screen image lightbox preview.

---

## 4. Tactile Polish for CJK & Technical Writers

Small daily frictions compound over thousands of words. Inkstone polishes the details generic editors overlook:

- **IME-Safe CJK Auto-Spacing**: Waits for `compositionend` (safe for Chinese/Japanese Pinyin & Kana input), computes exact single-space insertion offsets so **the cursor never jumps to the end of the paragraph**, and automatically skips inline `code` and `link` marks.
- **Bilingual & Pinyin Slash Menu**: Press `/` and filter blocks in English, Chinese, or Pinyin shorthand (e.g., `/table`, `/biaoge`, `/bg` for tables; `/callout`, `/tishi` for GitHub Alerts `> [!NOTE]`).
- **Composable Inline Code Marks**: Custom `MarkdownCode` mark configured with `excludes: ""` so real-world technical constructs like ``[`code`](https://...)`` and ``**`bold code`**`` survive schema validation intact.
- **Thoughtful Code Blocks**: On-demand lazy grammar loading for instant startup, multi-line `Tab` / `Shift-Tab` indentation, collapsible headers with line counts, and **two-stage `Cmd/Ctrl + A`** (first press selects only inside the active code block; second press selects the document).
- **Physics-Damped Typewriter Focus**: Smooth `requestAnimationFrame` exponential glide keeps the active line centered at 40% viewport height while typing, and yields immediately the moment you touch the mouse wheel or pointer.

---

## 5. Zero-Intrusion AI Collaboration & Local Time Machine

Inkstone does not bundle an opinionated LLM sidebar; instead, it makes your Markdown folder the safest place for external AI agents (Claude Code, Cursor, Codex, scripts) to work alongside you:

- **Zero Vault Pollution**: All preferences (`app_config_dir`), history snapshots (`app_data_dir/history`), and `.zip` backups (`app_data_dir/backups`) live outside your vault. Even deletions go straight to your **OS Trash / Recycle Bin**.
- **Pre-Reload AI Safety Snapshots**: A native Rust watcher (`notify`) monitors your vault. When an external AI agent rewrites a file on disk:
  - If your tab has **no unsaved edits**, Inkstone automatically snapshots the previous version into local history and hot-reloads the new content seamlessly.
  - If your tab has **unsaved edits**, Inkstone blocks silent overwrites and presents a clear conflict resolution banner.
- **Word-Level Diffs & 3-Tier Rename Tracking**: Powered by pure Rust (`similar`, zero Git or SQLite dependency), you can inspect inline red/green word-level diffs, roll back with one click, recover deleted notes, and retain history even when files or the entire vault folder are renamed externally (tracked via OS directory `inode` / NTFS `FileID` and SHA-256 content fingerprints).
