---
version: alpha
name: 深空黑曜 · 提示词输入舱
description: Antigravity 输入区与附属浮层的视觉、动效和交互规范。
colors:
  primary: "#F2F5F9"
  secondary: "#9CA3B4"
  sample-background: "#0C0B10"
  composer: "#15171F"
  composer-focus: "#181A24"
  popover: "#11131A"
  popover-elevated: "#181B24"
  model-pill: "#1F222E"
  control-hover: "#222634"
  command-selected: "#1E2433"
  caret: "#E0F2FE"
  send-ink: "#121926"
typography:
  body:
    fontFamily: '"Segoe UI Variable Text", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif'
    fontSize: 13px
    lineHeight: 1.4
  prompt:
    fontFamily: "{typography.body.fontFamily}"
    fontSize: 14px
    lineHeight: 1.55
  option:
    fontFamily: "{typography.body.fontFamily}"
    fontSize: 12px
  instrument:
    fontFamily: "{typography.body.fontFamily}"
    fontSize: 11.5px
    fontFeature: '"tnum"'
rounded:
  composer: 16px
  popover: 12px
  instrument: 8px
  pill: 999px
spacing:
  viewport-bottom: 22px
  inset-x: 16px
  toolbar-top: 12px
  toolbar-height: 30px
  anchor-gap: 8px
components:
  sample:
    backgroundColor: "{colors.sample-background}"
    textColor: "{colors.primary}"
    typography: "{typography.body}"
  composer:
    backgroundColor: "{colors.composer}"
    textColor: "{colors.primary}"
    typography: "{typography.prompt}"
    rounded: "{rounded.composer}"
    padding: "14px 16px 10px"
    width: 760px
  composer-focus:
    backgroundColor: "{colors.composer-focus}"
    textColor: "{colors.primary}"
  popover:
    backgroundColor: "{colors.popover}"
    textColor: "{colors.primary}"
    typography: "{typography.option}"
    rounded: "{rounded.popover}"
    padding: 9px
  popover-selected-model:
    backgroundColor: "{colors.popover-elevated}"
    textColor: "{colors.secondary}"
  command-selected:
    backgroundColor: "{colors.command-selected}"
    textColor: "{colors.primary}"
  model-pill:
    backgroundColor: "{colors.model-pill}"
    textColor: "#E5EAF2"
    rounded: "{rounded.pill}"
    height: 28px
  instrument-hover:
    backgroundColor: "{colors.control-hover}"
    textColor: "{colors.primary}"
    typography: "{typography.instrument}"
    rounded: "{rounded.instrument}"
  send:
    backgroundColor: "{colors.caret}"
    textColor: "{colors.send-ink}"
    rounded: "{rounded.pill}"
    size: 28px
---

# 深空黑曜 · 提示词输入舱

## Overview

用于 Antigravity 的提示词输入区。视觉参考以输入舱的 2K 特写 `zoom_2k_composer_closeup.png` 为主，全景 `ref_2560x1440_2k.png` 用于核对输入舱位置和比例。最终动效以本次确认的 8 秒常驻连续巡航、纯正色相无白波纹光谱与输入舱上方微气候动画（默认 `frost-storm` 冰花雷雨，可切回 `snow` 冬雪或 `off` 关闭）为准。设计范围是输入区、内部控件和 P4–P7 附属浮层。当前阶段为前端设计开发：`Modern UI Studio` 配置入口（`#ag-ui-studio-host` 悬浮胶囊与 `Ctrl+Alt+U` 面板）默认隐藏（`showSwitcher: false`，配置细则见 [Theme Studio 说明](../plugins/theme-studio/README.md)），实机输入舱默认不注入占位遥测按钮（`showPlaceholderTelemetry: false`），并显式保留 `Start Voice mode` 的白色胶囊与 `#090C10` 官配黑色图标。样板中的模型与档位、权限选项、吞吐、缓存和上下文读数用于示意。宿主的真实指标与压缩操作待权威数据和能力接口确认后接入。

[交互样板间](deep_obsidian_orbit.html) · [Theme Studio 样式](../plugins/theme-studio/studio.css) · [Theme Studio 渲染层](../plugins/theme-studio/studio_runtime.js) · [Theme Studio 说明](../plugins/theme-studio/README.md)

## Colors

输入区在独立样板间与实色模式下使用深灰黑曜内胆，聚焦时由 `#15171F` 提亮至 `#181A24`。在客户端玻璃模式（`theme-studio` + `theme-acrylic`，`496ed2a`）下，输入舱卡片改用按壁纸底部区域自适应生成的薄透明亚克力底色（`--ag-comp-bg`，`16px` 模糊）。同级浮层的底色始终固定为全不透明的 `#11131A`，关闭 `backdrop-filter`。浮层内部用 `#181B24` 和 `#1E2433` 区分模型选中态与命令选中态。正文与关键读数使用 `#F2F5F9`，辅助标签使用 `#9CA3B4`。占位文字 `#5E6678` 用于示例提示，输入区另有可读的无障碍标签。

