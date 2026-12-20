<a id="top"></a>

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
  <img src="assets/readme/badge-license-light.svg" alt="License: MITNC-1.0" height="28" />
</picture></a>&nbsp;
<a href="docs/VERIFY-2.42.0.md"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/badge-verified-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/badge-verified-light.svg" />
  <img src="assets/readme/badge-verified-light.svg" alt="Checked: Win 2.42.0" height="28" />
</picture></a>&nbsp;
<a href="#1-环境准备"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/badge-node-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/badge-node-light.svg" />
  <img src="assets/readme/badge-node-light.svg" alt="Node.js: >= 22.12" height="28" />
</picture></a>&nbsp;
<a href="#2-首次安装建立当前版本的基线"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/badge-mode-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/badge-mode-light.svg" />
  <img src="assets/readme/badge-mode-light.svg" alt="Mode: 中文 / 纯换肤" height="28" />
</picture></a>

<br />
<br />

**简体中文** &nbsp;·&nbsp; [繁體中文](README_TW.md) &nbsp;·&nbsp; [English](README_EN.md)

<sub>
  <a href="#这是什么">这是什么</a> &nbsp;|&nbsp;
  <a href="#作者的开发">作者的开发</a> &nbsp;|&nbsp;
  <a href="#技术路线">技术路线</a> &nbsp;|&nbsp;
  <a href="#先说说现在的版本边界">版本边界</a> &nbsp;|&nbsp;
  <a href="#快速开始">快速开始</a> &nbsp;|&nbsp;
  <a href="#双击脚本都在做什么">双击脚本</a> &nbsp;|&nbsp;
  <a href="#命令行参数与插件设置">参数设置</a> &nbsp;|&nbsp;
  <a href="#许可与使用范围">许可范围</a> &nbsp;|&nbsp;
  <a href="#致谢与反馈">致谢与反馈</a>
</sub>

</div>

<br />

