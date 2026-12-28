# Inkstone 开发路线图

## 目标与非目标

**目标**：面向 AI 时代的极简本地优先桌面个人知识库（类 Obsidian，但足够克制）。
核心聚焦三件事：

1. **磁盘目录 + 纯 `.md` 文档作为唯一基础**：零侵入打开电脑上任意文件夹，人类、Git 与外部 AI 工具均可直接无障碍读写。
2. **极佳的编辑体验与阅读体验**：Typora 风格的所见即所得写作体验 + 干净专注的阅读模式，同时以工程级约束把 Markdown 作为真正的一等公民。
3. **零依赖本地版本历史与原生 Git / AI 协作友好**：内置开箱即用的单文档历史快照、行级/词级 Diff 对比与防误改/防误删一键回滚（外部 AI 改盘未 commit 亦可随时比对撤回），同时保持目录零隐藏文件污染，无缝融入用户现有的 Git 终端、AI Agent 与云盘同步工作流。

平台策略：**macOS 一等公民**（深度测试、体验打磨），Windows / Linux 保证可用（CI 构建 + 发布安装包 + 基础冒烟）。

**非目标**（明确不做，防止范围蔓延）：

- 协同编辑（无 CRDT、无实时协议）
- 移动端 / Web 端（架构不排斥，但不做额外预留）
- 内置 AI 功能（不内嵌 LLM/聊天面板；转而做到对外部 AI 工具极致友好）
- 插件系统
- 静态加密与私有同步协议（纯明文 `.md` 交由磁盘加密 / Git 远端 / 系统云盘处理）
- 内置重型 Git 客户端（不在应用内维护分支、SSH/Token 凭据或远端 Push/Pull 合并冲突，交由用户原生 Git 工具链处理）
- 内置白板/自由画布（图表需求由 Markdown 内 Mermaid 承担）
- 复杂数据库 / 多维表 / Dataview 查询语言
- 双链 `[[wikilink]]` / 反向链接与标签系统（保持标准 CommonMark + GFM 纯粹性，不构建网状图谱或标签索引）

## 基础假设与技术栈

- **框架**：Tauri 2 + React 19 + TypeScript + Vite，包管理 pnpm；UI 组件 shadcn/ui + Tailwind v4
- **License**：MITNC-1.1（Source-Available / Anti-Capture）
- **后端（Rust）**：文件 IO、目录树操作、OS 回收站、文件系统监听（实时感知外部/AI 改动）、**纯内存检索索引**与**零侵入本地版本历史 & Diff 引擎**（无 SQLite / 无 C 原生编译依赖）；前端绝不直接碰文件系统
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
- [x] **零侵入 Vault 管理器**：侧栏底部精简 Vault 快速切换菜单与 `Manage vaults…` 入口（同步接入 macOS `File` 菜单），提供左右分栏式 Vault 管理器（已记录库列表、`Reveal in Finder/Explorer`、`Remove from list` 非破坏性移除、内联指定名称与父目录 `Create new vault` 新建空库及 `Open folder as vault` 打开已有目录）
- [x] **所见即所得 / 源码 双视图与只读锁（WYSIWYG / Source + Read-only Lock）**：收敛为「所见即所得（默认）」与「纯文本 Markdown 源码」两套核心视图（一键互切，排查复杂语法或直接编辑原始 Markdown/Frontmatter）；配套零排版跳动的轻量「只读锁定（Lock）」，锁定时全面拦截双视图误触输入，并支持单击直达链接与图片点击灯箱预览
- [x] **文档大纲面板（Outline）**：实时提取标题层级、阅读/编辑滚动跟随高亮、点击平滑跳转
- [x] **写作体验打磨**：复用并精修 Slash 菜单（含中文/拼音别名）、气泡工具栏、代码块语言选择与高亮、查找替换（Cmd/Ctrl+F）、聚焦/打字机模式、字数与预计阅读时长统计
- [x] **Cmd/Ctrl+K 快速跳转与全文搜索**：融合「按文件名快速打开」与「全文内容检索」，支持高亮片段预览与纯键盘导航
- [x] **纸墨主题系统**：预置 4 套高对比度纸墨主题（浅色：Xuan Paper / Porcelain；深色：Inkstone / Sumi Night），支持系统深浅色自动跟随与全界面/Prose/代码块色彩统一
- [x] **多标签页与禅模式**：顶部多标签栏（同名目录消歧、脏态/冲突标示、中键或 `Cmd/Ctrl+W` 关闭、`Cmd/Ctrl+T` 新建）与一键全屏禅模式（悬浮轻提示或 `Esc` 退出）
- [x] **写作细节与偏好配置（`Cmd/Ctrl+,`）**：字号/行距/页宽实时调节、智能标点开关、中英文自动加空格开关（IME 合成安全）、Slash 菜单开关、字数统计开关、代码块行号与折叠开关、最小 Diff 保真开关
- [x] 全部 UI 文案统一规范英文

