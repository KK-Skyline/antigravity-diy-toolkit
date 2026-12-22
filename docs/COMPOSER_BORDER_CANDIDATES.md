# 输入舱边框：候选方案、现役版本与“上方白线”问题

> 写于 2026-12-11，基于 `main` 的 `94b4c31`。
> 改提示词输入舱（composer）的边框、光条、聚焦样式或 `theme-acrylic.css` 的输入区规则前先读本文。光条性能见 [COMPOSER_BEAM_PERF.md](COMPOSER_BEAM_PERF.md)。

## 1. 结论速览

- **现役边框**：深空黑曜光学边框（Deep Obsidian Optics）。输入舱卡片本身的 1px 边框是**透明占位**，看得见的细边只来自 `.ob-optical-vessel::before`（1px 彩色径向光谱）和 `::after`（2px 模糊外晕），由 `createObsidianOptics()` 每帧写入 `--ob-lx` / `--ob-ly`，沿圆角轨迹 8 秒巡航一圈。
- **“边框上方白线”**：已查清，是**静态 CSS 白边**，不是光条伪元素、亚像素或 `backdrop-filter` 边缘的渲染错误。来源是 `theme-acrylic.css` 的亚克力顶光描边（顶边白 20%，聚焦时白 34%），以及 Modern UI Studio 的玻璃卡片顶边（白 22%）。它们和巡航光条落在同一条像素边上，所以看起来像光条上面多了一条白线。修复分三步落地：`a1b5bdc`、`85f469e`、`94b4c31`。现役 `main` 已无静态白边（见第 4 节）。
- **另一条白色带是有意保留的**：输入舱上方的冬季积雪脊（`holiday-snow-overlay` 画布）。它悬在卡片顶边上方约 4–7px，看起来也像一条白线。2026-12-09 用户明确要求保留它，所以不算缺陷（见 4.4）。

## 2. 候选方案对照

“现役”指 `node localization_engine.js --wallpaper` 注入后，主输入舱上实际生效的样式。该命令启用 `theme-acrylic`（`layerOrder` 20）和 `theme-studio`（`layerOrder` 25），所以 `studio.css` 排在 `theme-acrylic.css` 之后。`theme-studio` 只有在传 `--no-theme-studio` 时才会关闭。

