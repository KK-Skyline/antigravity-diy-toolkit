# Claude 交接总说明：三语适配、体验改造与输入舱修复

> 写于 2026-12-05，2026-12-08 按合并后的现状校订。给 **Codex** 和 **Antigravity 智能体**接手用。先读本文，再读 [AGENTS.md](../AGENTS.md) 与 [HANDOFF.md](../HANDOFF.md)。本文只讲这轮改了什么、为什么、后续合并时会在哪里碰壁；仓库通用规则不在这里重复。
>
> 本机的具体路径不写进仓库。

## 0. 三十秒速读

1. Claude 的全部工作（三语适配、两次光条卡顿修复）**已经合进 `main`**（合并提交 `fad32e0`），随后又在 `main` 上做了合并审查修复和提交前护栏，见第 1 节。现役代码以 `main` 为准。
2. 用户的客户端是**从主检出注入的**（安装记录 `launcher.hubDir` 指向主检出），「壁纸」按钮从主检出拉起选择库。但这次注入发生在 `e6b923a` 之后、`a0f88b3` 之前：之后改过的 `studio_runtime.js`、`studio.css`、`theme-acrylic.css` 还没进客户端，要重注入一次（第 7 节）。
3. Codex 的性能/应用工作**仍是未提交的工作区改动**，基于更老的 `5f16bba`。它们和 `main` 在 `hub.js`、`wallpaper_hub_server.js`、`localization_engine.js` 三处会正面冲突，按第 5 节逐文件处理。
4. 合并后**必须**跑 `npm run test:hub-i18n`。它会把 Codex 新写的中文文案和缺翻译的错误码逐条列出来，这是预期行为，不是测试坏了。
5. 最容易踩的三个坑：选择库 `hub_i18n.js` 没被静态白名单放行会导致整页白屏（第 4.1 节）；`.bat` 必须是 UTF-8 + `chcp 65001`，提交护栏会拦（第 4.5 节）；Windows 检出是 CRLF，比较文件内容的测试要先归一化换行（第 4.6 节）。

## 1. 现状快照（2026-12-08）

| 提交 | 内容 | 状态 |
| --- | --- | --- |
| `d04399a` | 第 1 期：壁纸选择库三语 + 语言切换器 | 已在 `main` |
| `9743607` | 第 2 期：launcher、CLI `--help`、脚本、README 三语 | 已在 `main` |
| `363b13c` | 输入舱光条卡顿修复（鼠标移动写根节点） | 已在 `main` |
| `82b9681` | 输入舱光条卡顿修复（“/”菜单、card 祖先） | 已在 `main` |
| `fad32e0` | `claude/hub-i18n` 合入 `main` | — |
| `e6b923a` | 弹层鼠标晃动卡顿、布局抖动、悬停重扫 | 已在 `main` |
| `a0f88b3`、`cc014f0` | DeepSeek 合并审查发现项的修复（审查报告本身不在仓库里） | 已在 `main`，**未注入客户端** |
| `88766c9`、`bb40289`、`64af1ff` | 提交前护栏 `.githooks/pre-commit`；其余 `.bat` 统一为 UTF-8 | 已在 `main`，不影响客户端 |

写作时本地 `main` 与 `origin/main` 一致，以最后一次 fetch 为准。`claude/hub-i18n`、`claude/composer-beam-stutter-396992` 已经没有 `main` 之外的提交。

Codex 的 `codex/hub-preview-performance`、`codex/wallpaper-apply-integration`、`codex/first-apply` 分支指针仍停在 `5f16bba`，改动全在各自 worktree 的工作区里，Claude 没碰过。

客户端注入状态（写作时）：Antigravity 2.38.0（仓库验证基线是 2.36.0），`audit_harness_compat` 结果 `COMPATIBLE`，`check_harness_update` 显示 `localized: true`。启用插件：`i18n-zh`、`theme-acrylic`、`wallpaper-engine`、`wallpaper-hub-launcher`、`theme-studio`、`fx-rain`。安装记录 `uiLocale: zh-CN`。

## 2. 改了什么

### 2.1 第 1 期：壁纸选择库三语

