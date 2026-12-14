# 砚台 · Inkstone

简体中文 | [English](./README.en.md)

> 面向 AI 时代的极简本地优先桌面 Markdown 知识库——以纯磁盘目录与 `.md` 文档为唯一基础，零侵入、极佳读写体验、原生适配 Git。

砚台（Inkstone）直接将磁盘上的普通文件夹与纯 Markdown（`.md`）文档作为唯一数据源，定位为「足够克制、零隐藏元数据污染的简化版 Obsidian」。你可以直接打开电脑上任意已有的 Markdown 目录（包括 Git 仓库或 AI Agent 工作区），在干净专注的阅读模式、Typora 风格的所见即所得编辑模式与源码模式之间无缝切换；外部编辑器、Git 与各类 AI 编程工具均可直接无障碍读写同一批文件。

## 核心设计理念

- **零侵入目录知识库（Zero-Intrusion Vault）**：直接打开任意文件夹，**绝不在知识库目录内创建任何隐藏配置目录或数据库文件**（无 `inkstone.json`、无 `.inkstone/`、无 SQLite）。应用偏好存放在操作系统配置目录，全文检索索引纯驻留于 Rust 内存，删除文件统一移入操作系统废纸篓 / 回收站。
- **Markdown 一等公民**：前端由 Tiptap v3 负责编辑与排版交互，底层 `.md` 读写完全由自研 `remark`（`mdast`）双向转换层掌控：
  - **严格锁定 Schema 边界**：仅保留标准 CommonMark + GFM 可干净表达的语法结构（表格单元格严格限制为单行内联内容，彻底杜绝颜色、段落对齐、多栏等富文本冗余属性）。
  - **Frontmatter 原样隔离与未知语法保真**：YAML Frontmatter 在正文编辑时原样字节拼回（保留原有注释与缩进），仅在文档包含 Frontmatter 时以轻量只读折叠栏展示；HTML 注释与自定义块原样保真，绝不静默丢弃。
  - **块级最小 Diff 与严格脏写**：未修改的顶层块原样切片写回以最小化 `git diff`；打开、阅读、切换标签绝不触碰磁盘，确保 `git status` 始终干净。
  - **黄金样本集幂等门禁**：内置 26 篇复杂真实场景 `.md` 黄金样本集，在 CI 中强制校验往返严格幂等（`md1 === md2`）。
- **专注顺手的阅读与写作体验**：
  - 一键切换 **阅读模式（Read）**（克制长文排版、代码复制、图片灯箱预览、零误触只读）、**编辑模式（Edit）**（所见即所得、`/` 斜杠菜单、气泡工具栏、聚焦/打字机模式、中英文自动空格、页内查找替换）与 **源码模式（Source）**（基于 CodeMirror 6 的原始 Markdown 编辑器）。
  - 预置 4 套高对比度**纸墨主题**（浅色：宣纸 Xuan Paper / 青瓷 Porcelain；深色：端砚 Inkstone / 墨夜 Sumi Night），支持自动跟随系统深浅色，配备多标签页、实时大纲面板、一键全屏禅模式与 `Cmd/Ctrl+K` 秒级全文搜索（原生支持 1–2 字中文与英文检索）。
- **原生面向 AI 协作与 Git**：Rust 文件系统监听实时感知外部 AI 工具、`git pull` 或其他编辑器的磁盘改动——当前文档无未保存修改时静默热重载；存在未保存草稿时弹出非破坏性冲突保护横幅，杜绝静默覆盖。

## 技术栈

| 层级           | 技术选型                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| 桌面运行时     | Tauri 2（Rust 后端，无 SQLite / OpenSSL 等 C 原生编译依赖）                                          |
| 前端界面       | React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui                                           |
| 编辑器与转换层 | Tiptap v3（富文本读写）+ CodeMirror 6（源码模式）+ 自研 `remark` (`mdast`) / `remark-gfm` 双向转换器 |
| 存储与文件同步 | 纯 `.md` 原子写 + 相对路径 `assets/` 图片资源 + OS 系统回收站 + `notify` 文件系统监听                |
| 检索索引       | 纯 Rust 内存索引（支持文件名快搜与中英文全文片段高亮检索）                                           |
| 自动化测试     | Vitest 前端集成测试 + Cargo Rust 集成测试 + WebdriverIO 原生桌面 E2E 测试                            |