| # | 候选 | 所在位置 / 引入提交 | 实现手法 | 现役状态 | 开关 / 配置 |
| --- | --- | --- | --- | --- | --- |
| C1 | Weightless Acrylic 亚克力顶光描边 | `theme-acrylic.css` 输入区段（`dcbefc1`，2.34 适配 `b8f260a`）；样板 `design/acrylic_preview.html` 的 `.glass::before` | 1px 实线边框：`--ag-glass-edge`（白 9%），`border-top-color: --ag-glass-edge-top`（白 20%），聚焦时顶边白 34%，外加 `0 0 0 1px` 强调色环。样板版是 `::before` 上亮下暗的渐变描边 | **输入舱上已关闭**：`94b4c31` 起所有 composer 卡片的边框都是 `1px solid transparent`。其他亚克力面板（任务托盘等）仍在用 | 随 `--wallpaper` 启用 |
| C2 | Modern UI Studio 玻璃卡片边 | `studio.css` 约 591 行（`976c3e4`） | `border: 1px solid var(--ag-border-hair)` 加 `border-top-color: var(--ag-edge-top)`（白 22%），聚焦时加 1px 强调色环 | **已改为透明**（`94b4c31`），只作用于既不是 `[data-ob-primary]` 也不是 `[data-ob-secondary-composer]` 的卡片 | `defaultStyle` 等 7 种风格 |
| C3 | aurora-pulse 聚焦旋转光束 | `studio.css` 约 610 行（`976c3e4`） | `::after` 上的 `conic-gradient(from var(--ag-beam-angle))`，`@property` 角度动画，转一圈 3.6s | 选择器排除了 primary 和 secondary 两种卡片，**碰不到输入舱** | `defaultStyle: "aurora-pulse"` |
| C4 | AI Reactive Aura 运行态边框 | `studio.css` 约 775–830 行（`976c3e4`） | thinking：conic 旋转环，另有 `::before` 画顶部 2px 渐变线（`left/right: 14px; top: 0`）；approval：琥珀双脉冲；complete：翡翠扫光 | 同 C3，排除了 primary/secondary，**碰不到输入舱** | `reactiveAura` / `html[data-ag-aura]` |
| C5 | cursorGlow 指针反光边 | `studio.css` 约 830–875 行（`976c3e4`） | `[data-testid*="card"]` 等元素的 `::after` 上画 140px 径向光，跟随 `--ag-lx` / `--ag-ly` | 排除了 `.ob-optical-vessel`；输入舱卡片没有带 card 的 `data-testid`，**碰不到** | `cursorGlow` |
| C6 | 黑曜光学 v0（白条纹 + 白核） | 只存在于 2026-12-05 提交之前的工作区，**从未入库** | 在 `::before` 上叠加 `repeating-linear-gradient(115deg … rgba(255,255,255,.38))` 和 `background-blend-mode: screen`，光核用 `#FFFFFF → #E0F2FE`，外晕是冰白 | **已移除**。回归测试禁止这些色值重新出现（`theme_studio_v2_regression.mjs` 约 413 行） | 无 |
| C7 | **黑曜光学边框（现役）** | `studio.css` 的 `SHARED OBSIDIAN OPTICS` 块（约 959–1050 行）加第 9 节未分层覆写；`studio_runtime.js` 的 `createObsidianOptics()` / `mountObsidianComposer()`；样板 `design/deep_obsidian_orbit.html`。引入 `2a6ecdb`，性能修复 `363b13c`、`82b9681`、`e6b923a`，去白边 `a1b5bdc`、`85f469e`、`94b4c31` | 见第 3 节 | **现役** | 风格不是 `native-baseline` 即开启；`prefers-reduced-motion` 时停止巡航 |
| C8 | Three.js SDF 着色器实验室 | `design/threejs-composer-beam/`（**历史原型，已移出主仓**，2026-12-07/08） | 单 WebGL context、单 pass `ShaderMaterial`，5 种变体：obsidian-prism、liquid-mercury、aurora-caustic、magnetic-halo、chromatic-whisper | **原型，未接入**。`design.md` 把它列为独立候选 | 原型归档中的 `serve.mjs` |
| C9 | 3×3×3 审美样板间 | `design/ui_overhaul_showcase.html`（**历史原型，已移出主仓**，2026-12-03） | `@property --ag-beam-angle` 驱动 conic 光束，每种风格各有 `--ag-border-hair` / `--ag-edge-top` | C2–C5 的设计来源，**未接入** | 无 |
| C10 | Obsidian Dark Blue | `plugins/theme-obsidian-blue`（`3e5f640`） | 只改 `--card-border` 等变量（`#21262d`），以及 `textarea:focus` 的 1px 蓝环，没有专门的输入舱边框 | 只在显式启用时生效（`defaultEnabled: false`） | `--dark-blue` / `--enable` |

## 3. 现役版本细节

**DOM 与标记。** `mountObsidianComposer()` 找到输入舱的 scope `#antigravity.agentSidePanelInputBox.surface-composer`，在其中的卡片（`.surface-composer-card`，旧版是 `.bg-card`）上加 `.ob-optical-vessel` 和 `[data-ob-primary]`。从 `94b4c31` 起，焦点跟随：`focusin` 或 `pointerdown` 时，获得焦点的那个 composer 成为 primary，其余 composer 卡片标为 `[data-ob-secondary-composer]`（例如子对话或子智能体的输入框）。

**边框盒。** 两份样式表都把卡片边框强制为 `1px solid transparent !important`，`border-top-color` 和 `outline` 也一样清掉，同时清空宿主变量 `--card-border`、`--card-edge`、`--glass-border`、`--glass-highlight`：

- `studio.css` 第 9 节：`:is(… > .surface-composer-card[data-ob-primary], [data-ob-primary])`，以及对应的 `[data-ob-secondary-composer]` 版本。
- `theme-acrylic.css` 输入区段：注释为“保留 1px 占位……”的那一大组选择器。

保留 1px 透明边框，是为了让 `::before` 的 `inset: -1px` 正好压在边框盒上。

**看得见的细边**（`SHARED OBSIDIAN OPTICS`）：

- `::before`：`inset: -1px; padding: 1px`，背景是半径 `164.444px` 的径向光谱，圆心在 `--ob-lx` / `--ob-ly`（钴蓝 → 靛蓝 → 紫 → 玫瑰紫 → 香槟金 → 琥珀，90% 处归零）。用 `mask-composite: intersect, exclude` 只保留 1px 边缘。
- `::after`：`inset: -2px`，72px 径向外晕，2px 边缘遮罩，`blur(4px)`。
- 阴影：`--ob-shadow-composer`，只有向下的黑色投影，没有白色内沿。

