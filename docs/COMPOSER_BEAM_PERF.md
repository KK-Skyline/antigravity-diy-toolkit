# 输入舱巡航光条卡顿：根因、修复与测量

> 写于 2026-12-07。对应提交：`363b13c`、`82b9681`（分支 `claude/composer-beam-stutter-396992`，已合进 `claude/hub-i18n`，合并提交 `844a641`、`c04cecd`）。
> 改 `plugins/theme-studio/` 的光学样式、光标反光或巡航循环之前先读本文。

## 1. 背景

`theme-studio` 给提示词输入舱（`[data-ob-primary]`）加了一条常驻的光学巡航光条：`createObsidianOptics()` 的 rAF 循环每帧把 `--ob-lx`、`--ob-ly`、`--ob-sparkle-phase` 写到每个光学容器（`.ob-optical-vessel`）的内联样式上，`::before` / `::after` 用 `var(--ob-lx)` / `var(--ob-ly)` 画出边框光。

光学容器包括输入舱本身、模型选择按钮，以及 runtime 识别为输入舱所属的浮层（`[data-ob-composer-layer]`，例如“/”命令菜单）。`cursorGlow` 开启时，次级容器会跟随指针。

这三个都是**未注册的自定义属性，默认可继承**。在某个元素上改它们，浏览器会让这个元素的整棵子树重算样式。三次卡顿都出在这一点上。

## 2. 三个根因

| # | 现象 | 根因 | 修复 | 提交 |
| --- | --- | --- | --- | --- |
| 1 | 鼠标在输入舱上移动时光条卡顿，静止或移开就恢复 | `cursorGlow` 的 `pointermove` 每帧往 `<html>` 写 `--ag-mx` / `--ag-my`，没有任何代码读它们，但根节点上的可继承属性一改，整篇文档都要重算 | 删掉这两行写入 | `363b13c` |
| 2 | （预防）输入舱若包在 `[data-testid*="card"]` 祖先里，鼠标移动时仍会局部重算 | 反光目标选择器较宽，指针在输入舱内时会命中外层 card，每帧写它的 `--ag-lx` / `--ag-ly` | 指针在 `[data-ob-primary]` 内时不选反光目标。2.38.0 实测输入舱不在 card 里，此项是防护 | `82b9681` |
| 3 | 输入“/”后，菜单打开期间光条卡顿 | 菜单本身是光学容器，2.38.0 实测有约 2400 个子元素。每帧写在它和输入舱上的三个巡航变量被整棵子树继承，每帧重算 159 个元素 | 在容器的直接子元素上把三个变量重置为 `initial`，失效传播到那里就停止；次级容器的静止位置固定为 `35% / 0%` | `82b9681` |

第 3 项的 CSS 在 `studio.css` 的 `SHARED OBSIDIAN OPTICS` 块里，样板页 `design/deep_obsidian_orbit.html` 已同步：

```css
.ob-optical-vessel > :not(.ob-optical-vessel) {
  --ob-lx: initial;
  --ob-ly: initial;
  --ob-sparkle-phase: initial;
}
.ob-optical-vessel:not([data-ob-primary]) {
  --ob-lx: 35%;
  --ob-ly: 0%;
}
```

- `::before` / `::after` 不是 `>` 选中的子元素，仍然继承容器本身的逐帧值，所以光条画法不变。修复前后截图一致。
- 嵌套的光学容器（如模型按钮）被 `:not(.ob-optical-vessel)` 排除，使用自己的值。
- 视觉变化只有一处：`cursorGlow: false` 时，模型按钮的边框光以前会误用输入舱的巡航坐标，所以会闪动；现在固定在 `35% / 0%`，与 `cursorGlow` 开启且指针离开时的静止状态一致。

## 3. 被否决的方案：`@property`

用 `@property` 把三个变量注册成 `inherits: false`，再让 `::before` / `::after` 写 `inherit`，也能阻止子树重算。但实测每次写入类型化属性都会分配内存：静止时样式重算耗时呈锯齿状，约 12 秒内从 324 涨到 475 ms/s，回收后回落，平均比不注册**贵约 30%**。把坐标取整也没有改善，所以问题不在取值是否重复。回归测试已禁止注册这三个变量。

