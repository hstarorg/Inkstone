# 更新日志 · Changelog

本文档记录 **砚台（Inkstone）** 的所有重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（Semantic Versioning）](https://semver.org/lang/zh-CN/)。

All notable changes to **Inkstone** are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

---

## [0.1.0] - 2026-12-18

首个正式里程碑版本（`v0.1.0`），完整交付零侵入本地 Markdown 知识库核心体验、零依赖本地版本历史与词级 Diff 时光机、标准 `.zip` 整库备份以及三平台桌面自动更新闭环。
First official milestone release (`v0.1.0`), delivering the complete zero-intrusion local Markdown workspace, zero-dependency local version history & word-level Diff time machine, standard `.zip` vault backups, and cross-platform desktop auto-updates.

### 核心特性一览 · Milestone Highlights

- **零侵入目录知识库与 Markdown 一等公民引擎**：直接打开任意文件夹读写纯 `.md` 文档（不在目录内创建任何隐藏配置或数据库，删除移入系统回收站）；基于 Tiptap v3（所见即所得）+ CodeMirror 6（源码视图）+ 自研 `remark` (`mdast`) 双向转换器，支持 YAML Frontmatter 原样隔离、未知语法无损保真、块级最小 Diff 原子写盘、零排版跳动只读锁、4 套纸墨主题、中英双语界面及毫秒级 Rust 内存全文检索。
  **Zero-intrusion folder vaults & Markdown-first engine**: Open any folder of `.md` files directly without hidden metadata or SQLite databases (deletions move to OS Trash); powered by Tiptap v3 (WYSIWYG) + CodeMirror 6 (Source) + a custom `remark` (`mdast`) converter with verbatim YAML frontmatter isolation, unknown-syntax preservation, minimal block-diff atomic writes, zero-shift Read-only Lock, 4 paper-and-ink themes, English/Chinese UI, and instant Rust in-memory search.
- **外部 AI 协作友好、本地版本历史与整库 `.zip` 备份**：实时感知外部 AI 工具或 Git 的磁盘改动（干净标签页静默热重载、未保存草稿冲突横幅保护）；内置无 Git 依赖的内容寻址版本历史（AI 改盘前自动留档、三层抗改名追踪、`+N / -M` 红绿词级高亮 Diff、一键回滚与已删笔记找回）及带排除规则与指纹去重的标准 `.zip` 整库自动备份。
  **AI collaboration, local version history & `.zip` backups**: Live Rust filesystem watcher for external AI/Git edits (silent clean reload & dirty conflict banner), zero-Git content-addressed version history (automatic pre-AI snapshots, 3-tier rename tracking, `+N / -M` word-level inline Diff, 1-click rollback, deleted-note recovery), and deduplicated `.zip` vault archives.

### 本版新增与优化 · Added & Changed (since v0.0.5)

- **原生桌面全链路 E2E 冒烟与线上签名核验**：新增覆盖版本历史手动快照、外部 AI 改盘词级 Diff 回滚、已删笔记找回与整库 `.zip` 备份的原生桌面 E2E 自动化验证；完成四平台更新包 Ed25519 + BLAKE2b-512 minisign 密码学验签核验，并支持 Release Draft 自动提取 `CHANGELOG.md` 生成发布日志。
  **Full native E2E smoke suite & release automation**: Added native desktop E2E smoke coverage for version history, inline Diff rollback, deleted-note recovery, and `.zip` vault backups; verified cross-platform Ed25519 + BLAKE2b-512 minisign update signatures; and automated `CHANGELOG.md` release notes extraction in GitHub Release drafts.
- **范围收敛与双语文档截图**：明确收敛产品边界（不做启动示例库引导、双链 `[[wikilink]]` 与标签系统，保持纯标准 Markdown 目录纯粹性），并为中英双语 README 补齐宣纸浅色写作与端砚深色 Diff 产品界面预览图。
  **Scope refinement & README showcase**: Streamlined product scope around pure CommonMark + GFM folders (dropping starter vault wizards, wikilinks, and tag indexes) and added light/dark product screenshots to bilingual READMEs.

### 本版修复 · Fixed (since v0.0.5)

- **版本历史脏缓冲区同步、冲突覆盖前保护与 UTF-8 BOM 对齐**：修复含未保存修改时打开版本历史误禁用回滚按钮及后台防抖保存重置弹窗状态的问题；在强制覆盖尚未被文件监听捕获的外部磁盘改动前自动备份外部版本；对齐 UTF-8 BOM 原始字节与内存检索索引哈希，确保含 BOM 文档外部改名平滑迁移历史流，并为已删笔记恢复统一接入冲突安全门。
  **Version history dirty-buffer sync, conflict pre-backup & UTF-8 BOM alignment**: Fixed dirty-editor hash comparisons and background autosave sync in `HistoryModal` without resetting active tab/selection state, preserved unrecorded external disk bytes before forced conflict overwrites, aligned UTF-8 BOM hashes across external renames, and enforced `InstallSafetyGate` consistently on deleted-note restores.

---

## [0.0.5] - 2026-12-17

### 新增 · Added

- **零依赖本地版本历史与行内词级 Diff 时光机（R6）**：在不依赖 Git 且不在 Vault 内生成任何隐藏文件的前提下，于系统应用数据目录维护内容寻址快照（保留原始字节与 LF/CRLF 行尾、5 分钟窗口合并采样、单篇 50 条上限自动回收）；支持三层抗改名追踪（Vault 根目录 `inode`/`FileID` + 内容指纹识别搬家、应用内重命名联动、外部单文件改名按 SHA-256 自动认亲）、外部程序 / AI 改盘前自动留存旧版、顶栏双栏时光机弹窗（来源徽标、`+N / -M` 红绿词级高亮 Diff 与原文预览切换、手动保存快照、一键无损回滚）、已删历史笔记全局检索恢复，以及偏好设置历史空间统计与一键清理。
  **Zero-dependency local version history & word-level Diff time machine (R6)**: Added zero-intrusion content-addressed snapshots in the OS app data directory (preserving raw bytes and LF/CRLF line endings with 5-minute autosave coalescing and a 50-snapshot cap), three-tier rename resilience (Vault root `inode`/`FileID` + content-fingerprint rebinding, in-app rename migration, and external file SHA-256 reconciliation), automatic pre-change capture before external/AI disk edits, a two-pane History dialog (source badges, `+N / -M` inline word-highlighted red/green Diff & raw preview toggle, manual snapshots, one-click restore), deleted-note search & recovery, and Preferences storage cleanup.
- **整库标准 `.zip` 打包备份与自动归档（R6.5）**：基于纯 Rust 无 C 依赖生成标准 `<VaultName>-YYYYMMDD-HHmmss.zip` 归档（零私有后缀、零 Vault 目录侵入）；支持手动「立即备份」、运行期自动周期备份（默认每天，含打开知识库到期补跑与切库/退出变更收尾）、待打包文件清单指纹去重（无变更自动跳过）、保留最近 `N` 份自动回收、自定义外部备份目录（强制拦截选在当前 Vault 内部的路径），以及带 18 条出厂默认规则的可编辑排除列表。
  **Standard `.zip` vault backup & auto-archiving (R6.5)**: Added pure-Rust zero-intrusion `<VaultName>-YYYYMMDD-HHmmss.zip` vault archiving with manual "Back up now", runtime scheduled backups (default daily, with open catch-up and exit/switch finalization), manifest-hash deduplication (unchanged vaults skipped automatically), retention pruning, custom external backup folders (blocking paths inside the active vault), and configurable exclusion rules with sensible defaults.
- **双栏分类桌面偏好设置弹窗**：将偏好设置重构为左侧分类导航 + 右侧详情面板的双栏桌面对话框，集中收纳通用与纸墨主题、排版、写作、代码块与 Markdown、备份以及更新六大分区。
  **Two-pane categorized Preferences dialog**: Redesigned Preferences into a two-pane desktop dialog organizing General & Theme, Typography, Writing, Code & Markdown, Backup, and Updates.

### 优化与调整 · Changed

- **侧栏底栏收纳与悬浮更新卡片**：将知识库切换器与偏好设置入口收敛至侧栏底部（纸墨主题选择器整合进通用设置）；将版本更新提示从正文区顶部横幅迁移至侧栏底部上方轻量悬浮卡片，并在关闭后于设置齿轮保留更新圆点直达「更新」分区。
  **Sidebar footer consolidation & floating update card**: Moved the vault switcher and Preferences entry to the sidebar footer (with paper-and-ink theme selection integrated into General settings), relocated update notifications out of the editor canvas into a floating sidebar card, and routed the dismissed-update gear badge directly to the Updates section.
- **前端模块化控制器架构重构**：抽离 `ExternalStore`、`WorkspaceController`、`DocumentSaveCoordinator`、`LayoutController` 与 `SettingsController`，将页面与各功能域组件彻底分层解耦，并扩展桌面端原生 E2E 工作流覆盖。
  **Modular controller architecture**: Extracted dedicated external-store controllers (`WorkspaceController`, `DocumentSaveCoordinator`, `LayoutController`, `SettingsController`) to decouple page and feature modules, paired with expanded native desktop E2E workflow coverage.

### 修复 · Fixed

- **打字机与专注模式交互修复**：修复开启专注模式时短笔记顶部大幅下移、编辑器失焦阅读时全文变暗的问题；支持列表与提示块等嵌套内容块聚焦，并将打字机自动居中滚动严格限制在键盘输入时触发，彻底消除鼠标点击长文下半屏引发的滚动偏移与多行误选。
  **Typewriter & focus mode interaction fixes**: Kept short notes top-aligned, prevented unfocused dimming while reading, supported nested block spotlighting, and gated typewriter upward scrolling on keyboard input so mouse clicks below the midline never shift layout or trigger accidental multi-line selection.
- **右键菜单去重与全局浮层点击瞬时响应**：移除文件树右键菜单中的重复项与多余分割线，将右键菜单通过 Portal 挂载至顶层脱离拖拽树，并统一加固偏好设置分类栏、弹出菜单、搜索结果、气泡工具栏与标签页的左键瞬时响应。
  **Context menu deduplication & instant popup click response**: Removed duplicate items and extra dividers in the file context menu, portaled the menu outside draggable tree rows, and hardened instant pointer-down responsiveness across Preferences tabs, popup menus, search results, bubble menus, and document tabs.

---

## [0.0.4] - 2026-12-17

### 新增 · Added

- **macOS 原生沉浸式顶栏**：挂载原生 `NSToolbar`（`UnifiedCompact`）实现红黄绿窗口按钮的同心圆原生定位，并随当前纸墨主题实时同步 `Aqua` / `DarkAqua` 原生窗口外观。
  **Native macOS unified titlebar**: Attached a native `UnifiedCompact` `NSToolbar` for authentic traffic-light positioning and live `Aqua` / `DarkAqua` window appearance synchronization with active paper-and-ink themes.
- **单层统一顶栏与等宽曲线标签页**：将多标签栏融合进 `40px` 单层顶栏，采用 `160px` 等宽外扩圆角标签设计（空间不足时等比收缩），支持单击目录原位复用当前激活标签、通过 `+` 或 `Cmd/Ctrl+T` 新建空白标签页。
  **Unified single-tier header & equal-width curved tabs**: Merged the tab bar into a `40px` single-tier header with `160px` equal-width outward-curved active tabs, proportional shrinking, Obsidian-style in-place tab reuse, and `+` / `Cmd/Ctrl+T` blank tab creation.
- **目录树一键全部折叠 / 展开**：侧栏顶部按钮可根据当前目录展开状态在「全部折叠」与「全部展开」之间动态切换。
  **Collapse / Expand all folders toggle**: Added a dynamic sidebar toolbar toggle to collapse or expand all folders in one click.
- **极速紧凑工具提示（`ActionTooltip`）**：顶栏按钮与标签页统一接入 `60ms` 极速触发、支持相邻控件零延迟热传递的紧凑型箭头提示。
  **Fast compact `ActionTooltip`**: Added `60ms` hover tooltips with instant warm handoff across adjacent toolbar controls and compact single-line arrow pills on document tabs.

### 优化与调整 · Changed

- **目录树单击瞬时切换**：引入 `0ms` 乐观高亮、常驻编辑器实例与 `EditorState` 原位无抖动文档切换，并移除文件行双击重命名以杜绝快速切换时的误触。
  **Instant single-click note switching**: Added `0ms` optimistic selection highlight and persistent editor instances with in-place `EditorState` swaps, while removing double-click file rename to prevent accidental triggers.
- **界面与快捷键减法**：移除顶栏冗余的 `•••` 笔记操作菜单，并将全局快捷键收敛至系统级高频默认项（`Cmd/Ctrl + K / F / N / T / W / S / ,`），同步中英双语 README 文档。
  **Toolbar & shortcut streamlining**: Removed the redundant top-bar `•••` note actions menu, trimmed global shortcuts to essential system defaults (`Cmd/Ctrl + K / F / N / T / W / S / ,`), and synchronized bilingual READMEs.
- **发布流水线触发收敛**：GitHub Release 工作流调整为仅通过手动 `workflow_dispatch` 触发，默认直接生成 Release 草稿。
  **Manual release workflow dispatch**: Updated the GitHub Release workflow to trigger exclusively via `workflow_dispatch` and default to publishing a Draft Release.

---

## [0.0.3] - 2026-12-15

### 新增 · Added

- **中英双语界面国际化**：完整支持 **简体中文** 与 **English**，可在偏好设置（`Cmd/Ctrl+,`）中实时切换并自动持久化，编译期严格校验双语词条结构一致。
  **English & Simplified Chinese localization**: Added full bilingual UI localization (`en` and `zh-CN`) with instant runtime switching in Preferences (`Cmd/Ctrl+,`) and compile-time key parity enforcement.

### 优化与调整 · Changed

- **双视图 + 只读锁架构**：将原有的三模式收敛为「编辑（所见即所得）」与「源码」两套核心视图（`Cmd/Ctrl+/`），配套零排版跳动的「只读锁定（Read-only Lock）」防止阅读误触并支持单击打开链接与图片灯箱。
  **Edit / Source dual views with Read-only Lock**: Consolidated workspace modes into **Edit (WYSIWYG)** and **Source** (`Cmd/Ctrl+/`), paired with a zero-layout-shift **Read-only Lock** for accidental-edit protection, single-click link opening, and image lightbox preview.
- **自动更新优先就地安装**：macOS / Windows / Linux 全桌面平台统一优先尝试应用内下载、验签并重启安装；若受系统签名或权限限制失败，自动展示原因并提供一键跳转 GitHub Release 下载页兜底。
  **Install-first auto-updater with download fallback**: Unified all desktop platforms to attempt in-place verified update installation first and gracefully fall back to opening the GitHub Release download page on failure.
- **搜索与偏好设置零延迟瞬开**：`Cmd/Ctrl+K` 搜索面板与偏好设置弹窗改为同步渲染打开，首屏零等待直接展示最近笔记列表。
  **Instant search palette & Preferences**: Made the `Cmd/Ctrl+K` search palette and Preferences modal open synchronously with instant initial recent-note hits.

### 修复 · Fixed

- **代码块编辑与主题高亮精修**：修复所见即所得与源码模式下代码块光标高度跳变、块内复制带入围栏反引号、源码围栏背景断层以及深浅色主题下代码高亮 Token 对比度不一致的问题。
  **Code block caret, copy & theme polish**: Stabilized code block caret height across Edit and Source modes, stripped triple-backtick fences when copying inside code blocks, rendered contiguous fenced code backgrounds in Source mode, and aligned syntax highlight tokens across light and dark themes.
- **气泡菜单视口安全锚定**：修复滚动编辑区域时选中文字气泡工具栏超出视口边界或偏移的问题。
  **Bubble menu viewport anchoring**: Anchored the selection bubble toolbar to the scroll container with safe viewport collision padding.

---

## [0.0.2] - 2026-12-14

### 优化与调整 · Changed

- **冷启动加速与零白屏闪现**：Rust 原生窗口在显示前预先涂上持久化的纸墨主题背景色以彻底消除启动白屏，配合启动期 Vault 异步预取、后台内存索引构建、后台标签懒水合以及代码高亮语法按需加载。
  **Fast cold start with zero white flash**: Eliminated startup white flash by painting the native window with the persisted paper-and-ink theme color before reveal, paired with async vault bootstrap prefetching, background search indexing, lazy tab hydration, and on-demand syntax highlight grammars.
- **全新端砚品牌视觉图标**：重新设计雕刻质感的「端砚（Duan Inkstone）」应用 Logo 与三平台桌面图标，修复 macOS 图标圆角白框包裹问题。
  **Carved Duan inkstone brand icons**: Redesigned the Inkstone logo and cross-platform desktop icons and fixed the macOS squircle border artifact.

---

## [0.0.1] - 2026-12-14

### 新增 · Added

- **零侵入本地目录知识库**：直接打开磁盘上任意文件夹作为 Vault，绝不创建隐藏配置目录或 SQLite 数据库；支持目录树新建、内联重命名、拖拽移动及安全删除至操作系统回收站。
  **Zero-intrusion local folder vaults**: Open any folder of `.md` files directly without hidden config folders or SQLite databases, complete with file tree CRUD, drag-and-drop move, and safe deletion to the OS Trash.
- **Markdown 一等公民双向转换与编辑器**：基于 Tiptap v3（所见即所得）+ CodeMirror 6（源码）+ 自研 `remark`（`mdast`）双向转换层，严格锁定标准 CommonMark + GFM Schema，支持 YAML Frontmatter 原样字节隔离、未知语法/HTML 注释无损保真、块级最小 Diff 原子写盘以及 26 篇黄金样本集往返幂等测试门禁。
  **Markdown-first editor & bidirectional `remark` converter**: Built on Tiptap v3 + CodeMirror 6 + a custom `remark` (`mdast`) converter with a strictly locked CommonMark/GFM schema, verbatim YAML frontmatter isolation, unknown-syntax preservation, minimal block-diff atomic writes, and a 26-document golden round-trip test gate.
- **外部 AI / Git 改动实时感知与冲突保护**：基于 Rust `notify` 实时监听磁盘文件变更——当前无未保存改动时静默热重载；存在未保存本地编辑时弹出非破坏性冲突保护横幅。
  **Live external/AI change sync & conflict protection**: Rust `notify` filesystem watcher silently reloads clean documents on external changes and protects unsaved local edits with a non-destructive conflict resolution banner.
- **纯内存全文检索、纸墨主题与跨平台自动更新**：内置毫秒级 Rust 内存全文检索（支持中英文短词，`Cmd/Ctrl+K`）、4 套高对比度纸墨主题（宣纸 / 青瓷 / 砚台 / 松烟，支持跟随系统）、实时大纲、全屏专注模式、本地相对路径 `assets/` 图片粘贴落盘，以及 macOS / Windows / Linux 打包流水线与带未保存数据保护的 GitHub Releases 自动更新。
  **In-memory full-text search, paper-and-ink themes & auto-updater**: Instant Rust in-memory search (`Cmd/Ctrl+K`) for English and CJK, 4 paper-and-ink themes with system sync, live outline, distraction-free expanded mode, relative `assets/` image saving, 3-OS release installers, and GitHub Releases auto-update with pre-restart dirty-save protection.

[Unreleased]: https://github.com/hstarorg/Inkstone/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/hstarorg/Inkstone/releases/tag/v0.1.0
[0.0.5]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.5
[0.0.4]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.4
[0.0.3]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.3
[0.0.2]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.2
[0.0.1]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.1