| 文件 | 改动 |
| --- | --- |
| `hub_i18n.js`（新） | `HUB_LOCALES` 三语词典（`zh-CN` / `zh-TW` / `en`，每种 48 个 key）；`resolveHubLocale`；`createHubI18n(win)` 返回 `{t, has, apply, setLocale, getLocale, onChange}`；绑定 `#langSwitch`（`radiogroup`、方向键/Home/End、roving tabindex） |
| `hub_i18n.css`（新） | 顶栏 `简 / 繁 / EN` 分段切换器样式。故意不放进编译产物 `hub.css`，Codex 重新生成 `hub.css` 不会把它冲掉 |
| `wallpaper_hub_server.js` | 模板节点加 `data-i18n` / `data-i18n-placeholder` / `data-i18n-title` / `data-i18n-aria-label` / `data-i18n-vars`；`renderDashboardHtml(installLocale)` 输出 `<html data-install-locale>`；静态白名单改为 `HUB_STATIC_FILES`；新增 `installedUiLocale()`（失败时记 `HUB_LOCALE_READ_FAILED`，回退到浏览器语言） |
| `hub.js` | 只把中文字面量换成 `t('key')`；新增 `setStatus(key, vars)`、`serverMessage(data, fallbackKey)`（按响应 `code` 映射 `error.<code>`）；按钮 `innerHTML` 替换后调用 `HubI18n.apply(btn)`。**没有改** `loadSession`、`authenticatedFetch`、`loadPreview`、`clearPreview`、`fetchWallpapers` 的签名和数据流 |
| `localization_engine.js` | 安装记录新增 `uiLocale`：没启用 `i18n-zh` 为 `en`，`i18n-zh` 配置为 `zh-TW` 时为 `zh-TW`，否则 `zh-CN` |
| `tools/hub_i18n_regression.mjs`（新） | `npm run test:hub-i18n` 门禁，见第 6 节 |

语言推导顺序：用户在选择库手动选过的语言（`localStorage['ag.hub.locale']`）→ 安装记录 `uiLocale` → `navigator.languages` → `en`。切换语言即时生效，不重新加载预览。

### 2.2 第 2 期：周边三语

- `plugins/wallpaper-hub-launcher/labels.js`（新）：入口按钮、菜单、错误提示的三语表，英文也写全 `messages`。`index.js` 始终传 `messages`。回归测试里原来断言「英文时 `messages === undefined`」，已改为断言英文文案内容，并新增三语 key 对齐检查。
- `core/cli_help.js`（新）：`node localization_engine.js --help`（或 `-h`）三语帮助。语言优先级：`--lang` → `--tw` 为繁中 → `--only-skin` / `--no-i18n` 为英文 → 系统语言。它在引擎 `require` 之后立即处理并 `exit 0`，不会触发任何安装逻辑。
- 脚本：
  - `双击安装繁体中文.bat`：原本是简体文字 + GBK，在繁中 Windows（代码页 950）上乱码。已改为繁体文字 + UTF-8 + `@chcp 65001 >nul`。
  - `双击安装中文汉化.bat`、`双击打开-壁纸选择库.bat`：均已统一转为 UTF-8（无 BOM）+ CRLF + 首行 `@chcp 65001 >nul`，与繁体版及英文版脚本编码对齐。
  - 新增（UTF-8 + CRLF + `chcp 65001`）：`雙擊開啟-桌布選擇庫.bat`、`雙擊換膚-連動桌布引擎(繁體中文).bat`、`Open Wallpaper Hub.bat`、`Install Skin + Wallpaper (English UI).bat`、`Restore Official Antigravity.bat`。
  - 新增 `Restore Official Antigravity.command`（macOS，LF，可执行位已用 `git update-index --chmod=+x` 记录）。
- README：新增 `README_EN.md`；`README_TW.md` 按 `README.md` 结构整篇重写；三份顶部互跳导航；都加了「词典维护与已知限制」一节。
- 项目说明：`CLAUDE.md`（Claude Code 专用，`@AGENTS.md` + 4 条规则）、`.claude/rules/wallpaper-hub-merge.md`（改 Hub 相关文件时自动加载的合并规则）。非 Claude 智能体当作参考约定读即可。

### 2.3 输入舱光条卡顿修复

完整的根因、实机 A/B 数据和红线见 [COMPOSER_BEAM_PERF.md](COMPOSER_BEAM_PERF.md)。下面是第一次修复的摘要；第二次修复（`82b9681`）解决了打开“/”菜单时的卡顿：在光学容器的直接子元素上重置逐帧变量。实机测得每帧重算的元素从 159 个降到 18 个。

