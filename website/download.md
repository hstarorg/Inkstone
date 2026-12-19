# Download Inkstone

Download the latest desktop installer for your platform from [GitHub Releases](https://github.com/hstarorg/Inkstone/releases/latest).

## Supported Platforms

- **macOS**: Apple Silicon (`aarch64`) & Intel (`x86_64`) `.dmg`
- **Windows**: `x64` NSIS installer (`.exe`)
- **Linux**: `x86_64` `.AppImage` and `.deb`

## First Launch on macOS

Current macOS builds are not yet notarized with an Apple Developer certificate. If Gatekeeper displays _"Apple could not verify 'Inkstone' is free of malware"_ on first launch:

1. Click **Done**, open **System Settings → Privacy & Security → Security**, and click **Open Anyway**; or
2. Run the following command once in Terminal after moving `Inkstone.app` to `/Applications`:

```bash
xattr -cr /Applications/Inkstone.app
```

## Automatic Updates

Inkstone checks GitHub Releases silently on startup using Ed25519 (`minisign`) signature verification. When an update is available, a non-intrusive banner appears so you can update and restart whenever you are ready — without losing unsaved edits.
