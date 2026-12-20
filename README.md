<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/hero-light.svg" />
  <img src="assets/readme/hero-light.svg" alt="Antigravity DIY Toolkit — 中文界面 · 动态壁纸 · 可读性控制" width="100%" />
</picture>

<br />
<br />

<a href="LICENSE"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/badge-license-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/badge-license-light.svg" />
  <img src="assets/readme/badge-license-light.svg" alt="License: MIT" height="28" />
</picture></a>&nbsp;
<a href="HANDOFF.md"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/badge-verified-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/badge-verified-light.svg" />
  <img src="assets/readme/badge-verified-light.svg" alt="Verified: Win 2.41.3" height="28" />
</picture></a>&nbsp;
<a href="#1-环境准备"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/badge-node-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/badge-node-light.svg" />
  <img src="assets/readme/badge-node-light.svg" alt="Node.js: >= 22.12" height="28" />
</picture></a>&nbsp;
<a href="#2-首次安装建立当前版本基线"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/badge-mode-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/badge-mode-light.svg" />
  <img src="assets/readme/badge-mode-light.svg" alt="Mode: 中文 / 纯换肤" height="28" />
</picture></a>

<br />
<br />

**简体中文** &nbsp;·&nbsp; [繁體中文](README_TW.md) &nbsp;·&nbsp; [English](README_EN.md)

<sub>
  <a href="#效果预览">效果预览</a> &nbsp;|&nbsp;
  <a href="#实测范围与核心能力">实测范围</a> &nbsp;|&nbsp;
  <a href="#快速开始">快速开始</a> &nbsp;|&nbsp;
  <a href="#4-恢复原版">恢复原版</a> &nbsp;|&nbsp;
  <a href="#5-客户端更新后怎么办">更新后自检</a> &nbsp;|&nbsp;
  <a href="#常用脚本windows">脚本与参数</a> &nbsp;|&nbsp;
  <a href="#致谢与项目来源">致谢与来源</a>
</sub>

</div>

<br />

给 Google Antigravity 加上中文界面，或者只换一层自己喜欢的背景（`--only-skin`）。安装后，在客户端左侧栏点「壁纸」（旧版无侧栏布局回退到顶栏右侧，也支持「文件」菜单与 `Ctrl+Alt+W` / `Cmd+Alt+W`）进入「壁纸选关」挑选壁纸；按 `Alt+R` 或右下角 `◐` 打开可读性面板，调整背景与文字之间的对比度。想保留英文界面，也可以单独换肤。