## 下载安装

前往 [GitHub Releases](https://github.com/hstarorg/Inkstone/releases/latest) 下载对应平台安装包（macOS Apple Silicon / Intel `.dmg`、Windows `.exe`、Linux `.AppImage` / `.deb`）。

> **macOS 首次打开提示**：当前安装包暂未经过 Apple 开发者签名与公证。首次打开若系统提示 _"Apple could not verify 'Inkstone' is free of malware"_，点 **Done（完成）** 后前往 **系统设置 → 隐私与安全性 → 安全性** 点击 **仍要打开（Open Anyway）**；或在终端执行一次：
>
> ```bash
> xattr -cr /Applications/Inkstone.app
> ```

## 快速开始

### 环境要求

- **Node.js** 20+（推荐 Node 24）与 **pnpm**（`corepack enable` 或 `npm i -g pnpm`）
- **Rust** stable 工具链（通过 [rustup](https://rustup.rs/) 安装）
- [Tauri 2 平台系统依赖](https://v2.tauri.app/start/prerequisites/)：
  - **macOS**：Xcode Command Line Tools（`xcode-select --install`）
  - **Windows**：Visual Studio C++ Build Tools + WebView2
  - **Linux (Ubuntu/Debian)**：`libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`

### 本地开发运行

```bash
# 1. 安装前端依赖
pnpm install

# 2. 启动桌面应用开发模式（支持热重载）
pnpm tauri dev
```

### 常用命令

| 命令                                  | 说明                                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm tauri dev`                      | 启动 Tauri 桌面应用开发模式                                                                            |
| `pnpm dev`                            | 仅启动前端 Vite 开发服务                                                                               |
| `pnpm test` / `pnpm test:integration` | 运行前端（Vitest）与 Rust（Cargo）全部业务集成测试                                                     |
| `pnpm test:e2e`                       | 构建带内嵌 WebDriver 的原生桌面二进制并运行真实桌面 E2E 测试                                           |
| `pnpm check`                          | 全量静态检查与集成测试门禁（ESLint + Prettier + `tsc` + Vitest + `rustfmt` + `clippy` + `cargo test`） |
| `pnpm tauri build`                    | 构建当前平台的正式桌面安装包                                                                           |

### 快捷键一览

| 快捷键                          | 功能                                 |
| ------------------------------- | ------------------------------------ |
| `Cmd/Ctrl + K`                  | 快速打开文件与全文内容检索           |
| `Cmd/Ctrl + E`                  | 在「阅读模式」与「编辑模式」之间切换 |
| `Cmd/Ctrl + Shift + Enter`      | 切换全屏禅模式（按 `Esc` 退出）      |
| `Cmd/Ctrl + N`                  | 新建 Markdown 笔记                   |
| `Cmd/Ctrl + S`                  | 立即写盘保存当前修改                 |
| `Cmd/Ctrl + W`                  | 关闭当前标签页                       |
| `Cmd/Ctrl + 1–9` / `Ctrl + Tab` | 切换已打开的标签页                   |
| `Cmd/Ctrl + \`                  | 展开 / 收起左侧目录树侧栏            |
| `Cmd/Ctrl + Shift + O`          | 展开 / 收起右侧文档大纲面板          |
| `Cmd/Ctrl + F`                  | 当前文档内查找与替换                 |
| `Cmd/Ctrl + +` / `-` / `0`      | 放大 / 缩小 / 重置编辑器字号         |
| `Cmd/Ctrl + ,`                  | 打开偏好设置                         |

## 设计文档与路线图

- [docs/ROADMAP.md](./docs/ROADMAP.md) — 开发路线图、明确非目标与各里程碑验收标准（MVP R1–R4 已完成；后续规划：R6 Git 版本控制与远端备份、R7 打包签名与自动更新）
- [docs/FORMAT.md](./docs/FORMAT.md) — 零侵入目录布局、Markdown 方言基线、Frontmatter / 本地图片 / 外部变更冲突契约

## 开源协议

[MIT](./LICENSE)
