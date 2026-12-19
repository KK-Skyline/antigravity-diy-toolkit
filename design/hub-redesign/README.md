# 壁纸选关

从正式 Hub 启动后，同一标签页完成会话初始化，再进入《壁纸选关》。左上角的「壁纸管理」可调整设置或停用壁纸。管理页的「壁纸选关」可返回选关。浏览器无法延续会话或建立 WebGL 2 上下文时保留管理页。

正式服务由仓库根目录的 wallpaper_hub_server.js 提供。选关使用同源资源、现有的资源身份与真实应用接口。请勿直接打开本地 HTML 文件。共享资源包括 shared/kit.js、shared/superres.js、本地 Three.js 和许可。hd_source.py 由 Hub 调用，不能通过页面下载。

复验可在包含默认关闭配置的干净检出中运行 `node --test --test-name-pattern=F08 tools/first_apply_regression.mjs`。路由检查不覆盖真实 GPU 和用户选源操作。
