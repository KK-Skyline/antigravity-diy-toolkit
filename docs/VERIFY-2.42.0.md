# Antigravity 2.42.0 更新核验与重注入记录

> 2026-12-18（America/Los_Angeles）晚。本页记录 2.42.0 这次自动更新后的核验、重注入和实测边界，给后面接手的 Agent 看。
> 2.41.3 的功能验收范围见 [开发交接](../HANDOFF.md)，这些结论不自动适用于 2.42.0。

## 发生了什么

- 19:52 Antigravity 自动更新 2.41.3 → 2.42.0。更新包覆盖 `app.asar`，注入的汉化、壁纸、主题全部消失（界面回英文）。
- 更新后的 `app.asar` 是官方 2.42.0 原版：8,260,069 B，SHA-256 `BBF8E02CFD449CE29EA0F3276DFC536150321EA5C385BF1D95A436A464961D05`（mtime 2026-12-17 13:09:20）。`check_harness_update.mjs`：installed 2.42.0，`localized: false`，`needsMaintenance: true`。
- 官方 changelog（https://antigravity.google/docs/changelog/ ，v2.42.0，December 17, 2026）：17 improvements、21 fixes。与注入面相关的有：设置拆成 Preferences / Agent / System 三段；浏览器选择器 Add to Chat；图片预览触控板捏合缩放；定时自动化交互卡片；插件 Needs review 与本地 shell hooks 启用确认框。未提主进程 hook、tray、menu、debugConsole 结构变更。新增 UI 文案可能没进现有词典。

## 只读核验（未改仓库代码）

- `node tools/check_harness_update.mjs --json` → installed 2.42.0（localized false）。
- `node tools/audit_harness_compat.mjs --json` → verdict `COMPATIBLE`，auditedVersion 2.42.0，source live-asar；anchors：14 pass / 0 failed / 0 optionalSkipped；sandboxModes：default-i18n、wallpaper-full、skin-only 全 PASS；reasons []。未传 `--cdp`，`cdp.status` 为 `skipped`。
- 结论：不需要适配代码，以官方 2.42.0 为新基线重注入即可。

## 重注入

在仓库根目录（Antigravity 已退出，0 个进程）执行：

```powershell
node localization_engine.js --wallpaper --confirm-unverified-baseline
```

