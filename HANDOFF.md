# 工程交接与架构备忘（HANDOFF）

**交接基线（2026-12-26）**　`main` 的 [`7a497b3`](https://github.com/KK-Skyline/antigravity-diy-toolkit/commit/7a497b3f272bc2121805c50c19ad1a111955fdf2) 已通过 [Ubuntu 和 Windows CI](https://github.com/KK-Skyline/antigravity-diy-toolkit/actions/runs/51983758380)。[工具包 v2.3.0](https://github.com/KK-Skyline/antigravity-diy-toolkit/releases/tag/v2.3.0) 对应更早的 `652b1c3`。夹具依赖复用 [#7](https://github.com/KK-Skyline/antigravity-diy-toolkit/pull/7) 仍为草稿，七轮对照未显示稳定的整轮提速。

客户端兼容性单独核验。Windows 上的 [Antigravity 2.43.0 记录](docs/VERIFY-2.43.0.md) 仅覆盖所列场景，历史基线见 [2.42.0](docs/VERIFY-2.42.0.md)。安装与恢复见 [README](README.md)，升级诊断见 [AGENTS.md](AGENTS.md)，双平台检查见[维护手册](docs/SELF_ITERATION_RUNBOOK.md#双平台-ci)。

原版预览仅在 DWM 隐去宿主成功时保持固定尺寸。回退路径仍可能重建，固定尺寸也可能裁边。最小化或隐藏时检查暂停与恢复，单纯失焦仍可播放。可恢复的暂停或设备失效在窗口返回后才上报时，检查 `scheduleReopen` 与 `settleEffective`。可呈现时约 2.05 秒后补发刷新，连续自动重开上限为两次。打开满五分钟后再次故障才重置计数，计时包含隐藏时间。刷新、首帧和持续运动应分别验证。

---

## 1. 核心模块地图

| 路径 | 职责 |
|---|---|
| `localization_engine.js` | CLI 安装入口：解析参数、获取事务锁、调用插件编排并写回 `app.asar`（默认 `noKill = true`，运行中重装需传 `--close-app`） |
| `asar_transaction.mjs` | 安装事务与安全护栏：单实例锁、基线来源确认（`--confirm-unverified-baseline`）、单遍 `inspectArchive` SHA-256 校验、崩溃恢复与外置基线仓库 |
| `core/asar_fast_patch.mjs` | 内存增量 ASAR 引擎：仅解包 `dist/` 并在内存中重写二进制头部与分块 `integrity.blocks`（单次打包约 2s；设 `AG_DISABLE_FAST_ASAR=1` 可回退全量路径） |
| `core/host_env.js` / `core/plugin_loader.js` / `core/injector.js` | 跨平台安装目录探测、插件清单与配置 Schema 校验、按 `layerOrder` 注入与私有 `__agBus` 错误隔离 |
| `plugins/i18n-zh` | 社区 DOM 引擎负责简繁 UI，主进程仍独立处理菜单、托盘和更新弹窗。运行 `npm run test:localization` 验证。 |
| `plugins/devtools` | 放开 `dist/debugConsole.js` 门控，并在 `dist/keybindings.js` 兼容 `BaseWindow` 的 `F12` / `Ctrl+Shift+I` |
| `plugins/wallpaper-engine` | 接通本地 Steam 创意工坊图片、MP4/WebM Range 流（`agWallpaperVideo.js`）与 Windows x64 原版 Scene/Web 预览（第七版 `core/wallpaper_original_capture.node`：DWM 隐去固定宿主、缩放复用预览、最小化或隐藏时暂停与返回后恢复与迟到故障有界重开）；对图片、视频与原版画布执行 `sidebar`/`composer` 双区采样（2.5s），详见 [docs/ORIGINAL_PREVIEW_TRUST.md](docs/ORIGINAL_PREVIEW_TRUST.md) 与 [native-src/README.md](native-src/README.md) |
| `plugins/theme-acrylic` / `theme-acrylic.css` | 失重亚克力主题：穿透 2.34+–2.43+ Shell/Sheet（`body[data-agy-theme]`、`.agy-shell`、`.agy-inset-shell`、`.surface-composer-card`），内置浏览器挖洞（`body[data-has-browser-hole="true"]`）与 `peek` 悬停层自动恢复安全墨色；按壁纸分区生成 `--ag-sb-*`（`0.14–0.28` / `22px`）与 `--ag-comp-*`（`0.07–0.17` / `16px`）协调配色，锁死 `ensureContrast` 极性、启用 EMA 平滑与连续 2 帧防抖（迟滞 `0.46`/`0.32`）；`[data-testid="conversation-view"]::before` 绘制居中 `min(1180px, 100%)`（`12%..88%`）阅读黑幕并以 `mask-image` 在 `calc(100% - 156px)` 至 `calc(100% - 88px)` 平滑衔接到输入舱上沿（无 16px 分段栅格，不阻断底部输入舱亚克力）；输入舱局部重绑 `--card`/`--editor`/`--onyx-frame: transparent` 并保留弹层排除与透明边框占位 |
| `plugins/theme-studio` | 现代界面引擎：`showSwitcher: false` 默认隐藏切换器；保留 8 秒光学巡航输入舱、输入框上方微气候（默认 `frost-storm` 冰花 + 细雨 + 舱顶纤细划落微电弧与霜脊光波，左侧栏「壁纸」正下方挂载「微气候」行与 `256px` 零额外模糊切换浮层，走快路径热切 `snow`/`off` 不触发整页样式重算）、`Start Voice mode` 白底黑标与实色 `#11131A` 附属浮层；玻璃模式新增第 11 节自适应透明亚克力左栏、第 9 节薄亚克力输入舱与内部不透明包装清理，以及 `studio_runtime.js` SPA 切对话重认领；详见 [plugins/theme-studio/README.md](plugins/theme-studio/README.md) 与 [输入舱设计规范](design/design.md) |
| `plugins/readability-control` | 可读性遮罩悬浮窗（layerOrder 35）：消费主题 `--ag-fg/--ag-ground/--ag-surface` 调控通用表面 alpha、阅读遮罩与自身面板透明度；玻璃模式下左栏与输入舱改用独立自适应 `--ag-sb-*`/`--ag-comp-*`；浅色 `[data-testid="conversation-view"]::before` 遮罩同步为居中 `min(1180px, 100%)`（`12%..88%`）阅读黑幕。随 `--wallpaper` 启用，右下 `◐` / `Alt+R`，详见 [plugins/readability-control/README.md](plugins/readability-control/README.md) |
| `plugins/theme-obsidian-blue` | 黑曜石深蓝黑主题，可单独启用或与壁纸叠加 |
| `plugins/fx-rain` | 场景壁纸三层景深实时雨滴 Canvas（支持 `auto` / `always` / `off`） |
| `plugins/wallpaper-hub-launcher` | 左侧边栏导航（「新建会话 / 自动化 / 插件」下方）原生同款「壁纸 / 桌布 / Wallpaper」按钮（无侧栏旧版面回退顶栏） + `File` 菜单项 + `Ctrl/Cmd+Alt+W`，按需通过独立进程拉起并探测 `127.0.0.1:3210` |
| `core/wallpaper_paths.js` | Windows 盘符探测进程以 PowerShell 所在目录为工作目录。原版预览复用进程，只共享进行中的探测结果，等待后重验播放归属。改动 `prepareLocalLookup()` 时同步校验[可见性回归](tools/original_visibility_regression.mjs)的异步替身，该套件不在双平台 CI 中。 |
| `wallpaper_hub_server.js` | 本地选壁纸服务（`127.0.0.1:3210`）：以用户私有身份密钥验证启动，并校验 Host、Origin 与 CSP。委托安装器在锁内更新用户状态。安装器结束后先清理私有请求，再响应客户端。清理失败记为 `CONFIG_REQUEST_CLEANUP_FAILED` |
| `hub_i18n.js` / `hub_i18n.css` | 壁纸选择库三语词典（`zh-CN` / `zh-TW` / `en`）、语言推导（手动选择 > 安装记录 `uiLocale` > 浏览器 > 英文）与顶栏 `简 / 繁 / EN` 切换器；`npm run test:hub-i18n` 拦截未登记的中文字面量 |
| `plugins/wallpaper-hub-launcher/labels.js` | 客户端入口按钮、菜单与错误提示的三语文案表 |
| `core/cli_help.js` | `localization_engine.js --help` 三语帮助（`--lang` / `--tw` / `--only-skin` / 系统语言） |
| `prepare_hd_wallpaper.py` / `extract_scene_pkg.py` | 场景壁纸 `scene.pkg` LZ4 解包、`preview_hd.jpg` 多图层合成、嵌入 `.tex` MP4 提取与跳过黑场的视频封面抽帧 |
| `harness_compat.json` / `tools/check_harness_update.mjs` / `tools/audit_harness_compat.mjs` | 14 项主进程钩子锚点清单、只读版本更新检测与三模式沙箱（`default-i18n` / `wallpaper-full` / `skin-only`）兼容审计 |
| `tools/agcdp.js` / `tools/check-wallpaper.js` | CDP 调试工具（2.34+ 需带 `--remote-debugging-port=9222` 启动客户端）与壳层透明/壁纸状态自检脚本 |

### 注入后 `app.asar` 内的实际改动范围
- `dist/preload.js`：末尾包裹 `SIGNATURE_START .. SIGNATURE_END` 的单 IIFE（样式层 + 各启用插件的渲染层运行时）
- `dist/agWallpaperVideo.js`（`wallpaper-engine` 启用时新增）在动态回环端口提供 `.mp4` 和 `.webm` Range 视频流，逐个核验受信顶层视图的媒体请求。打开该视图的 DevTools 会释放授权并回到静态封面。
- `dist/agWallpaperOriginal*.js`、`dist/agWallpaperOriginalCapture.node`、`dist/wallpaper_original_gpu.js`、`dist/wallpaper_original_windows.js`（原版 Scene/Web 预览链）：暂存签名校验后的 Wallpaper Engine 引擎并经共享纹理交付首帧。
- `dist/agWallpaperDeployment.json`、`dist/agWallpaperState.js`、`dist/agWallpaperPaths.js`、`dist/wallpaper_deployment.js`：记录部署身份、状态与私有配置路径。
- `dist/agWallpaperHubLauncher.js`（`wallpaper-hub-launcher` 启用时新增）：主进程验证 Hub 身份、后台拉起与同源导航守卫
- `dist/agWallpaperHubSession.js`：共同的会话协议实现，运行时从用户私有目录读取密钥
- `dist/main.js`：末尾按需加载上述两个主进程模块
- `dist/menu.js` / `dist/tray.js` / `dist/updater.js` / `dist/debugConsole.js` / `dist/keybindings.js`：按启用插件打补丁（`--only-skin --disable wallpaper-hub-launcher` 时 `menu.js`、`tray.js`、`updater.js` 保持字节零改动）
- 外置基线备份：`%LOCALAPPDATA%\antigravity2-cn\baselines\<安装路径哈希前16位>\`（严禁放进客户端 `resources\` 目录）

---

## 2. 渲染层叠与关键机制

```text
body
├── #ag-wallpaper-image          静态壁纸 / 视频首帧封面（Shadow DOM 封闭宿主，z-index: 0）
├── #ag-wallpaper-video          原生 GPU 解码视频壁纸（仅视频壁纸挂载）
├── #ag-wallpaper-original       原版 Scene/Web 共享纹理画布（Windows x64）
├── #ag-wallpaper-scrim          顶部标题栏微弱暗晕（移除左侧与底部重黑墙）
├── canvas#ag-rain-canvas        实时雨滴粒子层（仅检测到雨效或 mode=always 时挂载）
├── #root                        React 主界面（z-index: 1，自适应亚克力与阅读遮罩作用层）
│   └── [data-testid="sidebar-navigation-items"]
│       └── button#ag-hub-launcher-btn  原生侧栏导航入口（插在「新建会话 / 自动化 / 插件」下方，克隆相邻导航项尺寸与配色）
```

- **分区采样与自适应对比度**：静态壁纸采样一次，视频与原版画布每 2.5 秒采样一帧（原版采样异常被独立隔离，绝不误拒已出画帧）。`analyzeFrame()` 同时输出全局 `bins`/`lum` 与 `sidebar`/`composer` 双区平均色、亮度、杂乱度和色相；`theme-acrylic` 据此写入 `--ag-sb-*` 与 `--ag-comp-*`（极性切换阈值见上表，另做 WCAG 对比度钳位）。可在用户私有配置对应安装的 `settings` 中设置 `"accent": "#7dd4cb"` 固定强调色。
- **原生侧栏导航挂载与无 `testid` 回退**：`plugins/wallpaper-hub-launcher/renderer.js` 优先挂载到 `[data-testid="sidebar-navigation-items"]` 内的「插件 / 自动化」下方，并通过 `getComputedStyle` 同步相邻中性导航项的行高、内边距、圆角、字号与前景色；若侧栏处于折叠或冷启动延迟阶段则静默等待 `500ms` 轮询到位，仅在无侧栏的旧版面回退至顶栏右侧锚定。

---

## 3. 常用开发与调试命令

在仓库根目录用 Node.js ≥ 22.12.0 执行 `npm ci --omit=dev`。完整回归还需要能以 `python` 调用的解释器、Pillow 和 PyAV。对齐 [CI 环境](.github/workflows/ci.yml) 时，在独立的 Python 3.12 虚拟环境中执行 `python -m pip install --only-binary=:all: Pillow==12.3.0 av==18.0.0`。

以下命令覆盖本地回归，包含 CI 未运行的界面与护栏检查。请先确认未设置 `FIRST_APPLY_SHARD`，否则首次应用只跑[指定分片](docs/FIRST_APPLY.md#本地回归)。保留正在运行的 Hub，安全回归使用临时回环端口。非默认位置的 Chromium 用 `CHROME_PATH` 指定，找不到浏览器时 `test:localization` 会跳过实机浏览器检查。版本与兼容性自检见[维护手册](docs/SELF_ITERATION_RUNBOOK.md#11-本地只读自检所有用户通用)。

```bash
npm run test:dicts
npm run test:localization
npm run test:hub-i18n
npm run test:plugin
npm run test:readability
npm run test:aux-sidebar
npm run test:pre-commit
node tools/theme_studio_v2_regression.mjs
npm run test:hub-launcher
node --test tools/first_apply_regression.mjs tools/original_wallpaper_session_regression.mjs
node --test tools/original_frozen_frame_regression.mjs tools/original_visibility_regression.mjs tools/original_stage_codes_regression.mjs
npm run test:fast-asar
npm run test:maintenance
npm run test:adapt
npm run test:asar
npm run test:security
npm run test:workshop-privacy
npm run test:desktop-wallpaper-privacy
```

**Windows x64 原版预览补充回归**也属于全套验证。以下用例会加载[预编译模块](native-src/README.md)，签名检查需要签名有效的 Node.js，暂停测试的两个 C++ 用例需要 Visual Studio 2022 Build Tools。非 Windows 环境或缺少工具时，明确记录未验证项。双平台 CI 未包含下列四个文件。

```powershell
node --test tools/original_pause_regression.mjs tools/original_frame_rate_regression.mjs tools/original_native_wiring_regression.mjs tools/original_runtime_inventory_regression.mjs
```

CDP 实时检查需要客户端带 `--remote-debugging-port=9222` 启动。

```bash
node tools/agcdp.js eval tools/check-wallpaper.js
node tools/agcdp.js logs "Antigravity|Wallpaper Hub|error"
node tools/agcdp.js shot now.png
```

---

## 4. 踩坑红线（改动前必读）

1. **Preload 沙箱限制**：渲染层 `preload.js` 只能 `require('electron')`，不可直接用 `fs` / `http` / `child_process`；任何本地文件、端口探测与子进程拉起必须放在主进程模块并通过无参或白名单 IPC 调用。
2. **亚克力祖先禁区**：毛玻璃元素的祖先节点不能带 `mask`、`filter`、`opacity < 1` 或 `clip-path`，否则会变成 Chromium backdrop root 导致 `backdrop-filter` 失效透字（如分屏失焦 `opacity-75` 已在 CSS 覆写）。
3. **禁止用单次初始化布尔锁死 DOM 挂载**：Antigravity 启动阶段可能发生端口切换重载或路由重绘，挂载节点必须检查 `isConnected`。
4. **禁止对 `document.body` 开启高频全子树布局读取**：流式对话每帧都会触发深层 DOM 变更；`renderer.js` 对 `body` 必须保持 `{ childList: true, subtree: false }`，仅对锁定的侧栏导航容器（无侧栏旧版面为顶栏容器）做窄域观察与 `requestAnimationFrame` 合帧，且兼容高分屏 `-6px` 以内的亚像素负 `top`。
5. **后台节能逻辑不可删**：窗口最小化或隐藏时 Chromium 会暂停静音视频与动画，保留可见性恢复续播逻辑，区分失焦与实际隐藏。
6. **壁纸画质与多层合成**：视频壁纸使用原生 `<video>`。按 `scene.json` 的 `origin / size / scale`（Y 轴向上）合成场景或提取嵌入视频。只有低清缩略图时，尝试沿用用户私有状态中记录的上次可用壁纸。空白图检测按像素方差判定，避免误伤暗色壁纸。
7. **Windows 多安装隔离**：安装器只关闭目标安装目录下的 Antigravity 客户端。先核对可执行文件路径，在发出关闭请求和超时强制退出前再次确认进程身份。无法核验时应手动退出目标客户端。不能按映像名批量关闭，也不要结束无关进程树。进程清单直接从 `$PSHOME` 加载系统 JSON 命令。Hub 与客户端独立运行。只有获得明确授权才能执行运行中重注，重启后用 `node tools/check_harness_update.mjs --json` 核实 `localized: true`。
8. **严禁向客户端 `resources\` 目录写入备份文件夹**：NSIS 官方升级程序移动旧目录时遇到超长路径（>259 字符，如 `.unpacked` 备份）会报“无法关闭 Antigravity”假错；基线备份必须存放在 `%LOCALAPPDATA%\antigravity2-cn\baselines\`。
9. **原生窗口控制按钮不是 DOM**：右上角最小化/最大化/关闭色块由 Electron `titleBarOverlay`（或 `2.35+` Insiders 自定义窗口控件开关）控制，需走 `window:set-title-bar-overlay` IPC 拦截而非纯 CSS。
10. **勿用宽泛 `[class*="backdrop"]` 选择器**：会误伤宿主自带的 `backdrop-blur-*` 组件。
11. **UI 定位与样式改动必须实机截图验真**：VM DOM 桩通过不能证明真实 Electron 窗口渲染正确（如冷启动水合超 `6.2s` 或 `data-testid` 变更）；若沙箱终端直接截图报 `The handle is invalid`，通过 `Win32_Process.Create` 在交互桌面会话调用截图脚本并视觉核对实际像素位置。
12. **禁止对输入舱/浮层覆写使用 `@layer`，且 `> .bg-card` 须排除浮层**：未分层 `!important` 永远压过 `@layer !important`；2.34+ 的 `/` 与 `@` 命令菜单（`<div role="listbox" data-mention-menu class="... bg-card">`）会经 `portalAnchorRef` 直接挂载为 `#antigravity.agentSidePanelInputBox` 的直接子元素，历史 `> .bg-card` 规则必须加 `:not([role="listbox"]):not([data-mention-menu]):not([data-chat-mention-menu])` 防透明劫持。
13. **忽略 Lexical 空锚点 `#typeahead-menu:empty`**：输入 `/` 或 `@` 时 `LexicalTypeaheadMenuPlugin` 会在 `document.body` 挂载空 `<div id="typeahead-menu" role="listbox">`（由编辑器 `aria-controls` 指向）；浮层 CSS 与运行时 `isOpenLayer()` 必须要求 `:not(:empty)` / 非空内容，避免在光标下渲染多余黑块。
14. **禁止向 `<html>` 逐帧写自定义属性或注册光学巡航变量为 `@property`**：见 [docs/COMPOSER_BEAM_PERF.md](docs/COMPOSER_BEAM_PERF.md)；`--ob-lx` / `--ob-ly` / `--ob-sparkle-phase` 必须保留 `.ob-optical-vessel > :not(.ob-optical-vessel)` 子元素重置，防止打开斜杠菜单等大子树时每帧整树重算。
15. **输入舱卡片不得再画静态白边或顶光描边**：所有 composer 卡片（`[data-ob-primary]` / `[data-ob-secondary-composer]`，含 `.bg-card` 旧 DOM）边框保持 1px 透明占位，不得再加白色 `inset 0 1px 0` 顶边阴影，可见细边只来自光学伪元素；边框候选清单、“边框上方白线”根因与复现见 [docs/COMPOSER_BORDER_CANDIDATES.md](docs/COMPOSER_BORDER_CANDIDATES.md)。
16. **原版壁纸切片测试隔离契约**：`original_frozen_frame_regression.mjs` 与 `original_presentation_regression.mjs` 会直接从 `plugins/wallpaper-engine/index.js` 切片抽出 `clearOriginalWallpaper`、`receiveOriginalTexture` 与 `confirmOriginalPresented` 放到最小 `vm` 沙盒执行。改这几个函数时必须保留函数边界标记，对跨函数辅助调用与定时器加 `typeof` 守卫，并把非核心逻辑（如自适应采样）放在 `confirmOriginalPresented(target)` 之后独立 `try/catch` 内。

---

## 5. 可选后续演进（尚未排期）

- 花哨浅亮壁纸下，输入框占位符与顶栏菜单文字（「工作区 视图 窗口」）对比度可进一步细分调优。
- 场景壁纸粒子目前仅重绘了雨滴（`fx-rain`），后续可按需扩展樱花、光点或雾气层。
