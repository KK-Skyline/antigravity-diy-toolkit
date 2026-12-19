# Antigravity 汉化与换肤工具

> 许可：本工具包的源代码按 [MIT](LICENSE) 提供；第三方内容和素材不因本仓库的许可证而获得额外授权。参见 [第三方声明](THIRD_PARTY_NOTICES.md)。
>
> 使用边界：本工具会修改 Google Antigravity 的 `app.asar`。Google 通用条款禁止修改其软件；私有仓库不改变该条款。参见 [Google Antigravity 附加条款](https://antigravity.google/terms)及其引用的 [Google 通用条款](https://policies.google.com/terms)。

**简体中文** | [繁體中文](README_TW.md) | [English](README_EN.md)

---

## 这是什么

给 **Google Antigravity 2.0+（2.42.0 已核验启动与兼容性，验证范围见 [HANDOFF](HANDOFF.md)）** 用的中文汉化、动态壁纸换肤与 AI 自愈工具。通过向 `app.asar` 增量注入脚本与样式，实现简繁汉化、双主题与深空黑曜输入舱换肤、Wallpaper Engine 动态背景与侧栏一键选壁纸，支持只换肤不汉化。

> **2.42.0 更新核验（2026-12-18 晚）**　自动更新覆盖注入后，官方 2.42.0 只读审计 `COMPATIBLE`（14/14 锚点、三模式沙箱 PASS）；以 `--confirm-unverified-baseline` 重注入并实机确认中文界面与场景壁纸恢复，产物 `0B519CFC…75E17`。未开 CDP、未重跑全量回归，新 UI 文案未逐条核；详见 [docs/VERIFY-2.42.0.md](docs/VERIFY-2.42.0.md)。
>
> **2.41.3 验证范围（2026-12-18）**　Windows 上已验证薄纱侧栏、子对话透明、社区汉化和快速反复最小化后的壁纸恢复。下文旧版本范围保留作历史参考。其他版本和平台仍需单独验证，详见 [开发交接](HANDOFF.md)。

- **9 模块插件化结构**：简繁汉化（`i18n-zh`）、DevTools 解锁（`devtools`）、蓝黑深色主题（`theme-obsidian-blue`）、Wallpaper Engine 壁纸（`wallpaper-engine`）、亚克力透明层（`theme-acrylic`）、雨滴画布（`fx-rain`）、顶栏壁纸选择库入口（`wallpaper-hub-launcher`）、现代界面引擎（`theme-studio`）与可读性遮罩控制（`readability-control`）全部拆为 `plugins/*` 独立插件，可按需开关，支持 `--only-skin` / `--no-i18n` 纯换肤模式。
  - **Modern UI Studio（`theme-studio`）**：前端切换面板默认**隐藏**（`showSwitcher: false`），不向宿主挂载悬浮切换胶囊；底层样式、动效与配置方式详见 [plugins/theme-studio/README.md](plugins/theme-studio/README.md)。
  - **可读性与遮罩（`readability-control`）**：壁纸换肤时自动启用，右下角 `◐` 或 `Alt+R` 打开独立悬浮窗。四个预设与「画布不透明度／壁纸蒙版强度／面板不透明度」即时生效并只保存在本机；只调整表面与遮罩，不改壁纸像素、亮度滤镜或模糊度。详见 [plugins/readability-control/README.md](plugins/readability-control/README.md)。
- **侧栏一键选壁纸与 Wallpaper Hub**：自动读取本地 Steam 创意工坊订阅壁纸（支持视频壁纸直放、场景壁纸提取高清图与雨滴粒子）；在客户端顶栏「窗口」右侧直接提供同高融合的「壁纸」胶囊按钮（兼顾「文件」菜单与 `Ctrl+Alt+W` / `Cmd+Alt+W` 快捷键，兼容 2.36+ 无 `testid` 顶栏），按需后台拉起并打开 `http://127.0.0.1:3210` 浏览、搜索并微调透明度、模糊、亮度、对比度与饱和度，跨客户端重启或升级后后台服务仍可保持运行。
- **两套皮肤与常驻输入舱视觉细节**：
  - **亚克力透明主题**：从当前壁纸自动提取主色，穿透 2.34+–2.37+ 的 Shell/Sheet 布局与内置浏览器三层视口（`data-has-browser-hole`），保留透明标题栏与悬浮岛侧栏层次；
  - **蓝黑深色主题**：低对比度深蓝黑配色，可单独使用或与壁纸叠加；
  - **输入舱常驻光学边框、冬季动画与语音按钮图标保护**：`Prompt Composer` 保持常驻 8 秒光学巡航边框（AI 运行态纯正色相且零白色波纹泛白），输入舱上方常驻挂载 Antigravity 冬季风格雪景动画（自动尊重 `prefers-reduced-motion: reduce` 并在页面隐藏时暂停、`pointer-events: none`），同时排除并完整保留 `Start voice mode` 按钮的官方背景填充与黑色图标。
- **简繁中文汉化（8,000+ 键对齐词条）**：覆盖主界面（含设置、智能体/Swarm、语音模式、内置浏览器数据与 Cookie/Chrome 导入、MCP 与官方插件市场、知识库、自动化、环境变量与网络密钥、上下文与额度提示、远程/WSL、扩展市场与底部终端）、顶部菜单、系统托盘（含动态 WSL 项）与更新弹窗；自动跳过代码块、编辑器、图标字体、对话正文与内置浏览器区域。
- **8× 极速内存增量写入与基线备份**：单遍扫描 + 内存直写 `dist/` 变更（单次写入约 2 秒）。壁纸由受信任的客户端窗口在运行时加载。安装前保留带 SHA-256 校验的外置版本化基线备份，可随时恢复到已保存基线。
  > 说明：基线 pointer 中的元数据摘要可用于发现文件不一致，但不能证明官方签名，也不能抵抗可同时改写本地文件的攻击者。
- **更新后 AI 自助检查与自愈**：内置只读更新检测（`npm run check:update`）、14 锚点 + 三模式沙箱兼容审计（`npm run audit:harness`）与根目录 [AGENTS.md](AGENTS.md)，客户端升级覆盖 `app.asar` 后可直接让 AI 核验兼容性并一键恢复或自动修补钩子。

---

## 效果预览

| 简体中文主界面 | 简体中文菜单 |
| :---: | :---: |
| ![简体中文界面](showimg/showmain.png) | ![简体中文菜单](showimg/showmenu.png) |

---

## 快速开始

### 1. 环境准备

- 安装 **Node.js >= 22.12.0**（处理部分场景壁纸还需本机有 Python 和 Wallpaper Engine）。
- 克隆仓库或下载 ZIP 解压后，在项目根目录安装依赖（运行时不会联网下载 ASAR 工具）：
  ```powershell
  git clone https://github.com/KK-Skyline/antigravity-diy-toolkit.git
  cd antigravity-diy-toolkit
  npm ci --omit=dev
  ```

### 2. 首次安装（建立当前版本基线）

首次使用，或 Antigravity 刚更新新版本后，先退出 Antigravity，核对本机 `app.asar` 来源无误后，在项目根目录执行一次带 `--confirm-unverified-baseline` 的安装命令：

```powershell
# 汉化 + 壁纸换肤
node localization_engine.js --wallpaper --confirm-unverified-baseline

# 只要壁纸换肤，不装汉化
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# 只要简体中文汉化
node localization_engine.js --confirm-unverified-baseline
```

> 该命令会建立当前版本的基线备份并同时完成本次注入（不是仅备份）；确认标志不代表工具验证了官方签名。未建立基线前，直接运行脚本或网页应用都会停止。

### 3. 打开网页选壁纸（Wallpaper Hub）

建好基线后，可以通过本地网页挑选和微调 Wallpaper Engine 壁纸。

- **客户端入口（Antigravity 2.x）**：用 `--wallpaper` 安装后，点击左上角顶栏「窗口」右侧的「壁纸」按钮，或在「文件」菜单选择「壁纸选择库」。快捷键为 Windows 的 `Ctrl+Alt+W` 或 macOS 的 `Cmd+Alt+W`。入口会按需启动 Hub，并在系统浏览器打开 `http://127.0.0.1:3210`。
- **Windows 双击**：在仓库目录直接双击 **`双击打开-壁纸选择库.bat`**，会自动拉起本地服务并在默认浏览器中建立会话。
- **命令行启动**：在仓库根目录运行：
  ```powershell
  node wallpaper_hub_server.js --open-browser
  ```
  服务通过本机身份验证后会打开默认浏览器。手动输入地址只能打开空页面。

**界面语言**：选择库支持简体中文、繁体中文和英文。首次打开时跟随客户端的安装语言（`--tw` 为繁体，`--only-skin` 为英文），也可以用右上角的 `简 / 繁 / EN` 随时切换，选择会被记住。

**使用与排查**：
- 点任意壁纸卡片展开右侧面板，调好参数点 **「应用」**（勾选自动重启可一键重启客户端生效）；
- 网页应用沿用 Hub 的自动安装目录查找和默认安装选项。从纯换肤模式进入后，应用可能重新启用汉化，也可能重置 `--tw` 和临时插件开关。若安装只能通过 `--install-dir` 定位，网页应用会失败。
- 若提示 `3210` 端口被占用，先确认监听该端口的服务，再处理冲突；
- 从终端或批处理启动时，关闭终端或按 `Ctrl+C` 可退出服务。从客户端启动时，Hub 在后台运行，客户端重启后仍可访问。

### 4. Antigravity 更新后汉化或壁纸消失了？（AI 自助检查与修复）

Google 更新 Antigravity 客户端时会覆盖 `app.asar`，导致之前的汉化和壁纸暂时消失。仓库已内置只读兼容核验工具与根目录 [AGENTS.md](AGENTS.md)，任何用户都可以直接用 AI 助手自助处理：

1. 用 Antigravity（或 Claude Code / Cursor / Codex）打开本项目文件夹；
2. 直接对 AI 发送：
   > `Antigravity 更新了，帮我按 AGENTS.md 检查新版本兼容性；如果兼容就给我重注入命令，如果有失效请先在本地修好并跑通回归测试。`
3. AI 会自动运行只读核验（`npm run check:update` + `npm run audit:harness`）：
   - **绝大多数小版本更新**（仅覆盖文件、钩子未变）：直接确认 `COMPATIBLE`，退出客户端执行一次 `--confirm-unverified-baseline` 即可 2 秒恢复；
   - **大版本改了界面壳层或钩子**：AI 会按报错锚点在本地自动修复并跑通全套回归测试，验证通过后即可恢复使用（也欢迎脱敏后提 PR 帮其他用户一起更新，详细规程见 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)）。

