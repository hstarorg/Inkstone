# Inkstone 开发路线图

## 目标与非目标

**目标**：面向 AI 时代的极简本地优先桌面个人知识库（类 Obsidian，但足够克制）。
核心聚焦三件事：

1. **磁盘目录 + 纯 `.md` 文档作为唯一基础**：零侵入打开电脑上任意文件夹，人类、Git 与外部 AI 工具均可直接无障碍读写。
2. **极佳的编辑体验与阅读体验**：Typora 风格的所见即所得写作体验 + 干净专注的阅读模式，同时以工程级约束把 Markdown 作为真正的一等公民。
3. **原生面向 Git 的版本控制与备份机制**：目录天然即 Git 仓库，提供内建历史版本、Diff 对比、快照提交与远端仓库备份能力。

平台策略：**macOS 一等公民**（深度测试、体验打磨），Windows / Linux 保证可用（CI 构建 + 发布安装包 + 基础冒烟）。

**非目标**（明确不做，防止范围蔓延）：

- 协同编辑（无 CRDT、无实时协议）
- 移动端 / Web 端（架构不排斥，但不做额外预留）
- 内置 AI 功能（不内嵌 LLM/聊天面板；转而做到对外部 AI 工具极致友好）
- 插件系统
- 静态加密与私有同步协议（纯明文 `.md` 交由磁盘加密 / Git 远端处理）
- 内置白板/自由画布（图表需求由 Markdown 内 Mermaid 承担）
- 复杂数据库 / 多维表 / Dataview 查询语言

## 基础假设与技术栈

- **框架**：Tauri 2 + React 19 + TypeScript + Vite，包管理 pnpm；UI 组件 shadcn/ui + Tailwind v4
- **License**：MIT
- **后端（Rust）**：文件 IO、目录树操作、OS 回收站、文件系统监听（实时感知外部/AI 改动）、**纯内存检索索引**（无 SQLite / 无 C 原生编译依赖）、Git 集成；前端绝不直接碰文件系统
- **编辑器（前端）**：Tiptap v3（负责交互与渲染）+ **自研 `remark`（`mdast`）双向转换层**（负责 `.md` 读写）
- **跨平台约束**：路径处理全走 Rust 侧统一 API；快捷键用 Cmd/Ctrl 抽象

### Tiptap 作为 Markdown 一等公民的 4 条工程铁律

所有编辑器开发必须严格遵守以下红线，任何违反均视为缺陷：

1. **Schema 锁死在 Markdown 能力范围内**：仅保留标准 Markdown 可干净表达的节点与标记；`TableCell` / `TableHeader` 覆盖为 `content: 'inline*'` 杜绝不可序列化的复杂表格；禁止引入字体颜色、段落对齐、多栏排版等富文本花活。
2. **严格 Frontmatter 隔离 + 严格脏检查**：读取时拆分 YAML Frontmatter 并在未修改时原样字节拼回；仅监听真实用户编辑（`transaction.docChanged` 且排除初始加载/外部重载）才允许写盘，只读打开绝不触碰原文件。
3. **自主掌控 Remark 转换层**：不把 `@tiptap/markdown` 当黑盒落盘；用 `remark` + `remark-gfm` 自研 `ProseMirror Doc <-> mdast` 双向转换器，并为未识别语法/HTML 注释提供保真节点，绝不静默丢内容。
4. **黄金样本集 Round-trip 幂等测试**：维护 20–30 篇真实复杂 `.md` 样本进入 `pnpm check` CI 门禁，强制断言 `serialize(parse(serialize(parse(raw)))) === serialize(parse(raw))`。

---

## 里程碑

### M0 · 脚手架与工程化（已完成，保留复用）