- 基线备份目录：`%LOCALAPPDATA%\antigravity2-cn\baselines\<安装路径哈希前16位>\`（官方 2.42.0 原版）。
- 注入后 `app.asar`：10,323,991 B，SHA-256 `0B519CFCC5A5C46D4730BD38C2E1D5F71CC66D476FE46E0EA4EC02AC38875E17`（mtime 2026-12-18 21:42:22）。
- `check_harness_update.mjs` 此时报 `localized: true`，version 2.42.0。
- 本仓 `harness_compat.json` 的 `lastVerifiedVersion` 已升到 2.42.0（`lastVerifiedDate` 2026-12-18），`verifiedHistory` 追加了 2.42.0 条；`needsMaintenance` 因此回到 false。以后升级仍按 [docs/SELF_ITERATION_RUNBOOK.md](SELF_ITERATION_RUNBOOK.md) 先审计、再升这个字段。

## 启动后的实机观察

- 21:42:34 启动（DSH 的 shell 里要先清掉 `ELECTRON_RUN_AS_NODE`）。`main.log` 有 `Starting app (v2.42.0)`，随后自动更新检查报 Up to date (2.42.0)。
- 截图确认：中文界面回来（「新建对话 / 自动化 / 插件 / 壁纸 / 设置」等），侧栏壁纸入口、右下可读性 ◐、主题样式都在。
- `wallpaper64` 进程存在（1 个）；画面里的紫色场景壁纸在动：相隔 1.5 s 的两张截图 SHA-256 不同，人物眼睛有开合。
- 启动到 21:43 的 main.log 没有新的 warn/error 行。

## 边界（没验证的）

- 这次没有改代码，也没有重跑全量回归；静态锚点 + 三模式沙箱 + 启动后截图观察，没有 `--cdp` 运行时探针。
- 2.42.0 的新 UI 文案（设置分段、插件审核确认等）没有逐条核，可能仍有英文漏翻。
- 没有在 2.42.0 上复测 2.41.3 的快速最小化/恢复短空窗、原生预览、首次选源、长时浸泡、多显示器或其他平台。2.41.3 的验收哈希 `27B40E9E…` 只属于 2.41.3。
- 2.42.0 之后若再自动更新：先跑 `node tools/check_harness_update.mjs --remote --json` 和 `node tools/audit_harness_compat.mjs --cdp --json`，按 [AGENTS.md](../AGENTS.md) 走；新官方包需要重新 `--confirm-unverified-baseline` 建基线。

## 关联

- 本仓：[HANDOFF.md](../HANDOFF.md) · [docs/SELF_ITERATION_RUNBOOK.md](SELF_ITERATION_RUNBOOK.md) · [AGENTS.md](../AGENTS.md)

## 壁纸入口直达选关（2026-12-19 凌晨）

- 点客户端「壁纸」后不再先出现「壁纸选择库」管理页或「壁纸库 · 候选」选择器。`core/hub_session.js` 的 `hubLaunchURL` 改为 `origin + '/candidates/b-select.html#launch=' + ticket`；`wallpaper_hub_server.js` 的 `/` 与 `/index.html` 改为 302 到 `/candidates/b-select.html`。旧 `index.html`、`picker.html` 已删，`b-select.html` 去掉「壁纸管理」链接；其它候选页（a-gallery、b2-type、c-projector、d-obsidian）文件保留为设计原型，正式 Hub 对它们返回 404；旧管理页的 hub.js、hub.css、hub_i18n.js、hub_i18n.css 在 `/library` 的旧管理页模板里引用（2026-12-19 起重新开放为「进入壁纸库」落点，见下节）。
- `design/hub-redesign/shared/kit.js` 的 `hubFetch` 在首次调用时用 `redeemLaunchTicket()` 把 hash 里的一次性票据换成该标签页的 sessionStorage 会话并清掉 hash。真实浏览器开着「超清」时，超清预热会同时发 `hubFetch('/api/preview-hd/warm')`；两次调用必须共用同一次兑换（`launchRedemption` 单飞 Promise；同一页后续调用共享这次结果，失败时共用同一个具体错误、不再兑换新票据，按提示重新点客户端取得新票据），否则后到的调用看到 hash 已清、会话未写入，会报「还没有壁纸库会话」并把页面卡在「正在读取壁纸库…」。
- 2026-12-19 02:12 重注入后的 `app.asar`：10,324,242 B，SHA-256 `994302BF546A51831A28BE7AF5BED3262DC1DA0722EF32F1E87FC451F104B0EC`。此前 2.42.0 的 `0B519CFC…75E17` 为本次入口改动前的本机备份。
- 独立复核（未参与编写）对照 HEAD `1f97588` 的 diff 审阅并复跑 F08 4/4、wallpaper_hub_launcher、security、hub_i18n 全过后最终判 `clean`；前轮 3 个 P2（失败语义措辞、README 对旧静态资产的描述、原型错误提示）已修正。边界：POST 未设应用层超时；`replaceState` 极端异常未包装成 HubError；真实 Edge 成功截图在最后的文案/死代码调整之前，成功路径逻辑未变。

## 选关页左上角「进入壁纸库」（2026-12-19）

> 下列指纹及实机观察对应当时的选关页。后续提交前复核增加了启动降级和回归用例，未沿用旧截图证明新分支。标签页存储不可用或 WebGL 初始化失败时，由同源管理页接手未兑换的启动片段。超清预热延至选关渲染器初始化后，防止提前消耗票据。

- 需求：点「壁纸」直达 B 游戏选关后，左上角仍能回最初的「壁纸选择库」（不是候选页）。
- `design/hub-redesign/b-select.js` 的 `topPanel`（Panel 宽 760→860）最左画了 hover 可点的胶囊「← 进入壁纸库」，并注册 `p.region(..., { key: 'library', onClick: () => { location.href = '/library'; } })`。
- `wallpaper_hub_server.js` 新增 `GET /library` → 200 `renderDashboardHtml(installedUiLocale())` + `Cache-Control: no-store`；`/`、`/index.html` 仍是 302 到 b-select。旧管理页右上的「壁纸选关」仍是原来的 `<a href="/candidates/b-select.html">`，同标签页的 sessionStorage 会话继续有效，所以能回去。
- 测试：`tools/first_apply_regression.mjs` F08 增加 `/library` 200、CSP（script-src 'self'）、标题「壁纸选择库」、引 `/hub.js`、`/hub.css` 与旧页回选关链接；stage JS 断言「进入壁纸库」与 `location.href = '/library'`。`security_regression.js` 增加 `/library` 200、CSP `frame-ancestors 'none'`、`X-Frame-Options: DENY`、坏 Host 403。在干净副本（wallpaper_config.json 取 HEAD、enabled=false）里：F08 4/4，`node --test tools/first_apply_regression.mjs` **74/74**（299,371 ms），`security_regression` PASS。
- 实机从客户端侧栏「壁纸」进入选关，再点「进入壁纸库」抵达管理页。无头 Edge 补测同一标签页往返，返回选关后目录请求成功。实机回程时窗口被遮挡，未取得可判读的回程截图。
- 独立复核（另起未参与编写者）：对着实际路由与 diff 验证，并另用 CDP 在新 profile 的 screen 坐标 (182,32) 发 pointermove/mousedown/mouseup，地址真的变成 `/library`（标题「壁纸选择库 · Antigravity」）；F08 4/4、security PASS、74/74 日志核对一致。它指出 1 个 P2：`proto_server.mjs` 的原型预览没有 `/library`，显示胶囊必 404。已修：胶囊整段包进 `if (REAL_HUB) { ... }`（只在正式 Hub 显示，原型预览保持原左上角），F08 加静态断言；复跑 F08 4/4。b-select.js 最终 sha256 `9FC93CC0B4BBF46EB52E0BE2926C38AC47B5C3B3076C559968488B3ED8BD351A`（35,334 B），first_apply 测试 `51E53325518C91A82E0081C3C9D324267EA0F16EA2436AB8275CA16C98B28644`。
- 本轮不需要重打 asar（server 与 design 都是磁盘直读）；当前安装的 asar 仍是 `994302BF…B0EC`。边界：真机回程截图受前台窗口影响未取到，由 headless CDP 补证；roundtrip 截图是 750×485 视口，只能证明往返状态与 923 条数据、不能证明窄屏无布局回归（1680×1003 的实机截图没有重叠）。
