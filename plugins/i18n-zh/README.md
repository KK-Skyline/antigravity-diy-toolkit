# 简体中文汉化插件

所有界面模式只注入一份社区 DOM 引擎。默认简体直接使用固定版的词典和规则。繁体把 `dicts_tw/` 作为词典，不载入简体核心词表。上游内置动态规则仍可能产生简体用语，繁体并未逐条验收。旧简体词典仅供历史比较，旧 DOM 监听器已移除。

标题模式通过单次注入的词典副本设置，不改变后续窗口的默认值。菜单、托盘、加载页和更新弹窗仍由主进程补丁处理。关闭汉化时两种渲染器都不应出现在预载中。

## 社区引擎

渲染层采用 [antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization) 的 DOM 翻译引擎和词典，固定在上游 `v2.42.0`、提交 `79269b19345345a77b1c1cff1e995f2ead39cf5d`，MIT 许可。只集成渲染层；不调用上游安装器，不替换 ASAR，也不覆盖本工具的主进程和主题、壁纸、可读性定制。

上游源码位于 `vendor/antigravity-cn-community/`，原始与本地哈希、许可范围记录在 `vendor/antigravity-cn-community/UPSTREAM.json`。本地只补了兼容保护：在遍历、影子根监听以及后续文本节点／属性更新时遵守显式 `translate="no"` 和 `.notranslate`，包括影子根直接 Text 节点和位于 opt-out 祖先内的未标记 shadow host；同时按 `data-testid="user-input-step"`、`planner-response-text` 及相应类保护用户正文和规划文本。工作台命令、浏览器开孔和地址、会话标题、编辑器及图标也按祖先排除。

## 验证

`npm run test:localization`（或直接运行 `tools/community_localization_regression.mjs`）核验上游固定哈希、两套运行时的组合与语言回退，并用本机真实 Chromium 检查静态、动态、占位符、影子根文本；保护测试使用词典命中词，并在同一文本节点和输入框上继续修改内容，确认代码、可编辑正文、用户消息、规划文本和显式排除区域（含祖先排除下的影子根）不被改写，同时用普通节点作翻译正向对照。找不到 Chromium 时该脚本只报告静态检查通过并明确标出浏览器部分跳过。
