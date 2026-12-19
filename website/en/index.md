---
layout: home

hero:
  name: "Inkstone"
  text: "WYSIWYG Comfort. Surgical Git Hygiene."
  tagline: "A local-first desktop Markdown knowledge base built strictly on real folders and plain .md files — zero hidden metadata, block-level diff preservation, and native harmony with Git and AI agents."
  image:
    src: /logo.svg
    alt: Inkstone
  actions:
    - theme: brand
      text: Download Free
      link: /en/download
    - theme: alt
      text: Editor Craft & Philosophy
      link: /en/guide/why-inkstone
    - theme: alt
      text: GitHub
      link: https://github.com/hstarorg/Inkstone

features:
  - title: Block-Level Minimal Git Diffs
    details: Most WYSIWYG editors rewrite your entire Markdown file on save. Inkstone's custom remark (mdast) engine slices untouched blocks back byte-for-byte via LCS matching, keeping git diff razor-sharp.
  - title: True Zero-Intrusion Vaults
    details: Open any existing folder, Git repo, or AI agent workspace. Zero .inkstone/ folders, zero SQLite files, zero custom trash directories — reading or switching tabs never touches disk.
  - title: Instant Edit ↔ Source ↔ Lock
    details: Per-tab ProseMirror & CodeMirror 6 states stay cached in memory with independent undo stacks and scroll-ratio sync. Toggle Read-Only Lock in place with zero DOM jump.
  - title: Native AI Safety Net & Time Machine
    details: Rust filesystem watcher detects external AI or Git edits in milliseconds, snapshots files automatically before hot-reloading, and offers word-level diffs, rename tracking, and .zip backups.
---

<script setup lang="ts">
import { withBase } from "vitepress";
</script>

<div class="ink-showcase">

<div class="ink-section-header">
  <span class="ink-eyebrow">Paper &amp; Ink Workspace</span>
  <h2>Crafted for Deep Reading and Focused Writing</h2>
  <p>Four high-contrast paper-and-ink themes (Xuan Paper, Porcelain, Inkstone, Sumi Night) unify prose typography, code cards, and workspace chrome.</p>
</div>

<div class="ink-preview-grid">
  <div class="ink-preview-card">
    <img :src="withBase('/screenshots/workspace-light.png')" alt="Xuan Paper Light Workspace" />
    <div class="ink-preview-caption">
      <strong>Xuan Paper (Light)</strong> — Warm unbleached rice paper with live WYSIWYG typography, outline tracking, and multi-tab disambiguation.
    </div>
  </div>
  <div class="ink-preview-card">
    <img :src="withBase('/screenshots/history-diff-dark.png')" alt="Inkstone Dark Version History Diff" />
    <div class="ink-preview-caption">
      <strong>Inkstone (Dark)</strong> — Zero-dependency local version history with inline word-level red/green diffs and one-click atomic rollback.
    </div>
  </div>
</div>

<div class="ink-section-header">
  <span class="ink-eyebrow">Under the Hood</span>
  <h2>Where Inkstone Outperforms Mainstream Editors</h2>
  <p>We refused black-box Markdown serializers and WebView rough edges, engineering the details writers and developers feel every day.</p>
</div>

