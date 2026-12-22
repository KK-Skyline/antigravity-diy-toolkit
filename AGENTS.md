# AGENTS.md — Antigravity 更新后自助诊断与适配指南

## 按需查阅设计规范

涉及提示词输入舱、其内部控件或直接打开的附件、命令、模型、遥测与权限浮层时，按需查阅 [输入舱设计规范](design/design.md) 的相关章节。复现深空黑曜输入舱时，用它核对设计参数与交互。新需求可以选用其中适合当前场景的内容，设计决定以当前用户要求、适用的组件约定和已批准的验收标准为准。其他界面按各自的需求与设计规范处理。

当用户表示 **Antigravity 客户端更新了**、**汉化或壁纸消失/失效了**，或要求**检查兼容性并修复**时，请直接按以下流程执行（无需 `gh` 登录或上游仓库写权限）：

## 1. 先跑只读诊断（绝不直接杀进程或修改本机 `app.asar`）
```bash
node tools/check_harness_update.mjs --remote --json
node tools/audit_harness_compat.mjs --cdp --json
```
- **若 `verdict === "COMPATIBLE"`**（绝大多数小版本更新仅覆盖了 `app.asar`，钩子未变）：
  - 无需修改仓库代码；直接告知用户新版本已兼容，并给出本机重注入命令（需先关闭 Antigravity）：
    - 汉化 + 壁纸：`node localization_engine.js --wallpaper --confirm-unverified-baseline`
    - 只要壁纸换肤：`node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline`
    - 只要简体汉化：`node localization_engine.js --confirm-unverified-baseline`
- **若 `verdict === "NEEDS_ADAPTATION"`**（新版改了主进程钩子、CSS 壳层或菜单/托盘结构）：
  1. 根据 `anchors.failed`、`sandboxModes` 错误与 `cdp` 结果，只修改受影响的 `plugins/*`、`theme-acrylic.css` 或词典（简体改 `plugins/i18n-zh/vendor/antigravity-cn-community/src/dictionary.js`，繁体改 `dicts_tw/*.json`；若涉及根目录旧 `dicts/`，保持与 `dicts_tw/` 键对齐）。
  2. 运行 [HANDOFF.md 的全套本地回归](HANDOFF.md#3-常用开发与调试命令)。`test:security` 在测试夹具上使用临时回环端口。保留正在运行的 Wallpaper Hub。
  3. 重跑 `node tools/audit_harness_compat.mjs --json`，确认 `verdict` 变为 `COMPATIBLE` 且退出码为 `0` 后，再给出上述本机重注入命令。

## 2. 硬性边界与隐私铁律
- **严禁**在后台自动杀掉用户正在使用的 Antigravity 客户端，也不要在未获明确确认时改写本机 `app.asar`。
- **严禁**新增第三方 npm 依赖或改动 `package-lock.json`；所有代码须兼容 Node `>=22.12.0`。
- **严禁**在任何公开 PR、Issue 或日志摘要中泄露本机绝对路径（`C:\Users\`、`/Users/`、`/home/`、`AppData`、`Temp`）、系统用户名、主机名、个人 `wallpaper_config.json`、`plugins.config.json`、`last_good_wallpaper.json` 或未经人工审阅的 `untranslatedCandidates`。
- 如需维护者全自动发 PR、强模型 Code Review 与双平台 CI 自动合入流程，见 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)。

## 3. 提交前护栏（零依赖原生 Git hook）
- `npm run hooks:install` 一次性把 `core.hooksPath` 指向 `.githooks`（只写本地 `.git/config`，不入库）。
- `.githooks/pre-commit` 在每次提交时读取**暂存区 blob**（不读工作树）：拦截禁止入库的路径（大小写与 `/`、`\` 变体一律规范化后匹配）与高置信度凭据（只报 `文件:行号 + 规则`，绝不回显行内容）、校验 `.bat`（UTF-8 / 无 BOM / CRLF / 首行 `@chcp 65001 >nul`，之后仍继续走凭据扫描）、对 `.js`/`.mjs` 跑 `node --check`，并按改动路径触发对应回归门禁。
- 路径到门禁的路由（`tools/pre_commit_guard.mjs` 的 `GUARD_ROUTES`，改这些文件前先看清会跑什么）：
  - `plugins/theme-studio/*`、`design/deep_obsidian_orbit.html`、`theme-acrylic.css`、`tools/theme_studio_v2_regression.mjs` → `node tools/theme_studio_v2_regression.mjs` + `npm run test:plugin`；
  - `plugins/readability-control/*`、`tools/readability_control_regression.mjs` → `npm run test:readability`；
  - `localization_engine.js`、`core/*`、`asar_transaction.mjs`、`asar_transaction_regression.mjs`、`tools/fast_asar_regression.mjs`、`tools/harness_maintenance_regression.mjs` → `npm run test:asar`、`test:fast-asar`、`test:maintenance`；
  - `plugins/<插件名>/plugin.json`、`tools/plugin_architecture_regression.mjs` → `npm run test:plugin`（`plugins/wallpaper-hub-launcher/*` 还会额外触发 `test:hub-i18n`、`test:hub-launcher`、`test:security`）；
  - `hub.js`、`hub_i18n.*`、`wallpaper_hub_server.js`、`core/cli_help.js`、`plugins/wallpaper-hub-launcher/*`、`tools/hub_i18n_regression.mjs`、`tools/wallpaper_hub_launcher_regression.mjs`、`security_regression.js` → `npm run test:hub-i18n`、`test:hub-launcher`、`test:security`；
  - `dicts/*`、`dicts_tw/*`、`tools/compare_dicts.js` → `npm run test:dicts`；
  - `.githooks/*`、`tools/pre_commit_guard.mjs`、`tools/pre_commit_guard_regression.mjs` → `npm run test:pre-commit`。
- 改动护栏本身后跑 `npm run test:pre-commit`；应急跳过门禁用 `PRE_COMMIT_SKIP_TESTS=1 git commit ...`（会打印醒目警告，别把它当常规做法）。
