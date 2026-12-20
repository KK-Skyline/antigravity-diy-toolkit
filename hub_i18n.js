'use strict';

// Every user-visible Wallpaper Hub string lives here; tools/hub_i18n_regression.mjs rejects unregistered CJK literals.
// 壁纸选择库所有用户可见文案只登记在这里；tools/hub_i18n_regression.mjs 会拦截未登记的中文字面量。
const HUB_LOCALES = {
    'zh-CN': {
        'stage.submitting': '正在换上「{title}」…',
        'stage.loading': '正在读取壁纸库…',
        'stage.loadFailed': '无法读取壁纸库',
        'stage.empty': '壁纸库为空',
        'stage.noMatch': '没有匹配的壁纸。换个关键词，或按 Esc 清空搜索。',
        'stage.category': '这个分类没有壁纸。',
        'stage.noCover': '，无封面预览',
        'stage.animated': '，带动态预览',
        'stage.active': '，正在使用',
        'stage.noPreview': '暂无封面预览，可以直接应用。',
        'stage.hint': '左边就是编辑器里的样子。双击滑块恢复默认。',
        'stage.checking': '正在查询应用状态…',
        'stage.again': '重新应用这张',
        'stage.use': '就用这张',
        'stage.manualOffline': '请手动打开 Antigravity（状态查询暂断）',
        'stage.retry': '状态查询暂时中断，正在重试…',
        'stage.manualRefresh': '请手动打开 Antigravity，刷新选关页查状态。',
        'stage.waiting': '壁纸已准备，刷新选关页可查看显示状态。',
        'stage.unknown': '无法确认应用状态，刷新选关页可重新查询。',
        'type.image': '图片',
        'type.other': '其他',
        'empty.noDownloads': '未找到已下载的壁纸。请在 Steam 创意工坊订阅并下载后刷新。',
        'preview.failed': '预览加载失败',
        'preview.sourceChanged': '预览来源已更新，请刷新。',
        'preview.tooLarge': '预览文件过大。',
        'preview.busy': '预览暂忙，请刷新后重试。',
        'apply.recentFailed': '最近一次壁纸请求失败。',
        'apply.unconfirmed': '无法确认结果，刷新壁纸库后可重新查看。',
        'apply.previousVisible': '此前提交的壁纸已显示。',
        'apply.visible': '壁纸已在客户端显示。',
        'apply.historicalVisible': '这次应用曾已显示。',
        'apply.retained': '所选壁纸未能显示，已保留原壁纸。',
        'apply.failed': '所选壁纸未能显示。',
        'apply.attempt': '客户端正在尝试显示，结果尚未确认。',
        'apply.manualStart': '壁纸已准备，请手动打开 Antigravity。',
        'apply.prepared': '壁纸已准备，等待客户端显示。',
        'apply.preparing': '正在准备壁纸。',
        'apply.previousPending': '此前提交的壁纸仍在处理中。',
        'apply.reconnecting': '暂时无法查询状态，正在重新连接。',
        'apply.disconnected': '连接中断，请刷新壁纸库查看状态。',
        'apply.statusError': '无法查询应用状态。',
        'apply.submitting': '正在提交所选壁纸。',
        'apply.checking': '未收到结果，正在查询此次请求。',
        'apply.coverWarning': '未能生成高清封面，仍将使用原始视频。',
        'config.readFailed': '无法读取壁纸参数，请重新选择这张壁纸重试。',
        'error.WORKSHOP_SCAN_FAILED': '无法读取 Steam 壁纸库。',
        'error.RESOURCE_CHANGED': '素材已变化，请刷新后重新选择。',
        'error.ENGINE_REQUIRED': '此壁纸需要 Wallpaper Engine 原引擎。',
        'error.MISSING_MEDIA': '所选壁纸缺少入口素材。',
        'error.INVALID_PROJECT': '无法读取项目清单或场景包。',
        'error.UNSUPPORTED_PROJECT': '暂不支持所选壁纸类型。',
        'error.APPLICATION_TIMEOUT': '安装器没有返回结果，请重试。',
        'error.APPLICATION_REPLACED': '此次准备已由后续应用替换。',
        'error.PRESENTER_UNSUPPORTED': '此客户端无法验证壁纸出画，原设置已保留。',
        'error.WALLPAPER_RUNTIME_MISSING': '壁纸运行模块已移除，历史壁纸已停用。',
        'error.WALLPAPER_RUNTIME_UNVERIFIED': '无法核实旧安装的显示记录，原设置已保留。',
        'error.WALLPAPER_DEPLOYMENT_REPLACED': '客户端包已更替，请重新应用。',
        'error.WALLPAPER_RESTORE_PENDING': '请等待客户端恢复完成后再应用。',
        'error.WALLPAPER_RECOVERY_PENDING': '上次换包中断，请重新应用壁纸以恢复安装。',
        'error.OPERATION_UNAVAILABLE': '此次应用已结束，请重新选择。',
        'error.CLIENT_RUNNING': 'Antigravity 正在运行，请关闭后重试。',
        'error.ARCHIVE_IN_USE': '客户端归档正在使用，请关闭 Antigravity 后重试。',
        'error.BASELINE_CONSENT_REQUIRED': '请按 README 核对来源并完成首次安装，再回到壁纸库应用。',
        'error.RUNTIME_DEPENDENCIES_MISSING': '请在项目根目录运行 npm ci --omit=dev 后重试。',
        'error.MEDIA_INVALID': '客户端未能解码所选壁纸。',
        'error.ORIGINAL_CAPTURE_UNAVAILABLE': '无法加载原版壁纸的捕获模块，已保留当前壁纸。',
        'error.PRESENTATION_TIMEOUT': '等待客户端显示壁纸超时。',
        'error.PRESENTATION_PREPARE_TIMEOUT': '准备原版壁纸（暂存、校验、启动引擎）超时。',
        'error.PRESENTATION_UNVERIFIED': '壁纸已解码，工作台显示尚未确认。',
        'error.WALLPAPER_ATTEMPT_INVALID': '无法核实壁纸显示记录。',
        'error.PRESENTATION_INTERRUPTED': '上次显示中断，请重新应用。',
        'error.PRESENTATION_OUTCOME_UNCOMMITTED': '未能保存显示结果，请重新应用。',
        'doc.title': '壁纸选择库 · Antigravity',
        'brand.title': 'Antigravity 壁纸选择库',
        'brand.subtitle': 'Wallpaper Engine 创意工坊',
        'search.placeholder': '搜索壁纸名称或工坊 ID…',
        'lang.label': '界面语言',
        'action.refresh': '刷新壁纸库',
        'action.candidates': '壁纸选关',
        'status.loading': '正在读取壁纸库…',
        'status.scanning': '正在扫描壁纸库…',
        'status.ready': '已订阅壁纸 {count} 款',
        'status.scanFailed': '扫描失败：{detail}',
        'session.reopen': '请从客户端的壁纸入口或本机启动脚本重新打开壁纸选择库。',
        'type.all': '全部',
        'type.scene': '场景',
        'type.video': '视频',
        'type.web': '网页',
        'type.active': '当前生效',
        'hint.clickCard': '点击卡片调整壁纸效果',
        'empty.noMatch': '没有匹配的壁纸',
        'card.animated': '动态',
        'card.active': '已生效',
        'card.configure': '调整 →',
        'drawer.title': '壁纸设置',
        'drawer.close': '关闭',
        'drawer.section': '显示效果',
        'slider.opacity': '不透明度',
        'slider.blur': '毛玻璃模糊',
        'slider.brightness': '亮度',
        'slider.contrast': '对比度',
        'slider.saturate': '饱和度',
        'slider.darken': '边缘暗角',
        'action.reset': '恢复默认参数',
        'action.apply': '应用壁纸并重启 Antigravity',
        'action.applying': '正在应用壁纸并重启…',
        'action.openFolder': '打开壁纸所在文件夹',
        'action.viewOnSteam': '在 Steam 创意工坊中查看',
        'error.unknown': '未知错误',
        'error.HUB_SESSION_REQUIRED': '请从客户端的壁纸入口或本机启动脚本重新打开壁纸选择库。',
        'error.INSTALLATION_REQUIRED': '请先安装客户端，再重新打开壁纸选择库。',
        'error.APPLY_BUSY': '已有应用任务正在执行，请稍候。',
        'error.APPLY_FAILED': '应用失败，请查看壁纸选择库的服务日志。',
        'error.INVALID_REQUEST': '请求参数无效。',
        'error.OPEN_FOLDER_FAILED': '无法打开壁纸所在文件夹。'
    },
    'zh-TW': {
        'stage.submitting': '正在套用「{title}」…',
        'stage.loading': '正在讀取桌布庫…',
        'stage.loadFailed': '無法讀取桌布庫',
        'stage.empty': '桌布庫是空的',
        'stage.noMatch': '沒有符合的桌布。換個關鍵字，或按 Esc 清除搜尋。',
        'stage.category': '這個分類沒有桌布。',
        'stage.noCover': '，無封面預覽',
        'stage.animated': '，有動態預覽',
        'stage.active': '，使用中',
        'stage.noPreview': '沒有封面預覽，可直接套用。',
        'stage.hint': '左側是編輯器預覽。按兩下滑桿還原預設值。',
        'stage.checking': '正在查詢套用狀態…',
        'stage.again': '重新套用這張',
        'stage.use': '套用這張',
        'stage.manualOffline': '請手動開啟 Antigravity（狀態查詢中斷）',
        'stage.retry': '狀態查詢暫時中斷，正在重試…',
        'stage.manualRefresh': '請手動開啟 Antigravity，重新整理選關頁查看狀態。',
        'stage.waiting': '桌布已準備好，重新整理選關頁查看顯示狀態。',
        'stage.unknown': '無法確認套用狀態，請重新整理選關頁再查詢。',
        'type.image': '圖片',
        'type.other': '其他',
        'empty.noDownloads': '找不到已下載的桌布。請在 Steam 工作坊訂閱並下載後重新整理。',
        'preview.failed': '預覽載入失敗',
        'preview.sourceChanged': '預覽來源已更新，請重新整理。',
        'preview.tooLarge': '預覽檔案過大。',
        'preview.busy': '預覽暫時忙碌，請重新整理後再試。',
        'apply.recentFailed': '最近一次桌布要求失敗。',
        'apply.unconfirmed': '無法確認結果，請重新整理桌布庫後再查看。',
        'apply.previousVisible': '先前送出的桌布已顯示。',
        'apply.visible': '桌布已在用戶端顯示。',
        'apply.historicalVisible': '這次套用曾經顯示。',
        'apply.retained': '所選桌布未能顯示，已保留原桌布。',
        'apply.failed': '所選桌布未能顯示。',
        'apply.attempt': '用戶端正在嘗試顯示，結果尚未確認。',
        'apply.manualStart': '桌布已準備，請手動開啟 Antigravity。',
        'apply.prepared': '桌布已準備，正在等候用戶端顯示。',
        'apply.preparing': '正在準備桌布。',
        'apply.previousPending': '先前送出的桌布仍在處理中。',
        'apply.reconnecting': '暫時無法查詢狀態，正在重新連線。',
        'apply.disconnected': '連線中斷，請重新整理桌布庫以查看狀態。',
        'apply.statusError': '無法查詢套用狀態。',
        'apply.submitting': '正在送出所選桌布。',
        'apply.checking': '未收到結果，正在查詢此次要求。',
        'apply.coverWarning': '未能產生高解析度封面，仍會使用原始影片。',
        'config.readFailed': '無法讀取桌布參數，請重新選擇這張桌布再試一次。',
        'error.WORKSHOP_SCAN_FAILED': '無法讀取 Steam 桌布庫。',
        'error.RESOURCE_CHANGED': '素材已變更，請重新整理後再選擇。',
        'error.ENGINE_REQUIRED': '此桌布需要 Wallpaper Engine 原引擎。',
        'error.MISSING_MEDIA': '所選桌布缺少入口素材。',
        'error.INVALID_PROJECT': '無法讀取專案清單或場景套件。',
        'error.UNSUPPORTED_PROJECT': '暫不支援所選桌布類型。',
        'error.APPLICATION_TIMEOUT': '安裝程式未回傳結果，請再試一次。',
        'error.APPLICATION_REPLACED': '此次準備已由後續套用取代。',
        'error.PRESENTER_UNSUPPORTED': '此用戶端無法驗證桌布顯示，已保留原設定。',
        'error.WALLPAPER_RUNTIME_MISSING': '已移除桌布執行模組，歷史桌布已停用。',
        'error.WALLPAPER_RUNTIME_UNVERIFIED': '無法核實舊安裝的顯示紀錄，已保留原設定。',
        'error.WALLPAPER_DEPLOYMENT_REPLACED': '用戶端套件已更換，請重新套用。',
        'error.WALLPAPER_RESTORE_PENDING': '請等候用戶端復原完成後再套用。',
        'error.WALLPAPER_RECOVERY_PENDING': '上次更換套件時中斷，請重新套用桌布以復原安裝。',
        'error.OPERATION_UNAVAILABLE': '此次套用已結束，請重新選擇。',
        'error.CLIENT_RUNNING': 'Antigravity 正在執行，請關閉後再試。',
        'error.ARCHIVE_IN_USE': '用戶端封存檔正在使用，請關閉 Antigravity 後再試。',
        'error.BASELINE_CONSENT_REQUIRED': '請依 README 核對來源並完成首次安裝，再回到桌布庫套用。',
        'error.RUNTIME_DEPENDENCIES_MISSING': '請在專案根目錄執行 npm ci --omit=dev 後再試。',
        'error.MEDIA_INVALID': '用戶端未能解碼所選桌布。',
        'error.ORIGINAL_CAPTURE_UNAVAILABLE': '無法載入原版桌布的擷取模組，已保留目前桌布。',
        'error.PRESENTATION_TIMEOUT': '等候用戶端顯示桌布逾時。',
        'error.PRESENTATION_PREPARE_TIMEOUT': '準備原版桌布（暫存、校驗、啟動引擎）逾時。',
        'error.PRESENTATION_UNVERIFIED': '桌布已解碼，工作台顯示尚未確認。',
        'error.WALLPAPER_ATTEMPT_INVALID': '無法核實桌布顯示紀錄。',
        'error.PRESENTATION_INTERRUPTED': '上次顯示中斷，請重新套用。',
        'error.PRESENTATION_OUTCOME_UNCOMMITTED': '未能儲存顯示結果，請重新套用。',
        'doc.title': '桌布選擇庫 · Antigravity',
        'brand.title': 'Antigravity 桌布選擇庫',
        'brand.subtitle': 'Wallpaper Engine 工作坊',
        'search.placeholder': '搜尋桌布名稱或工作坊 ID…',
        'lang.label': '介面語言',
        'action.refresh': '重新整理桌布庫',
        'action.candidates': '桌布選關',
        'status.loading': '正在讀取桌布庫…',
        'status.scanning': '正在掃描桌布庫…',
        'status.ready': '已訂閱桌布 {count} 款',
        'status.scanFailed': '掃描失敗：{detail}',
        'session.reopen': '請從用戶端的桌布入口或本機啟動指令碼重新開啟桌布選擇庫。',
        'type.all': '全部',
        'type.scene': '場景',
        'type.video': '影片',
        'type.web': '網頁',
        'type.active': '目前套用',
        'hint.clickCard': '點選卡片即可調整桌布效果',
        'empty.noMatch': '找不到符合的桌布',
        'card.animated': '動態',
        'card.active': '使用中',
        'card.configure': '調整 →',
        'drawer.title': '桌布設定',
        'drawer.close': '關閉',
        'drawer.section': '顯示效果',
        'slider.opacity': '不透明度',
        'slider.blur': '模糊度',
        'slider.brightness': '亮度',
        'slider.contrast': '對比',
        'slider.saturate': '飽和度',
        'slider.darken': '邊緣暗角',
        'action.reset': '重設為預設值',
        'action.apply': '套用桌布並重新啟動 Antigravity',
        'action.applying': '正在套用桌布並重新啟動…',
        'action.openFolder': '開啟桌布所在資料夾',
        'action.viewOnSteam': '在 Steam 工作坊中檢視',
        'error.unknown': '未知的錯誤',
        'error.HUB_SESSION_REQUIRED': '請從用戶端的桌布入口或本機啟動指令碼重新開啟桌布選擇庫。',
        'error.INSTALLATION_REQUIRED': '請先安裝用戶端，再重新開啟桌布選擇庫。',
        'error.APPLY_BUSY': '已有套用作業正在執行，請稍候。',
        'error.APPLY_FAILED': '套用失敗，請查看桌布選擇庫的服務記錄。',
        'error.INVALID_REQUEST': '要求參數無效。',
        'error.OPEN_FOLDER_FAILED': '無法開啟桌布所在資料夾。'
    },
    en: {
        'stage.submitting': 'Applying {title}…',
        'stage.loading': 'Loading wallpapers…',
        'stage.loadFailed': 'Cannot load wallpapers',
        'stage.empty': 'No wallpapers',
        'stage.noMatch': 'No matches. Try another term or press Esc to clear.',
        'stage.category': 'No wallpapers in this category.',
        'stage.noCover': ' · No cover',
        'stage.animated': ' · Animated preview',
        'stage.active': ' · In use',
        'stage.noPreview': 'No cover. You can still apply this wallpaper.',
        'stage.hint': 'Double-click a slider to reset it.',
        'stage.checking': 'Checking status…',
        'stage.again': 'Apply again',
        'stage.use': 'Apply wallpaper',
        'stage.manualOffline': 'Status offline. Open Antigravity manually.',
        'stage.retry': 'Status unavailable. Retrying…',
        'stage.manualRefresh': 'Open Antigravity, then refresh to check.',
        'stage.waiting': 'Wallpaper ready. Refresh to check display status.',
        'stage.unknown': 'Status unknown. Refresh to check again.',
        'type.image': 'Image',
        'type.other': 'Other',
        'empty.noDownloads': 'No downloaded wallpapers found. Download wallpapers in Steam Workshop, then refresh.',
        'preview.failed': 'Preview could not load',
        'preview.sourceChanged': 'The preview source changed. Refresh the library.',
        'preview.tooLarge': 'The preview file is too large.',
        'preview.busy': 'Previews are busy. Refresh and try again.',
        'apply.recentFailed': 'The last wallpaper request failed.',
        'apply.unconfirmed': 'Could not confirm the result. Refresh the library to check again.',
        'apply.previousVisible': 'The previous request is now visible.',
        'apply.visible': 'The wallpaper is visible in Antigravity.',
        'apply.historicalVisible': 'This wallpaper was displayed earlier.',
        'apply.retained': 'The selected wallpaper could not display. The previous wallpaper was kept.',
        'apply.failed': 'The selected wallpaper could not display.',
        'apply.attempt': 'Antigravity is trying to display the wallpaper.',
        'apply.manualStart': 'The wallpaper is prepared. Open Antigravity manually.',
        'apply.prepared': 'Wallpaper prepared. Waiting for Antigravity to display it.',
        'apply.preparing': 'Preparing the wallpaper.',
        'apply.previousPending': 'The previous request is still pending.',
        'apply.reconnecting': 'Status unavailable. Reconnecting.',
        'apply.disconnected': 'Connection lost. Refresh the library to check the status.',
        'apply.statusError': 'Could not read the application status.',
        'apply.submitting': 'Submitting the selected wallpaper.',
        'apply.checking': 'Checking the request for a result.',
        'apply.coverWarning': 'Could not create an HD cover. The original video will still be used.',
        'config.readFailed': 'Could not read the wallpaper settings. Select this wallpaper again to retry.',
        'error.WORKSHOP_SCAN_FAILED': 'Could not read the Steam wallpaper library.',
        'error.RESOURCE_CHANGED': 'The resource changed. Refresh the library and select it again.',
        'error.ENGINE_REQUIRED': 'This wallpaper needs the original Wallpaper Engine renderer.',
        'error.MISSING_MEDIA': 'The selected wallpaper is missing its source media.',
        'error.INVALID_PROJECT': 'Could not read the project manifest or scene package.',
        'error.UNSUPPORTED_PROJECT': 'The selected wallpaper type is unsupported.',
        'error.APPLICATION_TIMEOUT': 'The installer did not return a result. Try again.',
        'error.APPLICATION_REPLACED': 'A later request replaced this preparation.',
        'error.PRESENTER_UNSUPPORTED': 'This client cannot verify wallpaper presentation. The previous settings were kept.',
        'error.WALLPAPER_RUNTIME_MISSING': 'The wallpaper runtime was removed. The previous wallpaper was disabled.',
        'error.WALLPAPER_RUNTIME_UNVERIFIED': 'Could not verify the previous display record. The settings were kept.',
        'error.WALLPAPER_DEPLOYMENT_REPLACED': 'The client package changed. Apply the wallpaper again.',
        'error.WALLPAPER_RESTORE_PENDING': 'Wait for the client restore to finish before applying.',
        'error.WALLPAPER_RECOVERY_PENDING': 'The previous package update was interrupted. Apply the wallpaper again to recover the installation.',
        'error.OPERATION_UNAVAILABLE': 'This request has ended. Choose the wallpaper again.',
        'error.CLIENT_RUNNING': 'Antigravity is running. Close it and try again.',
        'error.ARCHIVE_IN_USE': 'The client archive is in use. Close Antigravity and try again.',
        'error.BASELINE_CONSENT_REQUIRED': 'Follow the first-install steps in the README to verify the source and install, then reopen the Hub.',
        'error.RUNTIME_DEPENDENCIES_MISSING': 'Run npm ci --omit=dev from the project root, then try again.',
        'error.MEDIA_INVALID': 'Antigravity could not decode the selected wallpaper.',
        'error.ORIGINAL_CAPTURE_UNAVAILABLE': 'The original wallpaper capture module could not be loaded. The current wallpaper was kept.',
        'error.PRESENTATION_TIMEOUT': 'Waiting for Antigravity to display the wallpaper timed out.',
        'error.PRESENTATION_PREPARE_TIMEOUT': 'Preparing the original wallpaper (staging, verification, engine start) timed out.',
        'error.PRESENTATION_UNVERIFIED': 'The wallpaper decoded. Display in the workbench could not be verified.',
        'error.WALLPAPER_ATTEMPT_INVALID': 'Could not verify the display record.',
        'error.PRESENTATION_INTERRUPTED': 'The previous display was interrupted. Apply the wallpaper again.',
        'error.PRESENTATION_OUTCOME_UNCOMMITTED': 'Could not save the display result. Apply the wallpaper again.',
        'doc.title': 'Wallpaper Hub · Antigravity',
        'brand.title': 'Antigravity Wallpaper Hub',
        'brand.subtitle': 'Wallpaper Engine Workshop',
        'search.placeholder': 'Search by title or Workshop ID…',
        'lang.label': 'Interface language',
        'action.refresh': 'Refresh library',
        'action.candidates': 'Wallpaper stage select',
        'status.loading': 'Loading wallpapers…',
        'status.scanning': 'Scanning wallpapers…',
        'status.ready': 'Subscribed wallpapers: {count}',
        'status.scanFailed': 'Scan failed: {detail}',
        'session.reopen': 'Reopen Wallpaper Hub from the Wallpaper button in Antigravity or the local launch script.',
        'type.all': 'All',
        'type.scene': 'Scene',
        'type.video': 'Video',
        'type.web': 'Web',
        'type.active': 'Active',
        'hint.clickCard': 'Click a card to adjust its look',
        'empty.noMatch': 'No wallpapers match',
        'card.animated': 'Animated',
        'card.active': 'Active',
        'card.configure': 'Adjust →',
        'drawer.title': 'Wallpaper settings',
        'drawer.close': 'Close',
        'drawer.section': 'Appearance',
        'slider.opacity': 'Opacity',
        'slider.blur': 'Blur',
        'slider.brightness': 'Brightness',
        'slider.contrast': 'Contrast',
        'slider.saturate': 'Saturation',
        'slider.darken': 'Vignette',
        'action.reset': 'Reset to defaults',
        'action.apply': 'Apply and restart Antigravity',
        'action.applying': 'Applying and restarting…',
        'action.openFolder': 'Open wallpaper folder',
        'action.viewOnSteam': 'View on Steam Workshop',
        'error.unknown': 'Unknown error',
        'error.HUB_SESSION_REQUIRED': 'Reopen Wallpaper Hub from the Wallpaper button in Antigravity or the local launch script.',
        'error.INSTALLATION_REQUIRED': 'Install Antigravity, then reopen Wallpaper Hub.',
        'error.APPLY_BUSY': 'Another apply is already running. Please wait.',
        'error.APPLY_FAILED': 'Apply failed. Check the Wallpaper Hub server log.',
        'error.INVALID_REQUEST': 'Invalid request.',
        'error.OPEN_FOLDER_FAILED': 'Couldn\'t open the wallpaper folder.'
    }
};