**驱动。** `createObsidianOptics()` 用一个 rAF 循环写 `--ob-lx`、`--ob-ly`、`--ob-sparkle-phase`。子元素在 `.ob-optical-vessel > :not(.ob-optical-vessel)` 处重置这些变量（见 COMPOSER_BEAM_PERF 红线）。

**与设计稿的差异。** `design/design.md` 写的是“输入舱边线为 1px，静态底线使用 `rgba(255, 255, 255, 0.065)`”。共享块里的 `.ob-optical-vessel { border: 1px solid var(--ob-hairline) }` 仍保留这个值，样板页也照此显示。但在实机输入舱上，从 `a1b5bdc` 起这条静态细线被覆写为透明；自 `496ed2a` 起，玻璃模式下所有输入舱卡片（含未标记的 `.surface-composer .surface-composer-card`）底色改为按壁纸区域自适应的薄透明亚克力（`--ag-comp-bg`，`16px` 模糊），同时保持 `1px solid transparent` 边框占位且不画 `inset 0 1px 0` 白色顶边阴影，**以实机为准**。

## 4. “边框上方白线”问题

### 4.1 时间线（来源：反重力会话记录与 git 历史）

| 时间 | 现象 | 判断 | 处理 |
| --- | --- | --- | --- |
| 12-09 上午 | Three.js 实验室（C8）中，`.composer-glow::after` 在顶边上留有一条常亮的白条（白 55%，不透明度 .9） | 实验室样式 | 只改了未跟踪的实验室文件，未入库 |
| 12-09 14:00Z | 实机输入舱一圈有静态白细边 | 主舱 `[data-ob-primary]` 写了 `border: 1px solid var(--ob-hairline)`；亚克力输入区写了白 9% 边框，顶边白 20%，聚焦白 34% | `a1b5bdc`：两份样式表都改为透明 |
| 12-09 14:05Z | 用户：“打开反重力之后的首页，提示词边框的白条还是存在” | 智能体先怀疑伪元素和季节性叠层，后来确认白线与光条**占用同一条像素坐标**，根因是 **CSS 优先级 Bug**：`[id=…] > .bg-card:not(…)×6` 的权重压过了透明边框规则。首页会自动聚焦输入框，所以白 34% 顶边加强调色环一直可见 | `85f469e`：亚克力的白边和聚焦环规则排除 `[data-ob-primary]`，补 3 条回归断言 |
| 12-11 | 子对话或子智能体输入框上方仍有白线 | 运行时只把**一个** composer 标成 primary，其余卡片落入 `:not([data-ob-primary])` 的白顶边规则（亚克力 20% / 34%，Studio 22%），全局 `--glass-highlight` 也还作用在它们身上 | `94b4c31`：焦点跟随加 `[data-ob-secondary-composer]`，所有 composer 卡片的边框和 `--glass-highlight` 强制透明，去掉白顶边和 1px 聚焦环，扩充回归测试 |

“CSS 误渲染”这个说法在会话记录里没有原文。当时的原话是“CSS 优先级 Bug”，指的是**规则本该被覆盖却没被覆盖**，不是浏览器画错了。

### 4.2 根因

1. **有意设计的顶光描边被带进了输入舱。** C1 / C2 两套玻璃风格的设计本意，就是让顶边比其余三边更亮（白 20–22%，聚焦 34%），用来模拟顶光打在玻璃边缘。黑曜光学边框接管输入舱以后，这条顶光没有被关掉，于是和巡航光条叠在同一条 1px 边上。
2. **特异性泄漏。** 两边都用了 `!important`，于是比特异性。`a1b5bdc` 只覆盖了 `.surface-composer-card` 这种 DOM。旧版 `.bg-card` DOM 下，亚克力的 `[id="antigravity.agentSidePanelInputBox"] > .bg-card:not(…)…` 选择器特异性更高，单独写的 `border-top-color` 压过了 Studio 的 `border` 简写。
3. **只有一个 primary。** 多个 composer 同屏时，没被标记的卡片会回落到旧的玻璃边规则。

已排除的推测：光学 `::before` / `::after` 溢出、亚像素取整、`backdrop-filter` 边缘、`border-image`、圆角裁切。复现中把伪元素隐藏后白线依旧（见 4.3 的 `nopseudo` 截图），说明它来自边框盒本身。

