# Antigravity DIY Toolkit

> License: this toolkit's source code is provided under [MIT](LICENSE); third-party content and assets gain no additional rights from this repository's license. See [Third-party notices](THIRD_PARTY_NOTICES.md).
>
> Scope: this toolkit modifies Google Antigravity's `app.asar`. Google's Terms of Service prohibit modifying its software, and keeping the repository private does not change that. See the [Google Antigravity Additional Terms](https://antigravity.google/terms) and the [Google Terms of Service](https://policies.google.com/terms) they reference.

[简体中文](README.md) | [繁體中文](README_TW.md) | **English**

---

## What it does

A visual toolkit for **Google Antigravity 2.0+** (tested through 2.36.0; UI rules extended to 2.37.0 / 2.38.0+). It patches `app.asar` incrementally to add a translucent acrylic skin, Wallpaper Engine backgrounds with a one-click Wallpaper Hub, an obsidian prompt composer, and optional Simplified or Traditional Chinese localization.

**You do not need the Chinese localization.** Install with `--only-skin` and Antigravity keeps its English interface while you get the wallpaper and skin.

- **Eight independent plugins** under `plugins/*`: Chinese UI (`i18n-zh`), DevTools unlock (`devtools`), obsidian blue-black theme (`theme-obsidian-blue`), Wallpaper Engine background (`wallpaper-engine`), acrylic translucency (`theme-acrylic`), rain canvas (`fx-rain`), the title-bar Wallpaper Hub button (`wallpaper-hub-launcher`) and the Modern UI engine (`theme-studio`). Turn each on or off as you like.
  - **Modern UI Studio (`theme-studio`)**: its on-screen switcher is **hidden** by default (`showSwitcher: false`), so nothing floats over the host UI. Styles, motion and settings are documented in [plugins/theme-studio/README.md](plugins/theme-studio/README.md).
- **Wallpaper Engine background and Wallpaper Hub**: reads the Steam Workshop wallpapers you subscribe to (video wallpapers play natively; scene wallpapers get a high-resolution still and optional rain particles). A **Wallpaper** button sits next to **Window** in the title bar (also under **File** and on `Ctrl+Alt+W` / `Cmd+Alt+W`). It starts a local page at `http://127.0.0.1:3210` where you browse, search and tune opacity, blur, brightness, contrast and saturation. The service keeps running across client restarts and updates.
- **Two skins and composer details**:
  - **Acrylic**: picks an accent color from the current wallpaper and stays translucent through the 2.34+–2.37+ Shell/Sheet layout and the built-in browser's three-layer view (`data-has-browser-hole`).
  - **Obsidian blue-black**: a low-contrast dark theme that works alone or on top of a wallpaper.
  - **Prompt composer**: an always-on 8-second light beam around the composer (pure hues, no white wash while the agent runs), a winter snow layer above it (respects `prefers-reduced-motion: reduce`, pauses when hidden, `pointer-events: none`), and the original look of the **Start voice mode** button preserved.
- **Fast, reversible installs**: one scan, in-memory rewrite of `dist/` (about 2 seconds). Before installing, a versioned baseline with SHA-256 metadata is stored outside the app folder so you can restore at any time.
  > The baseline metadata can reveal inconsistent files, but it cannot prove Google's signature or defend against an attacker who can rewrite local files.
- **Self-check after client updates**: read-only update detection (`npm run check:update`), a 14-anchor, three-mode compatibility audit (`npm run audit:harness`) and [AGENTS.md](AGENTS.md) let an AI assistant verify a new Antigravity version and restore or patch the toolkit.

---

## Quick start

### 1. Requirements

- **Node.js >= 22.12.0**. Some scene wallpapers also need Python and Wallpaper Engine on the machine. Wallpaper Engine is Windows-only; on macOS you can still use the skins.
- Clone the repository (or download the ZIP) and install the locked dependencies. Nothing is downloaded at run time.
  ```powershell
  git clone https://github.com/KK-Skyline/antigravity-diy-toolkit.git
  cd antigravity-diy-toolkit
  npm ci --omit=dev
  ```

### 2. First install (records a baseline for your current version)

On first use, or right after Antigravity updates, quit Antigravity, check that your `app.asar` came from Google's installer, then run once with `--confirm-unverified-baseline`:

```powershell
# Wallpaper Engine background + skin, English interface kept (recommended)
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# Skin only, no wallpaper, English interface kept
node localization_engine.js --only-skin --confirm-unverified-baseline
```

> This records the baseline **and** installs in the same run. The flag is your confirmation, not a signature check. Until a baseline exists, the scripts and the Wallpaper Hub refuse to install.

Want a Chinese interface instead? Drop `--only-skin` for Simplified Chinese, or add `--tw` for Traditional Chinese.

### 3. Pick a wallpaper (Wallpaper Hub)

- **From Antigravity**: after installing with `--wallpaper`, click **Wallpaper** next to **Window** in the title bar, or choose **File > Wallpaper Hub...** (`Ctrl+Alt+W` on Windows, `Cmd+Alt+W` on macOS). The Hub starts on demand and opens `http://127.0.0.1:3210` in your browser.
- **Windows**: double-click **`Open Wallpaper Hub.bat`** in the repository folder.
- **Command line**:
  ```powershell
  node wallpaper_hub_server.js --open-browser
  ```
  The browser opens after the Hub verifies this machine. Typing the address by hand only shows an empty page.

**Language**: the Hub speaks English, Simplified Chinese and Traditional Chinese. It starts in the language your client was installed with (`--only-skin` means English) and you can switch any time with the `简 / 繁 / EN` control in the top-right corner. Your choice is remembered.

**Using it**:
- Click a wallpaper card to open the side panel, adjust the sliders, then click **Apply and restart Antigravity**.
- Applying from the Hub reuses the install folder the Hub detected and the default install options. If you started from skin-only mode, applying may turn the Chinese interface back on and resets `--tw` and one-off plugin switches; run the command from step 2 again if that happens. If your install can only be found with `--install-dir`, applying from the Hub fails.
- If port `3210` is busy, check which service is listening before resolving the conflict.
- Started from a terminal or script, the Hub stops when you close the window or press `Ctrl+C`. Started from Antigravity, it keeps running in the background across client restarts.

### 4. The skin disappeared after an Antigravity update?

Antigravity updates replace `app.asar`, so the skin and wallpaper vanish until you reinstall. Ask an AI assistant to handle it:

1. Open this folder in Antigravity, Claude Code, Cursor or Codex.
2. Send:
   > `Antigravity updated. Follow AGENTS.md to check the new version. If it is compatible, give me the reinstall command; if anything broke, fix it locally and run the regression tests first.`
3. The assistant runs the read-only checks (`npm run check:update` + `npm run audit:harness`):
   - **Most minor updates** only replace files: the audit reports `COMPATIBLE`; quit the client and run the step 2 command again.
   - **Larger updates** that change the shell or hooks: the assistant patches the failing anchors and runs the full regression suite before you reinstall. Fixes are welcome as pull requests; see [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md).

---

## Scripts

| Script | What it does |
| :--- | :--- |
| `Open Wallpaper Hub.bat` | Starts the local Wallpaper Hub (`http://127.0.0.1:3210`) |
| `Install Skin + Wallpaper (English UI).bat` | Acrylic skin + Wallpaper Engine background, English interface kept |
| `Restore Official Antigravity.bat` | Restores the saved baseline (Windows) |
| `Restore Official Antigravity.command` | Restores the saved baseline (macOS) |

Simplified Chinese scripts are listed in [README.md](README.md#常用脚本windows) and Traditional Chinese ones in [README_TW.md](README_TW.md#常用指令碼windows). Run `node localization_engine.js --help --lang en` for every option.

---

## Command-line options and plugin settings

```bash
# Skin + wallpaper, English interface (quit the client first, or add --close-app to close and reopen it)
node localization_engine.js --wallpaper --only-skin
node localization_engine.js --wallpaper --only-skin --close-app

# Obsidian blue-black theme, English interface
node localization_engine.js --dark-blue --only-skin

# Chinese interface instead: Simplified (default) or Traditional (--tw)
node localization_engine.js --wallpaper
node localization_engine.js --tw --wallpaper

# Custom window title branding
node localization_engine.js --wallpaper --brand-title "My Antigravity"

# Turn plugins on or off by id (i18n-zh, devtools, theme-obsidian-blue, wallpaper-engine, theme-acrylic, fx-rain, wallpaper-hub-launcher, theme-studio)
node localization_engine.js --only-skin --enable wallpaper-engine,theme-acrylic --disable fx-rain

# Restore the saved baseline
node localization_engine.js --huifu
node localization_engine.js --huifu --confirm-unverified-baseline
```

- **Persistent plugin settings**: copy `plugins.config.example.json` to `plugins.config.json` (ignored by git), edit the switches and settings, then run `node localization_engine.js`. Command-line flags win over the file. `--wallpaper` also enables `wallpaper-hub-launcher` (add `--disable wallpaper-hub-launcher` to hide it). The `theme-studio` switcher stays hidden by default (`showSwitcher: false`); see [plugins/theme-studio/README.md](plugins/theme-studio/README.md).
- **Wallpaper Hub button**: with `--only-skin` it shows as **Wallpaper** in the left sidebar navigation right below **New Conversation / Automations / Plugins** (falling back to the top bar on legacy non-sidebar layouts), plus **File > Wallpaper Hub...**. Add `--disable wallpaper-hub-launcher` to remove it and leave `dist/menu.js` untouched. `showTopLeftButton` and `showMenuItem` control each entry; set `openMode` to `"window"` to open the Hub inside Antigravity (keep the default `"browser"` if the page should survive client restarts).
- **Fallback**: set `AG_DISABLE_FAST_ASAR=1` to use the full unpack-and-repack path if something goes wrong.
- **Update checks**: `npm run check:update` detects new versions; `npm run audit:harness` runs the read-only anchor and sandbox audit. The maintainer workflow is in [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md).

---

## Translations and known limits

- **Chinese dictionaries** live in `dicts/` (Simplified) and `dicts_tw/` (Traditional) and must keep identical keys (`npm run test:dicts`). The easiest way to fix a missed string is to open this folder with an AI assistant and send a screenshot or the English text; then quit the client and reinstall.
- **Known limit**: the Chinese localization matches interface text, so an English phrase in a chat that exactly matches a UI label may be displayed in Chinese. What you send is unchanged. This does not apply with `--only-skin`.

---

## Privacy, security and operating limits

- Wallpaper Hub only listens on the loopback address `127.0.0.1:3210`. Review the scripts and dependencies before use.
- Wallpaper ids and visual settings are stored in your private state folder: `%LOCALAPPDATA%\antigravity2-cn\wallpaper\wallpaper_config.json` on Windows and `~/Library/Application Support/antigravity2-cn/wallpaper/wallpaper_config.json` on macOS. A legacy config inside the toolkit folder is read once for migration.
- The install lock only checks whether the recorded PID is alive, so a reused PID can make it refuse to write. Confirm no installer is running and inspect the lock, pending-restore marker and baseline before removing anything. A small race window remains between the final process check and the file swap; macOS signing and Windows file-locking behavior should be confirmed on the target machine.

---

## Credits and feedback

- Derived from [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn), with parts of the Chinese dictionaries from [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese). Both are MIT-licensed; this repository preserves their copyright and license notices (see [Third-party notices](THIRD_PARTY_NOTICES.md)).
- This repository contains no Google Antigravity or Wallpaper Engine installers. Trademarks belong to their owners.
- Report bugs or ideas in [Issues](https://github.com/KK-Skyline/antigravity-diy-toolkit/issues).
