---
layout: home

hero:
  name: "砚台 · Inkstone"
  text: "所见即所得的温润，手术刀级的 Git 洁净"
  tagline: "面向 AI 时代的极简本地优先桌面 Markdown 知识库——以纯磁盘目录与 .md 为唯一基础，零隐藏文件污染、块级最小 Diff 写回、与 Git 和 AI Agent 无缝共生。"
  image:
    src: /logo.svg
    alt: 砚台 Inkstone
  actions:
    - theme: brand
      text: 免费下载
      link: /zh/download
    - theme: alt
      text: 深入了解核心工艺
      link: /zh/guide/why-inkstone
    - theme: alt
      text: GitHub
      link: https://github.com/hstarorg/Inkstone

features:
  - title: 块级最小 Diff · Git 极致洁净
    details: 告别普通所见即所得编辑器“改一行重写全篇格式”的顽疾。自研 remark 双向转换层通过 LCS 算法将未触碰段落按原字节切片拼回，只读浏览绝不写盘。
  - title: 真正的零侵入目录知识库
    details: 直接打开任意已有文件夹、Git 仓库或 AI 工作区。绝不生成 .inkstone/ 隐藏目录、SQLite 数据库或私有回收站，git status 永远干净如初。
  - title: 双引擎会话驻留与零位移只读锁
    details: 单实例跨标签页驻留 ProseMirror 与 CodeMirror 6 编辑状态（含独立撤销栈与光标），双视图按阅读比例同步滚动，只读锁原地切换零排版跳动。
  - title: AI 协作安全网与本地时光机
    details: Rust 实时感知外部 AI 工具改盘，热重载前自动留存旧版快照；内置无 Git 依赖的词级红绿 Diff、三层抗改名追踪、已删笔记找回与 .zip 整库去重备份。
---

<script setup lang="ts">
import { withBase } from "vitepress";
</script>

<div class="ink-showcase">

<div class="ink-section-header">
  <span class="ink-eyebrow">纸墨工作台 · Paper &amp; Ink</span>
  <h2>为沉浸阅读与专注写作而生</h2>
  <p>预置宣纸、青瓷、端砚、墨夜 4 套高对比度纸墨主题，将正文排版、代码块卡片与界面色温融为一体。</p>
</div>

<div class="ink-preview-grid">
  <div class="ink-preview-card">
    <img :src="withBase('/screenshots/workspace-light.png')" alt="宣纸浅色写作工作台" />
    <div class="ink-preview-caption">
      <strong>宣纸浅色主题（Xuan Paper）</strong> — 温润不刺眼的米白纸感，配合所见即所得排版、滚动跟随大纲与同名目录自动消歧多标签栏。
    </div>
  </div>
  <div class="ink-preview-card">
    <img :src="withBase('/screenshots/history-diff-dark.png')" alt="端砚深色版本历史词级 Diff" />
    <div class="ink-preview-caption">
      <strong>端砚深色主题（Inkstone Dark）</strong> — 零外部依赖的单文档历史时间线，支持行内词级红绿高亮 Diff 对比与一键无损回滚。
    </div>
  </div>
</div>

<div class="ink-section-header">
  <span class="ink-eyebrow">核心护城河 · Editor Craft</span>
  <h2>在看不见的底层，死磕每一处手感细节</h2>
  <p>我们放弃了现成的黑盒 Markdown 序列化插件，针对技术写作者与中文输入场景打磨了大量竞品忽视的底层体验。</p>
</div>