- **现象**：鼠标在提示词输入框上移动时，8 秒一圈的巡航光条明显卡顿；鼠标静止或移开就恢复。
- **根因**：`plugins/theme-studio/studio_runtime.js` 里 `cursorGlow` 的 `pointermove` rAF 每帧往 `<html>` 写 `--ag-mx` / `--ag-my`。全仓库没有任何地方读这两个变量，但根节点上的可继承自定义属性一改，整棵文档都要重算样式。
- **修复**：删掉这两行写入（局部反光用的 `--ag-lx` / `--ag-ly` 保留）。`tools/theme_studio_v2_regression.mjs` 新增断言：`pointermove` 不得写 `<html>` 的内联样式。
- **测量**（无头 Chrome，CPU 4 倍节流，鼠标在输入舱上移动）：帧时间中位数 87.6ms → 8.4ms，丢帧 52 → 0，样式重算 855 → 293 ms/s。
- **顺带修的测试脆弱点**：`theme_studio_v2_regression.mjs` 只对提取出的 CSS 归一化了换行，没对样板页 `design/deep_obsidian_orbit.html` 归一化，在 CRLF 检出里必然失败。已补上 `.replaceAll('\r\n', '\n')`。
- **以后不要**再往 `document.documentElement` 上做逐帧写入。需要跟随光标的变量写到局部元素上。

## 3. 已定的设计决定（改之前先问用户）

- **命名**：简中「壁纸选择库」、繁中「桌布選擇庫」、英文「Wallpaper Hub」，和客户端按钮、菜单一致。不再用「壁纸控制中心」。
- **不改会话协议**：启动 URL 的 hash 被 `test:security` 断言为 `^#launch=[a-f0-9]{64}$`。安装语言因此走安装记录的 `uiLocale`，**不要**改成 URL 参数。
- **繁中用词**：桌布、套用、重設、重新整理、模糊度、飽和度、對比、連接埠、用戶端、工作坊。
- **Modern UI Studio 入口（用户已同意方案 A，待第 4 期实现）**：不加常驻悬浮胶囊；把已验收的顶栏胶囊改为「外观 / 外觀 / Appearance」轻菜单，两项：「快速外观」（客户端内约 320px 弹层，可实时预览）和「打开壁纸库…」。低频持久参数放进选择库新增的「外观」页。理由：主题状态在客户端的 `localStorage`，选择库是另一个源、另一个进程，在选择库里改主题无法实时预览。

## 4. 碰壁清单

### 4.1 选择库白屏：`hub_i18n.js` 必须能被加载

- `hub.js` 顶部是 `const t = (key, vars) => window.HubI18n.t(key, vars);`。`hub_i18n.js` 没加载，`hub.js` 第一次调用 `t()` 就抛错，整页不工作。
- `main` 已把静态白名单从 `pathname === '/hub.css' || pathname === '/hub.js'` 改成了 `HUB_STATIC_FILES`（含 `/hub_i18n.css`、`/hub_i18n.js`）。**Codex 两个分支里仍是旧写法**（`apply-integration` 约第 904 行，`preview-performance` 约第 782 行）。冲突时以 Codex 为准的话，一定要把这两个文件加回白名单。
- 模板里 `<script src="/hub_i18n.js"></script>` 必须在 `<script src="/hub.js" defer>` **之前**，而且**不加 `defer`**。
- CSP 是 `script-src 'self'`，所以词典不能内联进 HTML，只能走静态文件。
- `security_regression.js` 的夹具只复制 `hub.css` 和 `hub.js`，不覆盖 i18n 文件；它通过不代表选择库能正常打开。改完要实际打开选择库看一眼。

### 4.2 门禁 `test:hub-i18n` 报错是在帮你

- `hub.js` 里（注释除外）不允许出现任何中文字面量；模板里所有中文都必须登记在 `HUB_LOCALES`。
- 新文案要**三种语言一起加**：`zh-TW` 不能出现简体专用字，`en` 不能含中文，三种语言的 key 和 `{占位符}` 必须完全一致。
- 服务端新增带 `error:` 的响应 `code`，要在三种语言里补 `error.<CODE>`。
- 动态插入 HTML 后，调用 `HubI18n.apply(容器)` 刷新 `data-i18n` 节点。

### 4.3 `hub.js` 的语法坑

- `hub.js` 大量用单引号字符串拼 HTML。不要在里面写 `${t('...')}`：单引号字符串不插值，而且 `t('...')` 里的引号会提前结束字符串，直接变成语法错误，整个 `hub.js` 不执行。本分支踩过一次，靠 `test:adapt` 才发现。正确写法是 `' + t('card.animated') + '` 拼接，或者把整段改成模板字符串。门禁现在有 `vm.Script` 解析检查，能拦住这类错误。

### 4.4 新增 CLI 参数或 launcher 文案

- `localization_engine.js` 新增参数时，同步更新 `core/cli_help.js` 的三种语言。门禁第 5 节会检查三种语言的参数列表一致，而且每个参数都确实被引擎或服务端读取。
- launcher 新增提示时，`labels.js` 三种语言都要有；`test:hub-launcher` 会检查对齐。

