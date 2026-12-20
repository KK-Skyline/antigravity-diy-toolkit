# 壁纸选关

点客户端的「壁纸」入口后直接打开 `/candidates/b-select.html#launch=<ticket>`。选关页把地址里的一次性票据兑换成同一标签页的会话并随即清掉 hash，正常启动不经过管理页。若无法使用标签页存储或初始化 WebGL，入口会把尚未兑换的票据交给同源 /library 管理页，保留管理功能。

正式服务由仓库根目录的 wallpaper_hub_server.js 提供：`/`、`/index.html` 302 到选关页，选关页及它引用的脚本走白名单（其它候选页 404）。选关页左上角的「进入壁纸库」胶囊走 `/library`，返回最初的管理页（旧模板原样渲染，右上角「壁纸选关」回选关）；选关页和管理页共用 hub_i18n.js，hub.js、hub.css、hub_i18n.css 只在 `/library` 里引用。其它候选页（a-gallery、b2-type、c-projector、d-obsidian）保留为设计原型，用 proto_server.mjs 预览。选关使用同源资源、现有的资源身份与真实应用接口。请勿直接打开本地 HTML 文件。共享资源包括 shared/kit.js、shared/superres.js、本地 Three.js 和许可。hd_source.py 由 Hub 调用，不能通过页面下载。

复验可在包含默认关闭配置的干净检出中运行 `node --test --test-name-pattern=F08 tools/first_apply_regression.mjs`。路由检查不覆盖真实 GPU 和用户选源操作。