- [x] pnpm + Vite + React 19 + TS + Tauri 2 初始化，`pnpm tauri dev` 跑通
- [x] 品牌 logo（`docs/assets/logo.svg`）、全平台应用图标与 web favicon
- [x] Tailwind v4 + shadcn/ui 接入
- [x] 基础工程化：ESLint 9 + Prettier + rustfmt + clippy，`pnpm check` 一键全查
- [x] GitHub Actions 三平台矩阵 CI（macOS / Windows / Linux）

### R1 · 减法清理（移除历史重型模块）

> 目标：在构建新存储与转换层前，把不再符合定位的模块彻底清干净，让代码库轻装上阵。

- [x] Rust 侧移除静态加密与 SQLite：`src-tauri/src/crypto.rs`、`session.rs`、`index.rs`（旧 SQLCipher 版）、旧 `vault.rs`/`docs.rs`/`assets.rs` 加密分支；从 `Cargo.toml` 移除 `argon2`、`chacha20poly1305`、`hkdf`、`zeroize`、`getrandom`、`data-encoding`、`rusqlite`、`ulid`
- [x] 前端移除加密 UI：`change-password-panel.tsx`、旧 `trash-panel.tsx`、解锁/恢复码/加密创建流程
- [x] 移除 Plait 画布模块：`src/components/richer-canvas/`、`src/components/richer-editor/canvas-node*`、`src/spike/`、`patches/`，以及 `package.json` 中 `@drawnix/*`、`@plait*`、`laser-pen`、`mobile-detect` 依赖
- [x] 保持应用能正常编译与启动（空壳或占位视图），前端检查全绿

**验收**：`pnpm check` 全绿；`Cargo.toml` 无 SQLite/OpenSSL/加密依赖；`package.json` 无 Plait/Drawnix 依赖；增量编译与 `cargo test` 极速完成。

### R2 · 磁盘目录 Vault、纯 `.md` 存储层与内存索引

> 目标：实现零侵入的文件夹打开、目录树 CRUD、相对路径资源、外部变更监听与纯内存全文检索。

- [x] Rust 配置存储：OS 应用配置目录存轻量 JSON（最近打开的目录列表、上次打开文档等），**不在 Vault 内生成任何隐藏文件**
- [x] Rust 目录树与 `.md` IO 命令：打开任意文件夹、递归扫描目录树（遵守 `FORMAT.md` 忽略规则）、读取/原子写入 `.md`（含行尾保留与写入前外部变更校验）、新建/重命名/移动文件与文件夹、删除移入操作系统回收站（`trash` crate）
- [x] Rust 图片资源命令：保存粘贴/拖入图片至 Vault `assets/<hash>.<ext>` 并返回相对当前文档的标准 Markdown 路径；按文档相对路径安全解析本地图片展示
- [x] Rust 文件系统监听（`notify`）：实时感知外部程序 / AI Agent / Git 对 Vault 内文件的增删改重命名，过滤自身写盘事件，向前端推送变更事件
- [x] Rust 纯内存搜索索引：打开 Vault 时扫描全部 `.md` 构建内存索引，支持文件名模糊快搜与正文全文检索（天然支持 1–2 字符中文与英文），随保存和文件监听增量更新
- [x] 单元测试覆盖：路径穿越防御、跨平台非法文件名校验、原子写与外部变更冲突检测、中英文长短词内存搜索

**验收**：打开任意已有 Markdown 目录（含 Git 仓库）后 `git status` 零新增隐藏文件；用外部终端修改/新建 `.md` 文件后应用秒级感知；1000 篇文档规模下内存搜索响应 < 20ms。

### R3 · Remark 双向转换层与 Tiptap Markdown 一等公民改造

> 目标：把 Tiptap 改造成严格保真、幂等稳定的纯 Markdown 编辑器。

