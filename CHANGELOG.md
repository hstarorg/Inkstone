# 更新日志 · Changelog

本文档记录 **砚台（Inkstone）** 的所有重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（Semantic Versioning）](https://semver.org/lang/zh-CN/)。

All notable changes to **Inkstone** are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

---

## [0.4.3] - 2026-12-31

聚焦有序列表中间插队续号修复、编辑器关闭系统原生自动纠错与首字母大写干扰，以及统一升级至 `MITNC-1.1` 许可协议与包元数据完善的体验修复版本（`v0.4.3`）。
Editing ergonomics and maintenance patch release (`v0.4.3`) fixing ordered list numbering continuity across mid-list edits/pastes, disabling disruptive OS autocorrect/autocapitalize in editor surfaces, upgrading the project license to `MITNC-1.1`, and updating package metadata.

### 优化与调整 · Changed

- **统一升级至 `MITNC-1.1` 许可协议与包元数据完善**：将项目协议统一升级为 `MIT + No Capture License (MITNC-1.1)`（`LicenseRef-MITNC-1.1`，Source-Available / Anti-Capture，署名 `Copyright (c) 2026 hstarorg`），同步更新 `LICENSE`、`src-tauri/tauri.conf.json`、官网页脚与中英文文档，并将 `src-tauri/Cargo.toml` 作者元数据由默认占位更新为 `hstarorg`。
  **License upgrade to `MITNC-1.1` & package metadata alignment**: Upgraded the project license to `MIT + No Capture License (MITNC-1.1)` (`LicenseRef-MITNC-1.1`, Source-Available / Anti-Capture, `Copyright (c) 2026 hstarorg`) across `LICENSE`, `src-tauri/tauri.conf.json`, website footers, and bilingual docs, and updated `src-tauri/Cargo.toml` package `authors` to `hstarorg`.

### 修复 · Fixed

- **有序列表中间插队断号与一键续号接回**：以自定义 `MarkdownOrderedList` 替代 StarterKit 默认有序列表，移除绕过 `MarkdownClipboard` 的纯文本列表粘贴插件；当真实用户编辑（如删空行、插入新编号或移除中间段落）使两个有序列表紧邻且后段为默认起始号 `1` 或自然续号时自动合并为连续编号（跳过初始加载、外部重载与撤销/重做，并保留刻意指定的非连续起始编号）；在同类型列表内粘贴纯文本 Markdown 列表项时直接并入当前列表而不再劈裂；对已落盘断裂的相邻有序列表，支持在后段首项行首按 `Backspace` 或前段末项行尾按 `Delete` 一键续号接回。
  **Ordered list numbering continuity & reconnection**: Replaced StarterKit's default `OrderedList` with `MarkdownOrderedList` (omitting Tiptap's plain-text list paste plugin that bypassed `MarkdownClipboard` and split active lists); automatically merges adjacent ordered lists touched by real user edits when the following list starts at `1` or continues sequentially (leaving initial loads, external reloads, undo/redo, untouched regions, and deliberate custom-start lists intact); merges pasted plain-text Markdown list items cleanly into matching active lists; and reconnects pre-existing split ordered lists in one keystroke via `Backspace` at the start of the second list or `Delete` at the end of the first.
