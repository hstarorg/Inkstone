# Getting Started

Inkstone treats ordinary folders and plain `.md` files on your computer as the single source of truth. There is no proprietary database, account login, or migration step required.

## 1. Open Any Folder

Launch Inkstone and select any folder containing Markdown files — such as a personal notes folder, a project documentation directory, or an AI agent workspace.

- **Zero Vault Pollution**: `git status` stays completely clean. Preferences, history snapshots, and backups live strictly in your OS application directories.
- **OS Trash Integration**: Deleting a note or folder moves it to your operating system Trash / Recycle Bin.

## 2. Write, Read & Switch Views

Inkstone provides two core views paired with an instant read-only lock:

- **Edit View (WYSIWYG)**: Clean live typography with `/` slash commands, bubble formatting toolbar, typewriter focus mode, smart CJK spacing, and in-note find & replace (`Cmd/Ctrl + F`).
- **Source View**: Raw Markdown editing powered by CodeMirror 6 with line numbers, fenced code block cards, and exact CRLF/LF preservation.
- **Read-Only Lock**: Lock any note in place with zero layout shift to prevent accidental edits, click links directly, and inspect images in a lightbox.

## 3. Essential Shortcuts

| Shortcut       | Action                                         |
| -------------- | ---------------------------------------------- |
| `Cmd/Ctrl + K` | Quick file switcher & instant full-text search |
| `Cmd/Ctrl + F` | Find and replace in current note               |
| `Cmd/Ctrl + N` | Create a new Markdown note                     |
| `Cmd/Ctrl + T` | Open a new tab                                 |
| `Cmd/Ctrl + W` | Close active tab                               |
| `Cmd/Ctrl + S` | Flush pending changes to disk immediately      |
| `Cmd/Ctrl + ,` | Open Preferences                               |
