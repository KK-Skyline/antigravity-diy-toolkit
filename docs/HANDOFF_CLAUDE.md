# Claude 交接：三语适配与产品体验改造（给 Antigravity / Codex 接手用）

> 写于 2026-12-05。如果你是 Antigravity 智能体或 Codex，从零接手本项目，先读本文，再读 [AGENTS.md](../AGENTS.md) 与 [HANDOFF.md](../HANDOFF.md)。本文只记录这轮改造的现状、决定和待办，不重复仓库规则。

## 1. 先确认三件事

1. **工作在哪里**：本轮改动全部在分支 `claude/hub-i18n` 上（用 `git worktree list` 找到它的检出位置）。主检出可能有用户自己未提交的改动，不要动。本机的具体路径写在主检出根目录未跟踪的 `HANDOFF_CLAUDE_POINTER.md` 里。
2. **用户的客户端从哪里注入**：安装记录里的 `launcher.hubDir` 指向执行安装的那个检出，客户端顶栏「壁纸」按钮会从那里拉起选择库。如果用户是从 `claude/hub-i18n` 的 worktree 注入的，**合并进 `main` 之前不要删除那个 worktree**；合并后从 `main` 用同样的参数重新注入一次（例如 `node localization_engine.js --wallpaper --enable theme-studio --confirm-unverified-baseline --close-app`，需用户确认），入口就会指回主检出。
3. **客户端版本**：写作时实机是 Antigravity 2.38.0，比仓库验证过的 2.36.0 新；`node tools/audit_harness_compat.mjs --json` 结果是 `COMPATIBLE`，所以重注入需要 `--confirm-unverified-baseline`。

## 2. 已完成

### 第 1 期：壁纸选择库三语（已提交 `d04399a`）

| 文件 | 作用 |
| --- | --- |
| `hub_i18n.js` | `HUB_LOCALES` 三语词典（`zh-CN` / `zh-TW` / `en`）、语言推导、`t()`、`apply()`、语言切换器 |
| `hub_i18n.css` | 顶栏 `简 / 繁 / EN` 切换器样式；不放进编译产物 `hub.css` |
| `wallpaper_hub_server.js` | 模板节点加 `data-i18n*` 属性；`<html data-install-locale>`；静态白名单改为 `HUB_STATIC_FILES` |
| `hub.js` | 只把文案字面量换成 `t()`；服务端错误按响应 `code` 映射 |
| `localization_engine.js` | 安装记录新增 `uiLocale`（`en` / `zh-CN` / `zh-TW`） |
| `tools/hub_i18n_regression.mjs` | `npm run test:hub-i18n` 门禁 |

语言推导顺序：用户在选择库里手动选过的语言（`localStorage['ag.hub.locale']`）→ 安装记录里的 `uiLocale` → 浏览器语言 → 英文。

### 第 2 期：周边三语（本次改动，见分支最新提交或工作区）

- `plugins/wallpaper-hub-launcher/labels.js`：launcher 文案抽成三语表，英文也写全 `messages`；`tools/wallpaper_hub_launcher_regression.mjs` 校验三语 key 对齐。
- `core/cli_help.js`：`node localization_engine.js --help` 三语输出（`--lang`、`--tw`、`--only-skin` 或系统语言决定语言），在任何安装逻辑之前退出。
- 脚本：
  - `双击安装繁体中文.bat` 的提示原本是简体，且是 GBK 编码，在繁中系统（代码页 950）上会乱码；已改为繁体文字 + UTF-8 + `chcp 65001`。
  - 新增 `雙擊開啟-桌布選擇庫.bat`、`雙擊換膚-連動桌布引擎(繁體中文).bat`、`Open Wallpaper Hub.bat`、`Install Skin + Wallpaper (English UI).bat`、`Restore Official Antigravity.bat/.command`。
  - `双击打开-壁纸选择库.bat` 统一名称为「壁纸选择库」，修正错字「零重力」，保留 GBK 编码。
- README：新增 `README_EN.md`；`README_TW.md` 按 `README.md` 新结构重写；三份顶部互跳导航；三份都加了「词典维护与已知限制」一节。