- [x] 裁剪 `richer-editor` Schema：移除文字颜色（`TextStyle`/`Color`）、段落对齐（`TextAlign`）、高亮色板等非 Markdown 特性；覆盖 `TableCell` / `TableHeader` 为 `content: 'inline*'`；将 Callout 对齐为 GitHub Alerts（`NOTE`/`TIP`/`IMPORTANT`/`WARNING`/`CAUTION`）
- [x] YAML Frontmatter 隔离模块：读取拆离 `rawFrontmatter` 与结构化属性，顶部可折叠属性栏展示；未改动 Frontmatter 时写回原样拼回
- [x] 自研 `remark`（`mdast`）↔ `ProseMirror Doc` 双向转换层：支持标题、段落、嵌套列表、任务列表、引用、GitHub Alerts、围栏代码块、GFM 表格、图片（相对路径）、分割线及行内标记；为未识别块/HTML 注释/原始 HTML 提供只读保真节点，绝不静默丢弃；支持**块级最小 Diff 原样保存**（未改动顶层块原样切片写回，最小化 `git diff`）
- [x] 严格脏检查与防抖保存：仅真实用户编辑标记 dirty，500ms 防抖保存 + 切换/关闭前 flush；只读打开文档绝不触发写盘；外部修改与 dirty 状态冲突时弹窗保护
- [x] 黄金样本集自动化测试（Vitest）：收集 25+ 篇真实复杂 `.md`（嵌套列表、代码块套反引号、表格含 `|` 与行内代码、中英文混排、Frontmatter、HTML 注释、GitHub Alerts、特殊符号转义），验证 `md1 === md2` 严格幂等并接入 `pnpm check`

**验收**：黄金样本集 100% 幂等通过；依次打开全部样本浏览后 `git status` 完全干净；表格内按回车或粘贴多行不会破坏 GFM 格式。

### R4 · 极佳编辑体验与阅读体验

> 目标：打造干净克制、顺手耐看的桌面 Markdown 读写工作台。

- [x] **目录树侧栏**：文件夹折叠/展开、当前文件高亮与自动定位、新建文件/文件夹、内联重命名、移动、删除进回收站、侧栏收起
- [x] **所见即所得 / 源码 双视图与只读锁（WYSIWYG / Source + Read-only Lock）**：收敛为「所见即所得（默认）」与「纯文本 Markdown 源码」两套核心视图（`Cmd/Ctrl+/` 一键互切，排查复杂语法或直接编辑原始 Markdown/Frontmatter）；配套零排版跳动的轻量「只读锁定（Lock）」（`Cmd/Ctrl+Shift+L` / `Cmd/Ctrl+E`），锁定时全面拦截双视图误触输入，并支持单击直达链接与图片点击灯箱预览
- [x] **文档大纲面板（Outline）**：实时提取标题层级、阅读/编辑滚动跟随高亮、点击平滑跳转
- [x] **写作体验打磨**：复用并精修 Slash 菜单（含中文/拼音别名）、气泡工具栏、代码块语言选择与高亮、查找替换（Cmd/Ctrl+F）、聚焦/打字机模式、字数与预计阅读时长统计
- [x] **Cmd/Ctrl+K 快速跳转与全文搜索**：融合「按文件名快速打开」与「全文内容检索」，支持高亮片段预览与纯键盘导航
- [x] **纸墨主题系统**：预置 4 套高对比度纸墨主题（浅色：Xuan Paper / Porcelain；深色：Inkstone / Sumi Night），支持系统深浅色自动跟随与全界面/Prose/代码块色彩统一
- [x] **多标签页与禅模式**：顶部多标签栏（同名目录消歧、脏态/冲突标示、中键/快捷键关闭与 `Cmd/Ctrl+1..9` 切换）与一键全屏禅模式（`Cmd/Ctrl+Shift+Enter`，悬浮轻提示退出）
- [x] **写作细节与偏好配置（`Cmd/Ctrl+,`）**：字号/行距/页宽实时调节、智能标点开关、中英文自动加空格开关（IME 合成安全）与一键格式化、Slash 菜单开关、字数统计开关、代码块行号与折叠开关、最小 Diff 保真开关，以及「复制为富文本」「打印/导出 PDF」实用菜单
- [x] 全部 UI 文案统一规范英文