- **关闭编辑器系统原生自动纠错与自动首字母大写**：为所见即所得编辑器（`.tiptap`）以及 LaTeX 公式块、原始 Markdown 块编辑框显式关闭 `autocorrect`、`autocapitalize`、`autocomplete` 与 `spellcheck`（与源码模式 CodeMirror 6 保持一致），消除 macOS `WKWebView` 输入技术缩写（如 `tf`、`pnpm`、`ts`）时弹出并强制改写的干扰。
  **Disable OS autocorrect & autocapitalize in editor surfaces**: Explicitly disabled `autocorrect`, `autocapitalize`, `autocomplete`, and `spellcheck` on the WYSIWYG `.tiptap` surface as well as math-block and raw-block textareas (matching Source mode's CodeMirror 6 defaults), preventing macOS `WKWebView` from auto-rewriting technical abbreviations such as `tf`, `pnpm`, or `ts`.

---

## [0.4.2] - 2026-12-28

聚焦目录树、标签栏与顶栏全链路点击跟手性重构、拖拽交互加固、代码块 `meta` 引号解析与浮动工具栏 `Esc` 收起修复及全栈代码精简的体验优化与修复版本（`v0.4.2`）。
Click-responsiveness and bug-fix patch release (`v0.4.2`) restoring native `onClick` across `FileTree` and `TabBar`, eliminating hit-area dead zones and HTML5 tab-drag interference, making loaded tab switching non-blocking, fixing code block `meta` quote parsing and `BubbleMenu` `Escape` dismissal, and pruning/deduplicating full-stack internals.

### 优化与调整 · Changed

- **目录树、标签栏与顶栏点击跟手性重构**：抽离通用纯拖拽手势工具 `startPointerDrag`（小于 `8px` 阈值完全放行浏览器原生 `onClick`，达到阈值后才进入拖拽并锁定页面文本选区；仅吞掉单次拖拽尾随 `click` 且在下一次 `pointerdown` 时即时解除抑制，避免 macOS 后台/遮挡窗口下 `rAF` 节流误吞关闭按钮点击）；移除 `TabBar` 标签页 HTML5 `draggable` 改用水平指针拖拽重排并过滤相邻无变化落点指示线，将标签关闭按钮热区扩大至 `24×24px` 并改用纯 CSS `opacity` 过渡替代未保存圆点与 `×` 图标切换；将嵌套目录行缩进内置进全宽 `<button>` 并连通纵向缩进引导线，彻底消除深层目录左侧点击盲区；为顶栏、侧栏按钮组及空标签栏标题区补充 `data-tauri-drag-region="false"` 隔离窗口拖拽热区（保留空白顶栏拖拽与双击缩放）。
  **Native `onClick` & pointer-drag responsiveness across `FileTree`, `TabBar`, and headers**: Introduced a shared drag-only `startPointerDrag` helper (leaving clicks below the `8px` threshold completely on native `onClick`, locking `user-select` during active drags with deterministic `onSettled` cleanup, and disarming single trailing-click suppression on the next `pointerdown` instead of `requestAnimationFrame` so occluded macOS `WKWebView` windows never swallow subsequent clicks); replaced HTML5 `draggable` tabs in `TabBar` with horizontal pointer reordering and filtered no-op adjacent drop indicators; enlarged the tab close button hit area to `24×24px` (`size-6`) with CSS `opacity` dirty-dot/close overlays; moved nested `FileTree` indentation inside full-width `<button>` elements with continuous `-inset-y-px` guides to eliminate left hit-area dead zones; and guarded interactive header/sidebar/empty-tab controls with `data-tauri-drag-region="false"` while preserving blank titlebar drag and double-click zoom.
- **标签切换与大纲跳转瞬时响应**：切换已加载标签页与新建空白标签页改为即时响应、后台串行刷新前页未保存内容（关闭标签与打开未加载文档仍保持同步刷盘与冲突安全守卫）；移除大纲标题条目间的垂直缝隙并将标题跳转改为无缓动即时定位。
  **Non-blocking loaded tab switching & instant Outline jumps**: Made switching between already-loaded tabs and opening blank tabs respond immediately while flushing the previous tab's save in the background (preserving awaited flushes and conflict guards for `closeTab` and unloaded documents), removed vertical gaps between Outline buttons, and switched heading scroll jumps from `"smooth"` to `"auto"`.
- **全栈死代码清理与重复逻辑收敛**：移除未使用的 `@types/katex` 依赖、空 `wdio` feature、移动端残留桩代码及废弃的前后端封装，并统一抽离 Rust 命令 `spawn_blocking` / `ConfigStore` / 历史 / 备份与前端编辑器会话、表格、`remark` 及工作区控制器中的重复模板代码。
  **Full-stack dead-code pruning & deduplication**: Dropped unused `@types/katex`, empty `wdio` feature flags, mobile stubs, and dead vault/history/editor wrappers, and deduplicated repeated helpers across Rust commands/config/history/session/backup modules and frontend workspace/editor/remark layers.

### 修复 · Fixed

- **代码块 Info String 引号解析与内部空白保真**：将围栏代码块 `meta` 解析重构为顶层引号扫描器，完整保留 `title="..."` 及其他自定义属性内部的空格与嵌套引号。
  **Code block Info String quote scanning & inner-space preservation**: Rebuilt fenced code block `meta` parsing as a top-level quote scanner so spaces and nested quotes inside `title="..."` and other custom attributes survive edits verbatim.
- **浮动格式工具栏按 `Esc` 收起失效**：将 `BubbleMenu` 的 `Escape` 监听迁移至捕获阶段，修复被 `prosemirror-view` 原生 `captureKeyDown` 拦截导致无法按 `Esc` 收起浮动工具栏的问题。
  **`BubbleMenu` `Escape` dismissal in capture phase**: Moved `BubbleMenu`'s `Escape` key handler to the capture phase so `prosemirror-view`'s `captureKeyDown` no longer intercepts dismissal.

---

## [0.4.1] - 2026-12-23

聚焦代码块 Info String 单行标题/备注内联编辑、两段式 `Cmd/Ctrl+A` 代码块全选修复以及右键菜单复制完整路径的小幅体验增强与修复版本（`v0.4.1`）。
Editing ergonomics and bug-fix patch release (`v0.4.1`) adding inline code block `title="..."` metadata editing, restoring two-stage `Cmd/Ctrl+A` Select All inside code blocks across all platforms, and adding "Copy full path" to file tree and tab context menus.

### 新增 · Added

- **代码块单行标题 / 备注（Info String `title="..."`）**：围栏代码块顶栏新增悬停渐显的单行标题/备注入口（落盘为标准 CommonMark/GFM Info String ` ```<lang> title="..." `，兼容读取 `title='...'` 与无空格 `title=...`）；修改或清空标题时仅原地更新 `title` 片段并原样保留 `{1,3-5}`、`showLineNumbers` 等其余未知 `meta` 参数，无语言纯文本块带非空 `meta` 时自动补为 `text` 语言标识以保证往返幂等（`md1 === md2`），支持严格脏检查、折叠/只读态展示及微信公众号导出顶栏同步渲染。
  **Inline code block `title` metadata (`title="..."`)**: Added a quiet, hover-discoverable single-line title/note editor in fenced code block headers backed by standard CommonMark/GFM Info String `meta` (` ```<lang> title="..." `, compatible with `title='...'` and unquoted `title=...`); updates or clears only the `title` token while preserving extra `meta` flags (`{1,3-5}`, `showLineNumbers`, etc.) verbatim, promotes untyped blocks with non-empty `meta` to `text` fence language for strict round-trip idempotency (`md1 === md2`), enforces strict dirty checks, and mirrors titles in collapsed/read-only views and WeChat export code headers.