const HUB_LOCALE_IDS = Object.keys(HUB_LOCALES);
const HUB_LOCALE_STORAGE_KEY = 'ag.hub.locale';
const HUB_I18N_ATTRIBUTES = ['placeholder', 'title', 'aria-label'];

function normalizeHubLocale(tag) {
    if (typeof tag !== 'string') return '';
    const value = tag.trim().replace(/_/g, '-').toLowerCase();
    if (value === 'en' || value.startsWith('en-')) return 'en';
    if (/^zh-(tw|hk|mo|hant)(-|$)/.test(value)) return 'zh-TW';
    if (value === 'zh' || value.startsWith('zh-')) return 'zh-CN';
    return '';
}

// Manual choice wins, then the locale the client was installed with, then the browser; unsupported languages get English.
// 手动选择优先，其次是客户端安装语言，再次是浏览器语言；不支持的语言回退英文。
function resolveHubLocale({ stored, install, languages = [] } = {}) {
    for (const candidate of [stored, install, ...languages]) {
        const locale = normalizeHubLocale(candidate);
        if (locale) return locale;
    }
    return 'en';
}

function formatHubMessage(template, vars) {
    return template.replace(/\{(\w+)\}/g, (match, name) =>
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match);
}

function createHubI18n(win) {
    const doc = win.document;
    const listeners = new Set();
    let locale = 'en';

    function readStored() {
        try { return win.localStorage.getItem(HUB_LOCALE_STORAGE_KEY); }
        catch { return null; }
    }

    function persist(value) {
        try { win.localStorage.setItem(HUB_LOCALE_STORAGE_KEY, value); }
        catch {
            // Storage may be disabled; the choice still applies to this page.
            // 浏览器可能禁用存储；本页仍然使用所选语言。
        }
    }

    function t(key, vars = {}) {
        let template = HUB_LOCALES[locale][key];
        if (template === undefined) {
            console.warn('[Wallpaper Hub] Missing translation:', locale, key);
            template = HUB_LOCALES['zh-CN'][key] ?? key;
        }
        return formatHubMessage(template, vars);
    }

    function elementsIn(scope, selector) {
        const found = scope.querySelectorAll ? Array.from(scope.querySelectorAll(selector)) : [];
        if (scope.matches?.(selector)) found.unshift(scope);
        return found;
    }

    function apply(scope = doc) {
        for (const el of elementsIn(scope, '[data-i18n]')) {
            let vars = {};
            if (el.dataset.i18nVars) {
                try { vars = JSON.parse(el.dataset.i18nVars); }
                catch (error) { console.warn('[Wallpaper Hub] Invalid i18n vars:', el.dataset.i18n, error); }
            }
            el.textContent = t(el.dataset.i18n, vars);
        }
        for (const attribute of HUB_I18N_ATTRIBUTES) {
            for (const el of elementsIn(scope, '[data-i18n-' + attribute + ']')) {
                el.setAttribute(attribute, t(el.getAttribute('data-i18n-' + attribute)));
            }
        }
    }

    function syncSwitch() {
        for (const button of doc.querySelectorAll('#langSwitch [data-lang]')) {
            const selected = button.dataset.lang === locale;
            button.setAttribute('aria-checked', String(selected));
            button.tabIndex = selected ? 0 : -1;
        }
    }

    function setLocale(next, { save = true } = {}) {
        const id = normalizeHubLocale(next);
        if (!HUB_LOCALE_IDS.includes(id)) {
            console.warn('[Wallpaper Hub] Unsupported locale:', next);
            return locale;
        }
        locale = id;
        doc.documentElement.lang = id;
        apply();
        syncSwitch();
        if (save) persist(id);
        for (const listener of listeners) listener(id);
        return id;
    }

    function bindSwitch() {
        const group = doc.getElementById('langSwitch');
        if (!group) return;
        group.addEventListener('click', event => {
            const lang = event.target.closest('[data-lang]')?.dataset.lang;
            if (lang && lang !== locale) setLocale(lang);
        });
        group.addEventListener('keydown', event => {
            const buttons = Array.from(group.querySelectorAll('[data-lang]'));
            const index = buttons.findIndex(button => button.dataset.lang === locale);
            const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
            let target;
            if (step) target = buttons[(index + step + buttons.length) % buttons.length];
            else if (event.key === 'Home') target = buttons[0];
            else if (event.key === 'End') target = buttons[buttons.length - 1];
            if (!target) return;
            event.preventDefault();
            setLocale(target.dataset.lang);
            target.focus();
        });
    }

    locale = resolveHubLocale({
        stored: readStored(),
        install: doc.documentElement.dataset.installLocale,
        languages: Array.from(win.navigator?.languages || [win.navigator?.language])
    });
    doc.documentElement.lang = locale;
    apply();
    syncSwitch();
    bindSwitch();

    return {
        t,
        has: key => Object.prototype.hasOwnProperty.call(HUB_LOCALES[locale], key),
        apply,
        setLocale,
        getLocale: () => locale,
        onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); }
    };
}

if (typeof module === 'object' && module.exports) {
    module.exports = { HUB_LOCALES, HUB_LOCALE_IDS, HUB_LOCALE_STORAGE_KEY, normalizeHubLocale, resolveHubLocale, formatHubMessage, createHubI18n };
} else {
    window.HubI18n = createHubI18n(window);
}