**验收**：把 10 篇真实长篇技术/个人笔记目录直接打开，在所见即所得视图、源码视图与只读锁定间自由切换，排版清晰、零位移无格式抖动、外部 AI 改写文件后无缝刷新。

### R6 · 零依赖本地版本历史与 Diff 回溯

> 目标：在不依赖本机安装 Git、且不在 Vault 内产生任何隐藏文件的前提下，提供开箱即用的单文档时光机、AI 改写前后 Diff 对比与抗改名/防误删恢复能力。

- [x] **零侵入快照存储与抗改名追踪（Rust）**：在 OS `app_data_dir/history/<vault_id>/` 下以纯文件 + 轻量 JSON 索引存储快照（无 SQLite / 无 C 依赖）；通过文件系统目录唯一 ID（`inode` / NTFS `FileID`）与目录内容指纹识别整个 Vault 根目录的外部改名/搬家，支持应用内重命名同步迁移、外部子目录/文件重命名按内容 SHA-256 自动认亲，以及已删除/孤儿文档历史的全局检索找回
- [x] **智能去重采样与 AI 改写前保护**：严格按内容 SHA-256 去重并保留原始行尾；覆盖打开基线、编辑时间窗口合并采样与切换归档、手动打快照、**外部程序 / AI Agent 改盘触发热重载前自动留存旧版**、以及历史恢复/冲突覆盖前自动兜底备份；内置单文档条数上限淘汰与偏好设置历史空间查看/一键清理
- [x] **纯 Rust 文本 Diff 引擎**：基于纯 Rust `similar` 计算任意历史快照与当前文档的行级增删统计（`+N / -M`）及行内词级高亮 Unified Diff
- [x] **单文档历史时间线、Diff 视图与已删恢复 UI**：提供顶栏历史入口，展示带触发来源徽标（自动/手动/外部修改前/恢复前备份）的时间线、红绿行内 Diff 与该版原文预览切换、一键无损恢复到指定历史版本，并支持搜索恢复当前 Vault 内已被删除或外部改名的历史笔记

**验收**：在未安装 Git 或非 Git 普通目录下，完成编辑文档 → 手动/自动快照 → 外部 AI 直接改写文件（无 commit） → Finder 改名目录 → 外部删除文件的全链路测试，均可准确查看红绿 Diff 并一键无损恢复，且 Vault 目录内始终零新增隐藏文件。

### R6.5 · 整库打包备份与自动归档（标准 `.zip`）

> 目标：为外部 AI 批量改动前的时间点封存、冷备迁移与网盘误删同步兜底提供零侵入、零私有锁定的整库 `.zip` 备份能力。

- [x] **纯 Rust 整库 ZIP 打包与安全边界**：无 C 依赖生成标准 `<VaultName>-YYYYMMDD-HHmmss.zip`（包内含 `<VaultName>/` 顶层目录与原始 `mtime`），采用 `.zip.inkstone-tmp` 原子落盘；默认存入 `app_data_dir/backups/<vault>-<hash>/`，支持自定义外部备份根目录（按 `<VaultName>/` 子目录分库存放），并强制拦截选在当前 Vault 内部的输出路径与越界符号链接
- [x] **可配置打包排除规则与默认集**：硬编码排除 `*.inkstone-tmp*` 与越界软链；提供可按行编辑并支持一键恢复默认的排除规则（默认预置 `.git`、`.DS_Store`、`Thumbs.db`、`.idea`、`.vscode`、`.obsidian`、`node_modules`、`target`、`dist`、`build`、`__pycache__`、`.venv`、`venv`、`*.log` 等），保留全部 `.md`、`assets/` 与用户附件
- [x] **应用运行期自动备份、指纹去重与留存清理**：支持手动「立即备份」（先刷盘脏标签）与自动周期备份（关闭 / 每 1 小时 / 每 6 小时 / 每天，默认每天；含打开 Vault 到期补跑与退出/切库变更收尾，不驻留系统级后台进程）；自动备份通过待打包文件清单指纹去重（无变更自动跳过），并按保留份数（`5` / `10` / `20` / `50`，默认 `10` 份）自动清理最旧备份包
- [x] **偏好设置「知识库备份」面板与预期提醒**：在 `SettingsModal` 集成最近备份状态（时间与体积）、「立即备份」与「打开备份目录」、备份路径选择/重置、频率与保留份数切换、排除规则编辑器，并在 UI 上明确提示“仅在应用运行期间按周期自动备份（未运行时于下次打开或退出时自动补备，无变更自动跳过）”

