'use strict';

// Every user-visible Wallpaper Hub string lives here; tools/hub_i18n_regression.mjs rejects unregistered CJK literals.
// 壁纸选择库所有用户可见文案只登记在这里；tools/hub_i18n_regression.mjs 会拦截未登记的中文字面量。
const HUB_LOCALES = {
    'zh-CN': {
        'type.image': '图片',
        'type.other': '其他',
        'empty.noDownloads': '未找到已下载的壁纸。请在 Steam 创意工坊订阅并下载后刷新。',
        'preview.sourceChanged': '预览来源已更新，请刷新。',
        'preview.tooLarge': '预览文件过大。',
        'preview.busy': '预览暂忙，请刷新后重试。',
        'error.RESOURCE_CHANGED': '素材已变化，请刷新后重新选择。',
        'doc.title': '壁纸选择库 · Antigravity',
        'brand.title': 'Antigravity 壁纸选择库',
        'brand.subtitle': 'Wallpaper Engine 创意工坊',
        'search.placeholder': '搜索壁纸名称或工坊 ID…',
        'lang.label': '界面语言',
        'action.refresh': '刷新壁纸库',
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
        'preview.failed': '预览加载失败',
        'action.applying': '正在应用壁纸并重启…',
        'action.openFolder': '打开壁纸所在文件夹',
        'action.viewOnSteam': '在 Steam 创意工坊中查看',
        'toast.applied.restart': '壁纸已应用，客户端正在自动重启…',
        'toast.applied.manual': '壁纸已应用，请手动重启客户端以生效。',
        'toast.substituted': '所选壁纸的素材暂不可用（可能只有低清预览或仍在下载），已保留上一张壁纸。',
        'toast.applyFailed': '应用失败：{detail}',
        'toast.restarting': '指令已提交，客户端正在重新加载，请稍候…（若长时间未启动，请手动打开）',
        'toast.requestFailed': '请求失败：{detail}',
        'error.unknown': '未知错误',
        'error.HUB_SESSION_REQUIRED': '请从客户端的壁纸入口或本机启动脚本重新打开壁纸选择库。',
        'error.INSTALLATION_REQUIRED': '请先安装客户端，再重新打开壁纸选择库。',
        'error.APPLY_BUSY': '已有应用任务正在执行，请稍候。',
        'error.WORKSHOP_SCAN_FAILED': '无法读取 Steam 壁纸库。',
        'error.APPLY_FAILED': '应用失败，请查看壁纸选择库的服务日志。',
        'error.INVALID_REQUEST': '请求参数无效。',
        'error.OPEN_FOLDER_FAILED': '无法打开壁纸所在文件夹。'
    },
    'zh-TW': {
        'type.image': '圖片',
        'type.other': '其他',
        'empty.noDownloads': '找不到已下載的桌布。請在 Steam 工作坊訂閱並下載後重新整理。',
        'preview.sourceChanged': '預覽來源已更新，請重新整理。',
        'preview.tooLarge': '預覽檔案過大。',
        'preview.busy': '預覽暫時忙碌，請重新整理後再試。',
        'error.RESOURCE_CHANGED': '素材已變更，請重新整理後再選擇。',
        'doc.title': '桌布選擇庫 · Antigravity',
        'brand.title': 'Antigravity 桌布選擇庫',
        'brand.subtitle': 'Wallpaper Engine 工作坊',
        'search.placeholder': '搜尋桌布名稱或工作坊 ID…',
        'lang.label': '介面語言',
        'action.refresh': '重新整理桌布庫',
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
        'preview.failed': '預覽載入失敗',
        'action.applying': '正在套用桌布並重新啟動…',
        'action.openFolder': '開啟桌布所在資料夾',
        'action.viewOnSteam': '在 Steam 工作坊中檢視',
        'toast.applied.restart': '桌布已套用，用戶端正在自動重新啟動…',
        'toast.applied.manual': '桌布已套用，請手動重新啟動用戶端以生效。',
        'toast.substituted': '所選桌布的素材暫時無法使用（可能只有低解析度預覽或仍在下載），已保留上一張桌布。',
        'toast.applyFailed': '套用失敗：{detail}',
        'toast.restarting': '指令已送出，用戶端正在重新載入，請稍候…（若長時間未啟動，請手動開啟）',
        'toast.requestFailed': '要求失敗：{detail}',
        'error.unknown': '未知的錯誤',
        'error.HUB_SESSION_REQUIRED': '請從用戶端的桌布入口或本機啟動指令碼重新開啟桌布選擇庫。',
        'error.INSTALLATION_REQUIRED': '請先安裝用戶端，再重新開啟桌布選擇庫。',
        'error.APPLY_BUSY': '已有套用作業正在執行，請稍候。',
        'error.WORKSHOP_SCAN_FAILED': '無法讀取 Steam 桌布庫。',
        'error.APPLY_FAILED': '套用失敗，請查看桌布選擇庫的服務記錄。',
        'error.INVALID_REQUEST': '要求參數無效。',
        'error.OPEN_FOLDER_FAILED': '無法開啟桌布所在資料夾。'
    },
    en: {
        'type.image': 'Image',
        'type.other': 'Other',
        'empty.noDownloads': 'No downloaded wallpapers found. Download wallpapers in Steam Workshop, then refresh.',
        'preview.sourceChanged': 'The preview source changed. Refresh the library.',
        'preview.tooLarge': 'The preview file is too large.',
        'preview.busy': 'Previews are busy. Refresh and try again.',
        'error.RESOURCE_CHANGED': 'The resource changed. Refresh the library and select it again.',
        'doc.title': 'Wallpaper Hub · Antigravity',
        'brand.title': 'Antigravity Wallpaper Hub',
        'brand.subtitle': 'Wallpaper Engine Workshop',
        'search.placeholder': 'Search by title or Workshop ID…',
        'lang.label': 'Interface language',
        'action.refresh': 'Refresh library',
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
        'preview.failed': 'Preview could not load',
        'action.applying': 'Applying and restarting…',
        'action.openFolder': 'Open wallpaper folder',
        'action.viewOnSteam': 'View on Steam Workshop',
        'toast.applied.restart': 'Wallpaper applied. Antigravity is restarting…',
        'toast.applied.manual': 'Wallpaper applied. Restart Antigravity to see it.',
        'toast.substituted': 'This wallpaper isn\'t ready yet (preview only or still downloading). Your previous wallpaper was kept.',
        'toast.applyFailed': 'Couldn\'t apply: {detail}',
        'toast.restarting': 'Request sent. Antigravity is reloading… (open it manually if it doesn\'t come back)',
        'toast.requestFailed': 'Request failed: {detail}',
        'error.unknown': 'Unknown error',
        'error.HUB_SESSION_REQUIRED': 'Reopen Wallpaper Hub from the Wallpaper button in Antigravity or the local launch script.',
        'error.INSTALLATION_REQUIRED': 'Install Antigravity, then reopen Wallpaper Hub.',
        'error.APPLY_BUSY': 'Another apply is already running. Please wait.',
        'error.WORKSHOP_SCAN_FAILED': 'Could not read the Steam wallpaper library.',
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
