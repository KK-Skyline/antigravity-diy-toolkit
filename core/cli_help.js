'use strict';

// Trilingual --help for localization_engine.js; kept out of the installer so help never touches app.asar.
// localization_engine.js 的三语 --help；独立成模块，查看帮助永远不会触碰 app.asar。
const CLI_HELP = {
    'zh-CN': `Antigravity 汉化与换肤工具

用法：node localization_engine.js [选项]

常用组合（先退出 Antigravity；首次安装或客户端更新后加 --confirm-unverified-baseline）：
  node localization_engine.js --wallpaper                简体中文 + 壁纸换肤
  node localization_engine.js --wallpaper --only-skin    只换肤，界面保持英文
  node localization_engine.js --tw --wallpaper           繁体中文 + 壁纸换肤
  node localization_engine.js                            只装简体中文
  node localization_engine.js --huifu                    恢复到已保存的官方基线

语言与外观：
  --tw                       使用繁体中文词典
  --only-skin, --no-i18n     不安装汉化，只换肤
  --wallpaper, --we          联动 Wallpaper Engine 壁纸，并启用顶栏壁纸选择库入口
  --dark-blue                黑曜石蓝黑主题
  --brand-title <模式>       左上角品牌名：english（默认）/ hidden / translated
  --enable <ID,...>          按插件 ID 启用，例如 theme-studio
  --disable <ID,...>         按插件 ID 停用，例如 fx-rain
  --no-theme-studio          停用 Modern UI Studio

安装与恢复：
  --confirm-unverified-baseline  确认本机 app.asar 来源后建立基线（不代表验证了官方签名）
  --close-app                客户端正在运行时自动关闭，安装后重新打开
  --install-dir <目录>       手动指定 Antigravity 安装目录
  --huifu                    恢复到已保存基线
  -h, --help                 显示本帮助；加 --lang en / zh-TW 切换帮助语言

壁纸选择库：node wallpaper_hub_server.js --open-browser
更新后自检：npm run check:update，然后 npm run audit:harness`,
    'zh-TW': `Antigravity 中文化與換膚工具

用法：node localization_engine.js [選項]

常用組合（請先結束 Antigravity；首次安裝或用戶端更新後加上 --confirm-unverified-baseline）：
  node localization_engine.js --tw --wallpaper           繁體中文 + 桌布換膚
  node localization_engine.js --tw                       只安裝繁體中文
  node localization_engine.js --wallpaper --only-skin    只換膚，介面維持英文
  node localization_engine.js --huifu                    還原為已儲存的官方基準版本

語言與外觀：
  --tw                       使用繁體中文詞典
  --only-skin, --no-i18n     不安裝中文化，只換膚
  --wallpaper, --we          連動 Wallpaper Engine 桌布，並啟用頂列桌布選擇庫入口
  --dark-blue                黑曜石藍黑主題
  --brand-title <模式>       左上角品牌名稱：english（預設）/ hidden / translated
  --enable <ID,...>          依外掛 ID 啟用，例如 theme-studio
  --disable <ID,...>         依外掛 ID 停用，例如 fx-rain
  --no-theme-studio          停用 Modern UI Studio

安裝與還原：
  --confirm-unverified-baseline  確認本機 app.asar 來源後建立基準版本（不代表已驗證官方簽章）
  --close-app                用戶端執行中時自動關閉，安裝後重新開啟
  --install-dir <資料夾>     手動指定 Antigravity 安裝資料夾
  --huifu                    還原為已儲存的基準版本
  -h, --help                 顯示本說明；加上 --lang en / zh-CN 可切換說明語言

桌布選擇庫：node wallpaper_hub_server.js --open-browser
更新後自我檢查：npm run check:update，接著 npm run audit:harness`,
    en: `Antigravity DIY Toolkit

Usage: node localization_engine.js [options]

Common recipes (quit Antigravity first; add --confirm-unverified-baseline on first install or after a client update):
  node localization_engine.js --wallpaper --only-skin    Wallpaper Engine background + skin, English UI kept
  node localization_engine.js --only-skin                Skin only, English UI kept
  node localization_engine.js --wallpaper                Simplified Chinese UI + wallpaper
  node localization_engine.js --tw --wallpaper           Traditional Chinese UI + wallpaper
  node localization_engine.js --huifu                    Restore the saved official baseline

Language and look:
  --only-skin, --no-i18n     Keep the English UI; install visuals only
  --tw                       Use the Traditional Chinese dictionary
  --wallpaper, --we          Link Wallpaper Engine and add the Wallpaper button to the title bar
  --dark-blue                Obsidian blue-black theme
  --brand-title <mode>       Top-left brand: english (default) / hidden / translated
  --enable <id,...>          Enable plugins by id, e.g. theme-studio
  --disable <id,...>         Disable plugins by id, e.g. fx-rain
  --no-theme-studio          Disable Modern UI Studio

Install and restore:
  --confirm-unverified-baseline  Record a baseline after you have checked where app.asar came from
                                 (this does not verify Google's signature)
  --close-app                Close a running client and reopen it after installing
  --install-dir <dir>        Point at the Antigravity install folder manually
  --huifu                    Restore the saved baseline
  -h, --help                 Show this help; add --lang zh-CN / zh-TW to switch language

Wallpaper Hub: node wallpaper_hub_server.js --open-browser
After a client update: npm run check:update, then npm run audit:harness`
};

function normalizeCliLocale(tag) {
    const value = String(tag || '').trim().replace(/_/g, '-').toLowerCase();
    if (value === 'en' || value.startsWith('en-')) return 'en';
    if (/^zh-(tw|hk|mo|hant)(-|$)/.test(value)) return 'zh-TW';
    if (value === 'zh' || value.startsWith('zh-')) return 'zh-CN';
    return '';
}

// Explicit --lang wins, then the install flags that imply a language, then the system locale.
// 显式 --lang 优先，其次是隐含语言的安装参数，最后是系统语言。
function resolveCliLocale(argv, systemLocale = Intl.DateTimeFormat().resolvedOptions().locale) {
    const index = argv.findIndex(arg => arg === '--lang' || arg.startsWith('--lang='));
    if (index >= 0) {
        const value = argv[index].includes('=') ? argv[index].split('=')[1] : argv[index + 1];
        const locale = normalizeCliLocale(value);
        if (locale) return locale;
    }
    if (argv.includes('--tw')) return 'zh-TW';
    if (argv.includes('--only-skin') || argv.includes('--no-i18n')) return 'en';
    return normalizeCliLocale(systemLocale) || 'en';
}

function wantsCliHelp(argv) {
    return argv.includes('--help') || argv.includes('-h');
}

function renderCliHelp(locale) {
    return CLI_HELP[locale] || CLI_HELP.en;
}

module.exports = { CLI_HELP, normalizeCliLocale, resolveCliLocale, wantsCliHelp, renderCliHelp };