**验收**：一键备份与自动备份生成的 `.zip` 解压后目录结构与原库一致、已排除 `.git`/`node_modules` 等规则项且 Vault 内零新增文件；尝试将备份目录设为当前 Vault 子目录被可靠拦截；无文件改动时自动备份静默跳过，超出保留份数时旧 `.zip` 自动回收。

### R7 · 打磨与发布

**R7.1 · 三平台打包与 Release 流水线**

- [x] 新增 `.github/workflows/release.yml`：`workflow_dispatch` 手动触发三平台矩阵构建并发布 Draft GitHub Release（避免 Publish Release 创建 tag 时二次重复触发）
- [x] 产物范围：macOS dmg（无 Apple Developer 账号前暂未签名/公证，后续补齐）、Windows NSIS（暂不买代码签名证书，接受 SmartScreen "未知发布者" 提示先上线）、Linux AppImage + deb
- [x] 开启 `bundle.createUpdaterArtifacts: true`，使用官方 `tauri-apps/tauri-action` 自动执行 minisign 签名并汇总生成 `latest.json` 上传至 GitHub Release

**R7.2 · 自动更新（全桌面平台优先就地安装，失败自动降级下载）**

- [x] **密钥与配置**：生成 minisign 密钥对（私钥仅存 GitHub Actions Secret 绝不入库，公钥写入 `tauri.conf.json` 的 `plugins.updater.pubkey`）；接入 `tauri-plugin-updater` + `tauri-plugin-process`，配置 `plugins.updater.endpoints` 与 `capabilities/default.json` 权限（`updater:default`、`process:default`）
- [x] **检查与交互策略**：启动后静默请求一次更新清单（离线/网络失败静默忽略，不弹报错），并在应用内提供手动 "Check for updates" 入口；发现新版本以非侵入提示条展示（不打断阅读或编辑），由用户主动点击触发
- [x] **优先安装 + 失败兜底**：macOS / Windows / Linux 统一优先尝试应用内下载、验签并重启安装；若下载、验签或安装因权限/签名/系统限制失败，自动展示错误并降级提供一键跳转 GitHub Release 下载页（同时保留重试按钮）
- [x] **重启前数据保护**：点击"更新并重启"后不得绕开数据保护——若当前文档处于外部修改冲突态（`conflict`）则阻止重启并提示先处理冲突；否则必须先执行 `flushPendingSave()` 将防抖中的脏编辑落盘且确认成功后才调用 `relaunch()`
- [x] **线上更新清单与签名自动化核验**：直连 GitHub Release `latest.json` 下载全桌面平台更新包（`darwin-aarch64`、`darwin-x86_64`、`windows-x86_64`、`linux-x86_64`），使用 `tauri.conf.json` 内置公钥完成 Ed25519 + BLAKE2b-512 minisign 文件与全局受信注释签名校验，并结合集成测试覆盖重启前防抖落盘与外部冲突拦截

**R7.3 · 自动化冒烟验证与发布文档**

- [x] 原生桌面 E2E 全链路冒烟验证（`pnpm test:e2e`）：目录树 CRUD 与系统回收站、所见即所得/源码双视图与只读锁切换、外部/AI 变更热重载与冲突保护、中英文全文搜索、纸墨主题与中英双语切换、本地版本历史与红绿 Diff 恢复、已删笔记找回、整库 `.zip` 零侵入打包备份
- [x] 更新中英双语 README 产品界面截图、GitHub Releases 下载链接、macOS 未签名首次打开说明及 `v0.1.0` 发布变更日志

**验收**：GitHub Actions 三平台安装包矩阵构建与线上 `latest.json` minisign 密码学验签通过；原生桌面 E2E 全链路冒烟与 `pnpm check` 全绿；README 截图、下载与首次打开指引完备。

### 可选扩展（低优先级）· 技术写作图表与公式

> 定位：非核心发布阻塞项，待主线稳定与发布后按需排期（全部保持纯文本 Markdown，不引入私有格式）。

