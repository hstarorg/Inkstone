---
layout: home

hero:
  name: "Inkstone"
  text: "Pure Markdown for the AI Era"
  tagline: "Minimalist local-first desktop knowledge base built solely on real folders and plain .md files — zero hidden metadata, effortless writing, and Git-native."
  image:
    src: /logo.svg
    alt: Inkstone
  actions:
    - theme: brand
      text: Download
      link: /download
    - theme: alt
      text: Getting Started
      link: /guide/getting-started
    - theme: alt
      text: GitHub
      link: https://github.com/hstarorg/Inkstone

features:
  - title: Zero-Intrusion Vaults
    details: Open any folder on disk — including existing Git repositories or AI workspaces. Inkstone never creates hidden config folders, SQLite databases, or custom trash directories inside your vault.
  - title: Markdown as a First-Class Citizen
    details: Custom remark (mdast) bidirectional converter with strict schema boundaries, isolated byte-exact YAML frontmatter, untouched block preservation for minimal Git diffs, and 100% round-trip idempotency.
  - title: Focused Writing & Paper-and-Ink Themes
    details: Switch seamlessly between Typora-style WYSIWYG editing, CodeMirror 6 raw source mode, and a zero-layout-shift read-only lock across four crafted paper-and-ink themes.
  - title: Built for AI Agents & Local Time Machine
    details: Real-time filesystem watcher detects external edits with conflict protection, paired with zero-dependency local version history, word-level diffs, deleted-note recovery, and standard .zip vault backups.
---

## Workspace Preview

| Xuan Paper Light · WYSIWYG & Live Outline                       | Inkstone Dark · Local History & Word-Level Diff                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------- |
| ![Xuan Paper Light Workspace](/screenshots/workspace-light.png) | ![Inkstone Dark Version History Diff](/screenshots/history-diff-dark.png) |