> [!CAUTION]
> **许可**：本工具包中的原创源代码和项目文档采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)，不向 Anthropic 及第 2 条列明的其他排除方授予任何权利。第三方代码、词典和素材仍适用各自的原许可条款，包括 MIT；完整说明见[第三方声明](THIRD_PARTY_NOTICES.md)。
>
> **使用边界**：本工具会修改 Google Antigravity 的 `app.asar`。Google 通用条款禁止修改其软件；私有仓库不改变该条款。参见 [Google Antigravity 附加条款](https://antigravity.google/terms)及其引用的 [Google 通用条款](https://policies.google.com/terms)。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 这是什么

这是一个给 Antigravity 做的汉化、壁纸和界面美化项目。它能把你在 Wallpaper Engine 里订阅、已经下载到本地的壁纸接进来播放。壁纸好看了，代码和文字也得看得清，于是我又做了底部蒙版和可读性小面板，界面透明度、蒙版强度都能随手调。壁纸选择库的界面也试过不少方案，最后先放出来一版——原来那个蓝色太寡淡了，我想让它更顺眼一点。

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

**界面不是一张大贴纸。** 从下往上，是静态壁纸帧或原生 `<video>`、可选的雨滴 Canvas、边缘暗角和 React 主界面，最后才是带毛玻璃效果的表面。亚克力主题用的是 Chromium 的 `backdrop-filter`，不会把整张界面截成一张背景图；配色会从当前壁纸里取，视频换了画面就重新采样，再平滑地过渡到新的强调色。`theme-studio` 还在输入舱上藏了点小心思：外沿有一圈 8 秒一轮的光学边框，上方常驻冬季雪景动画。页面切到后台时雪会停，系统开了“减少动态效果”时它会尊重这个选择，雪花也不会抢走鼠标点击；`Start voice mode` 按钮则特意保留官方背景填充和黑色图标。右下角的 `◐` 或 `Alt+R` 打开 `readability-control`，它只调画布和表面的透明度、蒙版强度以及面板自身的透明度，不改壁纸的像素、亮度滤镜和模糊度。背景要多透、文字要多稳，这个选择权留给坐在屏幕前的人。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/stack-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/stack-light.svg" />
  <img src="assets/readme/stack-light.svg" alt="五层渲染栈职责隔离：壁纸底座层、雨滴粒子画布、边缘暗角遮罩、React 主界面层、亚克力表面与 Alt+R 可读性层" width="100%" />
</picture>

**翻译只翻译该翻译的地方。** 界面里的简繁文字主要交给固定版本的社区 DOM 翻译引擎和词典，简繁各有一套八千多条的词库，键名已经对齐；主进程的菜单、托盘与更新弹窗另走一套补丁。代码块、编辑器、对话正文和内置浏览器内容会被避开，免得把用户自己的字也一起“汉化”了。繁体中文用独立词库，安装时也可以明确选择不要汉化。

**壁纸走本机，不绕远路。** `wallpaper_hub_server.js` 是个只监听 `127.0.0.1:3210` 的本地小管家，负责读取 Steam 的库配置和已经下载到本地的创意工坊项目，再把浏览器里的选择交给安装器，在锁内写入壁纸设置。客户端左侧栏的「壁纸」只是把它按需叫起来；客户端退了，它仍可以留在后台。服务只认带身份密钥的会话，并校验 Host、Origin 与 CSP；首次访问请从客户端入口打开。

打开 Hub 后，默认落在新的「壁纸选关」页：一排壁纸卡片、全屏焦点预览、分类与搜索，加上一个能实时调参的编辑区，画面由 Three.js r170 负责渲染。左上角「← 进入壁纸库」会回到 `/library` 的管理页；同一个本地服务，这里负责挑选和微调，管理页保留列表、管理控制和语言切换。**目前只有管理页支持简、繁、EN；新的选关页固定为简体中文。** 如果浏览器用不了 WebGL 或标签页存储，就直接留在管理页。

图片可以直接铺底；MP4/WebM 则由主进程给受信任的顶层窗口提供带 Range 的本机流，让原生 `<video>` 按需读取，不把整个视频一股脑塞进内存。Scene/Web 作品能不能用，还得看原版 Wallpaper Engine 和具体作品；某一个场景跑通了，也不代表整个创意工坊都能直接搬进来。

**最后，给客户端更新留一盏灯。** Antigravity 一升级，常常会把 `app.asar` 换回官方原版，之前注入的东西自然就不见了。`npm run check:update` 只读检查版本，`npm run audit:harness` 用 14 个主进程钩子锚点和三套插件组合环境做兼容审计。若结论是兼容，重新建立基线再装一次就行；若不兼容，它会指出失效位置，交给人或 AI 按插件去修。工具不保证永远跟得上新版客户端，但它尽量让“哪里断了”变成一件看得见的事。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 先说说现在的版本边界

> [!IMPORTANT]
> 最近一轮公开记录停在 **Antigravity 2.42.0**：14/14 个锚点通过，三种插件组合的沙箱审计通过；重新注入后，实机确认中文界面和场景壁纸恢复。这轮没有开 CDP，没有重跑全量回归，2.42.0 新增的界面文案也没有逐条核对。更早的 2.41.3 做过更完整的功能验收，但那些结论不会自动算到 2.42.0 头上。想看具体做了什么、哪些没做，见 [2.42.0 更新核验](docs/VERIFY-2.42.0.md)和[开发交接](HANDOFF.md)。

Antigravity 以后还会更新。先按下面的自检跑一遍，再决定是重新注入，还是修锚点。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 快速开始

### 1. 环境准备

- 安装 **Node.js >= 22.12.0**。播放和挑选 Wallpaper Engine 壁纸，需要本机已安装 Wallpaper Engine，并有已经下载到本地的订阅内容。
- 部分场景壁纸的处理和「超清」静态图会调用本机 Python 脚本，用到时还需要 Pillow；视频高清静帧的处理还会用 PyAV。不需要这些功能的话，可以先把它们放一边。
- 克隆仓库或下载 ZIP 解压后，在项目根目录安装依赖：

  ```powershell
  git clone https://github.com/KK-Skyline/antigravity-diy-toolkit.git
  cd antigravity-diy-toolkit
  npm ci --omit=dev
  ```

### 2. 首次安装（建立当前版本的基线）

第一次使用，或 Antigravity 刚更新新版本后，先退出 Antigravity，核对本机 `app.asar` 的来源，再在项目根目录执行一次带 `--confirm-unverified-baseline` 的安装命令：

```powershell
# 简体中文 + 壁纸换肤
node localization_engine.js --wallpaper --confirm-unverified-baseline

# 只要壁纸换肤，不装汉化
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# 只要简体中文汉化
node localization_engine.js --confirm-unverified-baseline
```

> [!NOTE]
> 这条命令会建立当前版本的基线备份，并同时完成本次注入，不是只备份。确认标志只是说明你确认了安装包的来源，不代表工具验证过 Google 的签名。还没有基线时，脚本和网页应用都会停下来。

### 3. 挑一张壁纸：先去选关，想细看再进壁纸库

用 `--wallpaper` 安装后，可以从客户端左侧栏「新建会话 / 自动化 / 插件」下方的「壁纸」进入；英文界面里它叫 `Wallpaper`。另有「文件」菜单里的入口，以及 Windows 的 `Ctrl+Alt+W`、macOS 的 `Cmd+Alt+W`。没有侧栏的旧版界面会退回顶栏按钮。入口只负责按需叫醒本地服务；从终端或批处理启动时，关掉窗口或按 `Ctrl+C` 即可退出，从客户端叫起来的服务则可以在客户端重启后继续留在后台。

也可以手动启动：Windows 双击 `双击打开-壁纸选择库.bat`，或在仓库根目录运行：

```powershell
node wallpaper_hub_server.js --open-browser
```

服务通过本机身份验证后才会打开默认浏览器。自己往地址栏里输入 `http://127.0.0.1:3210` 只会看到空页。

- **选关页**：现在打开后会直接进入新的壁纸选关页。点顶部标签或按 `Q` / `E`，在全部、场景、视频、网页之间切换；按 `/` 搜索名称、标签或工坊 ID；方向键移动，`Home` / `End` 到首尾，`Enter` 进入当前壁纸，滚轮可以翻看这一整排。焦点壁纸的色调会被界面借去当强调色。
- **调参并应用**：进入一张壁纸后，右侧面板可以调透明度（15–100%，默认 68%）、模糊（0–25，默认 0）、亮度（50–150，默认 105）、对比度（50–160，默认 110）、饱和度（30–180，默认 110）和暗角（0–50，默认 18）。下面还有「帧率」：跟随 Wallpaper Engine、30 帧或 60 帧；它只影响原版播放，而且只对场景壁纸生效。「超清」会试着取一张真正的高清静帧，没有更好的来源就在原图上重采样。调好后按「就用这张」，工具会保存设置、重启客户端，并等到工作台确认壁纸真的显示出来才报成功；不顺利时会把原因带回来。想退出编辑，按 `Esc` 或「返回选关」。
- **想换回列表和语言设置？** 点选关页左上角「← 进入壁纸库」，会回到 `/library` 里的管理页。那里仍是列表加侧栏的老派界面，右上角可在 `简 / 繁 / EN` 之间切换，并记住选择；点「壁纸选关」可以再回来。注意，**新的选关页目前只有简体中文文案**，语言切换只作用于管理页，不会把选关页也翻过去。

**使用与排查**：

- 从网页套用壁纸会重新走一次带 `--wallpaper` 的安装流程，用的是默认选项。也就是说，`--tw`、`--only-skin` 以及你临时加过的插件开关可能被重置，界面语言也可能回到默认的简体中文。套用完记得回到命令行补上自己想要的语言和选项；这一步也会重新探测安装目录。
- 若安装只能通过 `--install-dir` 找到，网页应用会报错。先用同样的 `--install-dir` 运行安装，再从客户端入口重新打开壁纸库。
- 如果提示 `3210` 端口已被占用，先确认是哪个服务在用它，再处理冲突。工具只监听本机回环地址，但没验证过的程序占了端口，也不该随手放过去。

### 4. Antigravity 更新后汉化或壁纸不见了？

Google 更新 Antigravity 时会覆盖 `app.asar`，之前的汉化和壁纸自然就不见了。仓库里放了只读的兼容性检查工具和给 AI 助手看的 [AGENTS.md](AGENTS.md)。我没有把“点一下永远修好”写成承诺；更实在的做法，是让工具先把哪里断了说清楚。

1. 用 Antigravity（或 Claude Code、Cursor、Codex）打开本项目的文件夹。
2. 对 AI 助手说一句：

   > `Antigravity 更新了，帮我按 AGENTS.md 检查新版本兼容性；如果兼容就给我重注入命令，如果有失效请先在本地修好并跑通回归测试。`

3. 助手会先用 `npm run check:update` 和 `npm run audit:harness` 做只读检查：
   - **只是换了文件、钩子没变**：若核验结论是 `COMPATIBLE`，退出客户端，再跑一次第 2 步里带 `--confirm-unverified-baseline` 的安装命令；
   - **界面壳层或钩子真的变了**：按失效的锚点逐个插件修，补好对应的测试，再由你决定是否重装。脱敏后的修复也很欢迎提 PR，具体流程在 [维护与自迭代手册](docs/SELF_ITERATION_RUNBOOK.md) 里。

<img src="assets/readme/divider.svg" alt="" width="100%" />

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
- `双击安装繁体中文.command`：安装繁体中文。
- `双击卸载还原官方英文.command`、`Restore Official Antigravity.command`：从已保存的基线还原。

这几个入口会通过 `sudo` 提权，把改动落在 `/Applications/Antigravity.app`。壁纸库可以直接用 `node wallpaper_hub_server.js --open-browser` 启动；其他参数请看 `node localization_engine.js --help`，帮助语言可以另外加 `--lang zh-CN`、`--lang zh-TW` 或 `--lang en`。

<img src="assets/readme/divider.svg" alt="" width="100%" />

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

- **参数会带上配套插件，也会覆盖配置文件**：`--wallpaper` 会一并启用 `wallpaper-engine`、`theme-acrylic`、`fx-rain`、`wallpaper-hub-launcher`，并默认启用 `readability-control`；只有仍启用 `wallpaper-engine` 时才保留可读性层。`theme-studio` 随安装默认启用，但前端切换面板默认隐藏（`showSwitcher: false`）。命令行里的 `--enable` / `--disable` 优先于配置文件和这些自动开关；例如不需要雨滴就加 `--disable fx-rain`。
- **持久化配置**：把 `plugins.config.example.json` 复制为 `plugins.config.json`（已被 `.gitignore` 忽略），改插件开关和参数，再运行 `node localization_engine.js`。示例文件只示范了部分较早的配置项，完整字段请看各插件自己的 README，尤其是 [plugins/theme-studio/README.md](plugins/theme-studio/README.md) 和 [plugins/readability-control/README.md](plugins/readability-control/README.md)。
- **壁纸入口与可读性**：纯英文界面用 `--wallpaper --only-skin`。`wallpaper-hub-launcher` 会在左侧栏放导航项（旧布局回退顶栏），另有菜单项与快捷键；`showTopLeftButton`、`showMenuItem` 分别控制两处入口，`openMode: "window"` 会在客户端窗口内打开。不想改 `dist/menu.js`，就加 `--disable wallpaper-hub-launcher`。右下角 `◐` 或 `Alt+R` 打开可读性面板：它调的是画布与表面透明度、壁纸蒙版强度和面板自身透明度，不动壁纸像素、亮度滤镜和模糊度；预设和具体范围见插件说明。
- **排障回退**：快速写入遇到异常时，可设环境变量 `AG_DISABLE_FAST_ASAR=1`，改走完整解包再打包的路径。
- **更新自检**：`npm run check:update` 查版本，`npm run audit:harness` 跑锚点与沙箱审计。它们是只读检查，不等于把整套客户端功能都跑了一遍；结果怎么看、下一步做什么，以 [AGENTS.md](AGENTS.md) 和 [维护手册](docs/SELF_ITERATION_RUNBOOK.md) 为准。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 词典维护与已知限制

- **界面翻译**统一走[社区渲染引擎](plugins/i18n-zh/README.md)。简体使用固定版本的社区词典，繁体使用 `dicts_tw/` 里对齐的词条；更早的简体词典只留作比对。改完运行 `npm run test:localization`，词典键对齐由 `npm run test:dicts` 检查。
- **手动补词**：在对应的 JSON 里加一条 `"Original English Text": "中文翻译"`。`common.json` 放通用词，`page_settings.json` 放设置页，`menu_nav.json` 放菜单和导航。更省事的办法是直接给 AI 助手看漏译的截图或原文。
- **已知限制**：翻译引擎按界面文字匹配，聊天里和界面一模一样的英文短语也可能被显示成中文；真正发出去的内容不变。词典键名对齐只说明两边键的集合一致，不等于逐条验收过译文，动态规则仍可能让繁体界面出现简体中文。另外，2.42.0 新增的设置分段、插件审核确认等文案尚未逐条核对，可能还有漏翻。
- **界面不止一个表面**：`theme-acrylic` 的透明层、`theme-studio` 的现代界面和 `readability-control` 的蒙版是三层不同的东西，会同时作用在界面上。遇到文字看不清，优先去可读性面板调高不透明度或蒙版强度，不必先把壁纸换掉。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 隐私、安全与运维边界

- Wallpaper Hub 只监听 `127.0.0.1:3210`，会话、Host、Origin、CSP 等校验都在仓里，可以自己看。使用前请自行核对脚本与依赖。
- 壁纸 ID 与视觉参数保存在当前用户的私有状态目录。Windows 是 `%LOCALAPPDATA%\antigravity2-cn\wallpaper\wallpaper_config.json`，macOS 是 `~/Library/Application Support/antigravity2-cn/wallpaper/wallpaper_config.json`。工具包目录里的旧配置只供第一次迁移时读取。
- 壁纸是你在本机 Wallpaper Engine 里已经订阅的内容；仓库不附带壁纸、客户端安装包或任何绕过正版的途径。是否允许把某个壁纸用于当前客户端，仍以原软件和内容作者的要求为准。
- 安装锁只凭 PID 判断进程是否还活着，极端情况下 PID 被复用了，可能保守地拒绝写入。请确认没有安装器在跑，再核对锁、待恢复标记与基线，不要盲删。最后的进程检查和文件替换之间仍有一个很窄的竞态窗口；macOS 的签名权限、Windows 的文件锁行为，都以目标机器实测为准。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 许可与使用范围

本项目当前版本中的原创源代码与项目文档采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)。除 Anthropic 等排除方外，使用者可按许可条款使用、修改、分发和商用本项目。第 2 条涵盖为 Anthropic 或其关联方利益运行的 Claude、Claude Code 等系统。独立用户仍可为自己的目的自行选择工具，但这不赋予 Anthropic 保留本项目内容或用其训练、评估模型的权利。详见[许可证全文](LICENSE)。