## Typography

样板间使用系统字库，基础字号 13px，输入区为 14px、行高 1.55。菜单为 12px，遥测主栏为 11.5px，浮层主读数为 17px。吞吐、缓存和容量使用等宽数字 `tabular-nums`，避免更新时抖动。斜杠命令用 11px 等宽字，命令说明与分类继续使用系统字库。

## Layout

桌面样板间以 1440 × 802 为核对基准。输入舱居中，宽度为 `min(760px, calc(100% - 64px))`，距底 22px。单行最小高度 92px，舱体最大高度 280px，编辑器单独在 178px 封顶后滚动。输入舱内边距上 14px、左右 16px、下 10px。操作栏高 30px，距编辑区 12px。左侧放附件与模型，右侧放遥测、执行权限、语音和主操作。

样板间在宽度 700px 及以下时给两侧各留 12px，优先隐藏可在遥测浮层中重查的缓存与单位。490px 及以下收紧控件间距并省略权限胶囊文案，入口保留可用。宿主接入沿用原生输入区布局与控件位置。

## Elevation & Depth

样板间输入舱边线为 1px，静态底线使用 `rgba(255, 255, 255, 0.065)`；实机客户端的输入舱边框保持 `1px solid transparent` 占位（无静态白边与 `inset 0 1px 0` 顶光阴影），可见细边仅来自光学伪元素（详见 [输入舱边框候选与现役说明](../docs/COMPOSER_BORDER_CANDIDATES.md)）。输入舱阴影为 `0 22px 54px rgba(0, 0, 0, 0.62), 0 2px 10px rgba(0, 0, 0, 0.38)`（玻璃模式下改用更轻的 `--ag-comp-shadow`）。浮层边线用 `#252A3A`，投影用 `0 24px 60px rgba(0, 0, 0, 0.78), 0 4px 14px rgba(0, 0, 0, 0.48)`，顶部内沿补 1px、透明度 8% 的白色反光。

## Shapes

输入舱圆角 16px，浮层圆角 12px，胶囊圆角 999px。附件、语音和尾端主操作按钮为 28 × 28px。容量环为 14 × 14px，读值随上下文占用比例更新。

## Components

| 入口 | 样板宽度 | 交互 |
| --- | ---: | --- |
| P4 附件与命令 | 340px | `+` 打开文件、图像、历史上下文和工作区规则四项。输入 `/` 或 `@` 唤起相应列表。样板中方向键移动高亮，Enter 确认，编辑区中也可用 Tab 确认命令。 |
| P5 模型与推理档位 | 330px | 样板展示 Neon、Pro、Flash 模型卡和 Low、Med、High 档位。选中后更新输入舱胶囊与对应容量。宿主使用其原生模型和档位。 |
| P6 遥测布局 | 296px | 44px 图表区，下方三栏用于峰值、缓存和已用 / 总 Token。样板的数值、波形和 `/compact` 行为均为本地示例。实机宿主默认关闭占位遥测按钮，仅在显式开启 `showPlaceholderTelemetry: true` 时显示「数据待接入」、空图表与 `—`。 |
| P7 执行权限 | 290px | 样板以冰蓝、香槟金、琥珀区分默认、极速和全机自主。选择状态同时由勾选和边线表达。实机权限由宿主原生界面和策略处理。 |

浮层优先锚定在入口上方 8px。视口上方空间不足时，样板可向下打开。出现时围绕锚点从 `0.97` 缩放至 `1`，位移由贴近锚点的 5px 收到 0，时长 200ms，缓动为 `cubic-bezier(0.16, 1, 0.3, 1)`。样板支持 Esc 和外部点击关闭，Esc 恢复入口焦点。留空、可发送、生成中分别显示 `+`、上箭头和停止键；`Start Voice mode` 胶囊（`[data-testid="voice-live-pill"]`）锁定 `#FFFFFF` 填充与 `#090C10` 图标色彩，不受透明主题变量覆盖。

## Motion

### 边框巡航（常驻开启）

`.ob-optical-vessel[data-ob-primary]` 的光源从上边中点出发，沿四条直边和四段 90° 圆角弧顺时针等弧长移动，8 秒完整一圈。以同一条 `requestAnimationFrame` 循环写入元素局部坐标 `--ob-lx`、`--ob-ly`。指针移动与点击均不改变输入舱的巡航进度。输入舱巡航在非 `native-baseline` 样式下保持常驻运行，与 `cursorGlow: false`、窗口失焦暂停（`data-ag-window-inactive="true"`）以及 `aurora-pulse` 聚焦伪元素互不干扰。点击反馈由原生控件或样板控件的状态变化体现。模型胶囊与浮层保留较弱的指针光学反馈。

### 纯正色相光谱与零白色波纹