## 3. 已定的设计决定

- **命名**：简中「壁纸选择库」、繁中「桌布選擇庫」、英文「Wallpaper Hub」，与客户端按钮和菜单一致。不要再用「壁纸控制中心」。
- **不改会话协议**：启动 URL 的 hash 被安全测试断言为 `^#launch=[a-f0-9]{64}$`，所以安装语言走安装记录的 `uiLocale`，而不是 URL 参数。
- **繁中用词**：桌布、套用、重設、重新整理、模糊度、飽和度、對比、連接埠、用戶端、工作坊。
- **Modern UI Studio 归宿（用户已同意方案 A，待第 4 期实现）**：不加常驻悬浮胶囊；复用已验收的顶栏胶囊，改为「外观 / 外觀 / Appearance」轻菜单，里面两项：「快速外观」（客户端内约 320px 弹层，放风格、动效、季节动效开关、光学边框开关、音效，可实时预览）和「打开壁纸库…」。低频的持久参数放进选择库新增的「外观」页。理由：主题状态在客户端的 `localStorage`，选择库是另一个源、另一个进程，在选择库里改主题无法实时预览。

## 4. 待办（按优先级）

1. **独立审查**：第 1、2 期还没有由未参与编写的审查者独立验证。宣布可发布前需要做。
2. **第 3 期：空状态与上手体验**（主要改 `hub.js` 和模板）
   - 区分四种状态，各给出下一步：会话失效、扫描失败、零壁纸（引导安装 Wallpaper Engine、订阅、刷新）、搜索无结果。
   - 「应用」拆成「应用并重启」（二次确认）和「仅保存，下次启动生效」（`autoRestart: false`，服务端已支持）。
   - 抽屉打开时会盖住顶栏的语言切换器（`#drawer` 全高 `z-50`），需要调整。
   - 卡片改成 `button` 语义；按 Esc 关闭抽屉；当前生效的壁纸置顶。
   - 「仅缩略图」提前标注和本地图片/视频导入需要后端字段，等 Codex 的 `wallpaper-apply-integration` 合入后再做。
3. **第 4 期**：按第 3 节方案 A 实现 Studio 入口，改 `plugins/theme-studio` 和 `plugins/wallpaper-hub-launcher/renderer.js`。UI 定位改动必须实机截图验证（见 HANDOFF.md 第 4 节第 11 条）。
4. **子任务**：鼠标悬停在提示词框时光条动画卡顿。已安排给单独的 Claude 会话（分支名含 `composer-beam-stutter`，基于 `main`），只改 `plugins/theme-studio/`，与本分支没有文件冲突。

## 5. 与 Codex 性能分支合并

Codex 的 hub 预览/扫描提速改动尚未提交（在 `codex/hub-preview-performance` 等 worktree 的工作区里），会大幅改写 `hub.js`、`wallpaper_hub_server.js`、`hub.css` 和 `core/wallpaper_paths.js`。合并时：

1. 冲突时以 Codex 的数据流、扫描、缓存和预览逻辑为准。
2. 再把本分支的两类改动重新套上去：模板上的 `data-i18n*` 属性，以及 `hub.js` 里把字面量换成 `t()`。`hub_i18n.js` 和 `hub_i18n.css` 是新文件，不会冲突。
3. 运行 `npm run test:hub-i18n`。它会列出 Codex 新增、尚未登记的中文文案（例如「预览加载失败」），以及缺翻译的服务端 `code`；把这些补进 `HUB_LOCALES` 三种语言，直到通过。
4. 如果 Codex 重新生成了 `hub.css`，不受影响：切换器样式在 `hub_i18n.css` 里。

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
node tools/audit_harness_compat.mjs --json
```

Claude Code 的项目规则在 [CLAUDE.md](../CLAUDE.md) 和 [.claude/rules/wallpaper-hub-merge.md](../.claude/rules/wallpaper-hub-merge.md)。如果你不是 Claude，把它们当作参考约定阅读即可。
