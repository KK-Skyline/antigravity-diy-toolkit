# 工程交接与架构备忘（HANDOFF）

> 本页记录主分支的架构；最近一次兼容验证是 **Antigravity 2.42.0**（2026-12-18），此前为 2.39.0（2026-12-09）。客户端实际安装版本和其他分支的试装结果需分别核对。2.40.0 上的原版 Scene/Web 试装记录仅适用于对应候选，不能据此提升主分支兼容声明。面向用户的安装、恢复与排障步骤统一见 [README.md](README.md)，版本升级诊断与维护规程见 [AGENTS.md](AGENTS.md) 与 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)。本文档只保留接手开发必须知道的现役架构与踩坑红线。

> **2.42.0 更新核验（2026-12-18 晚）**　自动更新把 2.41.3 的注入覆盖成了官方原版。官方 2.42.0 `app.asar`（`BBF8E02C…961D05`）经只读审计为 `COMPATIBLE`（14/14 锚点、三模式沙箱 PASS，未开 CDP），未改代码；以 `--wallpaper --confirm-unverified-baseline` 重注入后实测中文界面与场景壁纸正常。重注入产物 `0B519CFC…75E17`（10,323,991 B）。完整记录与未验证边界见 [docs/VERIFY-2.42.0.md](docs/VERIFY-2.42.0.md)。

> **2.41.3 交接（2026-12-18）**　Windows 实测归档摘要前缀为 27B40E9E。挂起期间保留原壁纸状态和冻结帧，修复快速反复最小化后的短暂空窗。原生预览在确认停止后对 EBUSY 做有界重试。界面包含薄纱侧栏、中性标题、子对话透明和社区渲染层汉化。复验时请分别检查[首次选源](docs/FIRST_APPLY.md)、[原生预览](docs/ORIGINAL_PREVIEW_TRUST.md)和恢复后的持续播放。该次验证不覆盖其他版本、多显示器或长期压力测试。

---

## 1. 核心模块地图

