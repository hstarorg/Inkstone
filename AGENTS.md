# Inkstone Agent 规约

Inkstone（砚台）：面向 AI 时代的极简本地优先跨平台桌面 Markdown 知识库（类 Obsidian，但足够简化）。以真实磁盘目录与纯 `.md` 文档为唯一基础，追求极佳的编辑与阅读体验，并原生面向 Git 版本控制与备份。

技术栈：Tauri 2 + React 19 + TypeScript + Vite + Tailwind v4 + shadcn/ui；Rust 侧负责文件 IO、目录监听、OS 回收站、纯内存检索索引与 Git 集成（无 SQLite）；前端编辑器为 Tiptap v3 + 自研 `remark`（`mdast`）双向转换层。

## 权威文档

- `docs/ROADMAP.md` — 路线图、已决策项、各里程碑验收标准。**范围问题以此为准**：非目标（协同编辑、移动端/Web、内置 AI、插件系统、静态加密、内置白板/画布、复杂数据库、双链/反链与标签系统）一律不做，新想法追加到 ROADMAP 而不是直接实现。
- `docs/FORMAT.md` — 磁盘目录约定、零侵入规则、Markdown 方言、Frontmatter/图片/外部变更契约的唯一权威。

## 硬性规则

- **逐任务确认**：每个任务动手前先向用户说明要做什么并获得确认，一次只推进一个已确认的任务；用户一句"继续推进"不构成对后续任务的批量授权。
- **git 写操作需显式指令**：默认只执行 status、log、diff 等只读查询；仅在用户明确下达指令时才可执行 branch / add / commit / push 等写操作，禁止自行提交或推送，也禁止 force push / reset --hard 等破坏性操作。
- **格式先行**：任何落盘格式或 Markdown 读写约定的新增/修改，必须先更新 `docs/FORMAT.md` 并经用户确认，再写代码；实现须遵守其总则（零侵入、严格脏写、原子写、行尾保留）。
- **Markdown 一等公民（4 条铁律）**：
  1. 编辑器 Schema 严格锁死在 Markdown 可表达范围内（`TableCell`/`TableHeader` 限 `inline*`，禁止颜色/对齐/多栏等非 Markdown 排版属性）。
  2. YAML Frontmatter 严格隔离（未修改原样字节拼回），且严格脏检查（未发生真实用户编辑绝不写盘）。
  3. 磁盘 `.md` 读写走自研 `remark`（`mdast`）↔ `ProseMirror Doc` 双向转换层，未识别语法/HTML 注释须原样保真，禁止静默丢弃。
  4. 任何转换层或编辑器 Schema 变更必须通过黄金样本集 Round-trip 幂等测试（`md1 === md2`）。
- **零侵入与架构边界**：前端不直接访问文件系统，一切经 Tauri command；不在 Vault 目录内生成隐藏配置或索引文件（应用配置存 OS 配置目录，检索索引纯驻留 Rust 内存）；磁盘上的 `.md` 文件永远是唯一数据源。
- **生成代码不可手改**：`src/components/ui/`（shadcn CLI 生成）只能由 CLI 写入，任何修改（含修 lint、格式化）都不允许手动进行；需要定制时在自己的组件里包装，或经 CLI 重新生成。lint/format 工具须将该目录排除。
- **跨平台**：改动不得破坏 Windows/Linux 构建；路径处理与合法性校验全走 Rust 侧；快捷键用 Cmd/Ctrl 抽象，禁止硬编码单平台修饰键。

## 工程约定

- **国际化与英文基准**：日志、后端错误信息、代码注释一律使用英文；UI 界面文案以 `src/locales/en.json` 为英文基准 Schema，所有面向用户的 UI 文本必须经 `src/i18n.ts`（`react-i18next`）输出，并保持所有语言字典的键结构编译期严格一致。
- **注释只写必要知识**：仅记录代码本身无法表达的信息（特殊业务规则、约束、已知坑）；禁止解释代码在做什么——代码必须自解释，解释性注释一律不写。
- **项目/工具初始化必须用官方 CLI**（如 `pnpm create tauri-app`、`pnpm dlx shadcn@latest init`、`pnpm create vite`），禁止手写脚手架配置文件冒充初始化产物；**执行任何初始化命令前，先向用户列出具体命令并确认**。
- **测试分层与位置**：禁止在 `src/` 或 `src-tauri/src/` 业务源码内编写内联测试；测试统一收口至集成测试与 E2E 测试两类，业务验证优先采用这两种测试：
  - 前端集成测试：`tests/integration/**/*.test.{ts,tsx}`（Vitest）
  - Rust 集成测试：`src-tauri/tests/*.rs`（Cargo 原生集成测试目录）
  - E2E 测试：`tests/e2e/**/*.e2e.ts`（WebdriverIO + `@wdio/tauri-service` 内嵌 WebDriver 模式，编译期 `e2e-webdriver` feature 隔离，直接驱动真实 Tauri 原生桌面进程与真实磁盘 Vault）
- 包管理用 pnpm；提交前 `pnpm check`（lint + format + typecheck + Rust fmt/clippy + 前后端集成测试）必须全绿。
- TypeScript strict 模式；Rust 零 clippy 警告。
- 每个里程碑以 `docs/ROADMAP.md` 中的验收标准为完成定义，实现时先写能验证该标准的测试。

## 命令

- `pnpm tauri dev` — 启动桌面应用开发模式
- `pnpm dev` — 仅启动前端 Vite 开发服务
- `pnpm build` — TypeScript 编译检查 + 前端生产构建
- `pnpm test` / `pnpm test:integration` — 运行前端与 Rust 全部集成测试
- `pnpm test:e2e` — 构建带 `e2e-webdriver` feature 的原生桌面二进制并运行真实桌面 E2E 测试
- `pnpm check` — 全量静态检查与集成测试（ESLint + Prettier + `tsc --noEmit` + Vitest + `cargo fmt --check` + `cargo clippy --all-features -D warnings` + `cargo test`）
- `cargo test --manifest-path src-tauri/Cargo.toml` — 仅运行 Rust 集成测试
- `pnpm format` — Prettier 格式化前端代码
