# Readability control

壁纸启用时随 `localization_engine.js` 加载的独立可读性层，默认 `layerOrder: 35`，依赖 `wallpaper-engine`。它不替换 Modern UI Studio，也不改壁纸、主题配色或任何主题原有的模糊设置。

## 控件

- 右下角圆钮或 `Alt+R` 打开 Shadow DOM 悬浮面板；`Esc`、关闭按钮或点击面板外收起。
- **画布不透明度**（70–100%）：更新卡片、侧栏、输入区等已有抬升表面的底色透明度，并为代码编辑器根节点提供同源底色。
- **壁纸蒙版强度**（0–72）：只加深边缘/正文后方的低对比遮罩，内部映射为不低于 0.64 的遮罩 alpha，避免拉到零时文字直接压在亮帧上。
- **面板不透明度**（85–100%）：只影响这个悬浮面板。
- 四个预设：通透 `70/18/89`、均衡 `78/42/93`（默认）、专注 `90/58/96`、实色 `100/72/100`。滑条离开预设组合后标为自定。
- 松手前每次输入都立即应用并尝试写入当前窗口的 `localStorage['ag.readabilityControl.v1']`；存储不可用时只在当前窗口生效，面板状态会说明。

## 参数与可读性边界

`readability.css` 只在自己的 `html[data-ag-readability="on"]` 作用域内覆写表面与遮罩 token：`--ag-glass-a`、`--ag-glass-bg`、`--ag-glass-bg-hi`、`--ag-scrim`，以及亮色 Studio 正文遮罩的统一入口。普通玻璃底色沿用各主题的 `--ag-surface` 色相、抬升状态沿用 `--ag-surface-hi`（两种亮色主题的抬升色例外回取基础白）；只把 alpha 换成可读性预设。它不写 `--ag-wp-bright`、`--ag-blur-*`、`--ag-sat`、`--ag-glass-intensity`，也不选择壁纸的 `video`、`canvas` 或媒体宿主。主题自身过滤器的计算值应保持不变。浅色玻璃模式下的 `[data-testid="conversation-view"]::before` 阅读黑幕居中覆盖 `min(1180px, 100%)`（`12%..88%`）并沿用 `studio.css` 的兄弟伪元素纵向 `mask-image` 在 `calc(100% - 156px)` 至 `calc(100% - 88px)` 平滑渐隐至输入舱上沿（消除 16px 分段栅格，不阻断底部输入舱亚克力采样）。

启用本插件时，可读性层是通用玻璃表面 **alpha** 的最终控制者（70–100%）。但在玻璃模式且系统未开启减弱透明度/高对比度时，左栏与提示词输入舱由 `theme-acrylic` + `theme-studio` 使用按壁纸分区采样的独立自适应令牌（`--ag-sb-*`、`--ag-comp-*`）接管，不跟随 `--ag-glass-bg`；本插件继续控制正文阅读遮罩、代码编辑器底色与其余通用抬升表面。

面板的“表面保底”读取当前主题前景色、普通/高亮表面色，按最糟的纯黑或纯白壁纸合成并取较低 WCAG 对比度，**不把蒙版算进保底**。所有内置 Studio 主题的四个预设至少 4.5:1 是颜色模型检查；亮色蒙版在浅色背景上的混合也随之统一控制。它不是对运动壁纸每一帧、每一像素、每个原生组件的实测，不能替代真机整窗截图和视觉验收。

## 回归

```powershell
node --check plugins/wallpaper-engine/index.js
node --check plugins/wallpaper-engine/main.js
node --check plugins/readability-control/readability_runtime.js
node tools/readability_control_regression.mjs
node tools/theme_studio_v2_regression.mjs
npm run test:aux-sidebar
npm run test:plugin
```

`tools/original_visibility_regression.mjs` 验证主动最小化与恢复状态机；`tools/original_frozen_frame_regression.mjs` 验证暂停时保留最后一帧、恢复首帧替换与清理；它们属于 `wallpaper-engine` 的原始 GPU 场景路径。默认沙箱/离线回归不等于在用户正在运行的进程中完成真机验证。