**验收**：把 10 篇真实长篇技术/个人笔记目录直接打开，在所见即所得视图、源码视图与只读锁定间自由切换，排版清晰、零位移无格式抖动、外部 AI 改写文件后无缝刷新。

### R6 · Git 版本控制与备份机制

> 目标：让知识库拥有可靠的历史回溯与跨设备备份能力，同时完全基于标准 Git（零私有锁定）。

- [ ] **仓库状态感知**：自动检测 Vault 是否为 Git 仓库；非 Git 仓库时支持一键初始化（含合理默认 `.gitignore`）
- [ ] **快照与自动提交**：展示当前未提交变更数与变更文件列表；支持一键手动提交与可配置间隔的自动本地提交（防误删/误改兜底）
- [ ] **单文档历史与 Diff**：查看当前 `.md` 的提交时间线、逐版本 Diff 对比、一键恢复到指定历史版本
- [ ] **远端备份与同步**：配置 Git Remote（SSH / HTTPS Token），一键 Push / Pull 备份；发生合并冲突时清晰展示冲突状态与文件，永不静默丢数据

**验收**：修改文档 → 自动/手动快照 → 查看历史 Diff → 恢复旧版本全流程跑通；推送至远端私有 Git 仓库并在另一目录拉取完整还原。

### R7 · 打磨与发布

**R7.1 · 三平台打包与 Release 流水线**

- [ ] 新增 `.github/workflows/release.yml`：push `v*` tag 触发三平台矩阵构建并发布至 GitHub Release
- [ ] 产物范围：macOS dmg（无 Apple Developer 账号前暂未签名/公证，后续补齐）、Windows NSIS（暂不买代码签名证书，接受 SmartScreen "未知发布者" 提示先上线）、Linux AppImage + deb
- [ ] 开启 `bundle.createUpdaterArtifacts: true`，使用官方 `tauri-apps/tauri-action` 自动执行 minisign 签名并汇总生成 `latest.json` 上传至 GitHub Release

**R7.2 · 自动更新（全桌面平台优先就地安装，失败自动降级下载）**

- [ ] **密钥与配置**：生成 minisign 密钥对（私钥仅存 GitHub Actions Secret 绝不入库，公钥写入 `tauri.conf.json` 的 `plugins.updater.pubkey`）；接入 `tauri-plugin-updater` + `tauri-plugin-process`，配置 `plugins.updater.endpoints` 与 `capabilities/default.json` 权限（`updater:default`、`process:default`）
- [ ] **检查与交互策略**：启动后静默请求一次更新清单（离线/网络失败静默忽略，不弹报错），并在应用内提供手动 "Check for updates" 入口；发现新版本以非侵入提示条展示（不打断阅读或编辑），由用户主动点击触发
- [ ] **优先安装 + 失败兜底**：macOS / Windows / Linux 统一优先尝试应用内下载、验签并重启安装；若下载、验签或安装因权限/签名/系统限制失败，自动展示错误并降级提供一键跳转 GitHub Release 下载页（同时保留重试按钮）
- [ ] **重启前数据保护**：点击"更新并重启"后不得绕开数据保护——若当前文档处于外部修改冲突态（`conflict`）则阻止重启并提示先处理冲突；否则必须先执行 `flushPendingSave()` 将防抖中的脏编辑落盘且确认成功后才调用 `relaunch()`
- [ ] **端到端验证**：跑通一次真实版本跳变（旧版 build 指向真实 GitHub Release，验证检测 → 下载 → 签名校验 → 落盘保护 → 重启全流程）

**R7.3 · 首次启动引导、冒烟与 v0.1.0 发布**