<div class="ink-craft-grid">
  <div class="ink-craft-card">
    <span class="ink-craft-tag">01 · 无损保真契约</span>
    <h3>把 Markdown 作为真正的一等公民</h3>
    <p>既有现代富文本的直觉交互，又具备纯文本编辑器的字节级克制，绝不暗中篡改你的源文件。</p>
    <ul class="ink-craft-list">
      <li><strong>LCS 块级原样保留</strong>：修改一处段落时，其余未触碰段落的列表符号（<code>*</code> 或 <code>-</code>）、空行间距与缩进原字节写回，最小化 <code>git diff</code>。</li>
      <li><strong>YAML Frontmatter 原字节隔离</strong>：正文解析前安全剥离，未改动时原样拼回，100% 保留字段顺序与手写 YAML 注释，同时保留文件原有 CRLF/LF 行尾。</li>
      <li><strong>拒绝静默丢内容</strong>：HTML 注释与自定义扩展语法由专用保真节点承载，配合 26+ 篇复杂真实文档黄金样本 CI 门禁，强制保障往返严格幂等（<code>md1 === md2</code>）。</li>
    </ul>
  </div>

  <div class="ink-craft-card">
    <span class="ink-craft-tag">02 · 双视图与只读锁</span>
    <h3>Edit ↔ Source ↔ Lock 丝滑切换不迷路</h3>
    <p>抛弃割裂的“左右分屏预览”，用内存级会话缓存打通所见即所得与纯文本源码。</p>
    <ul class="ink-craft-list">
      <li><strong>跨标签页状态驻留</strong>：多标签切换时完整保留每个文档的独立 Undo/Redo 撤销栈、光标选区与滚动像素位置，按打开标签严格界定内存生命周期。</li>
      <li><strong>跨视图滚动比例同步</strong>：在 Tiptap 编辑视图与 CodeMirror 6 源码视图之间一键互切，自动定位到同一阅读进度；源码模式同样享有代码块圆角卡片渲染。</li>
      <li><strong>零位移防误触只读锁</strong>：一键锁定不触发任何 DOM 重排抖动，全面拦截误触输入，同时自动开启单击直达链接与图片点击灯箱预览。</li>
    </ul>
  </div>

  <div class="ink-craft-card">
    <span class="ink-craft-tag">03 · 中文与代码写作手感</span>
    <h3>专为中文输入法（CJK）与技术写作精修</h3>
    <p>逐一攻克 WebView 编辑器在中文输入法与复杂代码结构下的经典痛点。</p>
    <ul class="ink-craft-list">
      <li><strong>IME 合成安全的中英文自动空格</strong>：等待输入法上屏完成后精确计算单空格插入偏移，<strong>光标绝不乱跳到段尾</strong>，并自动保护行内代码与链接不被误插空格；源码模式自绘光标彻底绕开 macOS WebKit 中文粗大光标 Bug。</li>
      <li><strong>中文 + 拼音斜杠菜单</strong>：输入 <code>/</code> 后支持英文、中文与全拼/首字母快速过滤（如 <code>/biaoge</code>、<code>/bg</code> 秒插表格，<code>/fgx</code> 插入分割线）。</li>
      <li><strong>嵌套代码标记与代码块两段全选</strong>：完整支持 <code>[`code`](url)</code> 与 <code>**`code`**</code> 组合；代码块内置语法懒加载、多行 <code>Tab/Shift-Tab</code> 缩进，以及<strong>两段式 <code>Cmd/Ctrl+A</code></strong>（首次仅全选当前代码块，绝不误选全文）。</li>
      <li><strong>物理阻尼打字机聚焦</strong>：基于 <code>rAF</code> 指数衰减平滑居中当前行，鼠标滚轮或点击介入瞬间即刻让出控制权，不抢手、不眩晕。</li>
    </ul>
  </div>

  <div class="ink-craft-card">
    <span class="ink-craft-tag">04 · AI 时代的理想搭档</span>
    <h3>放心地与 Claude Code、Cursor 和 Git 共享同一个目录</h3>
    <p>无需内嵌臃肿的聊天框，做对外部 AI 工具最友好、最安全的桌面读写终端。</p>
    <ul class="ink-craft-list">
      <li><strong>外部 AI 改盘前自动留档</strong>：无未保存改动时秒级静默热重载最新内容，且在重载前自动将旧版存入本地历史；存在未保存草稿时弹出冲突横幅，绝不静默覆盖。</li>
      <li><strong>无隐藏 ID 的三层抗改名追踪</strong>：结合操作系统目录唯一标识（<code>inode</code> / NTFS <code>FileID</code>）与 SHA-256 内容指纹，即使在 Finder/终端外部改名文件、移动整个知识库目录甚至误删文件，也能找回历史并一键恢复。</li>
      <li><strong>纯 Rust 内存毫秒级检索</strong>：无 SQLite 编译依赖，<code>Cmd/Ctrl+K</code> 原生支持 1–2 字中文短词与英文全文高亮片段快搜，千篇规模响应 &lt; 20ms。</li>
    </ul>
  </div>
</div>

</div>

## 与主流方案的核心差异

| 对比维度                | 传统富文本 / 块编辑器                              | 重型双链知识库软件                                     | 砚台 · Inkstone                                       |
| ----------------------- | -------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| **磁盘存储形态**        | 私有数据库，或保存时重排整篇 `.md`                 | 纯 `.md`，但会在库内生成 `.obsidian/` 等隐藏配置与缓存 | **100% 纯 `.md` + 目录内零隐藏文件**                  |
| **改一句话的 Git Diff** | 列表符号、空行、转义符被全篇改写，Diff 满屏噪音    | 源码下干净，部分富文本插件易引发格式漂移               | **LCS 未触碰块原字节保留 + 原始 CRLF/LF 行尾保留**    |
| **YAML Frontmatter**    | 常被吞掉或强制重排缩进                             | 属性编辑后会重写序列化格式                             | **原字节隔离拼回（完整保留字段顺序与 YAML 注释）**    |
| **外部 AI 直接改文件**  | 需手动导入导出，或发生静默覆盖                     | 可自动刷新，但查看 AI 改前版本需依赖 Git 或插件        | **热重载前自动快照留档 + 内置词级红绿 Diff 一键撤回** |
| **中文与技术写作细节**  | `[`code`](url)` 易丢失、中文输入法自动空格光标乱跳 | 原生 WebView 光标瑕疵或依赖多插件拼凑                  | **嵌套代码标记、IME 安全空格、两段式代码块 `Cmd+A`**  |

想了解底层实现原理？请阅读 **[为什么选择砚台 · 编辑器工艺详解 →](/zh/guide/why-inkstone)**