---

## 常用脚本（Windows）

| 脚本文件 | 说明 |
| :--- | :--- |
| `双击打开-壁纸选择库.bat` | 启动本地壁纸选择网页（`http://localhost:3210`） |
| `双击安装中文汉化.bat` | 安装简体中文汉化 |
| `双击安装繁体中文.bat` | 安装繁体中文汉化 |
| `双击换肤-联动壁纸引擎背景.bat` | 注入当前配置的 Wallpaper Engine 壁纸与亚克力主题 |
| `双击换肤-切换黑曜石质感蓝黑主题.bat` | 切换到深蓝黑主题 |
| `双击换肤-壁纸引擎+黑曜石质感蓝.bat` | 壁纸背景 + 深蓝黑主题叠加 |
| `双击换肤-还原官方默认主题.bat` | 清除壁纸和皮肤，保留汉化 |
| `双击卸载还原官方英文.bat` | 从已保存基线恢复未注入状态 |
| `一键彻底还原官方英文(保底防炸).bat` | 同上，默认要求先关闭客户端；文件名不代表已验证官方来源 |

繁体中文脚本（`雙擊開啟-桌布選擇庫.bat`、`雙擊換膚-連動桌布引擎(繁體中文).bat`）见 [README_TW.md](README_TW.md#常用指令碼windows)；英文脚本（`Open Wallpaper Hub.bat`、`Install Skin + Wallpaper (English UI).bat`、`Restore Official Antigravity.bat/.command`）见 [README_EN.md](README_EN.md#scripts)。运行 `node localization_engine.js --help` 可查看全部参数（`--tw` 显示繁体，`--lang en` 显示英文）。

---

## 命令行参数与插件配置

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

- **持久化插件配置**：复制 `plugins.config.example.json` 为 `plugins.config.json`（已被 `.gitignore` 忽略），按需修改各插件开关和参数后，直接运行 `node localization_engine.js` 即可生效。命令行开关优先于配置文件：使用 `--wallpaper` 时会自动启用 `wallpaper-hub-launcher` 与 `readability-control`（如需关闭请分别加 `--disable wallpaper-hub-launcher` / `--disable readability-control`）；不使用 `--wallpaper` 时可在 `plugins.config.json` 中单独设为 `true` 启用。`theme-studio` 的前端切换面板默认隐藏（`showSwitcher: false`），完整字段说明见 [plugins/theme-studio/README.md](plugins/theme-studio/README.md)。
- **壁纸选择库入口**：`--wallpaper --only-skin`（`--no-i18n`）同样会启用入口，并在左侧边栏「新建会话 / 自动化 / 插件」下方显示英文 `Wallpaper` 导航项（无侧栏旧布局回退至顶栏右侧）及 `File` 下的 `Wallpaper Hub...` 菜单项；如需完全隐藏入口并保持 `dist/menu.js` 零改动，请加 `--disable wallpaper-hub-launcher`。可在插件配置中分别控制 `showTopLeftButton` 和 `showMenuItem`，或将 `openMode` 设为 `"window"` 在客户端内打开（若希望重启客户端后继续保留网页，请保持默认的 `"browser"` 系统浏览器模式）。
- **排障回退**：如遇异常可设置环境变量 `AG_DISABLE_FAST_ASAR=1` 回退至全量解包打包模式。
- **版本更新自检与兼容性核验**：运行 `npm run check:update` 检测新版本，运行 `npm run audit:harness` 进行只读静态锚点与三模式沙箱核验；Agent 自迭代维护流程见 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)。

