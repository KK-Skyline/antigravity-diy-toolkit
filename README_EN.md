# Antigravity Localization and Skin Toolkit

> License: original source code and project documentation in this toolkit are licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). Section 2 grants no rights to Anthropic or other excluded parties. Third-party code, dictionaries and assets remain under their own licenses, including MIT; see [Third-party notices](THIRD_PARTY_NOTICES.md) for the full scope.
>
> Worth knowing before you start: this tool modifies Google Antigravity's `app.asar`. Google's general terms prohibit modifying its software, and a private repository does not change that. See the [Google Antigravity Additional Terms](https://antigravity.google/terms) and the [Google general terms](https://policies.google.com/terms) they reference.

[简体中文](README.md) | [繁體中文](README_TW.md) | **English**

---

## What this is

This is a localization, wallpaper and interface makeover made specifically for Antigravity. It brings in wallpapers you've subscribed to in Wallpaper Engine and already downloaded locally, and plays them behind the app. A prettier background is nice, but code and text still have to be readable, so I added a bottom scrim and a little readability panel for adjusting surface opacity and scrim strength on the fly. I went through quite a few looks for the wallpaper picker, too, and decided to put this version out first—the old blue felt too washed out, and I wanted something easier on the eyes.

It's also the kind of project that can drain the author's tokens, wallet and sanity all at once. Even with DSH lending a hand later on, it stayed expensive; the AI was often still running while I kept watch late into the night, worrying it would suddenly stop. After all that fussing, it finally runs inside my own Antigravity. Whether it's actually close to "perfect" is probably something you'll have to decide after installing it.

## How this was made

Most of the coding happened in natural language, but as the human directing the AI, I feel I've done my share of the lifting (hands on hips).

Gemini 4 Neon helped me sort out the technical details (then my quota ran out ┭┮﹏┭┮, so I switched to ds…). I don't understand them; I'm a caveman. My usual contribution is reproducing qxc's "screaming programming". After burning through ninety percent of a $200 GPT Pro allowance, I finally got to use DeepSeek—the model with very high cache hits that's also generous with its quota. Even then I put 70 yuan of my own money into tokens for the rest of the work.

At first the plan was simple: throw something together and make it usable. Then I noticed a dozen or so saves on Douyin (the mainland one). I've never received a star from anyone else; the only one there is my own. Still, someone must have cloned it locally and tried it, right? Maybe. That was enough for me to keep going and finish the rest out of sheer affection for the thing.

I don't have much development experience, so these little toys inevitably have rough edges. If something goes wrong, tell me in an issue. If you have the time and a good patch, send a PR; I'll look when I'm free and merge it if it checks out. Thank you in advance… (proceeds to kowtow)

## How it works

There is no separate client and no new shell wrapped around Antigravity. It is still the same Electron app. What I added is a stack of toggleable plugins inside its resource archive, plus a local-only link between wallpapers, the interface and the client. Pulling it apart, it comes down to these pieces.

**First, a way back before touching `app.asar`.** `localization_engine.js` locates the client, prepares a baseline and then installs. Before any surgery, it backs up the current version outside the client directory and records a SHA-256. Installation uses a single-instance lock and can recover from interrupted writes. The in-memory incremental path updates only the relevant `dist/` content, then rewrites the ASAR header and the per-block `integrity`; a normal run takes around two seconds, and there is a full unpack-and-repack path when it's needed. `--confirm-unverified-baseline` means you have confirmed where the installation package came from. It does not mean the tool has verified Google's signature. Getting back to the original also relies on that external baseline.

**Nine plugins, each with its own layer.** `plugins/*` now contains nine independent plugins: Simplified and Traditional Chinese localization, DevTools unlocking, a blue-black dark theme, an acrylic transparent theme, rain, the modern interface, Wallpaper Engine wallpapers, the wallpaper-library entry point and readability controls. Each has its own manifest, switches and layer order. Styles and runtime code are injected through `dist/preload.js`; things outside the web page, such as menus, the tray and update dialogs, are handled by patches in the corresponding main process. Plugins load in `layerOrder`, and errors are kept inside their own plugin as far as possible. If you want to keep the English interface, use `--only-skin` to change the look without installing localization as well.

**The interface is not one big sticker.** From the bottom up, there is a still wallpaper frame or a native `<video>`, an optional rain Canvas, the edge vignette and the React interface, and finally the frosted-glass surfaces. The acrylic theme uses Chromium's `backdrop-filter`; it does not flatten the entire interface into one background image. Colors are sampled from the current wallpaper, sampled again when a video changes frame, then eased into a new accent color. `theme-studio` has a few small flourishes around the prompt composer, too: an optical highlight travels around its rim on an eight-second loop, and a winter snow scene sits above it. The snow pauses when the page is hidden, respects the system's reduced-motion setting, and never steals mouse input. The `Start voice mode` button keeps its official background fill and black icon. The `◐` in the lower-right corner or `Alt+R` opens `readability-control`. It adjusts only canvas and surface opacity, scrim strength and the panel's own opacity. It does not touch the wallpaper's pixels, brightness filter or blur. How transparent the background should be, and how steady the text, is left to the person in front of the screen.

**Translate what should be translated.** Most Simplified and Traditional Chinese text in the interface comes from a pinned community DOM translation engine and its dictionaries. Simplified and Traditional each have their own set of over eight thousand keys, aligned key for key. Menus, the tray and update dialogs in the main process get a separate set of patches. Code blocks, the editor, conversation content and embedded browser content are left alone, so your own words don't get "localized" with everything else. Traditional Chinese uses a separate dictionary, and installation also lets you explicitly skip localization.

**Wallpapers stay local; no detours.** `wallpaper_hub_server.js` is a small local caretaker listening only on `127.0.0.1:3210`. It reads Steam's library configuration and Workshop items already downloaded to the machine, then hands your browser selection to the installer and writes the wallpaper settings under a lock. The client's sidebar item, "Wallpaper", just wakes the service when needed; it can stay in the background after the client closes. The service only accepts sessions carrying an identity key, and checks Host, Origin and CSP. Open it from the client entry the first time.

When you open Hub, it lands on the new wallpaper stage-select page by default: a row of wallpaper cards, a fullscreen focus preview, categories and search, and an editor for live adjustments, with Three.js r170 handling the rendering. The `← 进入壁纸库` button at the upper left goes back to the management page at `/library`. Both are part of the same local service: the new page is for browsing and fine-tuning, while the management page keeps the list, management controls and language switch. **Only the management page supports Simplified Chinese, Traditional Chinese and English for now; the new stage-select page is Simplified Chinese only.** If the browser cannot use WebGL or tab storage, it stays on the management page instead.

Images can sit directly underneath the UI. MP4/WebM files are served to trusted top-level windows by the main process over a local stream with Range support, so the native `<video>` reads only what it needs instead of pulling an entire video into memory. Whether a Scene/Web wallpaper works also depends on the original Wallpaper Engine and the individual title; one scene working does not mean the whole Workshop will play as-is.

**Finally, a light left on for client updates.** Antigravity upgrades often replace `app.asar` with the stock one, so everything injected before simply disappears. `npm run check:update` does a read-only version check. `npm run audit:harness` checks compatibility using 14 main-process hook anchors and a sandboxed audit across three plugin combinations. If the verdict is compatible, establish a fresh baseline and install again. If not, it points to what broke, for a person or an AI to fix plugin by plugin. This toolkit can't promise to keep up with every new client forever, but it tries to make "what broke?" something you can actually see.

---

## Where the current version stands

The latest public record is for **Antigravity 2.42.0**: all 14 hook anchors passed, the sandbox audit passed for three plugin combinations, and after re-injection a real run confirmed that the Chinese interface and scene wallpapers were back. That round did not enable CDP or rerun the full regression suite, and new UI strings added in 2.42.0 were not checked one by one. The fuller functional acceptance happened on 2.41.3; those results are not a report card for 2.42.0. For what was actually run and what wasn't, see the [2.42.0 update verification](docs/VERIFY-2.42.0.md) and the [development handoff](HANDOFF.md).

Antigravity will keep changing. Run the read-only checks below first, then decide whether to re-inject or repair an anchor.

---

## Quick start

### 1. Prerequisites

- **Node.js >= 22.12.0**. Playing and selecting Wallpaper Engine wallpapers requires Wallpaper Engine on the machine and subscribed content already downloaded locally.
- Some scene-wallpaper processing and "Ultra HD" stills invoke local Python scripts and need Pillow. High-definition stills from video also use PyAV. You can leave these features aside at first if you don't need them.
- Clone the repository or unpack the ZIP, then install the dependencies from the project root:

  ```powershell
  git clone https://github.com/KK-Skyline/antigravity-diy-toolkit.git
  cd antigravity-diy-toolkit
  npm ci --omit=dev
  ```

### 2. First install (establish a baseline for this version)

On first use, or after Antigravity has just updated, quit Antigravity, make sure you know where the local `app.asar` came from, then run an install with `--confirm-unverified-baseline` from the project root:

```powershell
# Simplified Chinese + wallpaper skin
node localization_engine.js --wallpaper --confirm-unverified-baseline

# Wallpaper skin only, without localization
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# Simplified Chinese localization only
node localization_engine.js --confirm-unverified-baseline
```

> This creates the baseline backup for the current version and completes the injection in the same run; it is not a backup-only command. The confirmation flag only says that you checked the source of the package. It does not mean the tool verified Google's signature. Without a baseline, both the script and a web-based apply will stop.

### 3. Pick a wallpaper: start with the stage, visit the library for details

After installing with `--wallpaper`, look for `Wallpaper` below "New session / Automations / Plugins" in the left sidebar; in the Chinese UI it reads `壁纸`. There is also an entry in the File menu and a shortcut: `Ctrl+Alt+W` on Windows or `Cmd+Alt+W` on macOS. Older layouts without that sidebar fall back to a button on the top bar. The entry only wakes the local service on demand. If you started it from a terminal or batch file, closing the window or pressing `Ctrl+C` exits it; when it was started from the client, it may stay in the background across a client restart.

You can also start it yourself. On Windows, double-click `双击打开-壁纸选择库.bat`. From the repository root:

```powershell
node wallpaper_hub_server.js --open-browser
```

The service opens your default browser only after local authentication. Typing `http://127.0.0.1:3210` into the address bar yourself only gets a blank page.

- **The stage-select page.** Opening the Hub now lands here. Click the top tabs or press `Q` / `E` to switch among All, Scene, Video and Web. Press `/` to search name, tags or Workshop ID. The arrow keys move around, `Home` / `End` jump to either end, `Enter` enters the focused wallpaper, and the wheel scrolls through the strip. The focused wallpaper lends its palette to the interface accents.
- **Tune it and apply.** Inside a wallpaper, the panel on the right controls opacity (15–100%, default 68%), blur (0–25, default 0), brightness (50–150, default 105), contrast (50–160, default 110), saturation (30–180, default 110) and vignette (0–50, default 18). The frame-rate choice below is Follow Wallpaper Engine, 30 fps or 60 fps; it affects only native playback and only applies to scene wallpapers. "Ultra HD" (`超清`) tries to obtain a genuinely higher-resolution still; if there is no better source, it resamples the original. When it looks right, press `就用这张` ("Use this one"). The tool saves the settings, restarts the client, and reports success only after the workbench confirms that the wallpaper is actually visible. If something goes wrong, it brings the reason back to you. To leave the editor, press `Esc` or use the back control.
- **Want the list and language settings back?** The `← 进入壁纸库` ("Enter wallpaper library") button at the upper left of the stage returns to the management page at `/library`. That page still has the older list-and-side-panel layout and a `简 / 繁 / EN` switch in the upper right that remembers your choice. "Wallpaper stage select" takes you back. Remember that **the new stage-select page is currently Simplified Chinese only**. The language switch applies to the management page, not to the stage-select page.

**Using it, and when it complains:**

- Applying from the web runs the install with `--wallpaper` again, using default options. That means `--tw`, `--only-skin` and any one-off plugin switches can be reset, and the interface language may return to the default Simplified Chinese. After applying, put your language and options back on the command line. This step also detects the install directory again.
- If the installer can only find your installation through `--install-dir`, a web-based apply will report an error. Run an install with that same `--install-dir` first, then reopen the Hub from the client entry.
- If it says port `3210` is already in use, find out which service owns it before resolving the conflict. The tool listens only on loopback, but that doesn't mean an unverified process holding the port deserves a free pass.

### 4. Localization or wallpapers vanished after an Antigravity update

Google's update overwrites `app.asar`, and anything injected earlier disappears. The repository includes a read-only compatibility check and an [AGENTS.md](AGENTS.md) for AI coding assistants. I haven't written a promise of "one click fixes it forever". The more useful approach is to make the tool say clearly what broke.

1. Open this project's folder in Antigravity (or Claude Code, Cursor, Codex).
2. Tell the assistant:

   > `Antigravity 更新了，幫我按 AGENTS.md 檢查新版本相容性；如果相容就給我重新注入指令，如果有失效請先在本地修好並跑通回歸測試。`

3. The assistant starts with `npm run check:update` and `npm run audit:harness`, both read-only:
   - **Only files changed; the hooks still line up:** if the verdict is `COMPATIBLE`, quit the client and rerun the install from step 2 with `--confirm-unverified-baseline`;
   - **The UI shell or a hook really changed:** repair each affected plugin around its failed anchor, add the matching test, then decide for yourself whether to reinstall. Sanitized fixes are very welcome as PRs. The detailed process is in the [maintenance and self-iteration runbook](docs/SELF_ITERATION_RUNBOOK.md).

---

## Scripts

These scripts simply hand common options to `localization_engine.js` or `wallpaper_hub_server.js`. For custom arguments such as an install directory, use the command line directly.

### Windows (`.bat`)

| Script | What it does |
| :--- | :--- |
| `双击打开-壁纸选择库.bat` | Starts the local Hub and opens the wallpaper picker in your default browser |
| `雙擊開啟-桌布選擇庫.bat` | Same, with a Traditional Chinese entry point |
| `Open Wallpaper Hub.bat` | Same, with an English entry point |
| `双击安装中文汉化.bat` | Installs Simplified Chinese localization; asks whether to show the top-left brand name in English, hide it, or translate it |
| `双击安装繁体中文.bat` | Installs Traditional Chinese localization; same brand-name choices |
| `双击换肤-联动壁纸引擎背景.bat` | Installs in Simplified Chinese by default, with a Wallpaper Engine wallpaper and the matching translucent theme |
| `双击换肤-切换黑曜石质感蓝黑主题.bat` | Switches to the Obsidian blue-black theme; Simplified Chinese is enabled too unless you add `--only-skin` |
| `双击换肤-壁纸引擎+黑曜石质感蓝.bat` | Wallpaper Engine background plus the Obsidian blue-black theme |
| `雙擊換膚-連動桌布引擎(繁體中文).bat` | Traditional Chinese plus Wallpaper Engine wallpaper and the acrylic theme |
| `双击换肤-还原官方默认主题.bat` | With no relevant overrides in `plugins.config.json`, reinstalls with the defaults: Simplified Chinese stays on and wallpaper plugins that are off by default are not enabled. It still enables `theme-studio`, so this is neither the official look nor an uninstall |
| `Install Skin + Wallpaper (English UI).bat` | English interface, with a wallpaper and the acrylic transparent theme |
| `双击卸载还原官方英文.bat` | Restores the pre-injection state from the saved baseline |
| `Restore Official Antigravity.bat` | Same restore, with an English script entry point |
| `一键彻底还原官方英文(保底防炸).bat` | Another restore entry point, also working from the baseline. The name is dramatic; it does not mean Google's signature was verified |

`双击换肤-还原官方默认主题.bat` is neither an uninstall nor a switch back to the official look. It runs without `--wallpaper`; with no changes to the relevant options in `plugins.config.json`, it does not enable `wallpaper-engine`, `theme-acrylic`, `fx-rain` or `wallpaper-hub-launcher`, but it does enable `theme-studio`. That config file can also disable localization, change its language, or keep wallpaper plugins enabled. To return to the pre-injection state, use a baseline restore entry in the table, such as `双击卸载还原官方英文.bat` or `Restore Official Antigravity.bat`.

`一键彻底还原官方英文(保底防炸).ps1` is the PowerShell version of the same restore entry. Restoring keeps the backup. If a lock, an interrupted-upgrade marker or a mismatched baseline gets in the way, don't delete them just to "get things running again".

### macOS (`.command`)

- `双击安装中文汉化.command`: Simplified Chinese, with a prompt for how to display the brand name.
- `双击安装繁体中文.command`: Traditional Chinese.
- `双击卸载还原官方英文.command` and `Restore Official Antigravity.command`: restore from the saved baseline.

These entries elevate through `sudo` to modify `/Applications/Antigravity.app`. The wallpaper Hub can be started directly with `node wallpaper_hub_server.js --open-browser`. For other install options, see `node localization_engine.js --help`; append `--lang zh-CN`, `--lang zh-TW` or `--lang en` for help in another language.

---

## Command-line options and plugin settings

```bash
# Traditional Chinese + wallpaper skin. It asks you to quit the client first;
# add --close-app to let the installer close it and reopen it when done.
node localization_engine.js --tw --wallpaper
node localization_engine.js --tw --wallpaper --close-app

# Skin only, no localization (--only-skin is equivalent to --no-i18n)
node localization_engine.js --wallpaper --only-skin

# Blue-black theme. To keep the English UI, include --only-skin.
node localization_engine.js --dark-blue --only-skin

# The top-left brand name has three choices: english / hidden / translated
node localization_engine.js --tw --brand-title hidden

# Switch an individual plugin off by its exact ID
node localization_engine.js --tw --wallpaper --disable fx-rain

# Restore from the saved baseline
node localization_engine.js --huifu
node localization_engine.js --huifu --confirm-unverified-baseline
```

The nine plugin IDs are `i18n-zh` (Simplified/Traditional interface translation), `devtools` (DevTools unlocking), `theme-obsidian-blue` (blue-black theme), `wallpaper-engine` (wallpaper and local media streaming), `theme-acrylic` (acrylic transparency), `fx-rain` (rain Canvas), `theme-studio` (modern interface engine), `wallpaper-hub-launcher` (wallpaper entry points) and `readability-control` (readability panel).

- **Flags bring along their companions and overwrite the settings file.** `--wallpaper` also enables `wallpaper-engine`, `theme-acrylic`, `fx-rain` and `wallpaper-hub-launcher`. It enables `readability-control` by default, but the readability layer stays only if `wallpaper-engine` is still enabled. `theme-studio` is enabled on install by default, while its front-end switcher starts hidden (`showSwitcher: false`). `--enable` / `--disable` on the command line override both the settings file and these automatic defaults; if you don't want rain, for example, add `--disable fx-rain`.
- **Persistent settings.** Copy `plugins.config.example.json` to `plugins.config.json` (already ignored by `.gitignore`), then change switches and options and run `node localization_engine.js`. The example only shows some of the older options; each plugin's README is the source for the full set, especially [plugins/theme-studio/README.md](plugins/theme-studio/README.md) and [plugins/readability-control/README.md](plugins/readability-control/README.md).
- **The wallpaper entry and readability.** For an English-only interface, use `--wallpaper --only-skin`. `wallpaper-hub-launcher` adds an item in the left sidebar (falling back to the top bar on old layouts), plus a menu item and a shortcut. `showTopLeftButton` and `showMenuItem` control those two entry points separately; `openMode: "window"` opens the Hub inside the client window. To leave `dist/menu.js` alone, add `--disable wallpaper-hub-launcher`. The `◐` at the lower right or `Alt+R` opens the readability panel. It changes canvas and surface opacity, wallpaper scrim strength and the panel's own opacity—not the wallpaper's pixels, brightness filter or blur. See the plugin README for defaults and actual ranges.
- **Fallback when troubleshooting.** If the fast write path runs into trouble, set the environment variable `AG_DISABLE_FAST_ASAR=1` to use the full unpack-and-repack path instead.
- **Update checks.** `npm run check:update` checks versions; `npm run audit:harness` runs the anchor and sandbox audit. These are read-only checks, not a run of the whole client's features. For how to read the result and what to do next, follow [AGENTS.md](AGENTS.md) and the [maintenance runbook](docs/SELF_ITERATION_RUNBOOK.md).

---

## Dictionary maintenance and known limits

- **Interface translation** goes through the [community rendering engine](plugins/i18n-zh/README.md). Simplified Chinese uses a pinned community dictionary; Traditional Chinese has its own dictionary in `dicts_tw/`. Older Simplified dictionaries remain for comparison only. After editing, run `npm run test:localization`; alignment of dictionary keys is checked by `npm run test:dicts`.
- **Adding a translation by hand:** add `"Original English Text": "中文翻译"` to the relevant JSON. `common.json` holds general terms, `page_settings.json` covers the settings page, and `menu_nav.json` covers menus and navigation. An easier route is to show an AI assistant a screenshot or the original text that was missed.
- **Known limits.** The translation engine matches interface text, so an English phrase in a conversation that is identical to one in the UI may also appear in Chinese; what actually gets sent is unchanged. Dictionary-key alignment only means the two sets of keys match; it does not mean the translations have been reviewed entry by entry, and dynamic rules can still show Simplified Chinese in a Traditional Chinese interface. In addition, new strings in 2.42.0—settings sections, plugin review confirmations and so on—have not been checked one by one and may still be untranslated.
- **The interface has more than one surface.** The transparent layer from `theme-acrylic`, the modern interface from `theme-studio` and the scrim from `readability-control` are three different layers acting on the same UI. If text is hard to read, raise opacity or scrim strength in the readability panel first; you don't have to change the wallpaper.

---

## Privacy, security and operational limits

- Wallpaper Hub listens only on `127.0.0.1:3210`. Session handling, Host, Origin, CSP and the other checks are right there in the repository for you to read. Check the scripts and dependencies yourself before use.
- Wallpaper IDs and visual settings live in the current user's private state directory. On Windows that's `%LOCALAPPDATA%\antigravity2-cn\wallpaper\wallpaper_config.json`; on macOS it's `~/Library/Application Support/antigravity2-cn/wallpaper/wallpaper_config.json`. Old settings inside the toolkit directory are read only for the first migration.
- Wallpapers are content you already subscribe to in your local Wallpaper Engine. The repository ships no wallpapers, client installers or route around licensing. Whether a particular wallpaper may be used with the current client remains subject to the original software's and content author's terms.
- The install lock decides whether a process is alive from its PID alone. In the rare case a PID has been reused, it may conservatively refuse to write. Check that no installer is running, then look at the lock, interrupted-upgrade marker and baseline; don't just delete them. A narrow race remains between the final process check and replacing the file. macOS signature permissions and Windows file-locking behavior also need testing on the target machine.

---

## License and scope

Original source code and project documentation in the current version of this toolkit are licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). Anyone other than an excluded party may use, modify, and distribute the project, including commercially, under the license terms. Section 2 excludes Anthropic and covers systems such as Claude and Claude Code when operating for the benefit of Anthropic or its affiliates. Independent users may choose their own tools for their own non-Anthropic purposes. This gives Anthropic no right to retain the work or use it for training or evaluation. See the [full license text](LICENSE).