- **目录树与标签页右键复制完整路径**：在侧栏文件树（文件与文件夹）及编辑器标签栏右键菜单中新增「复制完整路径」（位于「复制相对路径」下方），由 Rust 端做相对路径边界校验后返回平台原生绝对磁盘路径。
  **Copy full path in file tree & tab context menus**: Added a "Copy full path" action alongside "Copy relative path" in both `FileTree` (files & folders) and `TabBar` context menus, resolving containment-validated native OS absolute paths via Rust.

### 修复 · Fixed

- **代码块两段式 `Cmd/Ctrl+A` 全选与 macOS `⌘A` 菜单分发**：移除覆盖 `CodeBlock` 快捷键优先级的 `NodeRange` 扩展挂载（同时恢复被劫持的 `Shift+↑/↓` 文本扩选），并将 macOS 原生菜单 `Select All`（`⌘A`）接管为按焦点上下文路由（所见即所得代码块内第一次全选代码框内容、第二次全选整篇笔记并抑制浮动工具栏，`<input>`/`<textarea>`、源码模式与弹窗输入框内各自原生全选）。
  **Two-stage code block `Cmd/Ctrl+A` Select All & macOS `⌘A` menu routing**: Removed the `NodeRange` extension mount that overrode `CodeBlock`'s `Mod-a` shortcut (also restoring standard `Shift+ArrowUp/Down` text selection) and routed macOS native `Select All` (`⌘A`) contextually so code blocks select their interior on first press and the full note on second press (with `BubbleMenu` suppression) while preserving native selection in `<input>`/`<textarea>`, Source mode, and open modal dialogs.

---

## [0.4.0] - 2026-12-22

聚焦微信公众号纸墨排版预览与富文本一键导出工作台、块级拖拽手柄快捷菜单、克制化浮动格式工具栏以及侧栏文件树瞬时指针响应的特性与体验版本（`v0.4.0`）。
Feature and editing ergonomics release (`v0.4.0`) delivering the split-pane WeChat Official Account export studio, block drag-handle action menu, distraction-free floating formatting toolbar controls, and instant pointer-driven file tree responsiveness.

### 新增 · Added

- **微信公众号排版预览与富文本导出工作台（R8.1）**：顶栏新增按需懒加载「导出公众号」入口（所见即所得与源码视图均可只读预览，首屏零体积负担、零脏写盘）；采用左设置面板、右 `375px` 手机实时阅读画布的左右分栏布局，预置 **6 套差异化精品排版主题**（`聚焦 Focused`、`归真 Pure`、`周刊 Digest`、`绚丽 Gorgeous`、`活字 Letterpress`、`简报 Report`）× **8 款东方矿物墨色点缀**与三档字号（`14px` / `15px` / `16px`），内置「外链自动转文末脚注」（自动去重编号并保留 `mp.weixin.qq.com` 微信内链可点击）与「隐藏首行一级标题」开关；自研零 `<style>`、零 `class` 的微信兼容纯内联 CSS 编译层，全面适配微信新版 ProseMirror 编辑器清洗规则与深色模式（行内代码 `<span>` 胶囊保真、列表 `<section><p>` 叶子段落结构与嵌套列表拍平、引用块去双边框、`-webkit-box` + `&nbsp;`/`<br />` 横滑语法高亮代码块、宽度检测豁免及零宽字符语法脱敏以避免微信粘贴弹出“检测到 Markdown 语法”误报）。
  **WeChat Official Account export studio (R8.1)**: Added a lazy-loaded split-pane WeChat export dialog accessible from the top bar in both Edit and Source views (zero initial bundle overhead, zero dirty writes); pairs a settings pane of **6 curated editorial layout themes** (`Focused`, `Pure`, `Digest`, `Gorgeous`, `Letterpress`, `Report`) × **8 mineral ink accents**, 3 font-size presets (`14px` / `15px` / `16px`), deduplicated external-link footnotes (preserving clickable `mp.weixin.qq.com` links), and leading-H1 hiding with a live `375px` mobile preview canvas and one-click rich HTML copy; powered by a class-free, `<style>`-free inline-CSS compiler hardened against WeChat's ProseMirror paste sanitizer, secondary save cleaner, Dark Mode color adaptation, and false-positive Markdown paste prompts.
- **块级拖拽手柄快捷操作菜单**：编辑器左侧块手柄（`⋮⋮`）在保留按住拖拽重排的基础上支持单击展开快捷菜单，提供**复制**（同步写入纯净标准 Markdown 纯文本与 ProseMirror 富文本切片，应用内外粘贴无损）、**在下方插入空行**（自动定位光标）与**删除**（单步可撤销，全文末块安全重置为空段落），并在菜单开启期间锁定手柄位置、关闭后精准归还正文焦点。
  **Block drag-handle action menu**: Clicking the block drag handle (`⋮⋮`) opens a streamlined menu with **Copy** (writing both clean Markdown plain text and ProseMirror HTML slices), **Insert line below**, and **Delete** (single-step undoable, safely resetting the last remaining block) while preserving hold-to-drag block reordering, handle position locking, and post-close editor focus restoration.
