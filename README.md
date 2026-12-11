# Inkstone · 砚台

> A minimalist, local-first desktop Markdown knowledge base built for the AI era.
>
> 面向 AI 时代的极简本地优先桌面 Markdown 知识库——纯磁盘目录与 `.md` 文档，零侵入、极佳读写体验、原生适配 Git。

Inkstone treats a plain folder of `.md` files on your disk as the single source of truth — like a simplified Obsidian with zero hidden vault clutter. Open any existing Markdown directory (including Git repositories or AI agent workspaces), enjoy a calm reading and Typora-style editing experience, and let external editors, Git, and AI tools work directly on the exact same files.

砚台（Inkstone）直接以磁盘上的普通文件夹和纯 `.md` 文档作为唯一数据源：不在你的知识库目录内写入任何隐藏配置或索引文件，同时提供专注的阅读模式、顺手的所见即所得编辑体验与源码视图，并对外部 AI 工具与 Git 版本控制天然友好。

## Core principles

- **Zero-intrusion folder vaults** — open any folder directly; no `inkstone.json`, no `.inkstone/`, no SQLite database inside your vault. App preferences live in the OS config directory, search runs purely in Rust memory, and deleted files move to the OS Trash.
- **Markdown as a first-class citizen** — Tiptap v3 handles editing UX, while a dedicated `remark` (`mdast`) bidirectional converter owns `.md` I/O:
  - Schema strictly locked to Markdown-expressible constructs (GFM table cells restricted to single-line inline content; no non-Markdown styling bloat).
  - YAML frontmatter is isolated and preserved byte-for-byte when untouched; unknown HTML/comments are preserved without silent data loss.
  - Strict dirty-only writes: opening, browsing, or switching modes never touches disk, keeping `git status` clean.
  - Enforced by a 26-document golden corpus round-trip idempotency suite (`md1 === md2`) in CI.
- **Great reading & writing experience** — seamlessly switch between **Read** (calm long-form typography, code copy, image lightbox), **Edit** (WYSIWYG, `/` slash menu, bubble menu, typewriter focus mode, find & replace), and **Source** (raw Markdown), with live outline navigation and instant `Cmd/Ctrl+K` full-text search (CJK & English).
- **AI-tool & Git friendly** — filesystem watcher detects external edits immediately, silently reloading clean files and showing a non-destructive conflict banner if you have unsaved edits.

## Tech stack

| Layer           | Choice                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------- |
| Desktop runtime | Tauri 2 (Rust backend, no SQLite or C/OpenSSL native deps)                                |
| Frontend UI     | React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui                                |
| Editor & format | Tiptap v3 + custom `remark` (`mdast`) + `remark-gfm` bidirectional converter              |
| Storage & sync  | Plain `.md` files + relative `assets/` images + OS Trash + `notify` filesystem watcher    |
| Search          | Pure in-memory Rust index (fast filename & full-text search for English and 1–2 char CJK) |

## Getting started

### Prerequisites

- **Node.js** 20+ (Node 24 recommended) and **pnpm** (`corepack enable` or `npm i -g pnpm`)
- **Rust** stable toolchain via [rustup](https://rustup.rs/)
- Platform prerequisites for [Tauri 2](https://v2.tauri.app/start/prerequisites/):
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`)
  - **Windows**: Visual Studio C++ Build Tools + WebView2
  - **Linux (Ubuntu/Debian)**: `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`

### Run locally

```bash
# 1. Install frontend dependencies
pnpm install

# 2. Launch the desktop app in development mode
pnpm tauri dev
```

### Common commands

| Command                                           | Purpose                                                                    |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm tauri dev`                                  | Start the Tauri desktop app with hot reload                                |
| `pnpm dev`                                        | Start only the Vite frontend dev server                                    |
| `pnpm test`                                       | Run Vitest suite (Markdown golden round-trip & schema invariant tests)     |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Run Rust backend unit tests (path safety, atomic writes, in-memory search) |
| `pnpm check`                                      | Run ESLint, Prettier check, TypeScript check, Vitest, rustfmt, and clippy  |
| `pnpm tauri build`                                | Build production desktop bundles for the current platform                  |

### Keyboard shortcuts

| Shortcut                   | Action                            |
| -------------------------- | --------------------------------- |
| `Cmd/Ctrl + K`             | Quick switcher & full-text search |
| `Cmd/Ctrl + E`             | Toggle Read / Edit mode           |
| `Cmd/Ctrl + Shift + Enter` | Toggle Zen mode (`Esc` to exit)   |
| `Cmd/Ctrl + W`             | Close active tab                  |
| `Cmd/Ctrl + 1–9`           | Switch open tab                   |
| `Cmd/Ctrl + \`             | Toggle file tree sidebar          |
| `Cmd/Ctrl + Shift + O`     | Toggle document outline           |
| `Cmd/Ctrl + F`             | Find & replace in current note    |
| `Cmd/Ctrl + N`             | New Markdown note                 |
| `Cmd/Ctrl + S`             | Flush save immediately            |
| `Cmd/Ctrl + ,`             | Open Preferences                  |

## Docs & roadmap

- [docs/ROADMAP.md](./docs/ROADMAP.md) — milestones, non-goals, and acceptance criteria (MVP R1–R4 complete; next up: R6 Git version control & backup, R7 packaging & auto-update)
- [docs/FORMAT.md](./docs/FORMAT.md) — zero-intrusion vault layout, Markdown dialect, frontmatter/image/external-change contracts

## License

[MIT](./LICENSE)
