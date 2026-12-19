# Antigravity Modern UI & Fluid Motion Studio (`theme-studio`)

本文档面向后续维护者与 Codex 会话，说明 `theme-studio` 插件当前的入口状态、底层配置方式以及已冻结的视觉与动效契约。

## 1. 前端配置入口隐藏状态与原因

- **当前状态**：`Modern UI Studio` 前端配置入口默认**隐藏**（`showSwitcher: false`）。
  - 不会向宿主页面挂载 `#ag-ui-studio-host` 悬浮胶囊与 Shadow DOM 面板。
  - 按下 `Ctrl+Alt+U`（macOS 为 `Cmd+Alt+U`）不会在 `showSwitcher: false` 时强行唤醒或挂载该面板。
  - 默认不在实机宿主输入舱注入「数据待接入」占位遥测按钮。
- **原因说明**：用户尚未最终敲定配置界面的交互与视觉设计方案。在 UI/UX 方案确定前，先将前端切换器隐藏，保持底层主题引擎、光学边框与交互反馈独立生效，避免未定型入口干扰宿主界面。

## 2. 底层配置参考（保留全部可配置能力）

虽然前端切换入口默认关闭，插件的全部样式、动效与光效能力依然完整保留，可通过以下方式配置与调试：

### 2.1 通过 `plugins.config.json` 配置

在仓库根目录的 `plugins.config.json` 中启用插件并写入 `settings["theme-studio"]`（字段由 `plugin.json` 的 `settingsSchema` 定义）：

```json
{
  "enabled": {
    "theme-studio": true
  },
  "settings": {
    "theme-studio": {
      "defaultStyle": "liquid-glass",
      "defaultMotion": "fluid",
      "showSwitcher": false,
      "bootSplash": true
    }
  }
}
```

各字段说明：

| 字段 | 类型 | 默认值 | 可选值 / 说明 |
| --- | --- | --- | --- |
| `defaultStyle` | `enum` | `"liquid-glass"` | `"liquid-glass"`、`"linear-graphite"`、`"nordic-paper"`、`"aurora-pulse"`、`"monolith-oled"`、`"prism-clay"`、`"native-baseline"` |
| `defaultMotion` | `enum` | `"fluid"` | `"fluid"`、`"snappy"`、`"playful"`、`"calm"` |
| `showSwitcher` | `boolean` | `false` | 控制是否挂载 `#ag-ui-studio-host` 悬浮切换器与 `Ctrl+Alt+U` 面板 |
| `bootSplash` | `boolean` | `true` | 控制是否在 `loadingOverlay.js` 注入冷启动引力光环动画 |

### 2.2 通过 `localStorage['ag.modernUiStudio.v1']` 持久化状态

`studio_runtime.js` 会读取并同步 `localStorage['ag.modernUiStudio.v1']` 中的运行时状态对象，并在 `<html>` 写入对应的 `data-ag-*` 属性与 CSS 变量（同时向调用方返回 `getState()` / `setState(patch)` 接口）：

- `style` / `motion`：主题风格与弹簧动效档位
- `material`：`auto` | `glass` | `solid`
- `appearance`：`system` | `dark` | `light`
- `radiusScale`：圆角倍率（`0.5` – `1.4`，默认 `1`）
- `glassIntensity`：玻璃强度（`0.4` – `1.6`，默认 `1`）
- `reactiveAura`：AI 状态流光开关（默认 `true`）
- `cursorGlow`：光标反光边开关（默认 `true`）
- `sfxTheme`：交互音效档位（`off` | `glass` | `mech` | `scifi`，默认 `off`）

### 2.3 未来 UI 原型阶段临时开启切换面板

后续重新设计配置 UI/UX 或进行本地原型验证时，可任选其一临时开启前端入口：

1. 在 `plugins.config.json` 中设置 `"showSwitcher": true` 后重新生成/部署注入；
2. 在直接调用运行时初始化函数时显式传入 `showSwitcher: true`（例如 `initModernUiStudio({ showSwitcher: true })`）。

> 注意：未明确恢复前端入口前，提交与集成默认仍应保持 `showSwitcher: false`。

## 3. 当前视觉与动效契约

> 输入舱边框的全部候选方案、现役版本与“边框上方白线”问题的根因和复现，见 [docs/COMPOSER_BORDER_CANDIDATES.md](../../docs/COMPOSER_BORDER_CANDIDATES.md)。