### 4.3 复现（无头 Chrome，已实测）

做法：在临时目录生成合成页面，按顺序注入各版本的 `theme-acrylic.css` 和 `studio.css`（用 `git show <rev>:<path>` 取出）。DOM 为 `html[data-ag-style="liquid-glass"] > body[data-agy-theme].dark > #antigravity.agentSidePanelInputBox.surface-composer > (.surface-composer-card | .bg-card).ob-optical-vessel[data-ob-primary]`，卡片 600×120，设备缩放 2。分别测聚焦和失焦，并在光条外的位置取卡片顶边那 1px 的像素。夹具的 `<textarea>` 必须加 `outline: none`，否则浏览器默认焦点环会伪造出一条 255 的白线。

| 版本 | `.surface-composer-card` | `.bg-card` 失焦 | `.bg-card` 聚焦 |
| --- | --- | --- | --- |
| `2a6ecdb` | 白 6.7% 暗发丝，像素约 (36,38,45)，不明显 | 同左，Studio 规则胜出 | 同左 |
| `e6b923a` | 同上 | **白 20%，像素约 (103,105,115)，比邻域亮约 +38** | **白 34%，像素约 (127,130,137)，上方一行有强调色环，比邻域亮约 +60** |
| `a1b5bdc` | 透明，无线 | **同 `e6b923a`，仍有白线** | **同 `e6b923a`，仍有白线** |
| `85f469e` / `94b4c31` | 透明，无线 | 透明，无线 | 透明，无线 |

在光条位于底部（`--ob-ly: 100%`）和顶部（`0%`）两种情况下，静态顶边的结果相同。

合成 DOM 不含宿主的 Tailwind 样式，所以以上结果说明的是“这两份样式表在这种 DOM 下会画出白线”。宿主实机截图以当时的会话记录为准。

### 4.4 容易混淆的两条“线”（都不是缺陷）

- **冬季积雪脊。** `createHolidaySnowController()` 用 `insertBefore` 把画布叠层插到 scope 里卡片的前面（`left: -16px; top: -101px; height: 124px`）。积雪脊在画布 y≈96 处，用白 98% 填充。实测它是一条约 3px 厚的近白带，悬在卡片顶边上方约 4.4–7.5px，左右两端各缩进约 27px，并沿圆角下压。它与边框 CSS 无关。2026-12-09 用户选择保留它（“保留输入框顶部那条白色积雪波浪堆”）。宿主 scope 如果有顶部 padding 或 margin，这个偏移会变，该情况未实测。
- **光条在矮卡片顶边的暖色线。** 光谱圆的半径是 164px。卡片高度小于这个值时，光源在底边，顶边也会落在光谱的金色段，形成一条约 (192,162,120) 的 1px 暖金线。光源在顶边时则是蓝色。这是现役光条的正常形态，不是白色，所有版本都一样。

## 5. 防回归红线

1. 输入舱卡片（primary 和 secondary）**不得**再有不透明的静态边框，也不得有更亮的 `border-top-color`、`0 0 0 1px` 聚焦环或白色内沿阴影。看得见的细边只能来自光学伪元素。高对比度（`prefers-contrast: more`）和强制色（`forced-colors`）模式下的边框是例外，有意保留。
2. 新增针对 composer 卡片的玻璃或主题规则时，要同时覆盖 `.surface-composer-card` 和 `.bg-card` 两种 DOM，并显式排除 `[data-ob-primary]` 和 `[data-ob-secondary-composer]`。否则先算清两边 `!important` 规则的特异性：Studio 的简写不一定压得过亚克力单独写的 `border-top-color`。
3. 清边框时，宿主变量 `--card-border`、`--card-edge`、`--glass-border`、`--glass-highlight` 也要一起清掉。
4. 多 composer 场景（子对话或子智能体）必须保持焦点跟随，并标记 secondary，不能只认 `#antigravity.agentSidePanelInputBox`。
5. 共享光学块不得重新出现白条纹、白核或冰白外晕。
6. 截图验收时，夹具里的表单控件要去掉默认焦点环，并且要区分边框白线和积雪脊（后者在卡片顶边上方约 4px）。

现有回归测试 `node tools/theme_studio_v2_regression.mjs` 覆盖第 1、2、4、5 条的静态断言（白 34% 顶边、1px 强调色环、透明边框加 `--glass-highlight`、primary/secondary 透明、白条纹色值）。像素级复现脚本是临时写的，没有入库，按 4.3 的做法可以重建。