此前按 MIT 或 PolyForm Noncommercial 1.0.0 许可发布的版本，其使用者仍享有当时获得的授权；上游项目、词典、依赖与素材也继续适用各自的原许可，不因本项目更换许可而改授。完整说明见[第三方声明](THIRD_PARTY_NOTICES.md)，旧 MIT 许可全文与原版权声明保存在 [LICENSES/MIT.txt](LICENSES/MIT.txt)。

<img src="assets/readme/divider.svg" alt="" width="100%" />

## 致谢与反馈

- 衍生自 [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)，部分词典源自 [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese)。现在的界面翻译还使用了 [antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization) 的渲染引擎与词典（固定到 `79269b1`，对应其 v2.42.0），其版权与许可声明都保留着；完整的来源、版本和哈希见[第三方声明](THIRD_PARTY_NOTICES.md)。
- 新壁纸选关页的视觉使用 Three.js r170（MIT）。许可证和来源版本随依赖一起放在 `design/hub-redesign/vendor/three/`。
- 社区汉化、壁纸选关与原生预览的更多来源，写在[项目来源与设计参考](docs/PROJECT_REFERENCES.md)和[原生构建说明](native-src/README.md)里。
- 本仓库不包含 Google Antigravity 或 Wallpaper Engine 的安装文件，也不拥有这些名字和商标。相关权利归各自权利人所有。
- 用着不顺、发现漏翻，或者有想法，欢迎到 [Issues](https://github.com/KK-Skyline/antigravity-diy-toolkit/issues) 说一声；修复得不错也欢迎提 PR。

<div align="center">
  <br />
  <sub><a href="#top">返回顶部 ↑</a></sub>
</div>