- **Prompt Composer 常驻 8 秒光学巡航边框**：`[data-ob-primary]` 提示词输入舱的光学巡航光斑保持常驻运行（8 秒顺时针等弧长圆角巡航），只要页面处于可见状态、当前样式不是 `native-baseline` 且系统未启用 `prefers-reduced-motion: reduce` 即持续驱动 `--ob-lx` / `--ob-ly`。`[data-ob-primary]` 与 `cursorGlow: false`、窗口失焦暂停（`data-ag-window-inactive="true"`）以及 `aurora-pulse` 聚焦叠层完全解耦。
- **输入舱上方常驻冬季飘雪动画**：`studio_runtime.js` 中的 `createHolidaySnowController()` 会在 `#antigravity.agentSidePanelInputBox` 卡片上方常驻挂载 `[data-testid="holiday-snow-overlay"]`（`<canvas aria-hidden="true">`，`left: -16px; top: -101px; height: 124px`，`pointer-events: none`、`data-ob-owned`、`translate="no"`），复刻 34 颗雪花飘落、圆角积雪脊与打字/清空喷雪粒子效果；通过 `beforeinput` / `MutationObserver` / `keyup` 追踪 Lexical 编辑器文本变化并排除折叠态悬浮胶囊（`.agy-floating-composer-pill` / `[data-mode="collapsed"]`），支持深浅色自适配，空闲上限 ~30fps，并在 `document.hidden`、离屏（`IntersectionObserver`）与 `prefers-reduced-motion: reduce` 时自动停帧或退化为单帧静画。
- **纯正色相与运行态零白色波纹**：
  - `SHARED OBSIDIAN OPTICS`（`studio.css` 与 `design/deep_obsidian_orbit.html` 同步）已移除斜向白色条纹波与白色核心洗白层，改用纯饱和色相光谱（`#60A5FA` → `#818CF8` → 蓝紫干涉过渡 → `rgba(232, 197, 137, 0.92)` → `rgba(245, 158, 11, 0.78)`）。
  - 抑制宿主运行态白色波纹与泛白扫光（`[data-testid="pending-bubble-pulse"]`、`.animate-shimmer-text` / `.shimmer-text-*`、`.skeleton-shimmer*`、`[data-testid="decision-card-blocking-ring"]`、`.animate-pulse*`、`.animate-unread-ping`、`.animate-download-halo` 等，排除编辑器、终端与 `[data-ob-owned]` 区域），保持控件原有色彩。
- **`Start Voice mode` 官配黑色图标保留**：在 `studio.css` 与 `theme-acrylic.css` 中显式锁定 `[data-testid="voice-live-pill"].text-background:not(.bg-red-600)` 为 `#FFFFFF` 底色与 `#090C10` 图标色（浅色模式 `data-ag-appearance="light"` 下补细灰描边，防止透明壁纸注入 `--background: transparent !important` 导致语音图标消失或与浅底融边），同时将 `voice-start-button` / `[data-testid="voice-live-pill"]` 排除出 `COMPOSER_CONTROLS.voice` 胶囊覆写与 `prism-clay` 键帽阴影。
- **100% 实色 `#11131A` 附属浮层**：`studio.css` 末尾以未分层规则（不使用 `@layer`）锁定输入舱唤起的菜单与附属浮层为 100% 不透明实色底 `#11131A`（禁用 `backdrop-filter` 透底模糊），直接覆盖 portal 到输入舱下的 `[role="listbox"][data-mention-menu]`、`[data-chat-mention-menu]` 及 Base UI `[data-select-popup]` / `[data-hover-card-popup]`，并通过 `:not(:empty)` 与运行时 `hasLayerContent()` 排除空 Lexical `#typeahead-menu` 光标锚点。
- **左右栏通透玻璃与可读墨色**：动态壁纸下，左侧导航和右侧辅助栏共用一个独立薄纱：沿用主题 `--ag-surface` 色相，深色外观 68%、浅色外观 64%，不再跟随可读性滑条或叠回不透明底。项目文件夹按钮与 Projects / Conversations 两个分区标题沿用同一中性主题表面，不再给标题单独叠蓝、紫或主题强调色；项目文件夹隶下的子对话普通态不铺底，直接透出左栏，只有悬停或选中才加较轻的玻璃反馈。其余悬停/选中为深色 78%、浅色 72%，标题的细边线也只取主题前景色。减弱透明度或高对比系统偏好仍回退到不透明主题表面。两栏中实际渲染次/弱化文字的工具类与右栏搜索占位符直接用同主题最强墨色（不依赖宿主自定义属性继承），占位符不额外降透明度；主墨色在纯黑/白极端合成背景上仍须达到 4.5:1。只给原生右侧第三个槽位铺底（收起时为宽 0），不染中央聊天、不补左栏已有分离的底色；不改壁纸像素、模糊或布局。12 主题面板、内层行、中性分区标题的半透明合成、子对话透明隔离与对比检查见 `tools/aux_sidebar_backdrop_regression.mjs`；真实 Chromium 计算样式夹具另见交付报告，该检查不覆盖其他插件着色或全部强调色。
- **实机零占位遥测注入**：`showPlaceholderTelemetry` 默认 `false`，仅当显式传入 `showPlaceholderTelemetry: true` 时才向工具栏挂载「遥测 · 数据待接入」示例按钮。
