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
      "bootSplash": true,
      "composerWeather": "frost-storm"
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
| `composerWeather` | `enum` | `"frost-storm"` | 输入框上方微气候：`"frost-storm"`（冰花 + 细雨 + 舱顶微电弧，默认）、`"snow"`（原版冬雪）、`"off"`（关闭） |

### 2.2 通过 `localStorage['ag.modernUiStudio.v1']` 持久化状态

`studio_runtime.js` 会读取并同步 `localStorage['ag.modernUiStudio.v1']` 中的运行时状态对象，并在 `<html>` 写入对应的 `data-ag-*` 属性与 CSS 变量（同时向调用方返回 `getState()` / `setState(patch)` 接口）：

- `style` / `motion`：主题风格与弹簧动效档位
- `composerWeather`：`frost-storm`（默认）| `snow` | `off`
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
- **输入舱上方微气候动画（默认 `frost-storm` 冰花雷雨，可切回 `snow` / `off`）**：`studio_runtime.js` 中的 `createHolidaySnowController()` 会在 `#antigravity.agentSidePanelInputBox` 卡片上方常驻挂载 `[data-testid="holiday-snow-overlay"]`（`<canvas aria-hidden="true">`，`left: -16px; top: -101px; height: 124px`，`pointer-events: none`、`data-ob-owned`、`data-ob-weather-mode`、`translate="no"`），排除折叠态悬浮胶囊（`.agy-floating-composer-pill` / `[data-mode="collapsed"]`），支持深浅色自适配，空闲上限 ~30fps、爆发/闪电期间升至 60fps，并在 `document.hidden`、离屏（`IntersectionObserver`）与 `prefers-reduced-motion: reduce` 时自动停帧或退化为单帧静画（无闪电）。左侧栏「壁纸」正下方（无壁纸按钮时紧随「插件」）挂载 `#ag-weather-sidebar-btn`（「微气候」/「微氣候」/ `Weather`），点击弹出 `256px` 宽的近实色 Shadow DOM 小菜单（`#ag-weather-popover-host`，不叠加额外 `backdrop-filter` 模糊），通过 `applyComposerWeather` 快路径热切换并写入 `localStorage`（不触发全页样式/光学重算，关闭浮层后移除宿主节点）。
  - `frost-storm`（默认）：26 条斜向细雨（击中霜脊溅水花与微涟漪）、14 朵旋转六角晶体冰花、凝霜圆角棱脊，以及严格限制在 `124px` 画布内的克制微电弧（干净纤细的 8–10 段弧线、1–2 条轻分叉，每 6–14 秒偶发双闪，零全屏闪白、无 `shadowBlur`）。电弧前 `~60ms` 由上而下划落，触脊带出柔和单点椭圆微光、5–8 颗细微带尾电屑与沿霜脊外扩的纤细光波；打字爆发晶屑，发送或清空编辑区触发一次冰花碎屑 + 微电弧（共享 `1200ms` 冷却防双闪）。
  - `snow`：完整保留原版 34 颗雪花飘落、圆角积雪脊与打字 5 / 清空 22 喷雪粒子效果。
- **纯正色相与运行态零白色波纹**：
  - `SHARED OBSIDIAN OPTICS`（`studio.css` 与 `design/deep_obsidian_orbit.html` 同步）已移除斜向白色条纹波与白色核心洗白层，改用纯饱和色相光谱（`#60A5FA` → `#818CF8` → 蓝紫干涉过渡 → `rgba(232, 197, 137, 0.92)` → `rgba(245, 158, 11, 0.78)`）。
  - 抑制宿主运行态白色波纹与泛白扫光（`[data-testid="pending-bubble-pulse"]`、`.animate-shimmer-text` / `.shimmer-text-*`、`.skeleton-shimmer*`、`[data-testid="decision-card-blocking-ring"]`、`.animate-pulse*`、`.animate-unread-ping`、`.animate-download-halo` 等，排除编辑器、终端与 `[data-ob-owned]` 区域），保持控件原有色彩。
