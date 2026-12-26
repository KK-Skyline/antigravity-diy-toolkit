# Antigravity DIY Toolkit — 版本更新自迭代维护 Runbook

- **模式 A（默认）** 在本地检测版本、核验兼容性、修复并回归。无需 GitHub 写权限或 `gh` 登录。重注入由用户手动执行。
- **模式 B（维护者）** 在独立工作树中适配，经独立强模型审查、Draft PR 和双平台 CI 后合入 `main`，再验证合并提交。提交、推送、发 PR、合并和清理分别遵守授权范围。两种模式对外分享前都要脱敏。

---

## 一、触发入口

### 1.1 本地只读自检（所有用户通用）
```bash
npm run check:update
npm run audit:harness
```

### 1.2 普通用户一键自救提示词（无需 `gh` / 无需仓库写权限）
打开本项目目录后，直接把下面这句话发给你的 AI 编程助手（Antigravity / Claude Code / Cursor / Codex，仓库根目录已有 `AGENTS.md` 会自动引导）：
```text
Antigravity 刚更新了，请按 AGENTS.md 和 docs/SELF_ITERATION_RUNBOOK.md 的「模式 A（普通用户本地自救）」帮我检测新版本兼容性；如果兼容就给我重注入命令，如果有钩子或样式失效请先在本地修复并跑通全部回归测试，不要杀掉我当前运行中的客户端。
```

### 1.3 仓库维护者一键自迭代 `/goal` 提示词模板（模式 B）
```text
/goal 请严格按照 docs/SELF_ITERATION_RUNBOOK.md 执行一次 Antigravity 新版本自迭代维护：
1. 在独立 git worktree 中操作，绝不触碰主工作区未暂存文件；
2. 操作仓库的 gh 命令显式带 -R <origin-owner>/<origin-repo>；
3. 若需要修改并合入，必须调用独立只读强模型（Model: "pro"，最低不低于强模型 Medium 档位）完成绑定 HEAD SHA 的 Code Review APPROVE（无法调用时 Fail Closed 停在 Draft PR）；
4. 严禁在 PR 标题、正文、commit 或日志摘要中泄漏本地路径（`C:\Users\`、`/Users/`、`/home/`、`AppData`、`Temp`）、用户名、主机名、未脱敏 `asarPath`/`updateYmlPath`、原始 `cdp.reason` 或未经人工审阅的 `untranslatedCandidates`；
5. 绝不杀掉运行中的 Antigravity 客户端，也不自动重注入本机。
```

### 1.4 五条隐私脱敏铁律
1. **本地路径默认脱敏**：面向 Agent/CI 的 `--json` 输出与异常消息默认将 `LOCALAPPDATA` / `APPDATA` / `os.tmpdir()` / `os.homedir()` 前缀替换为 `<LOCALAPPDATA>` / `<APPDATA>` / `<TMPDIR>` / `<HOME>`（仅 `--include-paths` 时保留原路径）。
2. **子进程异常不透传命令行**：捕获 `execFileSync` 报错写入 JSON（如 `cdp.reason`、`sandboxModes[].error`）时只提取精简原因/退出码并过路径脱敏，严禁写入 `Command failed: <node> <tempWorktree>\...`。
3. **公开 PR 零隐私自检门禁**：PR 标题、正文与 commit 信息发布前必须过脱敏正则检查，严禁出现 `C:\Users\`、`/Users/`、`/home/`、`AppData`、`Temp`、本机用户名、主机名、未脱敏 `asarPath`/`updateYmlPath`、原始 `cdp.reason` 与未经人工审阅的 `untranslatedCandidates`。
4. **个人配置强制排除**。按 Step 4 检查暂存区和提交。根目录的 `wallpaper_config.json` 是已跟踪的旧配置，`.gitignore` 无法屏蔽它的改动。
5. **CDP 采集宁缺毋滥**：UI 词条探针过滤必须拦截带后缀的文件名 token（如 `notes.txt (Edited)`）以及单引号/双引号/反引号包裹的片段。

---

## 二、标准执行步骤

### Step 0 — 版本检测（主仓库只读预检）
在主仓库根目录先以只读模式执行版本检测（绝不修改任何文件或提前创建分支/worktree）：
```bash
node tools/check_harness_update.mjs --remote --json
```
- `needsMaintenance` 表示检测到的目标版本高于仓库验证版本。`--fail-on-update` 在这种情况下返回 `10`。若 `semverDiff` 为 `unknown` 或远端查询失败，报告缺失信息，不能据此宣称客户端已是最新。若以后接入定时巡检，也要检查 JSON 中的远端状态。
- 无需适配时报告比较结果后退出。需要适配但 `canAuditLocally` 为假时，先取得新版归档。仅在两项均为真时进入 Step 1，按 `installed.version` 核验。若 `localInstallOutdated` 为真，更高的远端版本仍待验证。

### Step 1 — 远端解析与隔离 Worktree
1. 用 `git remote get-url origin` 核对目标，将解析出的 `owner/repo` 赋给 `REPO`。仓库操作显式传入 `-R "$REPO"`，防止误用其他远端。
2. 执行 `gh auth status` 和 `git fetch origin main`。
3. 令 `BRANCH=auto/adapt-antigravity-<version>`，用 Step 0 的版本替换占位符。先查 `gh pr list -R "$REPO" --head "$BRANCH" --state open`。已有 PR（含草稿）时立即停止并通知用户。同名分支先核对归属，不覆盖已有工作。
4. 在系统临时目录选取未占用路径 `WORKTREE`，从 `origin/main` 建立工作树，再按 [HANDOFF](../HANDOFF.md#3-常用开发与调试命令) 准备依赖。
   ```bash
   git worktree add -b "$BRANCH" "$WORKTREE" origin/main &&
   cd "$WORKTREE"
   ```

### Step 2 — 官方更新日志核验
检索 `https://antigravity.google/changelog`（覆盖 `repoVerifiedVersion..auditedVersion`），提炼涉及主进程、菜单/托盘、DevTools、Shell/Sheet CSS、内置浏览器及新增 UI 文案的变化。