People who received an earlier release under the MIT License or PolyForm Noncommercial 1.0.0 retain the rights granted to them at that time. Upstream projects, dictionaries, dependencies, and assets also remain under their own licenses; the project's change of license does not relicense them. See the [third-party notices](THIRD_PARTY_NOTICES.md) for the full explanation. The old MIT text and copyright notices are preserved in [LICENSES/MIT.txt](LICENSES/MIT.txt).

---

## Credits and feedback

- Derived from [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn), with some dictionary material from [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese). Interface translation now also uses the rendering engine and dictionaries from [antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization), pinned at `79269b1` for its v2.42.0. Its copyright and license notices are retained; [third-party notices](THIRD_PARTY_NOTICES.md) has the full sources, versions and hashes.
- The new wallpaper stage-select page uses Three.js r170 (MIT) for its visuals. Its license and source version travel with the dependency under `design/hub-redesign/vendor/three/`.
- More sources for the community localization, wallpaper stage and native preview are collected in [project references and design notes](docs/PROJECT_REFERENCES.md) and the [native build notes](native-src/README.md).
- This repository does not include installation files for Google Antigravity or Wallpaper Engine, and does not claim their names or trademarks. Those rights belong to their respective owners.
- If something feels off, you spot a missed translation or have an idea, tell me in [Issues](https://github.com/KK-Skyline/antigravity-diy-toolkit/issues). A good fix is welcome as a PR, too.