- **`Start Voice mode` 官配黑色图标保留**：在 `studio.css` 与 `theme-acrylic.css` 中显式锁定 `[data-testid="voice-live-pill"].text-background:not(.bg-red-600)` 为 `#FFFFFF` 底色与 `#090C10` 图标色（浅色模式 `data-ag-appearance="light"` 下补细灰描边，防止透明壁纸注入 `--background: transparent !important` 导致语音图标消失或与浅底融边），同时将 `voice-start-button` / `[data-testid="voice-live-pill"]` 排除出 `COMPOSER_CONTROLS.voice` 胶囊覆写与 `prism-clay` 键帽阴影。
- **100% 实色 `#11131A` 附属浮层**：`studio.css` 末尾以未分层规则（不使用 `@layer`）锁定输入舱唤起的菜单与附属浮层为 100% 不透明实色底 `#11131A`（禁用 `backdrop-filter` 透底模糊），直接覆盖 portal 到输入舱下的 `[role="listbox"][data-mention-menu]`、`[data-chat-mention-menu]` 及 Base UI `[data-select-popup]` / `[data-hover-card-popup]`，并通过 `:not(:empty)` 与运行时 `hasLayerContent()` 排除空 Lexical `#typeahead-menu` 光标锚点。
- **左右栏通透玻璃、自适应透明亚克力与可读墨色**：
  - **第 10 节回退薄纱（右栏及非玻璃模式）**：右侧辅助栏第三个原生槽位（收起时宽为 0）与非玻璃模式左栏共用主题 `--ag-surface` 中性薄纱（深色 68%、浅色 64%，悬停/选中 78%/72%），不随可读性滑条变动，配最强主题墨色保证 4.5:1 对比度；项目文件夹下的子对话普通态透明，悬停/选中才加底色；减弱透明度或高对比系统偏好回退不透明主题表面。
  - **第 11 节左栏与第 9 节输入舱自适应透明亚克力（`data-ag-material="glass"` 且无降透明度/高对比偏好，随 `496ed2a` 生效）**：左栏改用 `theme-acrylic` 按壁纸左侧区域实时生成的 `--ag-sb-*` 令牌（`22px` 模糊、`0.14–0.28` alpha，并锁死 `ensureContrast` 极性、启用 EMA 平滑与连续 2 帧防抖，避免中亮帧或单帧闪烁把文字突变成纯黑）；`--color-foreground`、项目子会话行、`peek` 悬停层与 `browser-hole` 实底回退均对齐安全墨色；输入舱卡片（含未标记的 `.surface-composer .surface-composer-card`、旧版 `.bg-card` 与 `running-items-panel`）改用 `--ag-comp-*`（`16px` 模糊、`0.07–0.17` alpha、`190%` 饱和度），局部重绑 `--card`/`--editor`/`--onyx-frame: transparent` 并清理内部不透明包装（严格排除弹层与 `voice-live-pill`）。`[data-testid="conversation-view"]` 的居中 `min(1180px, 100%)` 阅读黑幕（`12%..88%`）改绘于兄弟伪元素 `::before` 并通过 `mask-image: linear-gradient(180deg, ...)` 在底部 `calc(100% - 156px)` 至 `calc(100% - 88px)` 无缝渐隐至输入舱上沿（衬托微气候粒子、保留左右柔边且零 16px 分段栅格，不阻断底部输入舱亚克力采样）；`studio_runtime.js` 仅在 `frame.clear` 时切回 `solid` 材质。回归见 `tools/aux_sidebar_backdrop_regression.mjs` 与 `tools/theme_studio_v2_regression.mjs`。
- **实机零占位遥测注入**：`showPlaceholderTelemetry` 默认 `false`，仅当显式传入 `showPlaceholderTelemetry: true` 时才向工具栏挂载「遥测 · 数据待接入」示例按钮。
