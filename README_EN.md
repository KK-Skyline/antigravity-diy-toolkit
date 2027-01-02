<a id="top"></a>

# Antigravity Skin

[简体中文](README.md) · [繁體中文](README_TW.md) · **English**

**Live Wallpapers & Glass UI for Google Antigravity**

Bring live wallpapers and glass UI to Google Antigravity, with Wallpaper Engine support, readability controls and optional Simplified or Traditional Chinese localization. Keep the English interface if you only want a new look.

[Quick start](#quick-start) · [Scripts](#scripts) · [How it works](#how-it-works) · [Command-line options and plugin settings](#command-line-options-and-plugin-settings)

![Four layers from bottom to top: live wallpaper, vignette, main interface and acrylic surfaces](assets/readme/four-layers.png)

*Concept illustration. The four layers are the wallpaper, vignette, main interface and acrylic surfaces. Press Alt+R for readability controls.*

[`MITNC-1.0`](LICENSE)  [`Windows · 2.43.0 · partial checks`](docs/VERIFY-2.43.0.md)  `Node.js ≥ 22.12`

[Download v2.3.0](https://github.com/KK-Skyline/antigravity-skin/releases/download/v2.3.0/antigravity-diy-toolkit-v2.3.0.zip) · Frost-storm composer weather, seamless reading curtain, stable sidebar ink & Antigravity 2.43.0 compatibility

## What this is

This is a localization, wallpaper and interface makeover made specifically for Antigravity. It brings in compatible wallpapers you've subscribed to in Wallpaper Engine and already downloaded locally, and plays them behind the app. A prettier background is nice, but code and text still have to be readable, so I added a bottom scrim and a little readability panel for adjusting surface opacity and scrim strength on the fly. I went through quite a few looks for the wallpaper picker, too, and decided to put this version out first—the old blue felt too washed out, and I wanted something easier on the eyes.

After installing with `--wallpaper`, open **Wallpaper** in the sidebar to pick a background. If the text is hard to read, click `◐` at the bottom right or press `Alt+R` to raise surface opacity or scrim strength. Change the wallpaper’s brightness and blur in the picker.

> [!CAUTION]
> License: original source code and project documentation in this toolkit are licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). Section 2 grants no rights to Anthropic or other excluded parties. Third-party code, dictionaries and assets remain under their own licenses, including MIT; see [Third-party notices](THIRD_PARTY_NOTICES.md) for the full scope.
>
> Worth knowing before you start: this tool modifies Google Antigravity's `app.asar`. Google's general terms prohibit modifying its software, and a private repository does not change that. See the [Google Antigravity Additional Terms](https://antigravity.google/terms) and the [Google general terms](https://policies.google.com/terms) they reference.

## Where the current version stands

**Windows · Antigravity 2.43.0** passed 14/14 anchor checks and three sandbox plugin combinations on December 22, followed by `--wallpaper --close-app` reinjection and live confirmation of the seamless centered reading curtain, acrylic composer, and stable sidebar text polarity. That run did not use CDP or audit new `2.43.0` UI strings one by one (the community dictionary remains pinned to `v2.42.0`). The prior `2.42.0` record is retained. [2.43.0](docs/VERIFY-2.43.0.md) · [2.42.0](docs/VERIFY-2.42.0.md) · [HANDOFF](HANDOFF.md)

Antigravity will keep changing. Run the read-only checks below first, then decide whether to re-inject or repair an anchor.

## Quick start

### 1. Prerequisites

- **Platforms.** Original Scene/Web playback requires the Windows x64 native module and Wallpaper Engine. Compatibility varies by item. The macOS localization scripts, restore scripts and Hub entry do not imply support for native scene playback.
- **Node.js >= 22.12.0**. Playing and selecting Wallpaper Engine wallpapers requires Wallpaper Engine on the machine and subscribed content already downloaded locally.
- Some scene-wallpaper processing and "Ultra HD" stills invoke local Python scripts and need Pillow. High-definition stills from video also use PyAV. You can leave these features aside at first if you don't need them.
- Clone the repository or unpack the ZIP, then install the dependencies from the project root:

  ```powershell
  git clone https://github.com/KK-Skyline/antigravity-skin.git
  cd antigravity-skin
  npm ci --omit=dev
  ```

### 2. First install (establish a baseline for this version)

On first use, or after Antigravity has just updated, quit Antigravity, make sure you know where the local `app.asar` came from, then run an install with `--confirm-unverified-baseline` from the project root:

```powershell
# Simplified Chinese + wallpaper skin
node localization_engine.js --wallpaper --confirm-unverified-baseline

# Wallpaper skin only, without localization
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# Simplified Chinese without wallpaper. Theme Studio and DevTools plugins also load by default.
node localization_engine.js --confirm-unverified-baseline
```

> The first command backs up the client and installs the changes. You confirm the source yourself. The tool does not verify the official signature. Hub can open before setup, but applying a wallpaper requires a confirmed baseline. Select and apply a wallpaper after installation.

### 3. Pick a wallpaper: start with the stage, visit the library for details

After installing with `--wallpaper`, look for `Wallpaper` below "New session / Automations / Plugins" in the left sidebar; in the Chinese UI it reads `壁纸`. There is also an entry in the File menu and a shortcut: `Ctrl+Alt+W` on Windows or `Cmd+Alt+W` on macOS. Older layouts without that sidebar fall back to a button on the top bar. The entry only wakes the local service on demand. If you started it from a terminal or batch file, closing the window or pressing `Ctrl+C` exits it; when it was started from the client, it may stay in the background across a client restart.

You can also start it yourself. On Windows, double-click `双击打开-壁纸选择库.bat`. From the repository root:

```powershell
node wallpaper_hub_server.js --open-browser
```

Open Hub from the client, a launcher script or the command above. Typing `http://127.0.0.1:3210` in a new tab redirects to the picker but does not grant a session to load the library.

- **The stage-select page.** Opening the Hub now lands here. Click the top tabs or press `Q` / `E` to switch among All, Scene, Video and Web. Press `/` to search name, tags or Workshop ID. The left and right arrow keys move around, `Home` / `End` jump to either end, `Enter` enters the focused wallpaper, and the wheel scrolls through the strip. The focused wallpaper lends its palette to the interface accents.
- **Tune it and apply.** Inside a wallpaper, the panel on the right controls opacity (15–100%, default 68%), blur (0–25, default 0), brightness (50–150, default 105), contrast (50–160, default 110), saturation (30–180, default 110) and vignette (0–50, default 18).
- **Frame rate and stills.** Original Wallpaper Engine playback can follow the engine or target 30 or 60 fps, capped at 60. Scene and Web items share this preference. Results vary by item. It does not affect regular videos or images. The `超清` toggle tries to load a higher-resolution still for the preview. It may resample or keep the original.
- **Check the result.** Click **Apply wallpaper** to save the settings and request a client restart. A prepared wallpaper is still waiting to be displayed. If prompted, start Antigravity manually. When Hub reports that the wallpaper is visible, check the workbench. If a status check is interrupted, reopen the picker to check again. Press `Esc` or click `返回选关` to leave the editor.
- **Language.** Click `← 进入壁纸库` at the top left to open the library (`/library`). Choose 简, 繁 or EN at the top right. Back in the picker, the apply button and some messages use that preference, falling back to the installation and browser languages. Categories and back controls still use Simplified Chinese.

**Using it, and when it complains:**

- Applying from the web runs the install with `--wallpaper` again, using default options. That means `--tw`, `--only-skin` and any one-off plugin switches can be reset, and the interface language may return to the default Simplified Chinese. After applying, put your language and options back on the command line.
- For a custom location, use `--wallpaper` and `--install-dir` together on first install to register it. Reopen Hub from the target client to bind the new session. Automatic detection is a fallback when no valid registration is available. [First apply](docs/FIRST_APPLY.md)
- If it says port `3210` is already in use, find out which service owns it before resolving the conflict. The tool listens only on loopback, but that doesn't mean an unverified process holding the port deserves a free pass.

### 4. Localization or wallpapers vanished after an Antigravity update

Google's update overwrites `app.asar`, and anything injected earlier disappears. The repository includes a read-only compatibility check and an [AGENTS.md](AGENTS.md) for AI coding assistants. I haven't written a promise of "one click fixes it forever". The more useful approach is to make the tool say clearly what broke.

1. Open this project's folder in Antigravity (or Claude Code, Cursor, Codex).
2. Tell the assistant:

   > `Antigravity updated. Please follow AGENTS.md to check compatibility with the new version. If it is compatible, give me the re-injection command; if anything broke, fix it locally and pass the regression tests first.`

3. The assistant starts with `npm run check:update` and `npm run audit:harness`, both read-only:
   - **Only files changed; the hooks still line up:** if the verdict is `COMPATIBLE`, quit the client and rerun the install from step 2 with `--confirm-unverified-baseline`;
   - **The UI shell or a hook really changed:** repair each affected plugin around its failed anchor, add the matching test, then decide for yourself whether to reinstall. Sanitized fixes are very welcome as PRs. The detailed process is in the [maintenance and self-iteration runbook](docs/SELF_ITERATION_RUNBOOK.md).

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
- `双击安装繁体中文.command`: Traditional Chinese, with the same brand prompt.
- `双击卸载还原官方英文.command` and `Restore Official Antigravity.command`: restore from the saved baseline.

These entries elevate through `sudo` to modify `/Applications/Antigravity.app`. The wallpaper Hub can be started directly with `node wallpaper_hub_server.js --open-browser`. For other install options, see `node localization_engine.js --help`; append `--lang zh-CN`, `--lang zh-TW` or `--lang en` for help in another language.

## How this was made

It's also the kind of project that can drain the author's tokens, wallet and sanity all at once. Even with DSH lending a hand later on, it stayed expensive; the AI was often still running while I kept watch late into the night, worrying it would suddenly stop. After all that fussing, it finally runs inside my own Antigravity. Whether it's actually close to "perfect" is probably something you'll have to decide after installing it.

Most of the coding happened in natural language, but as the human directing the AI, I feel I've done my share of the lifting (hands on hips).

Gemini 4 Neon helped me sort out the technical details (then my quota ran out ┭┮﹏┭┮, so I switched to ds…). I don't understand them; I'm a caveman. My usual contribution is reproducing qxc's "screaming programming". After burning through ninety percent of a $200 GPT Pro allowance, I finally got to use DeepSeek—the model with very high cache hits that's also generous with its quota. Even then I put 70 yuan of my own money into tokens for the rest of the work.

At first the plan was simple: throw something together and make it usable. Then I noticed a dozen or so saves on Douyin (the mainland one). I've never received a star from anyone else; the only one there is my own. Still, someone must have cloned it locally and tried it, right? Maybe. That was enough for me to keep going and finish the rest out of sheer affection for the thing.

I don't have much development experience, so these little toys inevitably have rough edges. If something goes wrong, tell me in an issue. If you have the time and a good patch, send a PR; I'll look when I'm free and merge it if it checks out. Thank you in advance… (proceeds to kowtow)

## How it works

There is no separate client and no new shell wrapped around Antigravity. It is still the same Electron app. What I added is a stack of toggleable plugins inside its resource archive, plus a local-only link between wallpapers, the interface and the client. Pulling it apart, it comes down to these pieces.

**First, a way back before touching `app.asar`.** `localization_engine.js` locates the client, prepares a baseline and then installs. Before any surgery, it backs up the current version outside the client directory and records a SHA-256. Installation uses a single-instance lock and can recover from interrupted writes. The in-memory incremental path updates only the relevant `dist/` content, then rewrites the ASAR header and the per-block `integrity`; there is a full unpack-and-repack path when it's needed. `--confirm-unverified-baseline` means you have confirmed where the installation package came from. It does not mean the tool has verified Google's signature. Getting back to the original also relies on that external baseline.

**Plugins and controls.** Nine plugins load in `layerOrder`. Styles and runtime code enter through `dist/preload.js`, with separate main-process patches for menus, the tray and update dialogs. The plugin list below includes developer tools and legacy effects that have no dedicated controls in the normal interface.

**Four layers.** A still image, a video or the original Scene/Web canvas forms the base. Above it sit the vignette, the React interface and acrylic surfaces using `backdrop-filter`. Video and original canvases sample roughly every 2.5 seconds; in glass mode, the left sidebar and bottom prompt composer adapt translucency, accents and light/dark contrast independently to their underlying wallpaper regions, while the reading veil feathers out above the bottom composer.

**Resizing and resuming.** On Windows x64, when DWM can cloak the preview window, resizing the workspace reuses the existing Scene/Web preview to avoid restart delays. Minimizing or hiding the window pauses the preview. It resumes when the window returns. Web wallpapers that follow the system clock may jump ahead. Large changes in aspect ratio can crop the edges. If cloaking is unavailable, resizing may still restart the preview.

**Automatic effects.** On supported prompt composers, `theme-studio` adds an eight-second edge highlight and a top-edge micro-weather overlay (default `frost-storm`: slanted fine rain, rotating 6-point ice crystals and restrained local micro-lightning with no full-screen flash; click the sidebar "Weather" row below "Wallpaper", or set `composerWeather` to `snow` or `off`). Animations pause in the background and respect reduced motion.

**Translate what should be translated.** Most Simplified and Traditional Chinese text in the interface comes from a pinned community DOM translation engine and its dictionaries. Simplified and Traditional each have their own set of over eight thousand keys, aligned key for key. Menus, the tray and update dialogs in the main process get a separate set of patches. Code blocks, the editor, conversation content and embedded browser content are generally skipped, so your own words don't get "localized" with everything else. Traditional Chinese uses a separate dictionary, and installation also lets you explicitly skip localization.

**Wallpapers stay local; no detours.** `wallpaper_hub_server.js` is a small local caretaker listening only on `127.0.0.1:3210`. It reads Steam's library configuration and Workshop items already downloaded to the machine, then hands your browser selection to the installer and writes the wallpaper settings under a lock. The client's sidebar item, "Wallpaper", just wakes the service when needed; it can stay in the background after the client closes. The service only accepts sessions carrying an identity key, and checks Host, Origin and CSP. Open it from the client entry the first time.

Hub opens the wallpaper picker by default. If WebGL initialization fails or tab storage is unavailable, it tries to open the library instead.

Images can sit directly underneath the UI. MP4/WebM files are served to trusted top-level windows by the main process over a local stream with Range support, so the native `<video>` reads only what it needs instead of pulling an entire video into memory. Whether a Scene/Web wallpaper works also depends on the original Wallpaper Engine and the individual title; one scene working does not mean the whole Workshop will play as-is.

**Finally, a light left on for client updates.** Antigravity upgrades often replace `app.asar` with the stock one, so everything injected before simply disappears. `npm run check:update` does a read-only version check. `npm run audit:harness` checks compatibility using 14 main-process hook anchors and a sandboxed audit across three plugin combinations. If the verdict is compatible, establish a fresh baseline and install again. If not, it points to what broke, for a person or an AI to fix plugin by plugin. This toolkit can't promise to keep up with every new client forever, but it tries to make "what broke?" something you can actually see.

## Command-line options and plugin settings

```bash
# Simplified Chinese + wallpaper skin. It asks you to quit the client first;
# add --close-app to let the installer close it and reopen it when done.
node localization_engine.js --wallpaper
node localization_engine.js --wallpaper --close-app

# Skin only, no localization (--only-skin is equivalent to --no-i18n)
node localization_engine.js --wallpaper --only-skin

# Blue-black theme. To keep the English UI, include --only-skin.
node localization_engine.js --dark-blue --only-skin

# The top-left brand name has three choices: english / hidden / translated
node localization_engine.js --brand-title hidden

# Switch an individual plugin off by its exact ID (add --tw for Traditional Chinese)
node localization_engine.js --tw --wallpaper --disable fx-rain

# Restore from the saved baseline
node localization_engine.js --huifu
node localization_engine.js --huifu --confirm-unverified-baseline
```

The nine plugin IDs are `i18n-zh` (Simplified/Traditional interface translation), `devtools` (DevTools unlocking), `theme-obsidian-blue` (blue-black theme), `wallpaper-engine` (wallpaper and local media streaming), `theme-acrylic` (acrylic transparency), `fx-rain` (rain Canvas), `theme-studio` (modern interface engine), `wallpaper-hub-launcher` (wallpaper entry points) and `readability-control` (readability panel).

- **Plugin selection.** `--wallpaper` loads `wallpaper-engine`, `theme-acrylic`, `fx-rain` and `wallpaper-hub-launcher`. It also enables `readability-control` by default when the wallpaper plugin is active. `--enable` and `--disable` take precedence for this run without rewriting the configuration file.
- **Hidden and legacy features.** The installer loads `theme-studio` by default with its switcher and shortcut disabled (`showSwitcher: false`). Choose the blue-black theme by script or with `--dark-blue`. The legacy `fx-rain` plugin has no UI switch. In its default `auto` mode it waits for a rain signal. Loading it does not guarantee visible rain. Use `--disable fx-rain` to disable the overlay without changing rain built into a wallpaper.
- **Persistent settings.** Copy `plugins.config.example.json` to `plugins.config.json` (already ignored by `.gitignore`), then change switches and options and run `node localization_engine.js`. The example only shows some of the older options; each plugin's README is the source for the full set, especially [plugins/theme-studio/README.md](plugins/theme-studio/README.md) and [plugins/readability-control/README.md](plugins/readability-control/README.md).
- **Launcher settings.** `showTopLeftButton` controls the sidebar or top bar entry. `showMenuItem` controls both the menu entry and its shortcut. `openMode: "window"` opens Hub in a client window. `--disable wallpaper-hub-launcher` disables the launcher. See [readability presets and ranges](plugins/readability-control/README.md).
- **Fallback when troubleshooting.** If the fast write path runs into trouble, set the environment variable `AG_DISABLE_FAST_ASAR=1` to use the full unpack-and-repack path instead.
- **Update checks.** `npm run check:update` checks versions; `npm run audit:harness` runs the anchor and sandbox audit. These are read-only checks, not a run of the whole client's features. For how to read the result and what to do next, follow [AGENTS.md](AGENTS.md) and the [maintenance runbook](docs/SELF_ITERATION_RUNBOOK.md).

---

## Dictionary maintenance and known limits

- **Interface translation** goes through the [community rendering engine](plugins/i18n-zh/README.md). Simplified Chinese uses a pinned community dictionary; Traditional Chinese has its own dictionary in `dicts_tw/`. Older Simplified dictionaries remain for comparison only. After editing, run `npm run test:localization`; alignment of dictionary keys is checked by `npm run test:dicts`.
- **Adding translations.** For Traditional Chinese, edit the relevant file in `dicts_tw/`, such as `common.json`, `page_settings.json` or `menu_nav.json`. Simplified Chinese uses the [community dictionary](plugins/i18n-zh/vendor/antigravity-cn-community/src/dictionary.js). Changes to the old `dicts/` have no effect.
- **Known limits.** The translation engine matches interface text, so an English phrase in a conversation that is identical to one in the UI may also appear in Chinese; what actually gets sent is unchanged. Dictionary-key alignment only means the two sets of keys match; it does not mean the translations have been reviewed entry by entry, and dynamic rules can still show Simplified Chinese in a Traditional Chinese interface. In addition, new strings in 2.42.0—settings sections, plugin review confirmations and so on—have not been checked one by one and may still be untranslated.
- **The interface has more than one surface.** The region-adaptive acrylic layer from `theme-acrylic`, the modern interface from `theme-studio` and the scrim from `readability-control` are three different layers acting on the same UI. In glass mode, the left sidebar and composer adapt polarity and contrast automatically to the wallpaper behind them; if reading text feels dim, raise opacity or scrim strength in the readability panel first before changing the wallpaper.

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
- If something feels off, you spot a missed translation or have an idea, tell me in [Issues](https://github.com/KK-Skyline/antigravity-skin/issues). A good fix is welcome as a PR, too.

[↑ Back to top](#top)