- **浮动格式工具栏偏好开关**：在「偏好设置 → 写作」中新增「浮动格式工具栏」开关（默认关闭以保持纯净无遮挡的选字与阅读体验；表格、图片、行内公式悬浮控制栏及 `Cmd/Ctrl+Shift+K` 链接快捷键始终可用）。
  **Floating formatting toolbar preference**: Added a "Floating formatting toolbar" toggle under `Preferences → Writing` (defaulting to off for distraction-free text selection while keeping table, image, inline-math toolbars, and `Cmd/Ctrl+Shift+K` link editing active).

### 优化与调整 · Changed

- **浮动文本气泡菜单精简与触发时机打磨**：将选中文本浮动工具栏精简为纯行内格式操作（加粗、斜体、删除线、行内代码、链接与清除格式）；优化为鼠标拖拽选字松开后再平滑浮现，屏蔽 `Cmd/Ctrl+A` 全选时的浮层干扰，并支持按 `Esc` 键原位收起当前选区的气泡菜单而不丢失文字选区。
  **Streamlined text Bubble Menu & selection timing**: Slimmed the text selection toolbar down to inline-only formatting actions (`Bold`, `Italic`, `Strikethrough`, `Inline code`, `Link`, `Clear formatting`), deferred appearance until pointer drag selection release, suppressed popups on `Cmd/Ctrl+A` Select All, and added `Escape` dismissal without clearing the active text selection.

### 修复 · Fixed

