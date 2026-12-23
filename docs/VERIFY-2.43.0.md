# Antigravity 2.43.0 兼容审计与重注入记录

> 2026-12-22（America/Los_Angeles）。本页记录 Windows Antigravity `2.43.0` 的只读兼容审计、重注入结果与未验证边界，供后续维护者核对。
> 上一版 `2.42.0` 的记录见 [VERIFY-2.42.0.md](VERIFY-2.42.0.md)，其验收哈希不自动适用于 `2.43.0`。

## 只读兼容审计

在 `D:\antigravity2-cn`（仓库工作区）执行只读检查：

- `node tools/check_harness_update.mjs --json`
  - `installed.found`: `true`，`installed.version`: `2.43.0`，`installed.localized`: `true`
  - 审计前 `repoVerifiedVersion`: `2.42.0`（`needsMaintenance`: `true`）
  - 审计前 `app.asar` SHA-256: `cb9464fe0b8930c327850d097f9b217e6c44fe2ec9603a9d976173e067da4681`
- `npm run audit:harness`
  - 结论：`COMPATIBLE`（版本 `2.43.0`，来源 `saved-baseline`）
  - 静态锚点：`14` 通过，`0` 失败，`0` 可选跳过
  - 沙箱模式：`default-i18n` PASS、`wallpaper-full` PASS、`skin-only` PASS
  - CDP 状态：`unavailable`（客户端未带 `--remote-debugging-port=9222` 启动）

## 重注入与实机观察

- 注入命令：`node localization_engine.js --wallpaper --close-app`（退出码 `0`，注入后自动重启客户端）。
- 注入后 `node tools/check_harness_update.mjs --json`：
  - **2026-12-22 22:13（阶段包）**：`version: "2.43.0"`、`localized: true`、`sha256: 723526b33c1e6a5efdbe5fb679e54e5b1a2b41e1171030f18fa40d706411071e`（居中 `min(1040px, 100%)`、`calc(100% - 236px)` → `calc(100% - 144px)` 阅读黑幕）。
  - **2026-12-22 22:48（`2719937` 正式包）**：`version: "2.43.0"`、`localized: true`、`needsMaintenance: false`、`sha256: c8a99f7622aa78c2da9621250e1c5ff9b55fd85b508930af7181ec982194f639`（居中 `min(1180px, 100%)`、`12%..88%`、`calc(100% - 156px)` → `calc(100% - 88px)` 阅读黑幕，含 `peek` 抽屉 `--ag-popover-bg` 修正与 `browser-hole` 墨色重置）。
- 用户在 `2.43.0` 实机窗口确认：
  - 居中 `::before` 阅读黑幕过渡连续、无 16px 分段栅格，底部输入舱亚克力模糊正常。
  - 左侧栏文字不再出现短暂全黑闪烁。
- `harness_compat.json` 的 `lastVerifiedVersion` 已更新为 `2.43.0`（`lastVerifiedDate`: `2026-12-22`），并在 `verifiedHistory` 追加 `2.43.0` 条目；`node tools/check_harness_update.mjs --json` 返回 `repoVerifiedVersion: "2.43.0"`、`needsMaintenance: false`。

## 边界（未验证项）

- 未在 `2.43.0` 上开启 `--cdp` 做运行时 DOM 探针。
- 未逐条比对 `2.43.0` 新增 UI 文案与当前固定到 `v2.42.0`（`79269b1`）的社区词典，新增条目可能仍有英文漏翻。
- 未在 `2.43.0` 上复测多显示器、macOS、长时浸泡、原生 Scene/Web 预览的极端缩放恢复或首次选源全链路。
- `2719937` 重注入后的客户端已自动重启完成（`sha256: c8a99f76…f639`），最终扩展黑幕（`min(1180px, 100%)`、`calc(100% - 156px)` → `calc(100% - 88px)`）与 `peek` 抽屉修正的实机肉眼复核待用户在当前重启后的窗口确认。

## 关联

- 本仓：[HANDOFF.md](../HANDOFF.md) · [VERIFY-2.42.0.md](VERIFY-2.42.0.md) · [SELF_ITERATION_RUNBOOK.md](SELF_ITERATION_RUNBOOK.md) · [AGENTS.md](../AGENTS.md)