| 路径 | 职责 |
|---|---|
| `localization_engine.js` | CLI 安装入口：解析参数、获取事务锁、调用插件编排并写回 `app.asar`（默认 `noKill = true`，运行中重装需传 `--close-app`） |
| `asar_transaction.mjs` | 安装事务与安全护栏：单实例锁、基线来源确认（`--confirm-unverified-baseline`）、单遍 `inspectArchive` SHA-256 校验、崩溃恢复与外置基线仓库 |
| `core/asar_fast_patch.mjs` | 内存增量 ASAR 引擎：仅解包 `dist/` 并在内存中重写二进制头部与分块 `integrity.blocks`（单次打包约 2s；设 `AG_DISABLE_FAST_ASAR=1` 可回退全量路径） |
| `core/host_env.js` / `plugin_loader.js` / `injector.js` | 跨平台安装目录探测、插件清单与配置 Schema 校验、按 `layerOrder` 注入与私有 `__agBus` 错误隔离 |
| `plugins/i18n-zh` | 社区 DOM 引擎负责简繁 UI，主进程仍独立处理菜单、托盘和更新弹窗。运行 `npm run test:localization` 验证。 |
| `plugins/devtools` | 放开 `dist/debugConsole.js` 门控，并在 `dist/keybindings.js` 兼容 `BaseWindow` 的 `F12` / `Ctrl+Shift+I` |
| `plugins/wallpaper-engine` | 从本地 Steam 创意工坊选择视频或封面，按用户保留上次可用选择，由注入的 `agWallpaperVideo.js` 在受信任窗口加载 |
| `plugins/theme-acrylic` / `theme-acrylic.css` | 失重亚克力主题：穿透 2.34+–2.39+ Shell/Sheet（`body[data-agy-theme]`、`.agy-shell`、`.agy-inset-shell`、`.surface-composer-card`），在内置浏览器三层视口激活（`body[data-has-browser-hole="true"]`）时自动让出透明挖洞；历史 `> .bg-card` 规则已排除 `[role="listbox"]` / `[data-mention-menu]` / `[data-chat-mention-menu]` 并重置空 `#typeahead-menu:empty`，主输入舱 `[data-ob-primary]` 已排除静态白边与 `:focus-within` 1px 描边环 |
| `plugins/theme-studio` | 现代界面引擎：`showSwitcher: false` 默认隐藏前端切换器，常驻 8 秒光学输入舱边框、输入舱上方冬季飘雪（`holiday-snow-overlay`）、`Start Voice mode` 官配黑标保护、实色 `#11131A` 附属浮层与空 `#typeahead-menu` 排除；配置与契约见 [plugins/theme-studio/README.md](plugins/theme-studio/README.md) 与 [输入舱设计规范](design/design.md) |
| `plugins/readability-control` | 可读性遮罩悬浮窗（layerOrder 35）：消费主题的 `--ag-fg/--ag-ground/--ag-surface` 与表面 tokens，只调画布/表面 alpha、遮罩强度和自身面板透明度；不改壁纸像素、滤镜或 `--ag-blur*`。随 `--wallpaper` 启用，右下 `◐` / `Alt+R`，本机状态键 `ag.readabilityControl.v1`，详见 [plugins/readability-control/README.md](plugins/readability-control/README.md) |
| `plugins/theme-obsidian-blue` | 黑曜石深蓝黑主题，可单独启用或与壁纸叠加 |
| `plugins/fx-rain` | 场景壁纸三层景深实时雨滴 Canvas（支持 `auto` / `always` / `off`） |
| `plugins/wallpaper-hub-launcher` | 左侧边栏导航（「新建会话 / 自动化 / 插件」下方）原生同款「壁纸 / 桌布 / Wallpaper」按钮（无侧栏旧版面回退顶栏） + `File` 菜单项 + `Ctrl/Cmd+Alt+W`，按需通过独立进程拉起并探测 `127.0.0.1:3210` |
| `wallpaper_hub_server.js` | 本地选壁纸服务（`127.0.0.1:3210`）：以用户私有身份密钥验证启动，并校验 Host、Origin 与 CSP。通过私有请求委托安装器在锁内更新用户状态 |
| `hub_i18n.js` / `hub_i18n.css` | 壁纸选择库三语词典（`zh-CN` / `zh-TW` / `en`）、语言推导（手动选择 > 安装记录 `uiLocale` > 浏览器 > 英文）与顶栏 `简 / 繁 / EN` 切换器；`npm run test:hub-i18n` 拦截未登记的中文字面量 |
| `plugins/wallpaper-hub-launcher/labels.js` | 客户端入口按钮、菜单与错误提示的三语文案表 |
| `core/cli_help.js` | `localization_engine.js --help` 三语帮助（`--lang` / `--tw` / `--only-skin` / 系统语言） |
| `prepare_hd_wallpaper.py` / `extract_scene_pkg.py` | 场景壁纸 `scene.pkg` LZ4 解包、`preview_hd.jpg` 多图层合成、嵌入 `.tex` MP4 提取与跳过黑场的视频封面抽帧 |
| `harness_compat.json` / `tools/check_harness_update.mjs` / `tools/audit_harness_compat.mjs` | 14 项主进程钩子锚点清单、只读版本更新检测与三模式沙箱（`default-i18n` / `wallpaper-full` / `skin-only`）兼容审计 |
| `tools/agcdp.js` / `tools/check-wallpaper.js` | CDP 调试工具（2.34+ 需带 `--remote-debugging-port=9222` 启动客户端）与壳层透明/壁纸状态自检脚本 |

