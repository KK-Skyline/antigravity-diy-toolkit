<a id="top"></a>

# Antigravity Skin

**简体中文** · [繁體中文](README_TW.md) · [English](README_EN.md)

**Live Wallpapers & Glass UI for Google Antigravity**

Bring live wallpapers and glass UI to Google Antigravity, with Wallpaper Engine support and optional Chinese localization.

为 Google Antigravity 带来动态壁纸、玻璃换肤与可读性调节，支持 Wallpaper Engine 和可选简繁汉化。也可以只换肤，保留英文界面。

[快速开始](#快速开始) · [双击脚本都在做什么](#双击脚本都在做什么) · [技术路线](#技术路线) · [命令行参数与插件设置](#命令行参数与插件设置)

![从下到上依次为动态壁纸、暗角遮罩、主界面和亚克力表面](assets/readme/four-layers.png)

*四层合成示意图，非实机截图。按 Alt+R 可调节可读性。*

[`MITNC-1.0`](LICENSE)  [`Windows · 2.43.0 · 部分核验`](docs/VERIFY-2.43.0.md)  `Node.js ≥ 22.12`

[下载 v2.3.0](https://github.com/KK-Skyline/antigravity-skin/releases/download/v2.3.0/antigravity-diy-toolkit-v2.3.0.zip) · 冰花雷雨微气候、无缝居中黑幕、左栏对比度防闪与 Antigravity 2.43.0 兼容

## 这是什么

这是一个给 Antigravity 做的汉化、壁纸和界面美化项目。它能把你在 Wallpaper Engine 里订阅、已经下载到本地的兼容壁纸接进来播放。壁纸好看了，代码和文字也得看得清，于是我又做了底部蒙版和可读性小面板，界面透明度、蒙版强度都能随手调。壁纸选择库的界面也试过不少方案，最后先放出来一版——原来那个蓝色太寡淡了，我想让它更顺眼一点。

用 `--wallpaper` 安装后，从侧栏「壁纸」选一张背景。文字看不清时，点右下角 `◐` 或按 `Alt+R`，调高画布不透明度或壁纸蒙版强度。想改变壁纸本身的亮度、模糊度，请回到壁纸选关页。

> [!CAUTION]
> **许可**：本工具包中的原创源代码和项目文档采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)，不向 Anthropic 及第 2 条列明的其他排除方授予任何权利。第三方代码、词典和素材仍适用各自的原许可条款，包括 MIT；完整说明见[第三方声明](THIRD_PARTY_NOTICES.md)。
>
> **使用边界**：本工具会修改 Google Antigravity 的 `app.asar`。Google 通用条款禁止修改其软件；私有仓库不改变该条款。参见 [Google Antigravity 附加条款](https://antigravity.google/terms)及其引用的 [Google 通用条款](https://policies.google.com/terms)。

## 先说说现在的版本边界

**Windows · Antigravity 2.43.0** 的 12 月 22 日记录包括 14/14 个锚点、三种插件组合的沙箱检查，以及 `--wallpaper --close-app` 重注入后的实机确认（居中黑幕无 16px 栅格、输入舱亚克力正常、左栏文字无黑闪）。该次未开 CDP，也未逐条检查 `2.43.0` 新增翻译（社区词典仍固定在 `v2.42.0`）。上一版 `2.42.0` 记录一并保留。 [2.43.0](docs/VERIFY-2.43.0.md) · [2.42.0](docs/VERIFY-2.42.0.md) · [HANDOFF](HANDOFF.md)

Antigravity 以后还会更新。先按下面的自检跑一遍，再决定是重新注入，还是修锚点。

## 快速开始

### 1. 环境准备

- **平台范围**：原版 Scene/Web 播放依赖 Windows x64 原生模块和 Wallpaper Engine，兼容性因作品而异。macOS 有汉化、还原脚本和 Hub 入口，不保证原版场景播放。
- 安装 **Node.js >= 22.12.0**。播放和挑选 Wallpaper Engine 壁纸，需要本机已安装 Wallpaper Engine，并有已经下载到本地的订阅内容。
- 部分场景壁纸的处理和「超清」静态图会调用本机 Python 脚本，用到时还需要 Pillow；视频高清静帧的处理还会用 PyAV。不需要这些功能的话，可以先把它们放一边。
- 克隆仓库或下载 ZIP 解压后，在项目根目录安装依赖：

  ```powershell
  git clone https://github.com/KK-Skyline/antigravity-skin.git
  cd antigravity-skin
  npm ci --omit=dev
  ```

### 2. 首次安装（建立当前版本的基线）

第一次使用，或 Antigravity 刚更新新版本后，先退出 Antigravity，核对本机 `app.asar` 的来源，再在项目根目录执行一次带 `--confirm-unverified-baseline` 的安装命令：

```powershell
# 简体中文 + 壁纸换肤
node localization_engine.js --wallpaper --confirm-unverified-baseline

# 只要壁纸换肤，不装汉化
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# 简体中文，不启用壁纸。默认也加载主题和开发工具插件。
node localization_engine.js --confirm-unverified-baseline
```

> 首次命令会备份并注入。确认参数表示你已核对来源，不代表工具验过官方签名。Hub 可以先打开，但应用壁纸需要已确认的基线。首次安装后仍需选中壁纸并应用。

### 3. 挑一张壁纸：先去选关，想细看再进壁纸库

用 `--wallpaper` 安装后，可以从客户端左侧栏「新建会话 / 自动化 / 插件」下方的「壁纸」进入；英文界面里它叫 `Wallpaper`。另有「文件」菜单里的入口，以及 Windows 的 `Ctrl+Alt+W`、macOS 的 `Cmd+Alt+W`。没有侧栏的旧版界面会退回顶栏按钮。入口只负责按需叫醒本地服务；从终端或批处理启动时，关掉窗口或按 `Ctrl+C` 即可退出，从客户端叫起来的服务则可以在客户端重启后继续留在后台。

也可以手动启动：Windows 双击 `双击打开-壁纸选择库.bat`，或在仓库根目录运行：

```powershell
node wallpaper_hub_server.js --open-browser
```

请通过客户端、脚本或启动命令打开 Hub。直接在新标签页输入 `http://127.0.0.1:3210` 会跳转到选关页，但没有有效会话时无法读取壁纸库。

- **选关页**：现在打开后会直接进入新的壁纸选关页。点顶部标签或按 `Q` / `E`，在全部、场景、视频、网页之间切换；按 `/` 搜索名称、标签或工坊 ID；左右方向键移动，`Home` / `End` 到首尾，`Enter` 进入当前壁纸，滚轮可以翻看这一整排。焦点壁纸的色调会被界面借去当强调色。
- **调参并应用**：进入一张壁纸后，右侧面板可以调透明度（15–100%，默认 68%）、模糊（0–25，默认 0）、亮度（50–150，默认 105）、对比度（50–160，默认 110）、饱和度（30–180，默认 110）和暗角（0–50，默认 18）。
- **帧率与超清**：原版 Wallpaper Engine 播放可选跟随引擎、30 或 60 帧，上限为 60 帧。Scene 和 Web 共用这项设置，实际效果取决于作品。普通视频和图片不受它控制。「超清」用于预览静帧，会尝试获取高清图，也可能重采样或保留原图。
- **确认结果**：按「就用这张」后，工具保存设置并尝试重启客户端。「已准备」表示还在等待显示。如提示手动启动，请打开 Antigravity，等到 Hub 报告已显示，再回工作台确认。查询中断时重新打开选关页查看状态。按 `Esc` 或「返回选关」退出编辑。
- **切换语言**：点左上角「← 进入壁纸库」打开管理页（`/library`），右上角可选简、繁、EN。返回选关页后，应用按钮和部分提示会沿用保存的语言偏好。没有偏好时参考安装语言和浏览器语言。分类和返回按钮等仍显示简体中文。

**使用与排查**：

- 从网页套用壁纸会重新走一次带 `--wallpaper` 的安装流程，用的是默认选项。也就是说，`--tw`、`--only-skin` 以及你临时加过的插件开关可能被重置，界面语言也可能回到默认的简体中文。套用完记得回到命令行补上自己想要的语言和选项。
- 自定义目录首次安装时同时指定 `--wallpaper` 和 `--install-dir`。安装器会登记目录。重新从目标客户端打开 Hub 即可绑定该安装，未找到有效登记时才尝试自动探测。 [First apply](docs/FIRST_APPLY.md)
- 如果提示 `3210` 端口已被占用，先确认是哪个服务在用它，再处理冲突。工具只监听本机回环地址，但没验证过的程序占了端口，也不该随手放过去。

### 4. Antigravity 更新后汉化或壁纸不见了？

Google 更新 Antigravity 时会覆盖 `app.asar`，之前的汉化和壁纸自然就不见了。仓库里放了只读的兼容性检查工具和给 AI 助手看的 [AGENTS.md](AGENTS.md)。我没有把“点一下永远修好”写成承诺；更实在的做法，是让工具先把哪里断了说清楚。

1. 用 Antigravity（或 Claude Code、Cursor、Codex）打开本项目的文件夹。
2. 对 AI 助手说一句：

   > `Antigravity 更新了，帮我按 AGENTS.md 检查新版本兼容性；如果兼容就给我重注入命令，如果有失效请先在本地修好并跑通回归测试。`

3. 助手会先用 `npm run check:update` 和 `npm run audit:harness` 做只读检查：
   - **只是换了文件、钩子没变**：若核验结论是 `COMPATIBLE`，退出客户端，再跑一次第 2 步里带 `--confirm-unverified-baseline` 的安装命令；
   - **界面壳层或钩子真的变了**：按失效的锚点逐个插件修，补好对应的测试，再由你决定是否重装。脱敏后的修复也很欢迎提 PR，具体流程在 [维护与自迭代手册](docs/SELF_ITERATION_RUNBOOK.md) 里。

## 双击脚本都在做什么

这些脚本只是把常用参数传给 `localization_engine.js` 或 `wallpaper_hub_server.js`。要传自定义安装目录等参数，请直接走命令行。

### Windows（`.bat`）

| 脚本文件 | 做什么 |
| :--- | :--- |
| `双击打开-壁纸选择库.bat` | 启动本地 Hub，并用默认浏览器打开壁纸选择页 |
| `雙擊開啟-桌布選擇庫.bat` | 同上，繁体中文脚本入口 |
| `Open Wallpaper Hub.bat` | 同上，英文脚本入口 |
| `双击安装中文汉化.bat` | 安装简体中文；会问左上角品牌名显示成英文、隐藏还是中文 |
| `双击安装繁体中文.bat` | 安装繁体中文；同样可选品牌名显示方式 |
| `双击换肤-联动壁纸引擎背景.bat` | 按默认简体中文安装，加上 Wallpaper Engine 壁纸与配套透明主题 |
| `双击换肤-切换黑曜石质感蓝黑主题.bat` | 切到黑曜石质感蓝黑主题；不带 `--only-skin`，简体中文也会一并启用 |
| `双击换肤-壁纸引擎+黑曜石质感蓝.bat` | 壁纸引擎动态背景加黑曜石质感蓝黑主题 |
| `雙擊換膚-連動桌布引擎(繁體中文).bat` | 繁体中文加 Wallpaper Engine 桌布与压克力主题 |
| `双击换肤-还原官方默认主题.bat` | 未用 `plugins.config.json` 覆盖相关选项时，用默认参数重装：保留简体中文，不启用默认关闭的壁纸类插件；仍会启用 `theme-studio`，不是官方外观或卸载 |
| `Install Skin + Wallpaper (English UI).bat` | 英文界面；安装壁纸与亚克力透明主题 |
| `双击卸载还原官方英文.bat` | 从保存的基线还原注入前的状态 |
| `Restore Official Antigravity.bat` | 同上，英文脚本入口 |
| `一键彻底还原官方英文(保底防炸).bat` | 另一个还原入口，同样从基线恢复；名字比较夸张，不代表验证了官方签名 |

`双击换肤-还原官方默认主题.bat` 不是卸载，也不是官方外观开关：它不带 `--wallpaper`，在未改 `plugins.config.json` 相关选项时不会启用 `wallpaper-engine`、`theme-acrylic`、`fx-rain` 和 `wallpaper-hub-launcher`，但仍会启用 `theme-studio`。这个配置文件也能反过来禁用汉化、改语言或让壁纸类插件继续生效。要回到注入前的状态，请用表格里的基线还原入口，例如 `双击卸载还原官方英文.bat` 或 `Restore Official Antigravity.bat`。

`一键彻底还原官方英文(保底防炸).ps1` 是同一还原入口的 PowerShell 版本。还原时备份会保留；锁、待恢复标记和基线不一致时，不要为了“先跑起来”手动删掉它们。

### macOS（`.command`）

- `双击安装中文汉化.command`：安装简体中文，会询问品牌名显示方式。
- `双击安装繁体中文.command`：安装繁体中文，也会询问品牌名显示方式。
- `双击卸载还原官方英文.command`、`Restore Official Antigravity.command`：从已保存的基线还原。

这几个入口会通过 `sudo` 提权，把改动落在 `/Applications/Antigravity.app`。壁纸库可以直接用 `node wallpaper_hub_server.js --open-browser` 启动；其他参数请看 `node localization_engine.js --help`，帮助语言可以另外加 `--lang zh-CN`、`--lang zh-TW` 或 `--lang en`。

## 作者的开发

说起来，它也是个能把作者的 token、钱包和精神一起耗干的家伙：虽然后期请了 DSH 来搭把手，成本依然居高不下；常常是 AI 自己跑着，我守到深夜，还总担心它突然就停了。好在折腾了这么久，它已经能在我的 Antigravity 里跑起来了。至于离“完美”还差多少，或许得你装上试试才知道。

虽然写代码基本靠自然语言，但作为指挥 AI 搞 vibe 的人类，我觉得自己起码也付出了劳动（叉腰）。

技术细节都是 Gemini 4 Neon 帮忙整理的（后面额度也不够了┭┮﹏┭┮，干脆用 ds……）。我看不懂，我是原始人，一般只负责复现 qxc 的“咆哮式编程”。在烧掉 GPT Pro 200 美元额度里的九成之后，我也终于用上了 DeepSeek——没错，那个缓存命中很高、又慷慨大方的大模型。不过就算这样，后面的开发我还是自掏七十块钱充了 token。

一开始我的想法很简单：随便做一个，能用就行。后来发现抖音（陆抖）上有十几个收藏，虽然没收到过别人的星星，唯一一颗还是我自己点的，但最起码有人克隆到本地用过吧？或许吧。就冲这个，我还是决定为爱发电，把剩下的内容都做完。

我个人的开发经验不太足，做出的小玩意儿难免有些瑕疵。遇到问题，欢迎直接在 issue 里反馈；有能力的也欢迎顺手提个 PR，我空了就看，没问题就合入主分支。先谢谢各位……（下跪）

## 技术路线

没有另做一个客户端，也没有给 Antigravity 套一层新壳。它还是原来那个 Electron 应用；我做的是在它的资源包里加几层可开关的插件，再给壁纸、界面和客户端之间接上一条只在本机走的路。拆开看，大概是这几件事。

**先留退路，再动 `app.asar`。** `localization_engine.js` 负责找到客户端、备好基线再安装。动刀之前，先把当前版本备份到客户端目录之外并记下 SHA-256；安装时有单实例锁和中断恢复。写入走内存增量路径，只处理相关的 `dist/` 内容，再重写 ASAR 的头部与分块 `integrity`，需要时还可以退回全量路径。`--confirm-unverified-baseline` 只是让你确认这份安装包的来源，不是替你验过 Google 的签名。真要回到原版，靠的也是那份外置基线。

**插件与入口。** 九个插件按 `layerOrder` 加载，样式和运行时通过 `dist/preload.js` 注入。菜单、托盘和更新弹窗由主进程补丁处理。插件清单和高级开关见下文，开发工具和旧版特效不属于日常界面按钮。

**四层画面如何合成。** 底层可以是静态图、视频或原版 Scene/Web 播放画布。往上依次是暗角遮罩、React 主界面和使用 `backdrop-filter` 的亚克力表面。视频与原版画布约每 2.5 秒取样一次；在玻璃模式下，左侧栏与底部输入舱会各自按背后壁纸区域自适应透明度、强调色和文字/图标深浅对比度，对话阅读遮罩在底部输入舱区域前渐隐留空。

**缩放与恢复。** 在支持 DWM 隐藏预览窗口的 Windows x64 系统上，调整工作台大小时会复用原版 Scene/Web 预览，减少重启引起的停顿。窗口最小化或隐藏时暂停预览，回来后继续。按实时时钟运行的网页壁纸可能跳到当前时间。窗口比例变化较大时，画面边缘可能被裁切。若系统无法隐藏预览窗口，调整尺寸时仍可能重建预览。

**自动效果。** 在匹配的输入区，`theme-studio` 会显示八秒循环的光学边框，并在舱顶运行微气候动画（默认 `frost-storm`：斜向细雨、旋转六角冰花与克制微电弧，不闪全屏；可点左侧栏「壁纸」下方的「微气候」行，或通过 `composerWeather` 切回 `snow` 冬雪或 `off` 关闭）。动画在后台暂停，也会遵循系统的减少动态效果偏好。

**翻译只翻译该翻译的地方。** 界面里的简繁文字主要交给固定版本的社区 DOM 翻译引擎和词典，简繁各有一套八千多条的词库，键名已经对齐；主进程的菜单、托盘与更新弹窗另走一套补丁。代码块、编辑器、对话正文和内置浏览器内容会尽量避开，免得把用户自己的字也一起“汉化”了。繁体中文用独立词库，安装时也可以明确选择不要汉化。

**壁纸走本机，不绕远路。** `wallpaper_hub_server.js` 是个只监听 `127.0.0.1:3210` 的本地小管家，负责读取 Steam 的库配置和已经下载到本地的创意工坊项目，再把浏览器里的选择交给安装器，在锁内写入壁纸设置。客户端左侧栏的「壁纸」只是把它按需叫起来；客户端退了，它仍可以留在后台。服务只认带身份密钥的会话，并校验 Host、Origin 与 CSP；首次访问请从客户端入口打开。

Hub 默认打开选关页。WebGL 初始化失败或标签页存储不可用时，会尝试回到管理页。

图片可以直接铺底；MP4/WebM 则由主进程给受信任的顶层窗口提供带 Range 的本机流，让原生 `<video>` 按需读取，不把整个视频一股脑塞进内存。Scene/Web 作品能不能用，还得看原版 Wallpaper Engine 和具体作品；某一个场景跑通了，也不代表整个创意工坊都能直接搬进来。

**最后，给客户端更新留一盏灯。** Antigravity 一升级，常常会把 `app.asar` 换回官方原版，之前注入的东西自然就不见了。`npm run check:update` 只读检查版本，`npm run audit:harness` 用 14 个主进程钩子锚点和三套插件组合环境做兼容审计。若结论是兼容，重新建立基线再装一次就行；若不兼容，它会指出失效位置，交给人或 AI 按插件去修。工具不保证永远跟得上新版客户端，但它尽量让“哪里断了”变成一件看得见的事。

## 命令行参数与插件设置

```bash
# 简体中文 + 壁纸换肤（默认要求先退出客户端；加 --close-app 会关掉并在完成后重开）
node localization_engine.js --wallpaper
node localization_engine.js --wallpaper --close-app

# 繁体中文 + 壁纸换肤
node localization_engine.js --tw --wallpaper

# 只换肤，不装汉化（--only-skin 与 --no-i18n 等价）
node localization_engine.js --wallpaper --only-skin

# 蓝黑主题；要保留英文界面，记得带上 --only-skin
node localization_engine.js --dark-blue --only-skin

# 左上角品牌名只有三种选择：english / hidden / translated
node localization_engine.js --brand-title hidden

# 按插件 ID 精确开关
node localization_engine.js --tw --wallpaper --disable fx-rain

# 恢复为已保存的基线
node localization_engine.js --huifu
node localization_engine.js --huifu --confirm-unverified-baseline
```

九个插件 ID 是：`i18n-zh`（简繁界面翻译）、`devtools`（开发者工具解锁）、`theme-obsidian-blue`（蓝黑主题）、`wallpaper-engine`（壁纸与本地媒体流）、`theme-acrylic`（亚克力透明）、`fx-rain`（雨滴画布）、`theme-studio`（现代界面引擎）、`wallpaper-hub-launcher`（壁纸入口）、`readability-control`（可读性面板）。

- **插件选择**：`--wallpaper` 会加载 `wallpaper-engine`、`theme-acrylic`、`fx-rain` 和 `wallpaper-hub-launcher`，并默认启用依赖壁纸插件的 `readability-control`。`--enable` 和 `--disable` 优先于默认值与文件配置，只影响本次解析，不改写配置文件。
- **隐藏与旧版功能**：`theme-studio` 默认加载，但切换面板及快捷键默认关闭（`showSwitcher: false`）。蓝黑主题通过脚本或 `--dark-blue` 选择。`fx-rain` 是早期兼容插件，没有前端开关。默认 `auto` 模式等待雨效信号，加载插件不代表会出现雨滴。可用 `--disable fx-rain` 停用它，不影响壁纸作品自带的雨景。
- **持久化配置**：把 `plugins.config.example.json` 复制为 `plugins.config.json`（已被 `.gitignore` 忽略），改插件开关和参数，再运行 `node localization_engine.js`。示例文件只示范了部分较早的配置项，完整字段请看各插件自己的 README，尤其是 [plugins/theme-studio/README.md](plugins/theme-studio/README.md) 和 [plugins/readability-control/README.md](plugins/readability-control/README.md)。
- **入口设置**：`showTopLeftButton` 控制侧栏或顶栏入口，`showMenuItem` 同时控制菜单项和快捷键。`openMode: "window"` 在客户端窗口中打开 Hub。`--disable wallpaper-hub-launcher` 停用启动入口。详见[可读性预设和范围](plugins/readability-control/README.md)。
- **排障回退**：快速写入遇到异常时，可设环境变量 `AG_DISABLE_FAST_ASAR=1`，改走完整解包再打包的路径。
- **更新自检**：`npm run check:update` 查版本，`npm run audit:harness` 跑锚点与沙箱审计。它们是只读检查，不等于把整套客户端功能都跑了一遍；结果怎么看、下一步做什么，以 [AGENTS.md](AGENTS.md) 和 [维护手册](docs/SELF_ITERATION_RUNBOOK.md) 为准。

---

## 词典维护与已知限制

- **界面翻译**统一走[社区渲染引擎](plugins/i18n-zh/README.md)。简体使用固定版本的社区词典，繁体使用 `dicts_tw/` 里对齐的词条；更早的简体词典只留作比对。改完运行 `npm run test:localization`，词典键对齐由 `npm run test:dicts` 检查。
- **手动补词**：繁中在 `dicts_tw/` 中按类别编辑 `common.json`、`page_settings.json` 或 `menu_nav.json`。简中使用[社区词典](plugins/i18n-zh/vendor/antigravity-cn-community/src/dictionary.js)，修改旧 `dicts/` 不会生效。
- **已知限制**：翻译引擎按界面文字匹配，聊天里和界面一模一样的英文短语也可能被显示成中文；真正发出去的内容不变。词典键名对齐只说明两边键的集合一致，不等于逐条验收过译文，动态规则仍可能让繁体界面出现简体中文。另外，2.42.0 新增的设置分段、插件审核确认等文案尚未逐条核对，可能还有漏翻。
- **界面不止一个表面**：`theme-acrylic` 的分区自适应透明层、`theme-studio` 的现代界面和 `readability-control` 的遮罩是三层不同的东西，会同时作用在界面上。玻璃模式下左栏与输入舱会自动随背后壁纸调整深浅与对比度；正文阅读区若文字看不清，优先去可读性面板调高不透明度或蒙版强度，不必先把壁纸换掉。

---

## 隐私、安全与运维边界

- Wallpaper Hub 只监听 `127.0.0.1:3210`，会话、Host、Origin、CSP 等校验都在仓里，可以自己看。使用前请自行核对脚本与依赖。
- 壁纸 ID 与视觉参数保存在当前用户的私有状态目录。Windows 是 `%LOCALAPPDATA%\antigravity2-cn\wallpaper\wallpaper_config.json`，macOS 是 `~/Library/Application Support/antigravity2-cn/wallpaper/wallpaper_config.json`。工具包目录里的旧配置只供第一次迁移时读取。
- 壁纸是你在本机 Wallpaper Engine 里已经订阅的内容；仓库不附带壁纸、客户端安装包或任何绕过正版的途径。是否允许把某个壁纸用于当前客户端，仍以原软件和内容作者的要求为准。
- 安装锁只凭 PID 判断进程是否还活着，极端情况下 PID 被复用了，可能保守地拒绝写入。请确认没有安装器在跑，再核对锁、待恢复标记与基线，不要盲删。最后的进程检查和文件替换之间仍有一个很窄的竞态窗口；macOS 的签名权限、Windows 的文件锁行为，都以目标机器实测为准。

---

## 许可与使用范围

本项目当前版本中的原创源代码与项目文档采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)。除 Anthropic 等排除方外，使用者可按许可条款使用、修改、分发和商用本项目。第 2 条涵盖为 Anthropic 或其关联方利益运行的 Claude、Claude Code 等系统。独立用户仍可为自己的目的自行选择工具，但这不赋予 Anthropic 保留本项目内容或用其训练、评估模型的权利。详见[许可证全文](LICENSE)。

此前按 MIT 或 PolyForm Noncommercial 1.0.0 许可发布的版本，其使用者仍享有当时获得的授权；上游项目、词典、依赖与素材也继续适用各自的原许可，不因本项目更换许可而改授。完整说明见[第三方声明](THIRD_PARTY_NOTICES.md)，旧 MIT 许可全文与原版权声明保存在 [LICENSES/MIT.txt](LICENSES/MIT.txt)。

---

## 致谢与反馈

- 衍生自 [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)，部分词典源自 [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese)。现在的界面翻译还使用了 [antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization) 的渲染引擎与词典（固定到 `79269b1`，对应其 v2.42.0），其版权与许可声明都保留着；完整的来源、版本和哈希见[第三方声明](THIRD_PARTY_NOTICES.md)。
- 新壁纸选关页的视觉使用 Three.js r170（MIT）。许可证和来源版本随依赖一起放在 `design/hub-redesign/vendor/three/`。
- 社区汉化、壁纸选关与原生预览的更多来源，写在[项目来源与设计参考](docs/PROJECT_REFERENCES.md)和[原生构建说明](native-src/README.md)里。
- 本仓库不包含 Google Antigravity 或 Wallpaper Engine 的安装文件，也不拥有这些名字和商标。相关权利归各自权利人所有。
- 用着不顺、发现漏翻，或者有想法，欢迎到 [Issues](https://github.com/KK-Skyline/antigravity-skin/issues) 说一声；修复得不错也欢迎提 PR。

[↑ 返回顶部](#top)