## 4. 测量

### 4.1 实机 A/B（Antigravity 2.38.0）

做法：客户端带 `--remote-debugging-port=9222` 启动；通过 CDP 在运行中的页面临时插入 / 移除第 2 节的 CSS，交替测 4 轮，每轮 4 秒；测完移除，不改 `app.asar`。期间“/”菜单保持打开，鼠标停在输入舱上。

| | 修复关 | 修复开 | 修复关 | 修复开 |
| --- | --- | --- | --- | --- |
| 每帧重算的元素数 | 159 | 18 | 159 | 18 |
| 样式重算耗时（ms/s） | 417 | 118 | 425 | 99 |
| 超过 1.5 倍中位数的慢帧 | 28 | 4 | 0 | 0 |

当时读到的实机 DOM：“/”菜单的子元素约 2431 个，渲染在输入框外层容器里，与输入舱卡片同级；输入舱外面没有 `[data-testid*="card"]` 祖先；`cursorGlow` 开启。

这台机器刷新率约 240Hz，平均帧间隔看不出差别。卡顿表现为间歇的慢帧，多出的样式重算在后台负载高、壁纸视频在播或鼠标移动时最容易变成肉眼可见的掉帧。

### 4.2 合成页面（无头 Chrome + CDP，4 倍 CPU 节流）

测量页加载真实的 `theme-acrylic.css`、`studio.css` 和 `studio_runtime.js`，合成约 6k 个节点模拟工作台；用 CDP `Input.dispatchMouseEvent` 发送真实鼠标移动；读取 `Performance.getMetrics` 的 `RecalcStyleDuration`，以及 trace 里 `UpdateLayoutTree` 事件的 `elementCount`。

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| #1 鼠标在输入舱上移动 | 帧中位 87.6 ms，5 秒丢 52 帧，重算 855 ms/s | 帧中位 8.4 ms，丢 0 帧，重算 293 ms/s |
| #3 菜单在卡片内，鼠标移动 | 248–274 帧，重算约 460 ms/s，每帧最多 373 个元素 | 368–429 帧，重算约 264 ms/s，每帧最多 14 个元素 |
| #3 不开菜单，静止 15 秒 | 约 270 ms/s，平稳 | 约 190 ms/s，平稳 |

测量脚本是临时写的，没有进仓库。按上面的做法可以复现。

## 5. 红线

1. **不要**对 `document.documentElement`、`body` 或大容器做逐帧的自定义属性写入。需要跟随指针的变量写到局部的小元素上。
2. 光学引擎新增逐帧写入的变量时，必须同时加进 `.ob-optical-vessel > :not(.ob-optical-vessel)` 的重置列表。`tools/theme_studio_v2_regression.mjs` 会从引擎实际写入的变量推导并检查，漏加会失败。
3. **不要**用 `@property` 注册这些逐帧变量（理由见第 3 节）。测试会拦截。
4. 改共享光学块时，样板页 `design/deep_obsidian_orbit.html` 要逐字同步，测试会比对。
5. 判断样式开销看**每帧重算的元素数**和 `RecalcStyleDuration`，不要只看 rAF 帧间隔：在高刷新率的快机器上，帧间隔可能看不出问题。

## 6. 回归测试

`node tools/theme_studio_v2_regression.mjs`（不在 `package.json` 里，要手动跑）覆盖：

- `pointermove` 不写 `<html>` 的内联样式（#1）。
- 指针在 `[data-ob-primary]` 内时，不写外层 card 的 `--ag-lx` / `--ag-ly`（#2）。这条断言必须用新的 DOM 测试桩，因为测试桩的同步 rAF 会让同一实例上的第二次移动不再调度。
- 每个逐帧变量都在容器子元素上重置，且没有用 `@property` 注册（#3）。

三条都做过变异验证：把实现退回修复前，对应断言会失败。
