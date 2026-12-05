---
paths:
  - "hub.js"
  - "hub_i18n.js"
  - "wallpaper_hub_server.js"
  - "core/wallpaper_paths.js"
---

# Wallpaper Hub 与 Codex 性能分支共存

Codex 的 hub 预览 / 扫描提速工作仍未合入 `main`，它重写了这几个文件的数据传输与扫描逻辑。

- 界面层改动不要改 `loadSession`、`authenticatedFetch`、`loadPreview`、`clearPreview`、`fetchWallpapers` 的签名与流程，也不要改服务端 `/api/*` 路由和响应字段；只替换文案字面量、追加 `data-i18n*` 属性。
- 新样式写进 `hub_i18n.css` 或独立文件，不改编译产物 `hub.css`。
- 服务端错误文案在前端按响应的 `code` 映射，服务端原文只作兜底。
