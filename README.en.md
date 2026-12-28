# Inkstone · 砚台

[简体中文](./README.md) | English

> A minimalist, local-first desktop Markdown knowledge base built for the AI era — plain folders and `.md` files, zero vault intrusion, calm reading & writing, and native Git friendliness.

Inkstone treats a plain folder of `.md` files on your disk as the single source of truth — like a simplified Obsidian with zero hidden vault clutter. Open any existing Markdown directory (including Git repositories or AI agent workspaces), move fluidly between Typora-style WYSIWYG editing, raw Markdown source, and a zero-shift read-only lock, and let external editors, Git, and AI tools work directly on the exact same files.

## Screenshots

| Xuan Paper (Light) · WYSIWYG Workspace & Live Outline               | Inkstone (Dark) · Local Version History & Inline Word Diff                        |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| ![Inkstone Xuan Paper workspace](./docs/assets/workspace-light.png) | ![Inkstone dark version history inline diff](./docs/assets/history-diff-dark.png) |

## Core Principles

- **Zero-intrusion folder vaults** — open any folder directly; no `inkstone.json`, no `.inkstone/`, and no SQLite database inside your vault. App preferences live in the OS config directory, search runs purely in Rust memory, and deleted files move safely to the OS Trash.
- **Markdown as a first-class citizen** — Tiptap v3 powers the interactive editor while a custom `remark` (`mdast`) bidirectional converter owns `.md` I/O:
  - **Strictly locked schema**: restricted to standard CommonMark + GFM constructs (table cells limited to single-line inline content; no non-Markdown rich-text styling bloat).
  - **Verbatim frontmatter & unknown-syntax preservation**: YAML frontmatter is isolated into an unobtrusive read-only properties bar (hidden entirely on plain notes) and stitched back byte-for-byte on save, preserving comments and formatting; HTML comments and raw blocks survive untouched without silent data loss.
  - **Block-level minimal diffs & strict dirty-only writes**: untouched top-level blocks are sliced back verbatim to keep `git diff` minimal; opening, reading, or switching tabs never touches disk, keeping `git status` clean.
  - **Golden corpus round-trip gate**: enforced by a 26-document real-world Markdown golden suite (`md1 === md2`) in CI.
- **Focused reading & writing experience**:
  - Switch effortlessly between **Edit** (WYSIWYG, `/` slash menu, bubble toolbar, focus/typewriter mode, CJK auto-spacing, find & replace) and **Source** (CodeMirror 6 raw Markdown editor), paired with a zero-layout-shift **Read-only Lock** (accidental-edit protection, single-click link opening, code copy buttons, and image lightbox).
  - Ships with 4 high-contrast **paper-and-ink themes** (Light: _Xuan Paper_, _Porcelain_; Dark: _Inkstone_, _Sumi Night_) with system appearance sync, English & Simplified Chinese UI localization, multi-tab workspace, live outline panel, distraction-free expanded editor mode, and instant `Cmd/Ctrl+K` full-text search (English and 1–2 char CJK).
- **AI-tool, local time machine & backup friendly** — a Rust filesystem watcher detects external edits from AI agents, `git pull`, or other editors in real time, silently reloading clean tabs and surfacing a non-destructive conflict banner whenever you have unsaved local edits; built-in **zero-dependency local version history** (automatic pre-AI-edit snapshots, rename tracking, inline word-level Diff, one-click rollback, and deleted-note recovery) plus **standard `.zip` vault auto-backups** keep your work safe completely outside your vault.

## Tech Stack

| Layer             | Choice                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| Desktop runtime   | Tauri 2 (Rust backend, zero SQLite or C/OpenSSL native dependencies)                                    |
| Frontend UI       | React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui                                              |
| Editors & format  | Tiptap v3 (WYSIWYG) + CodeMirror 6 (Source mode) + custom `remark` (`mdast`) / `remark-gfm` converter   |
| Storage & sync    | Atomic `.md` writes + relative `assets/` images + OS Trash + `notify` filesystem watcher                |
| Search            | Pure in-memory Rust index (filename quick-open & full-text snippet search for English and CJK)          |
| Automated testing | Vitest frontend integration tests + Cargo Rust integration tests + WebdriverIO native desktop E2E tests |

## Installation

Download the installer for your platform from [GitHub Releases](https://github.com/hstarorg/Inkstone/releases/latest) (macOS Apple Silicon / Intel `.dmg`, Windows `.exe`, Linux `.AppImage` / `.deb`).

> **macOS first-launch note:** Builds are currently unsigned. If macOS displays _"Apple could not verify 'Inkstone' is free of malware"_ on first launch, click **Done**, open **System Settings → Privacy & Security → Security**, and click **Open Anyway** — or run once in Terminal:
>
> ```bash
> xattr -cr /Applications/Inkstone.app
> ```

## Getting Started

### Prerequisites

- **Node.js** 20+ (Node 24 recommended) and **pnpm** (`corepack enable` or `npm i -g pnpm`)
- **Rust** stable toolchain via [rustup](https://rustup.rs/)
- Platform prerequisites for [Tauri 2](https://v2.tauri.app/start/prerequisites/):
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`)
  - **Windows**: Visual Studio C++ Build Tools + WebView2
  - **Linux (Ubuntu/Debian)**: `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`

### Run Locally

```bash
# 1. Install frontend dependencies
pnpm install

# 2. Launch the desktop app in development mode
pnpm tauri dev
```

### Common Commands

| Command                               | Purpose                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm tauri dev`                      | Start the Tauri desktop app with hot reload                                                 |
| `pnpm dev`                            | Start only the Vite frontend dev server                                                     |
| `pnpm test` / `pnpm test:integration` | Run all frontend (Vitest) and Rust (Cargo) integration test suites                          |
| `pnpm test:e2e`                       | Build the desktop binary with embedded WebDriver and run native E2E tests                   |
| `pnpm check`                          | Run ESLint, Prettier check, TypeScript check, Vitest, `rustfmt`, `clippy`, and `cargo test` |
| `pnpm tauri build`                    | Build production desktop bundles for the current platform                                   |

### Keyboard Shortcuts

| Shortcut       | Action                            |
| -------------- | --------------------------------- |
| `Cmd/Ctrl + K` | Quick switcher & full-text search |
| `Cmd/Ctrl + F` | Find & replace in current note    |
| `Cmd/Ctrl + N` | New Markdown note                 |
| `Cmd/Ctrl + T` | Open new blank tab                |
| `Cmd/Ctrl + W` | Close active tab                  |
| `Cmd/Ctrl + S` | Flush save immediately            |
| `Cmd/Ctrl + ,` | Open Preferences                  |

## Docs & Roadmap

- [docs/ROADMAP.md](./docs/ROADMAP.md) — milestones, explicit non-goals, and acceptance criteria (MVP R1–R4, R6 zero-dependency local version history & diff, R6.5 standard `.zip` vault backup, and R7 release polish complete)
- [docs/FORMAT.md](./docs/FORMAT.md) — zero-intrusion vault layout, Markdown dialect baseline, and frontmatter/image/external-change/history/backup contracts

## License

[MITNC-1.1](./LICENSE) (Source-Available / Anti-Capture)