### 4.5 `.bat` 编码混用

- 从 `bb40289` 起，仓库里所有 `.bat` 都是 UTF-8（无 BOM）+ CRLF，首行 `@chcp 65001 >nul`。新脚本照此写；`.githooks/pre-commit` 会拦不合规的 `.bat`（启用方法见 AGENTS.md 第 3 节）。
- 不能去掉首行的 `chcp 65001`：简中 Windows 默认代码页 936、繁中 950，没有它中文提示会乱码。
- `.command` 必须是 LF，并保留可执行位。

### 4.6 换行与测试

- 仓库 `core.autocrlf=true`，Windows 检出里的文本文件是 CRLF，Linux/macOS 检出是 LF。
- 凡是比较两个文件内容的测试，**两边都要**先 `.replaceAll('\r\n', '\n')`。
- `git status` 突然列出一堆改动但内容一样时，先查 `core.autocrlf` 和 `git diff`，不要为了消状态重写文件。

### 4.7 注入、Hub 进程与客户端

- 重注入命令带 `--close-app` 会 `taskkill /t` 掉客户端，**必须先得到用户明确同意**。
- 从客户端内部拉起重注入时，要脱离客户端进程树（见 HANDOFF.md 第 4 节第 7 条）。
- 选择库是独立的 Node 进程（`127.0.0.1:3210`）。改了服务端或前端代码后，**旧进程还在用旧代码**：先关掉它，再从客户端「壁纸」按钮重新拉起，否则看到的还是旧页面。
- 安装记录里的 `launcher.hubDir` 指向执行注入的那个检出。从哪个检出注入，按钮就从哪里拉起选择库。

### 4.8 隐私

- 仓库文档、提交信息、PR 里不写本机绝对路径、用户名、主机名，也不写 `wallpaper_config.json`、`plugins.config.json`、`last_good_wallpaper.json` 的内容。本机路径只放在 `CLAUDE.local.md` 等已 gitignore 的本地文件里。
- 主检出里 `wallpaper_config.json` 的未提交改动属于用户，不要动。

## 5. 与 Codex 分支合并的操作手册

### 5.1 推荐顺序（执行前和用户确认）

1. ~~先把 `claude/hub-i18n` 合进 `main`~~：已完成（`fad32e0`）。
2. Codex 各分支先把工作区改动提交到自己的分支，再合入当前 `main`。注意 Codex 基于 `5f16bba`，而 `main` 之后改过 `theme-studio`、词典、README、全部 `.bat` 和提交护栏，所以这一步不只会撞上三语改动。提交时 pre-commit 护栏会按改动路径自动跑对应门禁。
3. 每合一个分支就跑一遍第 6 节的全部门禁，再进行下一个。

### 5.2 逐文件处理

| 文件 | Codex 分支 | 处理方式 |
| --- | --- | --- |
| `wallpaper_hub_server.js` | preview-performance、apply-integration（大改） | 以 Codex 的扫描、缓存、预览、应用逻辑为准，再套回：`HUB_STATIC_FILES` + `HUB_UI_LOCALES`、`installedUiLocale()`、`/` 路由传 `installedUiLocale()`、模板的 `data-i18n*` 属性、`data-install-locale`、`<link href="/hub_i18n.css">`、`<script src="/hub_i18n.js">`、`#langSwitch` 切换器（在刷新按钮前） |
| `hub.js` | 同上（apply-integration 改了约 740 行） | 以 Codex 为准，再把中文字面量换成 `t()`、状态栏改用 `setStatus()`、错误提示改用 `serverMessage()`。Codex 新增的「预览加载失败」之类文案，按第 4.2 节补进词典 |
| `localization_engine.js` | apply-integration | 以 Codex 为准。在文件头 `require` 后套回 `cli_help` 的 `--help` 提前退出；在安装记录里 `launcher:` 字段旁（Codex 版本约第 299 行）套回 `uiLocale` |
| `plugins/wallpaper-hub-launcher/index.js` | apply-integration | 两边改的是不同段落：Codex 改运行时文件复制，Claude 改文案来源（`require('./labels')`）。两边都保留 |
| `tools/wallpaper_hub_launcher_regression.mjs` | apply-integration | 两边都保留。英文现在有完整 `messages`，不要恢复「英文时 `messages` 为 `undefined`」的旧断言 |
| `plugins/theme-studio/studio_runtime.js` | apply-integration（`wallpaperDetected` 生命周期） | 和光条修复不在同一段。确认合并后 `pointermove` 里没有写回 `--ag-mx` / `--ag-my`，且仍保留「指针在 `[data-ob-primary]` 内不选反光目标」的判断，跑 `theme_studio_v2_regression.mjs` |
| `README.md` / `README_TW.md` | apply-integration（小改） | `README_TW.md` 已整篇重写，以本分支为准，再把 Codex 新增内容的意思**三语都补上**（含 `README_EN.md`） |
| `hub.css` / `hub-tailwind.input.css` | 两个分支 | 用 Codex 的。切换器样式在 `hub_i18n.css`，不受影响。模板里出现新 Tailwind 类时重新编译 |
| `package.json` | — | 保留 `test:hub-i18n`；Codex 新增的脚本也保留 |
| `security_regression.js` | 两个分支 | 用 Codex 的。可以顺手把 `hub_i18n.js` / `hub_i18n.css` 加进夹具，并断言返回 200 |

