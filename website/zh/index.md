---
layout: home

hero:
  name: "砚台 · Inkstone"
  text: "面向 AI 时代的纯 Markdown 知识库"
  tagline: "以真实磁盘目录与纯 .md 文档为唯一基础——零隐藏文件侵入、温润纸墨读写体验、原生适配 Git 与外部 AI 协作。"
  image:
    src: /logo.svg
    alt: 砚台 Inkstone
  actions:
    - theme: brand
      text: 立即下载
      link: /zh/download
    - theme: alt
      text: 快速开始
      link: /zh/guide/getting-started
    - theme: alt
      text: GitHub
      link: https://github.com/hstarorg/Inkstone

features:
  - title: 零侵入目录知识库
    details: 直接打开电脑上任意已有文件夹（包括 Git 仓库与 AI 工作区），绝不在目录内创建任何隐藏配置、SQLite 数据库或私有回收站，git status 始终洁净。
  - title: Markdown 一等公民
    details: 自研 remark (mdast) 双向转换层，严格锁定 CommonMark + GFM 能力边界；YAML Frontmatter 原字节隔离，未修改顶层块原样保留以最小化 Git Diff，并通过黄金样本集 100% 幂等校验。
  - title: 专注读写与纸墨主题
    details: 在所见即所得编辑视图、CodeMirror 6 纯文本源码视图与零位移防误触只读锁之间一键切换，预置宣纸、青瓷、端砚、墨夜四套高对比度纸墨主题。
  - title: 原生 AI 协作与本地时光机
    details: Rust 目录监听秒级感知外部 AI 改盘并提供冲突保护；内置零依赖单文档版本历史（行内词级 Diff、抗改名追踪、已删笔记找回）与标准 .zip 整库自动备份。
---

## 界面预览

| 宣纸浅色主题 · 所见即所得写作与实时大纲                 | 端砚深色主题 · 零依赖本地版本历史与词级 Diff                     |
| ------------------------------------------------------- | ---------------------------------------------------------------- |
| ![宣纸浅色写作工作台](/screenshots/workspace-light.png) | ![端砚深色版本历史词级 Diff](/screenshots/history-diff-dark.png) |