---

## 词典维护与已知限制

- **界面翻译**由[社区引擎](plugins/i18n-zh/README.md)单独处理。简体使用固定的社区词典，繁体使用 `dicts_tw/`。旧简体词典仅保留作对照，修改它不会改变界面。更新后运行 `npm run test:localization`。
- **手动编辑**：在对应 JSON 中追加 `"Original English Text": "中文翻译"`，`common.json` 放通用词汇，`page_settings.json` 放设置面板，`menu_nav.json` 放菜单。
- **已知限制**：汉化引擎按界面文案匹配。聊天中与界面完全相同的英文短语可能被显示为中文，发送的内容以原文为准。

---

## 隐私、安全与运维边界

- Wallpaper Hub 仅监听 `127.0.0.1:3210` 本地回环地址；使用前请自行核对脚本与依赖。
- 壁纸 ID 与视觉参数由壁纸选择库保存到当前用户的私有状态目录。Windows 的配置路径为 `%LOCALAPPDATA%\antigravity2-cn\wallpaper\wallpaper_config.json`，macOS 为 `~/Library/Application Support/antigravity2-cn/wallpaper/wallpaper_config.json`。工具包原有配置可供初次迁移读取。
- 安装锁仅凭 PID 判断进程存活，极端情况下（PID 复用）可能保守拒绝写入；请确认无安装器运行并核对锁、待恢复标记与基线备份后再处理，不要盲删。最终进程检查与文件替换之间仍存在竞态窗口，macOS 签名权限及 Windows 文件锁行为均以目标机实测为准。

---

## 致谢与反馈

- 衍生自 [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)，部分词典源自 [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese)。两者均采用 MIT；本项目保留其版权和许可声明。
- 社区汉化、壁纸选关与原生预览的来源见[项目来源与设计参考](docs/PROJECT_REFERENCES.md)和[原生构建说明](native-src/README.md)。
- 本仓库不包含 Google Antigravity 或 Wallpaper Engine 的任何安装文件，相关商标归各自权利人所有。
- Bug 或建议请在 [Issues](https://github.com/KK-Skyline/antigravity-diy-toolkit/issues) 反馈。