## 6. 门禁

```bash
npm run test:hub-i18n
npm run test:dicts
npm run test:plugin
npm run test:hub-launcher
npm run test:fast-asar
npm run test:maintenance
npm run test:adapt
npm run test:asar
npm run test:security
npm run test:workshop-privacy
npm run test:desktop-wallpaper-privacy
npm run test:pre-commit                      # 只在改了 .githooks 或护栏脚本时需要
node tools/theme_studio_v2_regression.mjs   # 不在 package.json 里，要手动跑
node tools/audit_harness_compat.mjs --json
```

2026-12-08 在 `main`（`64af1ff`）上全部通过，审计结果 `COMPATIBLE`。

`test:hub-i18n` 的检查项：

- 三语 key 和占位符对齐；英文无中文；繁中无简体专用字。
- 语言推导顺序正确。
- 模板默认文字等于 `zh-CN` 值，且模板没有未登记的中文。
- `hub.js` 和 `hub_i18n.js` 能被解析。
- `hub.js` 注释外没有中文。
- 词典里没有闲置的 key（`error.*` 除外）。
- 带 `error:` 的服务端 `code` 都有翻译。
- CLI 帮助三语参数一致，且每个参数都被实际读取。

门禁全绿不等于界面正确。改了界面要实际打开选择库，并切换 `简 / 繁 / EN` 看一遍。

## 7. 待办（按优先级）

1. **重注入并实机确认**：从主检出重注入一次，让 `a0f88b3`、`cc014f0` 进入客户端（需用户同意，会关掉并重启客户端）：`node localization_engine.js --wallpaper --enable theme-studio --confirm-unverified-baseline --close-app`，之后用 `node tools/check_harness_update.mjs --json` 确认 `localized: true`。然后请用户确认光条和“/”菜单的手感（A/B 数据见 [COMPOSER_BEAM_PERF.md](COMPOSER_BEAM_PERF.md) 第 4.1 节）。
2. **审查记录**：合并后由 DeepSeek 做过一轮审查，发现项已在 `a0f88b3`、`cc014f0` 修复。审查报告不在仓库里，要留档就补到 `docs/`。
3. **第 3 期：空状态与上手体验**（主要改 `hub.js` 和模板，最好在 Codex 合并之后做）：
   - 区分四种状态，各给下一步：会话失效、扫描失败、零壁纸（引导安装 Wallpaper Engine、订阅、刷新）、搜索无结果。
   - 「应用」拆成「应用并重启」（二次确认）和「仅保存，下次启动生效」（`autoRestart: false`，服务端已支持）。
   - 抽屉打开时盖住顶栏语言切换器（`#drawer` 全高 `z-50`）。
   - 卡片改用 `button` 语义；Esc 关闭抽屉；当前生效的壁纸置顶。
   - 「仅缩略图」标注和本地图片/视频导入要等 `codex/wallpaper-apply-integration` 合入后再做。
4. **第 4 期**：按第 3 节方案 A 实现 Studio 入口，改 `plugins/theme-studio` 和 `plugins/wallpaper-hub-launcher/renderer.js`。UI 定位改动必须实机截图验证（HANDOFF.md 第 4 节第 11 条）。

## 8. 合并后的收尾

1. ~~从 `main` 重注入~~：已完成，安装记录的 `launcher.hubDir` 已指回主检出（还差一次补注入，见第 7 节第 1 条）。
2. `claude/hub-i18n` 和光条修复的 worktree、分支已经没有独有内容，可以删除（删除前问用户）。
3. 删除主检出根目录未跟踪的临时文件：`HANDOFF_CLAUDE_POINTER.md`、`MERGE_REQUEST_GLOW_FIX.md`、`glow-fix-composer-card.patch`（删除前问用户）。
4. 第 3、4 期开工时，把本文第 7 节剩余待办挪进 HANDOFF.md 或新的交接文档，本文可以归档。