主光源的径向半径为 `164.444px`。光谱全部采用纯饱和色相，不再叠加斜向白色条纹波（移除 `repeating-linear-gradient` 与 `background-blend-mode: screen`）及中心白色洗白层：从 0% 钴蓝 `#60A5FA`、16% 靛蓝 `#818CF8`、32% `rgba(125, 152, 224, 0.82)`、48% 紫罗兰 `rgba(167, 139, 250, 0.68)`、62% 玫瑰紫 `rgba(192, 132, 180, 0.72)` 过渡至 74% 香槟金 `rgba(232, 197, 137, 0.92)` 与 82% 琥珀金 `rgba(245, 158, 11, 0.78)`，在 90% 归零。有光的细边用 `mask-composite: intersect, exclude` 约束在 1px 边缘。辅助外晕层采用 72px 纯色径向渐变（`rgba(96, 165, 250, 0.42)` 0% → `rgba(167, 139, 250, 0.28)` 38% → `rgba(232, 197, 137, 0.22)` 64% → 透明 100%）、2px 边缘遮罩和 4px 模糊。

在宿主运行态下，同步抑制原生白色波纹与泛白扫光（`[data-testid="pending-bubble-pulse"]`、`.animate-shimmer-text` / `.shimmer-text-*`、`.skeleton-shimmer*`、`[data-testid="decision-card-blocking-ring"]`、`.animate-pulse*`、`.animate-unread-ping`、`.animate-download-halo` 等）以及 `running-items-panel` 旋转叠加框，保留所有图标与文本原有色彩。键盘焦点由独立焦点样式表达。

### 输入舱微气候动画（默认 `frost-storm`，可切 `snow` / `off`）

输入舱卡片上方通过 `[data-testid="holiday-snow-overlay"]`（`<canvas aria-hidden="true">`，`left: -16px; top: -101px; height: 124px; pointer-events: none`、`data-ob-weather-mode`）渲染微气候动画，左侧栏「壁纸」正下方挂载「微气候」行与 `256px` Shadow DOM 切换浮层（快路径热切换并写入 `localStorage['ag.modernUiStudio.v1']` 的 `composerWeather`）：

- **`frost-storm`（默认，冰花雷雨）**：26 条斜向细雨（击脊溅水花与微涟漪）、14 朵旋转六角晶体冰花、凝霜圆角棱脊，以及严格限制在 `124px` 画布内的克制微电弧（干净纤细的 8–10 段弧线、1–2 条轻分叉，每 6–14 秒偶发双闪，零全屏闪白、无 `shadowBlur`）。电弧前 `~60ms` 由上而下划落，触脊带出柔和单点椭圆微光、5–8 颗带尾电屑与沿霜脊外扩的纤细光波；发送/清空编辑区触发一次晶屑 + 微电弧（共享 `1200ms` 冷却防双闪）。
- **`snow`（冬雪）**：保留原版 34 颗摇曳雪花、落积融合积雪高度场与键入/清空喷雪粒子（`puff`）。
- **`off`（关闭）**：卸载画布并停止调度动画帧。

三种模式均按深浅色自适配，空闲上限约 30fps（爆发/闪电期间升至 60fps），并在离屏时由 `IntersectionObserver` 自动停帧。

### 降级

`prefers-reduced-motion: reduce` 停用巡航和浮层进入动画，微气候退化为单帧静画（无闪电、无连续 rAF 循环），保留静态边框与可操作的控件。页面隐藏（`document.hidden`）或切换到 Theme Studio 的 `native-baseline` 原版对照时，停止调度巡航与天气帧；关闭 `cursorGlow` 仅关闭模型胶囊、输入舱浮层与遥测面板的次级光标光效，不中断输入舱主边框巡航。

## 渲染候选

当前实现用 JavaScript 计算巡航坐标，CSS 渲染纯色双峰焦散。Three.js `ShaderMaterial` 是独立候选，可用片元着色器绘制同一条细边。两种方案已在相同光源坐标下做过静帧与 8 秒巡航对照。进一步比较时使用同一套色标、圆角轨迹和缩放倍率，分别核对细边、帧耗与静态降级。[Three.js 着色器文档](https://threejs.org/docs/pages/ShaderMaterial.html)

## Do's and Don'ts

- 将视觉接管限定在真实输入舱与由它打开的附属浮层。侧栏、舞台、对话流、全局设置与现有主题默认值沿用宿主。编辑器、终端、代码块、内置浏览器区域保留原有样式与交互。
- 保留宿主对附件、模型、权限、语音入口与编辑器的原生操作和语义。共享光学代码在样板间与 Theme Studio 同步维护。
- 验收时把巡航完整跑一圈，核对四边与圆角的连续性、微气候画布在输入舱上方正常渲染且切换不卡顿、运行态无白色波纹与泛白脉冲、`Start Voice mode` 保持白底黑标，并逐一打开 P4–P7 核对遮挡、锚点、选择和关闭行为。
- 用 [定向回归](../tools/theme_studio_v2_regression.mjs) 验证共享光学代码、巡航轨迹与停帧，并用 Chromium 检查样板间与宿主 DOM 测试页。历史演示视频与对照图用于核对光效，图中的吞吐、缓存和上下文数值均是设计夹具数据。客户端实机验证在加载部署版本后进行。

