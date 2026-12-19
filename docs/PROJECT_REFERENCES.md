# 项目来源与设计参考

这个工具包把汉化、主题和壁纸放到同一个工作台里。三者需要解决不同的问题。译文要跟得上动态界面，壁纸不能盖住输入和菜单，工作台恢复后画面还要继续播放。下面按用途说明已有项目给了我们哪些帮助，以及哪些工作由本仓库完成。

## 随仓库交付的上游内容

| 来源 | 本项目使用的部分 | 在仓库里核对 |
|---|---|---|
| [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn) | 本项目从其汉化工具套件衍生，保留上游来源和版权说明。 | [许可](../LICENSE) · [第三方声明](../THIRD_PARTY_NOTICES.md) |
| [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese) | 部分历史词典条目的来源。 | [来源说明](../THIRD_PARTY_NOTICES.md) |
| [Antigravity Chinese Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization/tree/79269b19345345a77b1c1cff1e995f2ead39cf5d) | 当前社区汉化采用渲染层翻译器与词典，通过本仓库的预载插件接入。上游安装器和主进程补丁不参与安装。 | [固定版本、摘要与本地调整](../plugins/i18n-zh/vendor/antigravity-cn-community/UPSTREAM.json) |
| [Three.js](https://github.com/mrdoob/three.js/tree/r170) | 壁纸选关页使用本地 r170 模块。 | [选关页](../design/hub-redesign/b-select.html) · [来源](../design/hub-redesign/vendor/three/README.txt) · [许可](../design/hub-redesign/vendor/three/LICENSE) |

直接 npm 依赖见 [package.json](../package.json) 和 [锁文件](../package-lock.json)，包括处理归档的 [@electron/asar](https://github.com/electron/asar) 和路径模式匹配库 [minimatch](https://github.com/isaacs/minimatch)。版权、许可和第三方内容边界以[第三方声明](../THIRD_PARTY_NOTICES.md)为准。Google Antigravity、Wallpaper Engine 和创意工坊作品各有自己的使用条件。

## 设计参考与对照实验

以下索引记录研发时读过的实现和提炼出的判断方法。列入此处不代表复制了源码、引入了依赖或获得上游背书。

### 工作台里，哪些地方应该透出壁纸？

- [mugonk 的工作台集成](https://github.com/mugonk/antigravity-wallpaper-engine/tree/6678fb2b93909ee28b71afe810e2534900e02b95) 与 [dsh-wallpaper-bridge](https://github.com/vanhungbui-11/dsh-wallpaper-bridge/tree/46fa39d2724a36bd50b575c4d29dd62686daf069) 提供了两种观察角度。前者帮助定位消息表面和吸顶区域，后者便于对照原版窗口的嵌入与退出。检查时需要分别观察背景、前景输入和窗口归属。
- [dsh-video-skin](https://github.com/Something11235/dsh-video-skin) 的外观处理启发了局部透明、独立蒙版和主题还原的设计。让背景忽略指针事件可以保护输入，但常驻容器还需要明确的媒体释放规则。旧媒体的迟到错误不能清掉新媒体。
- 本仓库的入口为[主题与材质](../plugins/theme-studio/)、[可读性控制](../plugins/readability-control/)和[壁纸插件](../plugins/wallpaper-engine/)。核对视觉效果时应同时打开菜单、切换子对话，并在明暗主题下检查正文对比度。

### 为什么窗口尺寸对了，画面还可能差一帧？

- [OBS 的 WinRT 捕获](https://github.com/obsproject/obs-studio/blob/2c85e9212c713b56d2aaff2817595beb55c60c41/libobs-winrt/winrt-capture.cpp#L145-L205) 和 [Win32CaptureSample](https://github.com/robmikh/Win32CaptureSample/blob/49fefe79fd9b11025f0b5eb91783a98888516070/Win32CaptureSample/SimpleCapture.cpp#L140-L232) 帮助区分内容尺寸、纹理尺寸与帧池重建。窗口变大时，旧帧仍可能在途。核对[采集代码](../native-src/preview_capture.cpp)时要同时看这三个量。
- [Electron 共享纹理测试](https://github.com/electron/electron/blob/v44.9.1/spec/api-shared-texture.spec.ts#L263-L330) 提供引用归还和重复释放的测试思路。[Chromium 窗口遮挡设计](https://github.com/chromium/chromium/blob/8556e77ab3628fc534afd341c18ffa499f502334/docs/windows_native_window_occlusion_tracking.md) 与 [Lively](https://github.com/rocksdanister/lively/tree/bbffe033a85e5b4b6f65e127bd01efef72ffa703) 帮助区分失焦、局部遮挡与完全隐藏。
- [WebView2Samples](https://github.com/MicrosoftEdge/WebView2Samples/tree/e0f1def59f6e1189ec736b64483915a761c59d45) 和 [Flutter Windows](https://github.com/flutter/flutter/tree/a0e9b9dbf78c8a5ef39b45a7efd40ed2de19c1a7) 用来对照窗口布局、裁剪和提交顺序。分栏移动时，既要看新区域是否受保护，也要看旧区域是否及时恢复。调用返回无法证明屏幕已经显示新画面。
- [PHS-Radio 的在播调整测试](https://github.com/fengsangzbg/PHS-Radio/blob/88cc93bca9591a83a34e2e227830e69b8b971e86/tests/wallpaper_engine_capture_test.cpp#L1673-L1692) 与 [Mineradio 的窗口桥接](https://github.com/oirge/Mineradio/blob/bd48d41e1855c0271d2c3f3e43f5babc43d7bfc2/desktop/wallpaper-engine-bridge.js#L828-L833) 用于区分窗口跟随、内容更新和重新打开作品。收到一批目标尺寸的图像，仍要验证帧内容在变化、作品状态没有重置。

### 为什么把视频放进 Worker 仍可能等待前台？

- [Chromium 的共享图形上下文](https://github.com/chromium/chromium/blob/dd78960ccd8a03a2fe1f629543d27783885b78e9/third_party/blink/renderer/platform/graphics/gpu/shared_gpu_context.cc) 和 [Skia 的画布绘制入口](https://github.com/google/skia/blob/747cf654ed6f864f4402e7d6eb54a6ede60141e5/src/core/SkCanvas.cpp#L2359-L2370) 帮助定位 Canvas 调用经过的层次。解码完成、颜色转换、画布写入和最终显示需要分别计时。特定条件下获取图形上下文仍会等待渲染主线程。
- [GStreamer](https://github.com/GStreamer/gstreamer/blob/100c21e1faf68efe7f3830b6e9f856760697ab48/subprojects/gstreamer/libs/gst/base/gstbasesrc.c#L3152-L3176) 的分段结束处理与 [mpv 循环逻辑](https://github.com/mpv-player/mpv/blob/e48ac7ce08462f5e33af6ef9deeac6fa87eef01e/player/playloop.c#L913-L950) 帮助设计循环边界测试。[libmpv 渲染接口](https://github.com/mpv-player/mpv/blob/e48ac7ce08462f5e33af6ef9deeac6fa87eef01e/include/mpv/render.h#L618-L660) 区分唤醒、绘制与显示反馈。[Web Platform Tests](https://github.com/web-platform-tests/wpt/tree/01803d4857e7ce9f094b272e1b281c5c4a9684d4) 提供浏览器媒体行为对照。
- [FFmpeg](https://github.com/FFmpeg/FFmpeg/tree/a5e6c0175a7245fc1a9f4639da2810156128aa8b) 研究涵盖时间戳、帧队列和色彩转换。独立辅助进程调用 libswscale 的特定原型在端到端性能及色彩对照中未通过，未采用。这个结果只适用于该原型，不能据此评价库本身。

### 能否完全脱离 Wallpaper Engine？

- [WebWallGL](https://github.com/oneincase/webwallgl/tree/de203cb8de525daef607687227afe4670e38ba16)、[Never8187 的集成](https://github.com/Never8187/antigravity_wallpaper_engine/tree/c9e728513532ffbff3974a99cb577344890614e7) 和前述 mugonk 项目帮助评估浏览器重绘。多个集成可能依赖同一渲染核心，不能将其当作多个独立的兼容性证明。
- [Open Wallpaper Engine](https://github.com/waywallen/open-wallpaper-engine/tree/07621bc70b497b362753063d4afe518139806cc4)、[wallpaper-scene-renderer](https://github.com/CaptSilver/wallpaper-scene-renderer/tree/3d25c4e492d3b7d76dfaeed6e03cefb43cb222b9)、[we-linux](https://github.com/zHappySnake/we-linux/tree/bef76be3afea2ba6ffc83e4ddd12a738f5551c59) 与 [wp2video](https://github.com/unio207/wp2video/tree/8977a7f4914bac3b3cdcf4746f2f126ddd13cce1) 用于比较场景解析、设计坐标、平台适配和录制。读出素材、画出一帧、保持脚本时钟和复现交互是四项不同的能力。
- 本项目保留[原版预览路径](ORIGINAL_PREVIEW_TRUST.md)。可通过[构建说明](../native-src/README.md)查看 Windows 捕获模块的来源与核验范围。普通图片、视频的播放结果不能推导出所有 Scene 或 Web 作品都兼容。

## 继续阅读

[首次选源](FIRST_APPLY.md) · [安装与使用](../README.md) · [实测版本与开发交接](../HANDOFF.md) · [第三方声明](../THIRD_PARTY_NOTICES.md)