<div class="ink-craft-grid">
  <div class="ink-craft-card">
    <span class="ink-craft-tag">01 · LOSSLESS FIDELITY</span>
    <h3>Markdown as a First-Class Engineering Contract</h3>
    <p>No formatting drift, no silent data loss, and no escaping inflation when collaborating with Git or external tools.</p>
    <ul class="ink-craft-list">
      <li><strong>LCS Untouched-Block Preservation</strong>: Edit one paragraph and every other list marker (<code>*</code> vs <code>-</code>), blank line, and indentation stays byte-identical.</li>
      <li><strong>Byte-Exact YAML Frontmatter</strong>: Isolated before parsing and spliced back untouched, preserving key order and YAML comments.</li>
      <li><strong>Zero Silent Drops</strong>: HTML comments and custom blocks survive intact via dedicated raw preservation nodes, enforced by 26+ CI golden round-trip tests (<code>md1 === md2</code>).</li>
    </ul>
  </div>

  <div class="ink-craft-card">
    <span class="ink-craft-tag">02 · SEAMLESS DUAL-ENGINE</span>
    <h3>Zero-Shift Session Cache Across Views &amp; Tabs</h3>
    <p>Fluidly move between visual writing, raw inspection, and distraction-free reading without losing your place.</p>
    <ul class="ink-craft-list">
      <li><strong>In-Memory State Retention</strong>: Switching tabs preserves your exact cursor selection, scroll offset, and undo/redo history in both WYSIWYG and Source views.</li>
      <li><strong>Proportional Scroll Sync</strong>: Toggle between Tiptap WYSIWYG and CodeMirror 6 Source mode and land right where you were reading.</li>
      <li><strong>Zero-Jitter Read-Only Lock</strong>: One click blocks accidental keystrokes while unlocking direct link navigation and image lightbox zoom.</li>
    </ul>
  </div>

  <div class="ink-craft-card">
    <span class="ink-craft-tag">03 · TACTILE WRITING POLISH</span>
    <h3>Deep CJK, WebKit &amp; Technical Writing Refinements</h3>
    <p>Polished specifically for bilingual technical writers where generic browser-based editors fall apart.</p>
    <ul class="ink-craft-list">
      <li><strong>IME-Safe CJK Auto-Spacing</strong>: Inserts exact single-character offsets after IME composition without jumping your cursor to the end of the line, automatically skipping links and inline code.</li>
      <li><strong>Pinyin &amp; Bilingual Slash Menu</strong>: Trigger blocks with English, Chinese, or Pinyin aliases (e.g. <code>/table</code>, <code>/biaoge</code>, or <code>/bg</code>).</li>
      <li><strong>Nested Inline Code &amp; Scoped Code Blocks</strong>: Supports <code>[`code`](url)</code> and <code>**`code`**</code>, lazy-loaded syntax grammars, fenced code cards in Source view, and two-stage <code>Cmd/Ctrl+A</code> (select block first, document second).</li>
      <li><strong>Damped Typewriter Glide</strong>: Physics-smoothed <code>requestAnimationFrame</code> cursor centering that yields immediately on wheel or pointer input.</li>
    </ul>
  </div>

  <div class="ink-craft-card">
    <span class="ink-craft-tag">04 · AI-ERA COLLABORATION</span>
    <h3>Built to Share a Folder with Claude, Cursor &amp; Git</h3>
    <p>Let external AI agents refactor your Markdown directory while you read and edit with complete confidence.</p>
    <ul class="ink-craft-list">
      <li><strong>Pre-AI Snapshot Protection</strong>: Clean tabs hot-reload silently when an external agent edits disk — after automatically archiving the pre-edit version in local history.</li>
      <li><strong>3-Tier Rename &amp; Move Resilience</strong>: Tracks history across in-app moves, external file renames (via SHA-256 content matching), and even whole-vault folder moves (via OS directory inode/FileID) with zero hidden ID files.</li>
      <li><strong> Pure Rust In-Memory Search</strong>: Instant <code>Cmd/Ctrl+K</code> fuzzy file switching and full-text snippet search (including 1–2 character CJK queries) with zero SQLite overhead.</li>
    </ul>
  </div>
</div>

</div>

## How Inkstone Compares

| Capability                | Typical Rich-Text / Block Editors                 | Heavy PKM Suites                                   | Inkstone                                                    |
| ------------------------- | ------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------- |
| **On-Disk Format**        | Proprietary DB or noisy full-file rewrites        | Plain `.md` + `.obsidian/` hidden config & caches  | **100% pure `.md` + zero hidden files in vault**            |
| **Editing 1 Line in Git** | Reformats bullets, spacing & escapes across file  | Clean in raw text, inconsistent in WYSIWYG plugins | **LCS untouched-block preservation + CRLF/LF retention**    |
| **YAML Frontmatter**      | Often stripped or reformatted                     | Re-serialized when edited                          | **Byte-exact preservation (comments & indentation intact)** |
| **External AI Edits**     | Import/export required or silent overwrites       | Reloads file, requires Git/plugins for pre-AI diff | **Auto-snapshots before external reload + word-level Diff** |
| **Code & CJK Polish**     | Breaks `[`code`](url)` or jumps cursor during IME | Native caret quirks / plugin fragmentation         | **Nested code marks, IME-safe spacing, 2-stage `Cmd+A`**    |

Read the full technical breakdown in **[Why Inkstone & Editor Craft →](/en/guide/why-inkstone)**
