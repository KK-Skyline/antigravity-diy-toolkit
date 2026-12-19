# Antigravity 前端美化——接近完美版

> 许可：本工具包的源代码按 [MIT](LICENSE) 提供；第三方内容和素材不因本仓库的许可证而获得额外授权。参见 [第三方声明](THIRD_PARTY_NOTICES.md)。
>
> 使用边界：本工具会修改 Google Antigravity 的 `app.asar`。Google 通用条款禁止修改其软件；参见 [Google Antigravity 附加条款](https://antigravity.google/terms)及其引用的 [Google 通用条款](https://policies.google.com/terms)。

**简体中文** | [繁體中文](README_TW.md) | [English](README_EN.md)

---

## 这是什么

这是一个给 Antigravity 定制的壁纸和界面美化项目。它能把你在 Wallpaper Engine 里订阅、已经下载到本地的壁纸接进来播放。壁纸好看了，代码和文字也得看得清，于是我又做了底部蒙版和可读性小面板，界面透明度、蒙版强度都能随手调。壁纸选择库的界面也试过不少方案，最后先放出来一版——原来那个蓝色太寡淡了，我想让它更顺眼一点。

说起来，它也是个能把作者的 token、钱包和精神一起耗干的家伙：虽然后期请了 DSH 来搭把手，成本依然居高不下；常常是 AI 自己跑着，我守到深夜，还总担心它突然就停了。好在折腾了这么久，它已经能在我的 Antigravity 里跑起来了。至于离“完美”还差多少，或许得你装上试试才知道。

## 作者的开发

虽然写代码基本靠自然语言，但作为指挥 AI 搞 vibe 的人类，我觉得自己起码也付出了劳动（叉腰）。

技术细节都是 Gemini 4 Neon 帮忙整理的（后面额度也不够了┭┮﹏┭┮，干脆用 ds……）。我看不懂，我是原始人，一般只负责复现 qxc 的“咆哮式编程”。在烧掉 GPT Pro 200 美元额度里的九成之后，我也终于用上了 DeepSeek——没错，那个缓存命中很高、又慷慨大方的大模型。不过就算这样，后面的开发我还是自掏七十块钱充了 token。

一开始我的想法很简单：随便做一个，能用就行。后来发现抖音（陆抖）上有十几个收藏，虽然没收到过别人的星星，唯一一颗还是我自己点的，但最起码有人克隆到本地用过吧？或许吧。就冲这个，我还是决定为爱发电，把剩下的内容都做完。

我个人的开发经验不太足，做出的小玩意儿难免有些瑕疵。遇到问题，欢迎直接在 issue 里反馈；有能力的也欢迎顺手提个 PR，我空了就看，没问题就合入主分支。先谢谢各位……（下跪）

## 技术路线

没有另做一个客户端，也没有给 Antigravity 套一层新壳。它还是原来那个 Electron 应用；我做的是在它的资源包里加几层可开关的插件，再给壁纸、界面和客户端之间接上一条只在本机走的路。拆开看，大概是这几件事。

**先留退路，再动 `app.asar`。** `localization_engine.js` 负责找到客户端、备好基线再安装。动刀之前，先把当前版本备份到客户端目录之外并记下 SHA-256；安装时有单实例锁和中断恢复。写入走内存增量路径，只处理相关的 `dist/` 内容，再重写 ASAR 的头部与分块 `integrity`，正常一次两秒左右，需要时还可以退回全量路径。`--confirm-unverified-baseline` 只是让你确认这份安装包的来源，不是替你验过 Google 的签名。真要回到原版，靠的也是那份外置基线。

**九个插件，各管一层。** `plugins/*` 里现在有九个独立插件：简繁汉化、DevTools 解锁、蓝黑深色主题、亚克力透明主题、雨滴、现代界面、Wallpaper Engine 壁纸、壁纸库入口和可读性控制。每个插件都有自己的清单、开关和层级顺序，样式与运行时从 `dist/preload.js` 注入；菜单、托盘、更新弹窗这些不在网页里的地方，则由对应的主进程补丁处理。它们按 `layerOrder` 依次加载，错误也尽量隔离在各自的插件里。想保留英文界面，用 `--only-skin` 只换肤即可，不必连带汉化。

**界面不是一张大贴纸。** 从下往上，是静态壁纸帧或原生 `<video>`、可选的雨滴 Canvas、边缘暗角和 React 主界面，最后才是带毛玻璃效果的表面。亚克力主题用的是 Chromium 的 `backdrop-filter`，不会把整张界面截成一张背景图；配色会从当前壁纸里取，视频换了画面就重新采样，再平滑地过渡到新的强调色。右下角的 `◐` 或 `Alt+R` 打开 `readability-control`，它只调画布和表面的透明度、蒙版强度以及面板自身的透明度，不改壁纸的像素、亮度滤镜和模糊度。背景要多透、文字要多稳，这个选择权留给坐在屏幕前的人。

**翻译只翻译该翻译的地方。** 界面里的简繁文字主要交给固定版本的社区 DOM 翻译引擎和词典；主进程的菜单、托盘与更新弹窗另走一套补丁。代码块、编辑器、对话正文和内置浏览器内容会被避开，免得把用户自己的字也一起“汉化”了。繁体中文有单独对齐的词库，安装时也可以明确选择不要汉化。

**壁纸走本机，不绕远路。** `wallpaper_hub_server.js` 是个只监听 `127.0.0.1:3210` 的本地小管家，负责读取 Steam 的库配置和已经下载到本地的创意工坊项目，再把浏览器里的选择交给安装器，在锁内写入壁纸设置。客户端左侧栏的「壁纸」只是把它按需叫起来；客户端退了，它仍可以留在后台。服务只认带身份密钥的会话，并校验 Host、Origin 与 CSP；自己往地址栏里敲网址，看到的只会是空页。

图片可以直接铺底；MP4/WebM 则由主进程给受信任的顶层窗口提供带 Range 的本机流，让原生 `<video>` 按需读取，不把整个视频一股脑塞进内存。有些 Scene/Web 壁纸可以取出可用的画面或嵌入视频；如果新选的壁纸必须依赖原版引擎、而当前版本还没有接通这条路径，Hub 会直接告诉你，不会假装它已经在播放。

**最后，给客户端更新留一盏灯。** Antigravity 一升级，常常会把 `app.asar` 换回官方原版，之前注入的东西自然就不见了。`npm run check:update` 只读检查版本，`npm run audit:harness` 用 14 个主进程钩子锚点和三套插件组合环境做兼容审计。若结论是兼容，重新建立基线再装一次就行；若不兼容，它会指出失效位置，交给人或 AI 按插件去修。工具不保证永远跟得上新版客户端，但它尽量让“哪里断了”变成一件看得见的事。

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

# 按插件 ID 精确开关（可用：i18n-zh, devtools, theme-obsidian-blue, wallpaper-engine, theme-acrylic, fx-rain, wallpaper-hub-launcher, theme-studio）
node localization_engine.js --enable wallpaper-engine,theme-acrylic --disable fx-rain

# 恢复到已保存基线
node localization_engine.js --huifu
node localization_engine.js --huifu --confirm-unverified-baseline
```

- **持久化插件配置**：复制 `plugins.config.example.json` 为 `plugins.config.json`（已被 `.gitignore` 忽略），按需修改各插件开关和参数后，直接运行 `node localization_engine.js` 即可生效。命令行开关优先于配置文件：使用 `--wallpaper` 时会自动启用 `wallpaper-hub-launcher`（如需关闭请加 `--disable wallpaper-hub-launcher`）；不使用 `--wallpaper` 时可在 `plugins.config.json` 中单独设为 `true` 启用。`theme-studio` 的前端切换面板默认隐藏（`showSwitcher: false`），完整字段说明见 [plugins/theme-studio/README.md](plugins/theme-studio/README.md)。
- **壁纸选择库入口**：`--wallpaper --only-skin`（`--no-i18n`）同样会启用入口，并在左侧边栏「新建会话 / 自动化 / 插件」下方显示英文 `Wallpaper` 导航项（无侧栏旧布局回退至顶栏右侧）及 `File` 下的 `Wallpaper Hub...` 菜单项；如需完全隐藏入口并保持 `dist/menu.js` 零改动，请加 `--disable wallpaper-hub-launcher`。可在插件配置中分别控制 `showTopLeftButton` 和 `showMenuItem`，或将 `openMode` 设为 `"window"` 在客户端内打开（若希望重启客户端后继续保留网页，请保持默认的 `"browser"` 系统浏览器模式）。
- **排障回退**：如遇异常可设置环境变量 `AG_DISABLE_FAST_ASAR=1` 回退至全量解包打包模式。
- **版本更新自检与兼容性核验**：运行 `npm run check:update` 检测新版本，运行 `npm run audit:harness` 进行只读静态锚点与三模式沙箱核验；Agent 自迭代维护流程见 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)。

---

## 词典维护与已知限制

- **补充或修改翻译**：界面词典在 `dicts/`（简体）和 `dicts_tw/`（繁体），两边必须 100% 键对齐（`npm run test:dicts` 校验）。最省事的做法是用 AI 助手打开本项目文件夹，发送漏译界面的截图或原文，例如「把这张截图里没汉化的选项补进简体和繁体词典」；改完后退出客户端，重新运行安装命令即可生效。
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
- 本仓库不包含 Google Antigravity 或 Wallpaper Engine 的任何安装文件，相关商标归各自权利人所有。
- Bug 或建议请在 [Issues](https://github.com/KK-Skyline/antigravity-diy-toolkit/issues) 反馈。