### 注入后 `app.asar` 内的实际改动范围
- `dist/preload.js`：末尾包裹 `SIGNATURE_START .. SIGNATURE_END` 的单 IIFE（样式层 + 各启用插件的渲染层运行时）
- `dist/agWallpaperVideo.js`（`wallpaper-engine` 启用时新增）在动态回环端口提供 `.mp4` 和 `.webm` Range 视频流，逐个核验受信顶层视图的媒体请求。打开该视图的 DevTools 会释放授权并回到静态封面。
- `dist/agWallpaperHubLauncher.js`（`wallpaper-hub-launcher` 启用时新增）：主进程验证 Hub 身份、后台拉起与同源导航守卫
- `dist/agWallpaperHubSession.js`：共同的会话协议实现，运行时从用户私有目录读取密钥
- `dist/main.js`：末尾按需加载上述两个主进程模块
- `dist/menu.js` / `dist/tray.js` / `dist/updater.js` / `dist/debugConsole.js` / `dist/keybindings.js`：按启用插件打补丁（`--only-skin --disable wallpaper-hub-launcher` 时 `menu.js`、`tray.js`、`updater.js` 保持字节零改动）
- 外置基线备份：`%LOCALAPPDATA%\antigravity2-cn\baselines\<安装路径哈希前16位>\`（严禁放进客户端 `resources\` 目录）

---

## 2. 渲染层叠与关键机制

```text
body
├── (body::before)              静态壁纸 / 视频首帧封面（受 --ag-wp-bright 等滤镜控制）
├── video#ag-wallpaper-video    原生 GPU 解码视频壁纸（仅视频壁纸挂载）
├── canvas#ag-rain-canvas       实时雨滴粒子层（仅检测到雨效或 mode=always 时挂载）
├── (body::after)               边缘暗角遮罩（深度跟随 --ag-scrim）
├── #root                       React 主界面（z-index: 1，亚克力毛玻璃作用层）
│   └── [data-testid="sidebar-navigation-items"]
│       └── button#ag-hub-launcher-btn  原生侧栏导航入口（插在「新建会话 / 自动化 / 插件」下方，克隆相邻导航项尺寸与配色）
```

- **自动取色与亮度平滑**：静态壁纸采样一次，视频每 2.5 秒采样一帧。强调色在前 6 次采样锁定，亮度经 EMA 平滑与 CSS `@property` 过渡。可在用户私有配置对应安装的 `settings` 中设置 `"accent": "#7dd4cb"` 固定强调色。
- **原生侧栏导航挂载与无 `testid` 回退**：`plugins/wallpaper-hub-launcher/renderer.js` 优先挂载到 `[data-testid="sidebar-navigation-items"]` 内的「插件 / 自动化」下方，并通过 `getComputedStyle` 同步相邻中性导航项的行高、内边距、圆角、字号与前景色；若侧栏处于折叠或冷启动延迟阶段则静默等待 `500ms` 轮询到位，仅在无侧栏的旧版面回退至顶栏右侧锚定。

---

## 3. 常用开发与调试命令

```bash
# 只读检测新版本与三模式兼容审计（绝不杀进程或改写实机 app.asar）
npm run check:update
npm run audit:harness

# 全套本地回归验证（test:security 使用独立的临时回环端口）
npm run test:dicts
npm run test:hub-i18n
npm run test:plugin
npm run test:readability
npm run test:pre-commit
node tools/theme_studio_v2_regression.mjs
npm run test:hub-launcher
# The first-apply suite covers Windows process ownership, selection, Hub status, HD previews and presentation.
# 首次应用套件包括 Windows 进程归属、选源、管理页状态、高清预览和出画回归。
node --test tools/first_apply_regression.mjs tools/original_wallpaper_session_regression.mjs
npm run test:fast-asar
npm run test:maintenance
npm run test:adapt
npm run test:asar
npm run test:security
npm run test:workshop-privacy
npm run test:desktop-wallpaper-privacy