- [ ] 首次启动引导：打开已有 Markdown 文件夹，或一键创建含示例笔记的新目录
- [ ] 三平台手工冒烟清单：目录树 CRUD、读/写/源码三模式切换、外部/AI 变更重载与冲突保护、搜索、Git 历史与备份、中文输入法
- [ ] 更新 README 截图、下载链接及 macOS 未签名首次打开说明，打 `v0.1.0` tag

**验收**：macOS 干净机器从下载 dmg 到打开已有 Markdown 文件夹开始阅读/写作 ≤ 1 分钟、无终端操作；Windows / Linux 安装包可用，且自动更新完成一次真实版本跳变验证。

### 可选扩展（低优先级，原 R5）· 知识网络与技术写作

> 定位：非核心发布阻塞项，待主线稳定与发布后按需排期（全部保持纯文本 Markdown，不引入私有格式）。

- [ ] **双链 `[[wikilink]]`**：输入 `[[` 自动补全 Vault 内笔记、点击跳转（阅读/编辑模式均支持）、反向链接面板（基于 Rust 内存索引实时维护）
- [ ] **标签系统**：解析 YAML Frontmatter `tags` 与正文 `#tag`，提供轻量标签筛选视图
- [ ] **Mermaid 图表块**：` ```mermaid ` 代码块支持源码编辑与实时渲染预览（阅读模式直接渲染图表）
- [ ] **数学公式（KaTeX）**：行内 `$x$` 与块级 `$$...$$` 渲染与编辑，纳入 Round-trip 黄金测试

**验收**：双链跳转与反链实时准确；含公式、Mermaid 与双链的技术笔记在编辑/阅读/外部工具间无损往返。

---

## 主要风险与对冲

| 风险                                         | 对冲                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| Tiptap 写回 Markdown 出现转义膨胀或格式漂移  | 放弃 `@tiptap/markdown` 黑盒落盘；自研 `remark` 双向转换层 + 25 篇黄金样本 CI 幂等门禁 |
| 打开只读文件误改磁盘导致 `git status` 变脏   | 严格区分初始加载/外部重载与真实用户编辑；未 dirty 绝不调用写盘命令                     |
| 外部 AI Agent 编辑文件与编辑器未保存内容冲突 | Rust 文件监听 + 写盘前内容/mtime 校验；clean 自动重载、dirty 明确提示不静默覆盖        |
| 外部 `.md` 含非标准语法或 HTML 注释被吃掉    | 转换层引入原始块保真节点；Frontmatter 未改时原样字节拼回                               |
| 超大 Vault（>10,000 篇）内存索引启动慢       | 索引逻辑封装在 Rust 独立模块，未来可无痛升级为并发扫描或持久化索引而不改接口           |

## 已决策

1. 产品形态：纯 Markdown（`.md`）+ 磁盘目录的极简本地知识库，面向 AI 时代与 Git 工作流
2. 零侵入：任意目录即 Vault，不往 Vault 内写任何隐藏文件；删除走系统回收站；索引走 Rust 纯内存（无 SQLite）
3. 编辑器路线：保留 Tiptap v3 + 自研 `remark` 双向转换层 + 严格遵守 4 条 Markdown 一等公民工程铁律
4. 裁剪范围：彻底移除静态加密（M5）与 Plait 画布（M3）
5. 版本控制与备份：基于标准 Git（历史、Diff、自动快照、远端仓库备份）
6. 技术底座：Tauri 2 + React 19 + TS + Vite + Tailwind v4 + shadcn/ui，MIT License，macOS 一等公民
7. 自动更新与签名策略：基于 GitHub Release + Tauri updater（minisign）；macOS / Windows / Linux 全桌面平台统一优先尝试应用内下载验签并重启安装，遇到权限或未公证拦截等失败时自动降级展示错误并提供一键跳转 GitHub Release 下载页；Windows 暂不采购代码签名证书
8. 优先级收敛：双链/标签/Mermaid/KaTeX（原 R5）后移至低优先级可选扩展，主线优先推进 Git 版本控制与发布打磨

## 待决策

暂无。