### Step 3 — Harness 兼容核验
执行：
```bash
node tools/audit_harness_compat.mjs --cdp --json
```
- 核验全部静态锚点（`anchors`）、3 模式沙箱 E2E（`default-i18n`、`wallpaper-full`、`skin-only`）和可选 CDP 探针。按 [AGENTS.md](../AGENTS.md) 区分已核验与未运行的检查。
- 严禁把未经人工审阅的 `cdp.untranslatedCandidates` 原文直接粘贴进 PR 正文。

### Step 4 — 最小适配修复与本地全量验证
1. 若 `verdict === "NEEDS_ADAPTATION"`：最小精确修复受影响的 `plugins/*`、`theme-acrylic.css` 或词典（简体改 `plugins/i18n-zh/vendor/antigravity-cn-community/src/dictionary.js`，繁体改 `dicts_tw/*.json`；若动到根目录旧 `dicts/` 则保持与 `dicts_tw/` 键对齐），并补充回归断言。
2. 复核 Step 3，确认 `COMPATIBLE` 且退出码为 `0` 后，才可将 `harness_compat.json` 的 `lastVerifiedVersion` 更新为实测的 `auditedVersion`，同步 `lastVerifiedDate` 和 `verifiedHistory`，按实际验证范围同步 `README.md`、`README_TW.md`、`README_EN.md` 和 `HANDOFF.md`，单列未验证的实机行为。
3. 运行 [HANDOFF.md 的全套本地回归](../HANDOFF.md#3-常用开发与调试命令)，并对改动的 JavaScript 文件运行 `node --check`。保留正在运行的 Wallpaper Hub。
4. 逐文件 `git add -- <files>`，禁止全量暂存。提交前检查 `git diff --cached --name-only` 和 `git diff --cached --check`，获准提交后再查 `git diff --name-only origin/main...HEAD`。两份清单均不得包含 `wallpaper_config.json`、`last_good_wallpaper.json`、`plugins.config.json` 或 `_backup_before_*`。核对工作树与已测版本一致，将 `HEAD_SHA=$(git rev-parse HEAD)` 交给审查者。

### Step 5 — 独立只读强模型 Code Review（强制 `Model: "pro"` + SHA 绑定 + Fail Closed）
1. 调用 `invoke_subagent`，强制传入：
   - `TypeName: "research"`
   - `Role: "Adversarial Code Reviewer"`
   - `Model: "pro"`（最低不得低于**强模型 Medium 档位**；严禁使用 `flash` / `flash_lite`，严禁省略 `Model` 默认 `inherit`）
2. **Fail Closed**：若当前环境无法调用 `invoke_subagent` 或无法启动 `Model: "pro"`，**立即中止自动合入，严禁自审放行**。获准推送和开 PR 时只建草稿，如实标明未审查。
3. 审查报告必须给出明确 `APPROVE` 或 `REQUEST_CHANGES`，以及被审查的 `Reviewed Commit SHA`。
4. 若为 `REQUEST_CHANGES`：修完所有 `[CRITICAL]` / `[HIGH]` / `[MEDIUM]` 问题后发回同一审查子智能体复审（**最多 2 轮**；2 轮后仍未 `APPROVE` 则停在草稿）。

### 双平台 CI

[工作流](../.github/workflows/ci.yml) 在指向 `main` 的 PR，以及向 `main`、`fix/**`、`feat/**`、`perf/**`、`auto/**` 的推送上触发。同一分支可能有两次运行，核对事件、分支、提交和运行编号。PR 检出合并预览，分支推送成功不能替代 PR 检查。若 `main` 已前进，从检出日志核对预览提交的父提交。重跑旧记录不会更新合并基线。

- 两个平台分别运行 `regressions`（Node 文件并发度 3，随后运行 Python 隐私回归）和 `first apply`。每批 3 个独立进程，Ubuntu 3 批共 9 片，Windows 5 批共 15 片。复现方法见[首次应用回归](FIRST_APPLY.md#本地回归)。
- 后台检出与环境准备并行。媒体依赖在运行器临时目录安装。排查启动失败时先看 `Wait for checkout` 和 `Wait for image and video dependencies`。前者在 `npm ci` 前完成，后者在测试前完成。检出完成前不能依赖仓库锁文件初始化 npm 缓存。
- 每次核验都要求同一次运行完成且成功，`Test (ubuntu-latest, Node 22.12.0)` 和 `Test (windows-latest, Node 22.12.0)` 的 `conclusion` 都为 `success`。两项在 `ubuntu-slim` 汇总各自平台的结果。常规回归或任一分片任务失败、跳过、取消都不能放行。

### Step 6 — 推送与 PR 核验

1. 确认 `HEAD_SHA` 与 Step 5 的 `Reviewed Commit SHA` 一致。PR 正文保留脱敏的 Changelog、Audit、Test 摘要和 **Review Attestation**（Reviewer Model、Subagent ID、Reviewed Commit SHA、Verdict）。发布前按 1.4 对标题、正文和提交信息做脱敏正则自检，尤其检查 `C:\\Users\\` 等路径。
2. 将脱敏后的标题和正文分别赋给 `TITLE` 和 `BODY`。用 Bash 推送并创建草稿。
   ```bash
   git push -u origin "$BRANCH" &&
   gh pr create -R "$REPO" --draft --base main --head "$BRANCH" --title "$TITLE" --body "$BODY"
   ```
3. 将新建 PR 的编号赋给 `PR`，再查询合并预览。
   ```bash
   gh pr view "$PR" -R "$REPO" --json baseRefName,headRefOid,isDraft
   gh run list -R "$REPO" --workflow ci.yml --event pull_request --branch "$BRANCH" --commit "$HEAD_SHA" --json databaseId,headSha,status,conclusion,event
   ```
   核对目标为 `main`、`headRefOid` 等于 `HEAD_SHA`。从该 PR 的检查链接确认对应的 CI 运行，将 `databaseId` 赋给 `RUN_ID`。尚未出现时等待，不得用旧结果补位。
   ```bash
   gh run watch "$RUN_ID" -R "$REPO" --exit-status
   gh run view "$RUN_ID" -R "$REPO" --json event,headBranch,headSha,status,conclusion,jobs
   ```
4. 按[双平台 CI](#双平台-ci)核验。失败时用 `gh run view "$RUN_ID" -R "$REPO" --log-failed` 排查，最多一轮修复提交。新提交作废旧批准，重做 Step 4、5，推送到原 PR 后按 Step 6 第 3 项复核，强模型审查合计上限 3 次。仍未通过则保留草稿并汇报。

### Step 7 — 合入与主线复核

仅在获准合入、强模型对同一 SHA 给出 `APPROVE`、双平台检查通过后执行。合入前再核对 PR 提交和检查状态。发生冲突时用 `gh pr ready "$PR" -R "$REPO" --undo` 恢复草稿并通知维护者。

```bash
gh pr ready "$PR" -R "$REPO" &&
gh pr merge "$PR" -R "$REPO" --merge --match-head-commit "$HEAD_SHA"
```

确认 PR 已合并，使用实际合并提交查询 `main`，避免误读随后推送的版本。

```bash
MERGE_SHA=$(gh pr view "$PR" -R "$REPO" --json mergeCommit --jq '.mergeCommit.oid // empty')
test -n "$MERGE_SHA" && gh run list -R "$REPO" --workflow ci.yml --event push --branch main --commit "$MERGE_SHA" --json databaseId,headSha,status,conclusion,event
```

用新的运行编号重复 Step 6 的监控和双平台核验。失败或结果未明时停止后续合入并报告。汇报 PR、合并提交和 CI 链接。实机重注入由用户按 [AGENTS.md](../AGENTS.md) 手动执行，不自动关闭客户端。

清理前回到主仓库，确认授权、合并状态、工作树干净且无独有内容。只移除本次的临时工作树和获准删除的分支。不要在工作树中用 `--delete-branch`，保留未合入的草稿和核验资料。
