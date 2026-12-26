@AGENTS.md

## Claude Code

- 用户可见界面按 `zh-CN` / `zh-TW` / `en` 三语同步交付：Wallpaper Hub 网页、`plugins/wallpaper-hub-launcher` 标签与提示、三份 README。只改一种语言不算完成。
- Wallpaper Hub 的界面文案只登记在 `hub_i18n.js` 的 `HUB_LOCALES`，静态节点用 `data-i18n*` 属性，动态文案用 `t()`。`npm run test:hub-i18n` 会拦截未登记的中文字面量和三语 key 不齐。
- 繁中用台湾桌面软件惯用词（桌布、套用、重設、重新整理、連接埠），不做字面转写。
- 编辑既有文件保留原换行，遵循 [.gitattributes](.gitattributes)。`.bat` 用 UTF-8 无 BOM、CRLF，`.command` 和 `.githooks/*` 用 LF。
