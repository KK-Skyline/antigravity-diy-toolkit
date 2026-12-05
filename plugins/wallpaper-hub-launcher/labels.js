'use strict';

// One table per locale with identical keys; tools/wallpaper_hub_launcher_regression.mjs checks the alignment.
// 每种语言一张表、key 完全一致；tools/wallpaper_hub_launcher_regression.mjs 会校验对齐。
const LAUNCHER_LABELS = {
    'zh-CN': {
        title: 'Antigravity 壁纸选择库',
        menu: '壁纸选择库...',
        short: '壁纸',
        open: '打开壁纸选择库',
        failure: '无法打开壁纸选择库。',
        messages: {
            hubScriptMissing: '未找到壁纸选择库脚本，请重新运行安装器。',
            hubReadFailed: '无法读取壁纸选择库文件，请检查工具包的访问权限。',
            hubStartTimeout: '壁纸选择库启动超时，请检查端口 3210 后重试。',
            hubStartFailed: '无法启动壁纸选择库，请检查 Node.js 和工具包后重试。',
            hubPortInUse: '端口 3210 的服务未能确认为本工具的壁纸选择库。',
            hubOpenFailed: '无法打开壁纸选择库，请重试。'
        }
    },
    'zh-TW': {
        title: 'Antigravity 桌布選擇庫',
        menu: '桌布選擇庫...',
        short: '桌布',
        open: '開啟桌布選擇庫',
        failure: '無法開啟桌布選擇庫。',
        messages: {
            hubScriptMissing: '找不到桌布選擇庫指令碼，請重新執行安裝程式。',
            hubReadFailed: '無法讀取桌布選擇庫檔案，請檢查工具包的存取權限。',
            hubStartTimeout: '桌布選擇庫啟動逾時，請檢查連接埠 3210 後再試一次。',
            hubStartFailed: '無法啟動桌布選擇庫，請檢查 Node.js 與工具包後再試一次。',
            hubPortInUse: '無法確認連接埠 3210 上的服務是本工具的桌布選擇庫。',
            hubOpenFailed: '無法開啟桌布選擇庫，請再試一次。'
        }
    },
    en: {
        title: 'Antigravity Wallpaper Hub',
        menu: 'Wallpaper Hub...',
        short: 'Wallpaper',
        open: 'Open Wallpaper Hub',
        failure: 'Could not open Wallpaper Hub.',
        messages: {
            hubScriptMissing: 'Wallpaper Hub script not found. Run the installer again.',
            hubReadFailed: 'Could not read the Wallpaper Hub files. Check access to the toolkit folder.',
            hubStartTimeout: 'Wallpaper Hub took too long to start. Check port 3210 and try again.',
            hubStartFailed: 'Could not start Wallpaper Hub. Check Node.js and the toolkit, then try again.',
            hubPortInUse: 'The service on port 3210 could not be verified as Antigravity Wallpaper Hub.',
            hubOpenFailed: 'Could not open Wallpaper Hub. Please try again.'
        }
    }
};

// The client UI language follows i18n-zh: no Chinese plugin means the host stays English.
// 客户端界面语言跟随 i18n-zh：没有启用中文插件时宿主保持英文。
function launcherLocale(ctx) {
    const locale = ctx.allConfigs?.['i18n-zh']?.locale;
    return locale === 'zh-TW' || locale === 'zh-CN' ? locale : 'en';
}

function labels(ctx) {
    return LAUNCHER_LABELS[launcherLocale(ctx)];
}

module.exports = { LAUNCHER_LABELS, launcherLocale, labels };