- **侧栏文件树点击瞬时响应与纯指针手势拖拽**：移除 `FileTree` 行在 macOS `WKWebView` 下微移 `3px` 即进入系统原生模态拖拽回弹动画从而吞掉点击事件的 HTML5 `draggable` 属性，重构为纯 Pointer Events 内部拖拽手势（`8px` 位移阈值 + `pointerup` 即时切换文档/折叠目录），并通过 `after:-inset-y-px` 消除相邻文件行之间的 `2px` 点击缝隙盲区。
  **Instant FileTree click responsiveness & pointer-gesture drag**: Replaced native HTML5 `draggable` rows in `FileTree` (which entered macOS `WKWebView`'s modal drag-snapback session on `3px` micro-movements and swallowed clicks) with pure Pointer Events gestures (`8px` drag threshold + immediate `pointerup` activation) and bridged `2px` inter-row hit-target gaps.

---

## [0.3.0] - 2026-12-21

聚焦全栈模块化架构重构、首屏包体积与输入性能精简、Markdown 往返保真边界加固以及多标签异步保存/文件监听/版本历史并发可靠性的架构与质量里程碑版本（`v0.3.0`）。
Architecture, performance, and reliability milestone release (`v0.3.0`) delivering full-stack domain modularization, smaller initial bundle size & leaner typing updates, hardened Markdown round-trip fidelity, and end-to-end concurrency safety across autosave, filesystem watching, version history, and `.zip` backups.

### 优化与调整 · Changed

- **全栈领域模块化分层重构**：将前端 `remark`（`mdast`）双向转换器与 LCS 块级保真、工作区控制器（库切换、标签页、目录树、外部文件同步协作器）、多态选区气泡菜单、编辑器会话与打字机滚动、CodeMirror 源码状态/主题以及双栏偏好设置各子面板拆分为高内聚独立模块；Rust 端同步将单体命令与本地版本历史拆分为 `commands/*` 与 `history/{registry,storage,diff}` 领域模块，并将全局静态配置缓存收口为实例化的 `ConfigStore`。
  **Full-stack domain modularization**: Decomposed the frontend bidirectional `remark` (`mdast`) converter & LCS block preservation, workspace collaborators (vault, tabs, tree, external FS sync), polymorphic selection bubble menu, editor session & typewriter hooks, CodeMirror state/theme modules, and Preferences panels into focused domain modules; split monolithic Rust command handlers and version history into `commands/*` and `history/{registry,storage,diff}` modules and replaced static config caching with an instance-owned `ConfigStore`.
- **首屏包体积瘦身、按需错误边界与高频输入渲染减负**：将偏好设置、版本历史、知识库管理器、页内查找面板与图片灯箱统一改为按需懒加载并包裹 `LazyOverlayBoundary` 独立错误恢复边界；消除 CodeMirror 预加载体积泄漏、隔离未使用的 `yjs` CRDT 运行时并复用 `computeReadingStats` 移除冗余 `CharacterCount` 扩展；减少逐键输入时的多余组件重渲染与高亮重算，为文件树补齐 WAI-ARIA 树形语义，并将阻塞式原生 `window.confirm` 全面升级为非阻塞 `AlertDialog` 确认流。
  **Initial bundle trimming, lazy overlay boundaries & typing render efficiency**: Lazy-loaded non-initial modals (Preferences, Version History, Vault Manager, Find/Replace, Image Lightbox) inside `LazyOverlayBoundary` recovery wrappers; eliminated CodeMirror preload leaks, stubbed unused `yjs` CRDT runtime code, and dropped the redundant `CharacterCount` extension in favor of shared `computeReadingStats`; reduced per-keystroke re-render/highlight overhead, added WAI-ARIA tree semantics to `FileTree`, and replaced blocking native `window.confirm` calls with non-blocking `AlertDialog` flows.
- **纯等宽全宽源码模式重构**：源码视图升级为行号固定贴左、编辑区全宽铺满的标准代码编辑器布局，移除代码块伪卡片与行内胶囊装饰（修复下层选区遮挡与列首偏移），统一采用纸墨主题 `--hljs-*` 纯色彩语法着色。
  **Pure full-width monospace Source mode**: Redesigned Source mode with a left-pinned line-number gutter and full-width code canvas, removing pseudo-card code block and inline-pill decorations (eliminating selection-layer occlusion and column shifts) in favor of pure `--hljs-*` token-color syntax highlighting.
- **分域桌面 E2E 套件与三平台 CI 严格门禁**：将原生桌面 WebDriver E2E 拆分为 7 套正交领域测试规格（支持确定性工作区状态重置），并在 GitHub Actions 三平台矩阵 CI 中新增跨平台 Rust 集成测试、官方网站构建校验、前端包体积预算守卫与 ESLint `--max-warnings 0` 零警告门禁。
  **Domain-split native E2E suite & stricter CI gates**: Split the native desktop WebDriver E2E suite into 7 orthogonal domain specs with deterministic workspace resets, and added cross-platform Rust integration tests, VitePress docs build verification, bundle-size budget guards, and zero-warning ESLint (`--max-warnings 0`) checks to CI.

### 修复 · Fixed

- **Markdown 双向保真、剪贴板序列化与编辑器交互细节加固**：修复表格单元格 `<br>` 硬换行与管道符保真、转义引用块 `> \[!NOTE]` 防误转提示块、首项为空的相邻同标记列表防合并以及行内数学公式紧邻反斜杠/数字的往返幂等（`md1 === md2`）；修复多列表项/多表格行复制结构丢失、纯文件名（如 `README.md`）被误自动转链接、图文混合粘贴优先级与 TSV 粘贴误触发块级输入规则；使用原生 `DOMParser` 解析 HTML 表格粘贴并加固 Mermaid SVG 危险属性/URI 消毒；隔离 `computeReadingStats` 中的 YAML Frontmatter 元数据，统一跨平台 `Cmd/Ctrl` 修饰键抽象（移除重复全局快捷键监听），并修复气泡菜单外部失焦残留、链接悬停粘滞提示、空公式块抢焦点及 `Edit ↔ Source` 跨视图滚动比例同步失效问题。
  **Markdown round-trip fidelity, clipboard serialization & editor UX fixes**: Preserved `<br>` breaks and pipes inside GFM table cells, escaped `> \[!NOTE]` blockquotes, empty-first adjacent lists, and Pandoc inline-math boundary round-trips (`md1 === md2`); fixed multi-item list/table clipboard serialization, bare-filename (`README.md`) auto-link false positives, rich-HTML vs image paste priority, and TSV block input-rule triggers; switched HTML table paste to native `DOMParser` and hardened Mermaid SVG attribute/URI sanitization; isolated YAML Frontmatter from `computeReadingStats`, unified cross-platform `Cmd/Ctrl` modifier handling, and fixed outside-blur `BubbleMenu` dismissal, sticky link tooltips, empty math-block autofocus, and `Edit ↔ Source` proportional scroll sync.
- **异步防抖保存、外部大小写重命名与切库竞态闭环**：将 `DocumentSaveCoordinator` 多张在途状态表收敛为单飞行记录，彻底消除应用内重命名与在途保存交错、复用曾删除文件路径及 macOS/Windows 外部仅改大小写重命名时的标签键分裂与冲突解除失效问题；编辑撤回至已保存内容时自动复位 `dirty: false` 零写盘，并在切换知识库、历史恢复与手动/自动备份全链路补齐单调代数（generation）守卫与草稿刷盘保护。
  **Autosave flight consolidation, case-only rename sync & async generation guards**: Collapsed `DocumentSaveCoordinator` in-flight tracking maps into single per-flight records, closing race windows across in-flight renames, reused deleted paths, and external case-only renames on macOS/Windows; automatically reset `dirty: false` with zero disk writes when edits revert to `savedMarkdown`, and enforced generation guards and pre-backup dirty flushes across vault, history, and backup transitions.
- **Rust 启动预取取消、文件监听自写抑制与历史/备份健壮性**：统一 `StartupPrefetch` 单锁取消闭环并在快速切库/关库时短路过期后台索引构建；拦截保留构建目录（`node_modules`、`target`、`dist`、`build`）的创建/重命名并对齐前端搜索新建路径校验，原子写盘保留 Unix 原文件权限位，目录重命名时对子树注册自写抑制；版本历史采用固定 5 分钟自动保存合并窗口、严格保证 `BeforeRestore` 快照采集顺序、保留跨卷重绑定的未改动存活文档指纹并推迟外部重命名认亲的淘汰 blob GC 至索引落盘之后，修复混合 `CRLF+LF` 行尾 Diff 判定，同时加固活跃 PID 临时文件清扫豁免、同秒多次 `.zip` 备份排序及非 ASCII Unicode 排除规则匹配。
  **Rust startup prefetch cancellation, watcher self-write suppression & history/backup hardening**: Unified `StartupPrefetch` cancellation under a single lock and short-circuited stale background index rebuilds on rapid vault switches; blocked reserved folder mutations (`node_modules`, `target`, `dist`, `build`) with matching search-create validation, preserved Unix file permissions on atomic writes, and suppressed subtree self-writes on folder renames; enforced fixed 5-minute autosave coalescing windows, strict `BeforeRestore` disk capture ordering, live-note cross-volume history fingerprints, post-index-save blob GC on external renames, and mixed-`CRLF+LF` Diff detection, alongside active-PID temp-sweep exclusions, same-second `.zip` archive sorting, and case-insensitive Unicode backup exclusions.

---

## [0.2.0] - 2026-12-20

聚焦知识库管理工作台、Mermaid 图表与 KaTeX 数学公式按需渲染、深度表格/图片/查找替换写作体验及全量 `shadcn/ui` 组件架构升级的重要特性版本（`v0.2.0`）。
Major feature and UI architecture release (`v0.2.0`) delivering the zero-intrusion Vault Manager, lazy-loaded Mermaid diagrams & KaTeX math, upgraded GFM tables/images/find-replace workflows, and a full `shadcn/ui` (`@base-ui/react`) primitive migration.

### 新增 · Added

- **零侵入知识库管理工作台（Vault Manager）**：新增独立双栏知识库管理对话框，支持指定名称与位置新建空白文件夹并直接作为知识库打开、打开已有本地目录、在最近知识库间零闪烁原子切换、在系统文件管理器中定位目录，以及非破坏性地从列表移除（移除当前激活知识库时自动无缝切换至下一知识库，绝不修改或删除磁盘文件）。
  **Zero-intrusion Vault Manager**: Added a dedicated two-pane Vault Manager dialog supporting creating new folder vaults (`Name` + `Location`), opening existing directories, atomic flicker-free switching across recent vaults, revealing folders in the OS file manager, and non-destructive list removal (seamlessly falling back when removing the active vault without touching disk files).
- **按需加载 Mermaid 图表渲染与分栏实时编辑**：默认零包体积驻留，遇到 ` ```mermaid ` 代码块时按需异步加载渲染引擎；默认渲染适配当前纸墨深浅色主题的矢量图，点击进入「上源码、下实时预览」分栏编辑模式（支持 `Preview` / `Split` / `Code` 切换与编辑期语法错误保留上一帧有效图），并支持 `/mermaid`（及拼音首字母 `/lct`）斜杠命令插入。
  **Lazy-loaded Mermaid diagrams & split live editing**: Added zero-initial-overhead ` ```mermaid ` vector diagram rendering synchronized with active light/dark paper-and-ink themes, click-to-edit split mode (`Preview` / `Split` / `Code` with non-destructive syntax error handling), and `/mermaid` (`/lct`) slash insertion.
- **按需加载 KaTeX 行内与块级数学公式**：原生支持 `$...$` 行内公式与 `$$...$$` 独立公式块并按需加载 KaTeX 渲染（零脏写盘、零未知语法破坏）；严格遵循 Pandoc 边界规则保证 `$10 and $20` 等货币文本不被误解析，支持点击公式呼出实时 LaTeX 编辑面板及 `/math`（`/gs`）斜杠快捷插入。
  **Lazy-loaded KaTeX inline & display mathematics**: Added `$...$` inline and `$$...$$` block math rendering with lazy KaTeX loading, strict Pandoc delimiter rules keeping currency like `$10 and $20` as plain text, click-to-edit live LaTeX controls, and `/math` (`/gs`) slash insertion.
- **GFM 表格增强、完整图片工作流与侧栏资源预览**：宽表格支持容器内横向滚动不撑破正文版心，悬浮右/下边缘提供 `+` 快捷增行列按钮、末格按 `Tab` 自动追加新行，并支持 Excel / Numbers / 网页表格（HTML / TSV）直接粘贴为纯净 GFM 表格；补齐 `/image`（`/tp`）选图导入、大图最大高度约束、浮动 `alt` 编辑 / 灯箱预览 / 文件定位工具栏与损坏路径友好占位卡片；侧栏目录树展示知识库图片资源并支持单击灯箱预览，同时升级跨平台截图与复制图片文件直粘（含 macOS TIFF 自动无损转码 PNG）。
  **Upgraded GFM tables, full image workflow & sidebar asset preview**: Added horizontal overflow scrolling, edge `+` column/row quick-add handles, last-cell `Tab` row creation, and HTML/TSV spreadsheet paste for GFM tables; completed `/image` (`/tp`) file import, `max-height` constraints, floating `alt`/Lightbox/Reveal controls, and broken-image placeholders; surfaced image assets in the sidebar file tree with Lightbox preview; and hardened direct screenshot and copied-file clipboard pasting (including automatic macOS TIFF-to-PNG transcoding).
- **智能成对包裹、粘贴 URL 自动转链接、可搜索代码语言选择器与页内正则替换**：选中文本输入括号/引号/反引号自动成对包裹，选中文字直接粘贴 URL 自动转为 `[文本](url)` 并在气泡工具栏新增任务列表切换与 `Cmd/Ctrl+Shift+K` 链接快捷键；代码块语言切换升级为支持别名检索（如 `py`、`ts`、`sh`）的可搜索 Combobox；页内查找替换支持选词自动回填、大小写匹配、全词匹配及正则表达式捕获组（`$1`）批量替换，并打通源码视图下的大纲实时跳转与字数统计。
  **Smart pair-wrapping, paste-URL auto-linking, searchable code language combobox & regex Find/Replace**: Added selection pair-wrapping, paste-URL-over-selection auto-linking, and Bubble Menu task list & `Cmd/Ctrl+Shift+K` link shortcuts; upgraded code block language selection to a searchable alias-aware combobox; upgraded in-note Find & Replace with selection prefill, Match Case, Whole Word, and regex capture-group Replace All; and unified live Outline jumps and word-count stats in Source mode.
- **中英双语 VitePress 官方网站上线**：发布与桌面端共享纸墨视觉风格的中英双语官方网站（简体中文默认根路径与 `/en/` 英文站）及 GitHub Pages 自动部署工作流。
  **Bilingual VitePress official website**: Launched the bilingual official website (Simplified Chinese default root and `/en/` English locale) styled with Inkstone's paper-and-ink aesthetic and automated GitHub Pages deployment.

### 优化与调整 · Changed

- **全量交互组件迁移至 `shadcn/ui`（`@base-ui/react`）与原子化切库状态**：将对话框、确认弹窗、右键与下拉菜单、命令面板、弹出层、分段按钮组、开关、标签页、滑杆、输入框组与徽标统一重构为标准 `shadcn/ui` v4 无障碍原语；将知识库会话切换收敛为单次原子快照提交以彻底消除中间态闪烁；应用 Bundle Identifier 更新为 `org.hstar.inkstone`。
  **Full `shadcn/ui` (`@base-ui/react`) primitive migration & atomic vault session snapshots**: Consolidated all dialogs, alert dialogs, context/dropdown menus, command palettes, popovers, toggle groups, switches, tabs, sliders, input groups, and badges onto standard `shadcn/ui` v4 primitives; unified vault session transitions into atomic single-commit snapshots; and updated the app bundle identifier to `org.hstar.inkstone`.
- **全界面 DOM 几何布局不变量原生 E2E 门禁**：在桌面端 WebDriver E2E 套件中新增覆盖全量弹窗、菜单、顶栏与编辑器浮层的真实渲染盒模型尺寸、同行/纵向排布方向、计算字号与视口边界断言。
  **Native E2E DOM geometry & layout invariant gate**: Added real-WebView bounding-box, flex-orientation, computed font-size, and viewport-containment assertions across all dialogs, menus, headers, and floating editor toolbars in the desktop E2E suite.

### 修复 · Fixed

- **沉浸式顶栏双击缩放、拖拽阈值与跨平台构建加固**：支持双击顶栏空白区域原生最大化 / 还原窗口并加入拖拽位移阈值避免单击误拖动；修复 `shadcn` v4 变体类覆盖、长路径横向撑破弹窗与 Callout 类型菜单点击自动收起问题，并在全平台 CI 矩阵启用 Rust `clippy -D warnings` 严格检查。
  **Titlebar double-click zoom, drag threshold & layout/CI hardening**: Added native window zoom/restore on blank titlebar double-clicks with a drag movement threshold, resolved `shadcn` v4 variant class overrides, long-path flex modal overflow, and Callout radio menu auto-dismissal, and enforced `clippy -D warnings` across all desktop CI targets.

---

## [0.1.1] - 2026-12-19

聚焦原生桌面生命周期、多标签编辑会话连续性与高频写作动线的体验精修版本（`v0.1.1`）。
Desktop lifecycle, multi-tab editing continuity, and high-frequency writing workflow polish release (`v0.1.1`).

### 新增 · Added

- **macOS 原生生命周期与系统菜单栏**：macOS 点击红叉或无标签按 `Cmd+W` 时隐藏窗口驻留 Dock 并秒级唤醒，真正退出（`Cmd+Q` / Dock 退出）统一接入未保存刷新、外部冲突拦截与自动备份收尾；新增原生应用菜单栏（File / Edit / View / Window），接管 `Cmd+W` 优先关闭当前标签页并支持中英界面语言实时重绘。
  **Native macOS window lifecycle & system menu bar**: Closing the window or pressing `Cmd+W` with zero open tabs hides to the Dock with instant reopen, while `Cmd+Q` / Dock Quit runs the full dirty-flush, conflict guard, and backup finalization pipeline; added a localized native macOS menu bar (`File` / `Edit` / `View` / `Window`) routing `Cmd+W` to close the active tab first.
- **标签页独立编辑会话与跨视图滚动同步**：同一挂载实例内切换标签页完整保留每篇文档独立的撤销/重做栈（`Cmd/Ctrl+Z`）、光标选区与像素级滚动位置，在「编辑 ↔ 源码」切换时按比例同步阅读进度，并在跨挂载恢复时按当前实例 Schema 安全重建。
  **Per-tab editor session cache & cross-view scroll sync**: Preserved independent undo/redo history (`Cmd/Ctrl+Z`), cursor selection, and exact scroll position across tab switches, synchronized proportional reading progress across `Edit ↔ Source` toggles, and safely rebuilt `EditorState` against the live schema across remounts.
- **全文检索命中定位与零结果一键建笔记**：从 `Cmd/Ctrl+K` 打开正文检索结果自动滚动并高亮首个匹配词；当搜索无匹配结果时支持回车一键创建对应笔记（支持 `folder/note` 自动补齐父目录）。
  **Search match reveal & zero-result quick note creation**: Opening a content hit from `Cmd/Ctrl+K` automatically scrolls to and highlights the matched term, and zero-match queries offer instant `Enter`-to-create note support (including nested `folder/note` paths).
- **代码块缩进与两段式全选、GFM 表格列对齐及源码图片粘贴**：代码块内支持 `Tab` / `Shift+Tab` 单行与多行缩进/反缩进（不逃逸焦点）及两段式 `Cmd/Ctrl+A`（首次仅选中代码块内容，再次按全选全文）；表格浮动工具栏新增左 / 中 / 右列对齐控制（标准 `:---` / `:---:` / `---:`）；源码视图原生支持粘贴或拖入图片落盘至 `assets/` 并插入相对路径语法。
  **Code block Tab/Mod+A ergonomics, GFM table column alignment & Source image paste/drop**: Added single/multi-line `Tab` / `Shift+Tab` indent/outdent and two-stage `Cmd/Ctrl+A` inside code blocks, GFM table column alignment controls (`:---`, `:---:`, `---:`) in the bubble toolbar, and direct image paste/drop into `assets/` in Source mode.
- **标签页右键管理与拖拽排序、目录树排序及面包屑重命名**：标签栏支持横向拖拽重排、双击内联重命名及右键菜单（关闭其他、关闭右侧、重命名、复制相对路径、在 Finder/资源管理器显示）；侧栏新增按名称 / 最近修改时间排序切换、拖拽悬停 `500ms` 自动展开目录、`Cmd/Ctrl+N` 跟随当前活动文档所在目录新建笔记，以及正文顶部面包屑单击文件名内联重命名；版本历史支持手动快照自定义备注与 `↑` / `↓` 键盘快速对比。
  **Tab context menu & drag reorder, file tree sort toggle & breadcrumb rename**: Added tab drag reordering, double-click tab rename, and right-click tab actions (`Close Others`, `Close to the Right`, `Rename`, `Copy Relative Path`, `Reveal`); added sidebar A–Z / Modified time sorting, `500ms` drag-hover folder auto-expand, context-aware `Cmd/Ctrl+N`, inline filename rename from top breadcrumbs, and manual snapshot labels with `↑` / `↓` keyboard navigation in Version History.
- **相对链接悬停提示、GitHub 风格标题锚点与缺失笔记引导**：按住 `Cmd/Ctrl` 悬停链接展示手型光标与快捷提示，完整对齐 GitHub GFM 标题锚点（含中英文混排与重复标题 `-1` 计数），点击不存在的本地 `.md` 相对链接时提供一键创建入口。
  **Link hover affordance, GFM heading slugs & missing-note banner**: Added `Cmd/Ctrl` hover pointer affordance, full GitHub-compatible heading anchor slug resolution (including CJK and duplicate `-1` suffixes), and a non-intrusive banner to create missing relative `.md` targets in one click.

### 修复 · Fixed

- **弹窗遮罩防误关、跨挂载 Schema 隔离与目录重命名同步**：修复模态框内按下拖拽选字滑出边界或顶栏按下穿透导致的弹窗瞬时自关闭；隔离跨卸载重挂载时的 ProseMirror/CodeMirror 编辑器实例状态，修复面包屑与 Frontmatter 兄弟节点重复 React `key` 残留旧 DOM，以及应用内目录重命名/移入回收站时的延迟文件监听竞态。
  **Modal backdrop guard, cross-mount editor state isolation & folder-rename race fixes**: Prevented modal self-dismissal on text-selection drag-out and pointerdown bleed-through, isolated cached editor snapshots across unmount/remount boundaries, fixed duplicate sibling React keys on breadcrumbs/frontmatter, and eliminated delayed FSEvents watcher races during in-app folder renames and Trash moves.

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

[Unreleased]: https://github.com/hstarorg/Inkstone/compare/v0.4.3...HEAD
[0.4.3]: https://github.com/hstarorg/Inkstone/releases/tag/v0.4.3
[0.4.2]: https://github.com/hstarorg/Inkstone/releases/tag/v0.4.2
[0.4.1]: https://github.com/hstarorg/Inkstone/releases/tag/v0.4.1
[0.4.0]: https://github.com/hstarorg/Inkstone/releases/tag/v0.4.0
[0.3.0]: https://github.com/hstarorg/Inkstone/releases/tag/v0.3.0
[0.2.0]: https://github.com/hstarorg/Inkstone/releases/tag/v0.2.0
[0.1.1]: https://github.com/hstarorg/Inkstone/releases/tag/v0.1.1
[0.1.0]: https://github.com/hstarorg/Inkstone/releases/tag/v0.1.0
[0.0.5]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.5
[0.0.4]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.4
[0.0.3]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.3
[0.0.2]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.2
[0.0.1]: https://github.com/hstarorg/Inkstone/releases/tag/v0.0.1