- [x] **Mermaid 图表块**：` ```mermaid ` 代码块支持源码编辑与实时渲染预览（阅读模式直接渲染图表）
- [x] **数学公式（KaTeX）**：行内 `$x$` 与块级 `$$...$$` 渲染与编辑，纳入 Round-trip 黄金测试

**验收**：含数学公式与 Mermaid 图表的技术笔记在编辑/阅读/外部工具间无损往返。

### R8 · 纸墨排版微信公众号预览与导出

> 目标：在不污染 `.md` 源文件与编辑器 Schema、且 100% 兼容个人主体订阅号（不依赖微信已向个人号回收的 `draft/add` API）的前提下，提供按需懒加载的纸墨风公众号排版预览与富文本导出出口。

**R8.1 · 零配置纸墨排版手机预览、一键复制与本地配图接力**

- [x] **按需懒加载左右分栏预览工作台与多主题系统**：顶栏提供轻量「导出公众号」入口（`React.lazy` 按需加载，首屏零体积负担；所见即所得与源码视图均可只读预览，零脏写盘）；采用左设置、右 `375px` 手机实时画布的左右分栏布局，预置 **6 套差异化精品排版主题**（`聚焦 Focused`、`归真 Pure`、`周刊 Digest`、`绚丽 Gorgeous`、`活字 Letterpress`、`简报 Report`）× **8 款东方矿物墨色点缀**与三档字号（`14px` / `15px` / `16px`），内置「外链自动转文末脚注」与「隐藏首行一级标题 H1」开关，一键复制微信兼容富文本（`text/html` + 脱敏纯文本回退）
- [x] **微信严格兼容的纯内联样式编译层**：基于现有 Markdown 文档语法树与 `lowlight` 输出零 `<style>`、零 `class` 的纯内联 HTML，覆盖多级标题、正文字距行高、列表与任务列表、引用、五态提示块（GitHub Alerts）、横向滚动防吞缩进/防折行语法高亮代码块、GFM 表格及数学公式排版
- [ ] **本地配图与 Mermaid 图表「单击复制位图」侧栏**：公网 `https://` 图片直接保留 `<img>` 交由微信粘贴自动转存；Vault 本地相对路径图片与 ` ```mermaid ` 图表在复制 HTML 中生成醒目占位提示，并在弹窗侧栏列出缩略图卡片，支持通过 Rust 原生图片剪贴板一键复制高清位图至公众号后台对应位置粘贴

**R8.2 · 可选自有轻量图床（S3 / Cloudflare R2）自动传图一次直粘（低优先级可选）**

- [ ] **可选 S3 兼容图床中转**：偏好设置支持可选配置用户自有 S3 / Cloudflare R2 存储；复制公众号格式前由 Rust 自动上传文中本地相对路径图片（及渲染后的 Mermaid PNG）并替换为公网 HTTPS 链接写入剪贴板，利用微信后台粘贴自动转存官方图床机制实现个人订阅号多图长文一次 `Cmd/Ctrl + V` 图文到位

**验收**：打开含代码块、五态提示块、表格、外部链接与本地相对路径图片的长篇 `.md` 文档，切换宣纸/青瓷主题与脚注/H1 开关实时预览无误；一键复制粘贴至微信公众号后台并在点击“保存”二次清洗后排版、代码缩进与配色完好保留，原 `.md` 文件与 `git status` 零变更。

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
5. 版本历史、整库备份与同步边界：内置零依赖单文档版本历史与纯 Rust Diff 引擎（存 OS `app_data_dir/history`），并提供标准 `.zip` 整库打包与运行期智能去重自动备份（默认存 OS `app_data_dir/backups` 或自定义外部目录，支持可配置排除规则与保留份数回收，不驻留系统级后台服务）；不在应用内做重型 Git 客户端，远端同步交由用户原生 Git 工具链或云盘
6. 技术底座：Tauri 2 + React 19 + TS + Vite + Tailwind v4 + shadcn/ui，MITNC-1.1 License，macOS 一等公民
7. 自动更新与签名策略：基于 GitHub Release + Tauri updater（minisign）；macOS / Windows / Linux 全桌面平台统一优先尝试应用内下载验签并重启安装，遇到权限或未公证拦截等失败时自动降级展示错误并提供一键跳转 GitHub Release 下载页；Windows 暂不采购代码签名证书
8. 范围与优先级收敛：明确不做首次启动示例库引导、双链 `[[wikilink]]` 与标签系统；Mermaid/KaTeX 后移至低优先级可选扩展，主线聚焦本地版本历史 Diff（R6）与发布打磨（R7）
9. 微信公众号发布集成边界（R8）：鉴于微信已回收个人主体订阅号草稿箱 `draft/add` 接口权限（报错 `48001`），放弃接入公众号 `AppID/AppSecret` 草稿箱 API 与多平台 Cookie 劫持同步；采用 100% 个人号可用的「按需懒加载 `375px` 纸墨内联排版预览 + 剪贴板富文本直粘 + 本地配图原生剪贴板接力（及可选自有 S3/R2 图床 HTTPS 中转直粘）」路线，不做花哨主题商城，严格保持 `.md` 源文件零污染

## 待决策

暂无。