# CDP 实时检查（需客户端带 --remote-debugging-port=9222 启动）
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
5. **后台节能逻辑不可删**：窗口最小化或隐藏时 Chromium 会暂停静音视频与动画，保留可见性恢复续播与失焦暂停逻辑。
6. **壁纸画质与多层合成**：视频壁纸使用原生 `<video>`。按 `scene.json` 的 `origin / size / scale`（Y 轴向上）合成场景或提取嵌入视频。只有低清缩略图时，尝试沿用用户私有状态中记录的上次可用壁纸。空白图检测按像素方差判定，避免误伤暗色壁纸。
7. **Windows 多安装隔离**：安装器只关闭目标安装目录下的 Antigravity 客户端。先核对可执行文件路径，在发出关闭请求和超时强制退出前再次确认进程身份。无法核验时应手动退出目标客户端。不能按映像名批量关闭，也不要结束无关进程树。启动器仍应让 Hub 在客户端重启期间独立运行。只有获得明确授权才能执行运行中重注，重启后用 `node tools/check_harness_update.mjs --json` 核实 `localized: true`。
8. **严禁向客户端 `resources\` 目录写入备份文件夹**：NSIS 官方升级程序移动旧目录时遇到超长路径（>259 字符，如 `.unpacked` 备份）会报“无法关闭 Antigravity”假错；基线备份必须存放在 `%LOCALAPPDATA%\antigravity2-cn\baselines\`。
9. **原生窗口控制按钮不是 DOM**：右上角最小化/最大化/关闭色块由 Electron `titleBarOverlay`（或 `2.35+` Insiders 自定义窗口控件开关）控制，需走 `window:set-title-bar-overlay` IPC 拦截而非纯 CSS。
10. **勿用宽泛 `[class*="backdrop"]` 选择器**：会误伤宿主自带的 `backdrop-blur-*` 组件。
11. **UI 定位与样式改动必须实机截图验真**：VM DOM 桩通过不能证明真实 Electron 窗口渲染正确（如冷启动水合超 `6.2s` 或 `data-testid` 变更）；若沙箱终端直接截图报 `The handle is invalid`，通过 `Win32_Process.Create` 在交互桌面会话调用截图脚本并视觉核对实际像素位置。
12. **禁止对输入舱/浮层覆写使用 `@layer`，且 `> .bg-card` 须排除浮层**：未分层 `!important` 永远压过 `@layer !important`；2.34+ 的 `/` 与 `@` 命令菜单（`<div role="listbox" data-mention-menu class="... bg-card">`）会经 `portalAnchorRef` 直接挂载为 `#antigravity.agentSidePanelInputBox` 的直接子元素，历史 `> .bg-card` 规则必须加 `:not([role="listbox"]):not([data-mention-menu]):not([data-chat-mention-menu])` 防透明劫持。
13. **忽略 Lexical 空锚点 `#typeahead-menu:empty`**：输入 `/` 或 `@` 时 `LexicalTypeaheadMenuPlugin` 会在 `document.body` 挂载空 `<div id="typeahead-menu" role="listbox">`（由编辑器 `aria-controls` 指向）；浮层 CSS 与运行时 `isOpenLayer()` 必须要求 `:not(:empty)` / 非空内容，避免在光标下渲染多余黑块。
14. **禁止向 `<html>` 逐帧写自定义属性或注册光学巡航变量为 `@property`**：见 [docs/COMPOSER_BEAM_PERF.md](docs/COMPOSER_BEAM_PERF.md)；`--ob-lx` / `--ob-ly` / `--ob-sparkle-phase` 必须保留 `.ob-optical-vessel > :not(.ob-optical-vessel)` 子元素重置，防止打开斜杠菜单等大子树时每帧整树重算。
15. **输入舱卡片不得再画静态白边或顶光描边**：所有 composer 卡片（`[data-ob-primary]` / `[data-ob-secondary-composer]`，含 `.bg-card` 旧 DOM）边框保持 1px 透明占位，可见细边只来自光学伪元素；边框候选清单、“边框上方白线”根因与复现见 [docs/COMPOSER_BORDER_CANDIDATES.md](docs/COMPOSER_BORDER_CANDIDATES.md)。

---

## 5. 可选后续演进（尚未排期）

- 花哨浅亮壁纸下，输入框占位符与顶栏菜单文字（「工作区 视图 窗口」）对比度可进一步细分调优。
- 场景壁纸粒子目前仅重绘了雨滴（`fx-rain`），后续可按需扩展樱花、光点或雾气层。
