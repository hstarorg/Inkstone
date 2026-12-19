# 下载与安装

前往 [GitHub Releases](https://github.com/hstarorg/Inkstone/releases/latest) 下载对应操作系统的最新安装包。

## 支持平台

- **macOS**：Apple Silicon（`aarch64`）与 Intel（`x86_64`）`.dmg` 安装镜像
- **Windows**：`x64` NSIS 安装程序（`.exe`）
- **Linux**：`x86_64` `.AppImage` 与 `.deb` 软件包

## macOS 首次打开提示

当前 macOS 安装包暂未经过 Apple 开发者账号公证签名。首次启动若提示 _"Apple could not verify 'Inkstone' is free of malware"_（无法验证开发者）：

1. 点击 **完成（Done）**，前往 **系统设置 → 隐私与安全性 → 安全性**，点击 **仍要打开（Open Anyway）**；或者
2. 将 `Inkstone.app` 拖入 `/Applications` 后，在终端执行一次：

```bash
xattr -cr /Applications/Inkstone.app
```

## 应用内自动更新

Inkstone 启动后会静默检查 GitHub Releases 更新清单（通过内置公钥完成 `minisign` Ed25519 密码学签名核验）。发现新版本时会以非侵入提示条展示，并在重启更新前自动落盘未保存修改、拦截外部编辑冲突，确保数据零丢失。