> [!CAUTION]
> **许可与使用边界**　本工具包的源代码按 [MIT](LICENSE) 提供；第三方内容和素材不因本仓库的许可证而获得额外授权，参见 [第三方声明](THIRD_PARTY_NOTICES.md)。本工具会修改 Google Antigravity 的 `app.asar`。Google 通用条款禁止修改其软件，私有仓库不改变该条款，参见 [Google Antigravity 附加条款](https://antigravity.google/terms)及其引用的 [Google 通用条款](https://policies.google.com/terms)。本项目与 Google 或 Wallpaper Engine 无官方合作或背书关系；原版 Scene 和 Web 预览需要另外具备可用的本机 Wallpaper Engine 环境。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 效果预览

以下三个展示位对应本工具的核心体验。待补拍的 2.41.3 实机图仅保留编辑说明，未借用第三方图片或旧版图冒充成品。

| 展示重点 | 画面占位 / 建议图注 | 取材位置与核对要点 |
| :--- | :--- | :--- |
| **工作台全貌** | `[待补拍：Windows 2.41.3 整窗全景截图 — 请写明客户端版本与平台]`<br />中文菜单与动态背景可以分别选择。 | 取真实 Windows 2.41.3 全窗截图，展示薄纱侧栏、子对话透明与当前界面状态。 |
| **壁纸选关** | `[待补拍：壁纸选关页截图 — 请写明实际版本与平台]`<br />从客户端入口进入「壁纸选关」，选择要在工作台里使用的壁纸。 | [design/hub-redesign/b-select.html](design/hub-redesign/b-select.html)、[design/hub-redesign/README.md](design/hub-redesign/README.md)、[docs/FIRST_APPLY.md](docs/FIRST_APPLY.md) |
| **侧栏与可读性控制** | `[待补拍：侧栏与 Alt+R 可读性面板局部截图 — 请写明实际版本与平台]`<br />背景保留层次，正文和输入区优先保证可读性。 | [plugins/theme-studio/README.md](plugins/theme-studio/README.md)、[plugins/readability-control/README.md](plugins/readability-control/README.md)、[HANDOFF.md](HANDOFF.md) |

<details>
<summary>查看仓库现有历史截图（2026-05-29 早期纯汉化界面，不含 2.41.3 壁纸与壁纸选关）</summary>

<br />

| 早期简体中文主界面（2026-05-29） | 早期简体中文菜单（2026-05-29） |
| :---: | :---: |
| ![早期简体中文主界面（2026-05-29）](showimg/showmain.png) | ![早期简体中文菜单（2026-05-29）](showimg/showmenu.png) |

> 以上两张图仅展示早期版本的简体中文主界面与菜单翻译效果，不代表 2.41.3 的薄纱侧栏、动态壁纸或「壁纸选关」界面。

</details>

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 实测范围与核心能力

> [!IMPORTANT]
> **Windows 2.41.3 验证范围（2026-12-18）**　已在 Windows 上验证薄纱侧栏、中性标题、子对话透明、社区渲染层汉化，以及快速反复最小化后的壁纸恢复。该记录**不覆盖**其他客户端版本、其他平台、多显示器或长期压力测试；完整记录见 [HANDOFF.md](HANDOFF.md)。
>
> - **历史参考记录**：主分支架构备忘另保留 **Antigravity 2.39.0**（2026-12-09）验证记录，更早版本（2.36.0–2.38.0+）规则保留作历史参考。不同版本和平台需单独验证。
> - **组件版本区分**：社区渲染层翻译器固定的上游版本为 `v2.42.0`（提交 `79269b19345345a77b1c1cff1e995f2ead39cf5d`），**该版本号不代表本工具已验证 Antigravity 客户端 2.42.0**。

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>中文界面与纯换肤</h3>
      <p>渲染层接入固定版本的社区 DOM 翻译引擎与词典（简体使用固定社区词典，繁体使用 <code>dicts_tw/</code>），菜单、托盘与更新弹窗由主进程补丁独立处理。支持 <code>--only-skin</code> / <code>--no-i18n</code> 保留英文界面。</p>
    </td>
    <td width="50%" valign="top">
      <h3>壁纸选关与动态背景</h3>
      <p>从客户端左侧栏「壁纸」（旧布局回退顶栏右侧）或 <code>Ctrl+Alt+W</code> / <code>Cmd+Alt+W</code> 按需拉起本地 <code>127.0.0.1:3210</code> 服务，使用本地 Three.js r170 提供「壁纸选关」与「壁纸管理」，支持本地图片与 MP4/WebM 视频。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Alt+R 可读性控制</h3>
      <p>壁纸换肤时自动启用，点击右下角 <code>◐</code> 或按 <code>Alt+R</code> 打开独立 Shadow DOM 悬浮窗。内置<b>通透 / 均衡（默认）/ 专注 / 实色</b>四个预设，只调整表面透明度与遮罩，不改壁纸像素、亮度滤镜或模糊度。</p>
    </td>
    <td width="50%" valign="top">
      <h3>内存增量写入与外置基线</h3>
      <p>单遍扫描并内存直写 <code>dist/</code> 变更（单次写入约 2 秒），安装前将带 SHA-256 校验的外置版本化基线保存在客户端目录之外。Windows 原生预览模块附源码、输入摘要与隔离复编说明。</p>
    </td>
  </tr>
</table>

> 基线元数据摘要可用于发现文件不一致，但不能证明官方签名，也不能抵抗可同时改写本地文件的攻击者。原生模块复编说明见 [native-src/README.md](native-src/README.md)（不声明“二进制完全可复现”或“已通过全面安全审计”）。

<details>
<summary>展开查看全部 9 个独立插件模块（<code>plugins/*</code>）</summary>

<br />

| 插件 ID | 作用说明 | 详细文档 |
| :--- | :--- | :--- |
| `i18n-zh` | 社区渲染层汉化引擎（固定版简体词典 + 繁体 `dicts_tw/`）与独立主进程菜单/托盘/更新弹窗补丁 | [plugins/i18n-zh/README.md](plugins/i18n-zh/README.md) |
| `wallpaper-engine` | 读取本机 Steam 创意工坊壁纸，支持图片与 MP4/WebM 视频；原版 Scene/Web 预览需具备本机 Wallpaper Engine 环境 | [docs/ORIGINAL_PREVIEW_TRUST.md](docs/ORIGINAL_PREVIEW_TRUST.md) |
| `wallpaper-hub-launcher` | 左侧栏「壁纸」入口（旧布局回退顶栏右侧）、「文件」菜单、`Ctrl/Cmd+Alt+W` 与本地 `127.0.0.1:3210` 「壁纸选关」 | [design/hub-redesign/README.md](design/hub-redesign/README.md) |
| `readability-control` | 右下角 `◐` / `Alt+R` 可读性遮罩悬浮窗，提供四档预设与画布/蒙版/面板不透明度调节 | [plugins/readability-control/README.md](plugins/readability-control/README.md) |
| `theme-acrylic` | 亚克力透明主题，从当前壁纸提取主色，适配薄纱侧栏、子对话透明与内置浏览器三层视口 | [HANDOFF.md](HANDOFF.md) |
| `theme-obsidian-blue` | 低对比度黑曜石蓝黑深色主题，可单独启用或与壁纸叠加 | [HANDOFF.md](HANDOFF.md) |
| `theme-studio` | 现代界面引擎（切换面板默认隐藏 `showSwitcher: false`），保留 8 秒光学巡航输入舱边框、冬季飘雪、`Start voice mode` 黑标保护与实色 `#11131A` 浮层 | [plugins/theme-studio/README.md](plugins/theme-studio/README.md) |
| `fx-rain` | 可选的实时雨滴 Canvas 叠加层（支持 `auto` / `always` / `off`） | [HANDOFF.md](HANDOFF.md) |
| `devtools` | 放开 `debugConsole` 门控并兼容 `F12` / `Ctrl+Shift+I` | [HANDOFF.md](HANDOFF.md) |

</details>

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 快速开始

### 1. 环境准备

- 安装 **Node.js >= 22.12.0**（处理部分场景壁纸还需本机有 Python 和 Wallpaper Engine）。
- 克隆仓库或下载 ZIP 解压后，在项目根目录安装锁定依赖（运行时不会联网下载 ASAR 工具）：

```powershell
git clone https://github.com/KK-Skyline/antigravity-diy-toolkit.git
cd antigravity-diy-toolkit
npm ci --omit=dev
```

> [!TIP]
> **Windows 提示**：Node.js `v22.12.0` 在某些含中文的运行目录中可能无报错直接退出；如遇到此情况请切换到更新的 Node.js（已用 `v24.22.3` 在同类路径验证首次安装引导与壁纸准备），重新运行 `npm ci --omit=dev`。详见 [docs/FIRST_APPLY.md](docs/FIRST_APPLY.md)。

### 2. 首次安装（建立当前版本基线）

首次使用，或 Antigravity 刚更新新版本后，先完全退出 Antigravity，确认本机 `app.asar` 来源无误后，在项目根目录执行一次带 `--confirm-unverified-baseline` 的安装命令：

```powershell
# 汉化 + 壁纸换肤
node localization_engine.js --wallpaper --confirm-unverified-baseline

# 只要壁纸换肤，不装汉化
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# 只要简体中文汉化
node localization_engine.js --confirm-unverified-baseline
```

如果脚本未能自动找到 Antigravity，在同一条命令中加入 `--install-dir "你的 Antigravity 安装目录"`，并保留 `--wallpaper` 以便 Hub 登记这套安装。

> 该命令会建立当前版本的基线备份并同时完成本次注入（不是仅备份）；确认标志表示你确认本地文件来源，**不代表工具验证了官方签名**。未建立基线前，直接运行脚本或网页应用都会停止。

### 3. 首次选择壁纸（壁纸选关 / Wallpaper Hub）

建好基线后，第一次打开 Hub 时壁纸仍为关闭状态，选择本地资源并点击「应用」后才会准备该壁纸。完整步骤见 [docs/FIRST_APPLY.md](docs/FIRST_APPLY.md)。

- **客户端入口（Antigravity 2.x）**：用 `--wallpaper` 安装后，从左侧栏点「壁纸」（繁体为「桌布」，英文为「Wallpaper」）；无侧栏旧布局使用顶栏同名按钮。也可在「文件」菜单选择「壁纸选择库」，或按 Windows `Ctrl+Alt+W` / macOS `Cmd+Alt+W`。
- **Windows 双击**：在仓库目录直接双击 **`双击打开-壁纸选择库.bat`**，会自动拉起本地服务并在默认浏览器中建立会话。
- **命令行启动**：在仓库根目录运行：

```powershell
node wallpaper_hub_server.js --open-browser
```

  服务通过本机身份验证后会打开默认浏览器；手动输入 `http://127.0.0.1:3210` 只能打开空页面。

**选关与管理**：会话初始化后会进入「壁纸选关」，左上角「壁纸管理」可调整参数或停用壁纸，管理页的「壁纸选关」可返回选关。浏览器无法延续会话或建立 WebGL 2 上下文时会保留管理页。界面支持简体中文、繁体中文和英文（右上角 `简 / 繁 / EN` 切换）。

**使用与排查**：
- 点任意壁纸卡片并调好参数后点击 **「应用」**（勾选自动重启可一键重启客户端生效）；看到「壁纸已在客户端显示」后回到工作台确认画面。
- 网页应用沿用 Hub 的自动安装目录查找和默认安装选项。从纯换肤模式进入后，应用可能重新启用汉化，也可能重置 `--tw` 和临时插件开关。若安装只能通过 `--install-dir` 定位，网页应用会失败。
- 若提示 `3210` 端口被占用，先确认监听该端口的服务，再处理冲突。
- 从终端或批处理启动时，关闭终端或按 `Ctrl+C` 可退出服务。从客户端启动时，Hub 在后台运行，客户端重启后仍可访问。

### 4. 恢复原版

需要撤销全部汉化与换肤、恢复到已保存基线时，先退出 Antigravity，再任选一种方式：

```powershell
# 从已保存基线恢复未注入状态
node localization_engine.js --huifu

# 首次基线未确认或需要显式确认来源时
node localization_engine.js --huifu --confirm-unverified-baseline
```

- **Windows 快捷脚本**：双击 **`双击卸载还原官方英文.bat`** 或 **`一键彻底还原官方英文(保底防炸).bat`**（默认要求先关闭客户端；文件名不代表已验证官方来源）。
- **macOS 快捷脚本**：使用 `Restore Official Antigravity.command` 或 `双击卸载还原官方英文.command`。
- **仅清除壁纸和皮肤、保留汉化**（Windows）：双击 **`双击换肤-还原官方默认主题.bat`**。

### 5. 客户端更新后怎么办

Google 更新 Antigravity 客户端时会覆盖 `app.asar`，之前的汉化和壁纸会暂时消失。仓库内置只读兼容核验工具与根目录 [AGENTS.md](AGENTS.md)：

1. 用 Antigravity（或 Claude Code / Cursor / Codex）打开本项目文件夹；
2. 发送提示：
   > `Antigravity 更新了，帮我按 AGENTS.md 检查新版本兼容性；如果兼容就给我重注入命令，如果有失效请先在本地修好并跑通回归测试。`
3. 手动执行只读核验命令：

```powershell
npm run check:update
npm run audit:harness
```

- **小版本更新**（仅覆盖文件、钩子未变）：确认 `COMPATIBLE` 后，退出客户端执行一次带 `--confirm-unverified-baseline` 的安装命令即可恢复；
- **大版本改了界面壳层或钩子**：按报错锚点在本地排查修复并跑通回归测试，详细规程见 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 常用脚本（Windows）

| 脚本文件 | 说明 |
| :--- | :--- |
| `双击打开-壁纸选择库.bat` | 启动本地壁纸选择网页（`http://127.0.0.1:3210`） |
| `双击安装中文汉化.bat` | 安装简体中文汉化 |
| `双击安装繁体中文.bat` | 安装繁体中文汉化 |
| `双击换肤-联动壁纸引擎背景.bat` | 注入当前配置的 Wallpaper Engine 壁纸与亚克力主题 |
| `双击换肤-切换黑曜石质感蓝黑主题.bat` | 切换到深蓝黑主题 |
| `双击换肤-壁纸引擎+黑曜石质感蓝.bat` | 壁纸背景 + 深蓝黑主题叠加 |
| `双击换肤-还原官方默认主题.bat` | 清除壁纸和皮肤，保留汉化 |
| `双击卸载还原官方英文.bat` | 从已保存基线恢复未注入状态 |
| `一键彻底还原官方英文(保底防炸).bat` | 同上，默认要求先关闭客户端；文件名不代表已验证官方来源 |

繁体中文脚本见 [README_TW.md](README_TW.md#常用指令碼windows)；英文脚本见 [README_EN.md](README_EN.md#scripts)。运行 `node localization_engine.js --help` 可查看全部参数（`--tw` 显示繁体，`--lang en` 显示英文）。

<details>
<summary>展开查看完整命令行参数与插件配置</summary>

<br />

```bash
# 简体中文 + 壁纸换肤（默认要求已退出客户端；若客户端正在运行，加 --close-app 可自动关闭并重开）
node localization_engine.js --wallpaper
node localization_engine.js --wallpaper --close-app

# 纯换肤，不装汉化（--only-skin 与 --no-i18n 等价）
node localization_engine.js --wallpaper --only-skin

# 繁体中文
node localization_engine.js --tw

# 蓝黑主题
node localization_engine.js --dark-blue

# 左上角品牌名样式：english / hidden / translated
node localization_engine.js --brand-title english

# 按插件 ID 精确开关（可用：i18n-zh, devtools, theme-obsidian-blue, wallpaper-engine, theme-acrylic, fx-rain, wallpaper-hub-launcher, theme-studio, readability-control）
node localization_engine.js --enable wallpaper-engine,theme-acrylic --disable fx-rain

# 恢复到已保存基线
node localization_engine.js --huifu
node localization_engine.js --huifu --confirm-unverified-baseline
```

- **持久化插件配置**：复制 [plugins.config.example.json](plugins.config.example.json) 为 `plugins.config.json`（已被 `.gitignore` 忽略），按需修改各插件开关和参数后，直接运行 `node localization_engine.js` 即可生效。命令行开关优先于配置文件：使用 `--wallpaper` 时会自动启用 `wallpaper-hub-launcher` 与 `readability-control`（如需关闭请分别加 `--disable wallpaper-hub-launcher` / `--disable readability-control`）；不使用 `--wallpaper` 时可在 `plugins.config.json` 中单独设为 `true` 启用。`theme-studio` 的前端切换面板默认隐藏（`showSwitcher: false`），完整字段说明见 [plugins/theme-studio/README.md](plugins/theme-studio/README.md)。
- **壁纸选择库入口**：`--wallpaper --only-skin`（`--no-i18n`）同样会启用入口，并在左侧边栏「新建会话 / 自动化 / 插件」下方显示英文 `Wallpaper` 导航项（无侧栏旧布局回退至顶栏右侧）及 `File` 下的 `Wallpaper Hub...` 菜单项；如需完全隐藏入口并保持 `dist/menu.js` 零改动，请加 `--disable wallpaper-hub-launcher`。可在插件配置中分别控制 `showTopLeftButton` 和 `showMenuItem`，或将 `openMode` 设为 `"window"` 在客户端内打开（若希望重启客户端后继续保留网页，请保持默认的 `"browser"` 系统浏览器模式）。
- **排障回退**：如遇异常可设置环境变量 `AG_DISABLE_FAST_ASAR=1` 回退至全量解包打包模式。
- **版本更新自检与兼容性核验**：运行 `npm run check:update` 检测新版本，运行 `npm run audit:harness` 进行只读静态锚点与三模式沙箱核验；维护流程见 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)。

</details>

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 词典维护与已知限制

- **界面翻译**由[社区引擎](plugins/i18n-zh/README.md)单独处理。简体使用固定的社区词典，繁体使用 `dicts_tw/`。上游内置动态规则仍可能产生简体用语，繁体并未逐条验收；旧简体词典仅保留作对照，修改它不会改变界面。更新后运行 `npm run test:localization`。
- **手动编辑**：在对应 JSON 中追加 `"Original English Text": "中文翻译"`，`common.json` 放通用词汇，`page_settings.json` 放设置面板，`menu_nav.json` 放菜单。
- **已知限制**：汉化引擎按界面文案匹配。聊天中与界面完全相同的英文短语可能被显示为中文，发送的内容以原文为准。本地已为代码、编辑器、可编辑正文、用户消息（`user-input-step`）、规划文本（`planner-response-text`）及显式 `translate="no"` / `.notranslate` 区域补充排除保护。

## 隐私、安全与运维边界

- Wallpaper Hub 仅监听 `127.0.0.1:3210` 本地回环地址；使用前请自行核对脚本与依赖。
- 壁纸 ID 与视觉参数由壁纸选择库保存到当前用户的私有状态目录：Windows 为 `%LOCALAPPDATA%\antigravity2-cn\wallpaper\wallpaper_config.json`，macOS 为 `~/Library/Application Support/antigravity2-cn/wallpaper/wallpaper_config.json`。工具包原有配置可供初次迁移读取。
- 安装锁仅凭 PID 判断进程存活，极端情况下（PID 复用）可能保守拒绝写入；请确认无安装器运行并核对锁、待恢复标记与基线备份后再处理，不要盲删。最终进程检查与文件替换之间仍存在竞态窗口，macOS 签名权限及 Windows 文件锁行为均以目标机实测为准。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 致谢与项目来源

### 随仓库交付的上游内容

| 来源 | 本项目使用的部分 | 仓库核对 |
| :--- | :--- | :--- |
| [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn) | 本项目从其汉化工具套件衍生，保留上游来源与版权说明。 | [许可](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md) |
| [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese) | 部分历史词典条目的来源。 | [第三方声明](THIRD_PARTY_NOTICES.md) |
| [Antigravity Chinese Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization/tree/79269b19345345a77b1c1cff1e995f2ead39cf5d) | 当前社区汉化采用渲染层翻译器与词典（上游 `v2.42.0`），通过本仓库预载插件接入。上游安装器和主进程补丁不参与安装。 | [固定版本、摘要与本地调整](plugins/i18n-zh/vendor/antigravity-cn-community/UPSTREAM.json) |
| [Three.js](https://github.com/mrdoob/three.js/tree/r170) | 「壁纸选关」页面使用本地 r170 模块。 | [选关页](design/hub-redesign/b-select.html) · [来源](design/hub-redesign/vendor/three/README.txt) · [许可](design/hub-redesign/vendor/three/LICENSE) |

直接 npm 依赖见 [package.json](package.json) 和 [package-lock.json](package-lock.json)，包括处理归档的 [@electron/asar](https://github.com/electron/asar) 和路径模式匹配库 [minimatch](https://github.com/isaacs/minimatch)。

### 设计参考与对照实验

研发过程中对照过的工作台透明、WinRT 捕获、媒体循环与场景渲染等参考项目，完整索引及采用边界见 [docs/PROJECT_REFERENCES.md](docs/PROJECT_REFERENCES.md)（列入参考不代表复制了源码、引入了依赖或获得上游背书）。Windows 原生预览模块的源码来源与隔离构建说明见 [native-src/README.md](native-src/README.md)。

---

<div align="center">
  <sub>版权、许可和第三方内容边界以 <a href="THIRD_PARTY_NOTICES.md">THIRD_PARTY_NOTICES.md</a> 为准。本仓库不包含 Google Antigravity 或 Wallpaper Engine 的任何安装文件，相关商标与创意工坊作品权利归各自权利人所有。</sub>
  <br />
  <sub>Bug 或建议请在 <a href="https://github.com/KK-Skyline/antigravity-diy-toolkit/issues">Issues</a> 反馈。</sub>
</div>
