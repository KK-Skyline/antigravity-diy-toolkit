'use strict';

const fs = require('fs');
const path = require('path');

function traditionalDictionary(rootDir) {
    const dir = path.join(rootDir, 'dicts_tw');
    const result = {};
    for (const name of fs.readdirSync(dir).sort()) {
        if (name.endsWith('.json')) {
            Object.assign(result, JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
        }
    }
    return result;
}

function cleanMenuJsContent(content) {
    const startMark = "// ==========================================";
    const endMark = "translateMenu(menu.items);";
    const startIdx = content.indexOf(startMark);
    const endIdx = content.indexOf(endMark);
    if (startIdx !== -1 && endIdx !== -1 && startIdx < endIdx) {
        return content.substring(0, startIdx) + content.substring(endIdx + endMark.length);
    }
    return content;
}

function cleanTrayJsContent(content) {
    const pairs = [
        ["/* --- TRAY TRANSLATION START --- */", "/* --- TRAY TRANSLATION END --- */"],
        ["/* --- TRAY DOUBLE CLICK START --- */", "/* --- TRAY DOUBLE CLICK END --- */"],
        ["/* --- TRAY INSERT TRANSLATION START --- */", "/* --- TRAY INSERT TRANSLATION END --- */"]
    ];
    for (const [startMark, endMark] of pairs) {
        const startIdx = content.indexOf(startMark);
        const endIdx = content.indexOf(endMark);
        if (startIdx !== -1 && endIdx !== -1 && startIdx < endIdx) {
            content = content.substring(0, startIdx) + content.substring(endIdx + endMark.length);
        }
    }
    return content;
}

function getI18nState(ctx) {
    if (ctx.shared && ctx.shared.i18n) return ctx.shared.i18n;
    const cfg = ctx.pluginConfig || {};
    const useTw = cfg.locale === 'zh-TW';
    const locale = useTw ? 'zh-TW' : 'zh-CN';
    const brandTitle = cfg.brandTitle || 'english';
    const state = { useTw, locale, brandTitle };
    if (ctx.shared) ctx.shared.i18n = state;
    return state;
}

module.exports = {
    prepare(ctx) {
        getI18nState(ctx);
    },

    patchMain(ctx) {
        if (!ctx.isV2 || !ctx.distDir) return;
        const { useTw: USE_TW } = getI18nState(ctx);

        // 3.1 注入 menu.js (系统菜单汉化)
        const menuPath = path.join(ctx.distDir, 'menu.js');
        if (fs.existsSync(menuPath)) {
            console.log(`[修改] 正在向 menu.js 注入菜单汉化代码...`);
            const menuContent = fs.readFileSync(menuPath, 'utf-8');
            const menuCleaned = cleanMenuJsContent(menuContent);

            const menuTranslationJs = `
    // ==========================================
    // Antigravity Native Menu Chinese Translation
    // ==========================================
    const translations = ${USE_TW ? `{
        'File': '檔案',
        'Edit': '編輯',
        'View': '檢視',
        'Window': '視窗',
        'Help': '說明',
        'New Window': '開新視窗',
        'New Editor Window': '開新編輯器視窗',
        'Create Project': '建立專案',
        'Open Folder': '開啟資料夾',
        'Open Recent': '開啟最近項目',
        'Clear Recently Opened': '清除最近開啟的項目',
        'Command Palette': '命令選擇區',
        'Open Command Palette': '開啟命令選擇區',
        'Open Launchpad': '開啟啟動台',
        'Open Project Picker': '開啟專案選擇器',
        'Open Conversation History': '開啟對話記錄',
        'Open Keyboard Shortcuts': '開啟鍵盤快速鍵',
        'Keyboard Shortcuts': '鍵盤快速鍵',
        'Docs': '說明文件',
        'Release Notes': '版本資訊',
        'Report Issue': '回報問題',
        'Show Logs': '顯示日誌',
        'Open Logs Folder': '開啟日誌資料夾',
        'Download Diagnostics': '下載診斷資訊',
        'Check for Updates': '檢查更新',
        'Checking for Updates...': '正在檢查更新...',
        'Downloading Update...': '正在下載更新...',
        'Restart to Update': '重新啟動以更新',
        'Toggle Developer Tools': '切換開發人員工具',
        'About': '關於',
        'About Antigravity': '關於 Antigravity',
        'Settings...': '設定...',
        'Preferences...': '偏好設定...',
        'Services': '服務',
        'Hide Antigravity': '隱藏 Antigravity',
        'Hide Others': '隱藏其他',
        'Show All': '顯示全部',
        'Quit Antigravity': '結束 Antigravity',
        'Quit': '結束',
        'Undo': '復原',
        'Redo': '重做',
        'Cut': '剪下',
        'Copy': '複製',
        'Paste': '貼上',
        'Paste and Match Style': '貼上並符合樣式',
        'Delete': '刪除',
        'Select All': '全選',
        'Minimize': '最小化',
        'Maximize': '最大化',
        'Close': '關閉',
        'Close Tab': '關閉分頁',
        'Close All Tabs': '關閉所有分頁',
        'Close Window': '關閉視窗',
        'Reload': '重新載入',
        'Force Reload': '強制重新載入',
        'Zoom': '縮放',
        'Actual Size': '實際大小',
        'Reset Zoom': '重設縮放',
        'Zoom In': '放大',
        'Zoom Out': '縮小',
        'Toggle Full Screen': '切換全螢幕',
        'Toggle Fullscreen': '切換全螢幕',
        'Enter Full Screen': '進入全螢幕',
        'Exit Full Screen': '退出全螢幕',
        'Toggle Between Light/Dark Themes': '切換淺色/深色佈景主題',
        'Toggle Sidebar': '切換側邊欄',
        'Toggle Aux Pane': '切換輔助面板',
        'Toggle Terminal': '切換終端機',
        'Split': '分割',
        'Split Right': '向右分割',
        'Split Down': '向下分割',
        'Split Terminal': '分割終端機',
        'Split Conversation Horizontally': '水平分割對話',
        'Split Conversation Vertically': '垂直分割對話',
        'Next Aux Pane Tab': '下一個輔助面板分頁',
        'Previous Aux Pane Tab': '上一個輔助面板分頁',
        'Show Next Tab': '顯示下一個分頁',
        'Show Previous Tab': '顯示上一個分頁',
        'Move Tab to New Window': '將分頁移至新視窗',
        'Merge All Windows': '合併所有視窗',
        'Bring All to Front': '將此程式所有視窗移至最前',
        'Collapse All Folders': '摺疊所有資料夾',
        'Expand All Folders': '展開所有資料夾',
        'Find in conversation': '在對話中尋找',
        'Copy conversation markdown': '複製對話 Markdown',
        'Connect to WSL': '連線到 WSL',
        'Reopen Locally': '在本機重新開啟',
        'Speech': '語音',
        'Start Speaking': '開始朗讀',
        'Stop Speaking': '停止朗讀',
        'Spelling and Grammar': '拼寫與文法',
        'Substitutions': '替代',
        'Transformations': '轉換',
        'Emoji & Symbols': '表情符號與符號',
        'Start Dictation...': '開始聽寫...',
        'Version': '版本'
    }` : `{
        'File': '文件',
        'Edit': '编辑',
        'View': '视图',
        'Window': '窗口',
        'Help': '帮助',
        'New Window': '新建窗口',
        'New Editor Window': '新建编辑器窗口',
        'Create Project': '创建项目',
        'Open Folder': '打开文件夹',
        'Open Recent': '打开最近项',
        'Clear Recently Opened': '清除最近打开记录',
        'Command Palette': '命令面板',
        'Open Command Palette': '打开命令面板',
        'Open Launchpad': '打开启动台',
        'Open Project Picker': '打开项目选择器',
        'Open Conversation History': '打开会话历史',
        'Open Keyboard Shortcuts': '打开键盘快捷键',
        'Keyboard Shortcuts': '键盘快捷键',
        'Docs': '文档',
        'Release Notes': '发行说明',
        'Report Issue': '报告问题',
        'Show Logs': '显示日志',
        'Open Logs Folder': '打开日志文件夹',
        'Download Diagnostics': '下载诊断信息',
        'Check for Updates': '检查更新',
        'Checking for Updates...': '正在检查更新...',
        'Downloading Update...': '正在下载更新...',
        'Restart to Update': '重启以更新',
        'Toggle Developer Tools': '切换开发者工具',
        'About': '关于',
        'About Antigravity': '关于 Antigravity',
        'Settings...': '设置...',
        'Preferences...': '偏好设置...',
        'Services': '服务',
        'Hide Antigravity': '隐藏 Antigravity',
        'Hide Others': '隐藏其他',
        'Show All': '显示全部',
        'Quit Antigravity': '退出 Antigravity',
        'Quit': '退出',
        'Undo': '撤销',
        'Redo': '重做',
        'Cut': '剪切',
        'Copy': '复制',
        'Paste': '粘贴',
        'Paste and Match Style': '粘贴并匹配样式',
        'Delete': '删除',
        'Select All': '全选',
        'Minimize': '最小化',
        'Maximize': '最大化',
        'Close': '关闭',
        'Close Tab': '关闭标签页',
        'Close All Tabs': '关闭所有标签页',
        'Close Window': '关闭窗口',
        'Reload': '重新加载',
        'Force Reload': '强制重新加载',
        'Zoom': '缩放',
        'Actual Size': '实际大小',
        'Reset Zoom': '重置缩放',
        'Zoom In': '放大',
        'Zoom Out': '缩小',
        'Toggle Full Screen': '切换全屏',
        'Toggle Fullscreen': '切换全屏',
        'Enter Full Screen': '进入全屏',
        'Exit Full Screen': '退出全屏',
        'Toggle Between Light/Dark Themes': '切换浅色/深色主题',
        'Toggle Sidebar': '切换侧边栏',
        'Toggle Aux Pane': '切换辅助面板',
        'Toggle Terminal': '切换终端',
        'Split': '拆分',
        'Split Right': '向右拆分',
        'Split Down': '向下拆分',
        'Split Terminal': '拆分终端',
        'Split Conversation Horizontally': '水平拆分会话',
        'Split Conversation Vertically': '垂直拆分会话',
        'Next Aux Pane Tab': '下一个辅助面板标签页',
        'Previous Aux Pane Tab': '上一个辅助面板标签页',
        'Show Next Tab': '显示下一个标签页',
        'Show Previous Tab': '显示上一个标签页',
        'Move Tab to New Window': '将标签页移至新窗口',
        'Merge All Windows': '合并所有窗口',
        'Bring All to Front': '前置全部窗口',
        'Collapse All Folders': '折叠所有文件夹',
        'Expand All Folders': '展开所有文件夹',
        'Find in conversation': '在会话中查找',
        'Copy conversation markdown': '复制会话 Markdown',
        'Connect to WSL': '连接到 WSL',
        'Reopen Locally': '在本地重新打开',
        'Speech': '语音',
        'Start Speaking': '开始朗读',
        'Stop Speaking': '停止朗读',
        'Spelling and Grammar': '拼写和语法',
        'Substitutions': '替换',
        'Transformations': '转换',
        'Emoji & Symbols': '表情与符号',
        'Start Dictation...': '开始听写...',
        'Version': '版本'
    }`};
    function translateMenu(items) {
        for (const item of items) {
            let label = item.label || '';
            let mnemonic = '';
            let cleanLabel = label;
            const m = label.match(/&([a-zA-Z])/);
            if (m) {
                mnemonic = "(&" + m[1] + ")";
                cleanLabel = label.replace('&', '');
            }
            if (translations[cleanLabel]) {
                item.label = translations[cleanLabel] + mnemonic;
            } else if (translations[label]) {
                item.label = translations[label];
            } else if (/^Version\\s*([\\d\\.]*)$/i.test(cleanLabel)) {
                item.label = cleanLabel.replace(/^Version\\s*([\\d\\.]*)$/i, (match, v) => v ? "版本 " + v : "版本");
            }
            if (item.submenu && item.submenu.items) {
                translateMenu(item.submenu.items);
            }
        }
    }
    translateMenu(menu.items);
    `;

            const targetStr = "electron_1.Menu.setApplicationMenu(menu);";
            const idx = menuCleaned.indexOf(targetStr);
            if (idx !== -1) {
                let patchedMenuContent = menuCleaned.substring(0, idx) + menuTranslationJs + "\n    " + menuCleaned.substring(idx);
                const wslLabelConnect = USE_TW ? '連線到 WSL' : '连接到 WSL';
                const wslLabelLocal = USE_TW ? '在本機重新開啟' : '在本地重新打开';
                patchedMenuContent = patchedMenuContent
                    .replace(/return \{ label: '(?:Connect to WSL|连接到 WSL|連線到 WSL)', submenu \};/, `return { label: '${wslLabelConnect}', submenu };`)
                    .replace(/return \{ label: '(?:Reopen Locally|在本地重新打开|在本機重新開啟)', click: \(\) => relaunchWithWslDistro\(''\) \};/, `return { label: '${wslLabelLocal}', click: () => relaunchWithWslDistro('') };`)
                    .replace(
                        "const submenuItem = appMenu.items.find((item) => item.label === submenuLabel);",
                        `const submenuAliases = submenuLabel === 'File' ? ['File', '文件', '檔案', '文件(&F)', '檔案(&F)'] : [submenuLabel];\n    const submenuItem = appMenu.items.find((item) => submenuAliases.includes(item.label) || (submenuLabel === 'File' && /^(文件|檔案)/.test(item.label || '')));`
                    );
                fs.writeFileSync(menuPath, patchedMenuContent, 'utf-8');
                console.log(`[修改] 菜单汉化注入成功！`);
            } else {
                console.warn(`[警告] 未能在 menu.js 中找到设定的插入点。`);
            }
        }

        // 3.2 注入 tray.js (任务栏右键菜单汉化)
        const trayPath = path.join(ctx.distDir, 'tray.js');
        if (fs.existsSync(trayPath)) {
            console.log(`[修改] 正在向 tray.js 注入任务栏菜单汉化...`);
            const trayContent = fs.readFileSync(trayPath, 'utf-8');
            const trayCleaned = cleanTrayJsContent(trayContent);

            const createTrayRegex = /function createTray\(([^)]*)\)\s*\{/;
            const trayTransBlock = `/* --- TRAY TRANSLATION START --- */
    const translations = ${USE_TW ? `{
        'No agents running': '無執行中的代理',
        'Open Antigravity': '開啟 Antigravity',
        'Connect to WSL': '連線到 WSL',
        'Reopen Locally': '在本機重新開啟',
        'Quit': '結束'
    }` : `{
        'No agents running': '无运行中的智能体',
        'Open Antigravity': '打开反重力智能编程',
        'Connect to WSL': '连接到 WSL',
        'Reopen Locally': '在本地重新打开',
        'Quit': '退出'
    }`};
    for (const item of actions) {
        if (item && translations[item.label]) {
            item.label = translations[item.label];
        }
    }
    /* --- TRAY TRANSLATION END --- */`;

            let trayPatched = trayCleaned.replace(createTrayRegex, (m, params) => `function createTray(${params}) {\n    ${trayTransBlock}`);

            const insertTrayRegex = /function insertTrayMenuItem\(([^)]*)\)\s*\{/;
            const trayInsertBlock = `/* --- TRAY INSERT TRANSLATION START --- */
    const insertTranslations = ${USE_TW ? `{
        'Connect to WSL': '連線到 WSL',
        'Reopen Locally': '在本機重新開啟'
    }` : `{
        'Connect to WSL': '连接到 WSL',
        'Reopen Locally': '在本地重新打开'
    }`};
    if (options && insertTranslations[options.label]) {
        options = { ...options, label: insertTranslations[options.label] };
    }
    /* --- TRAY INSERT TRANSLATION END --- */`;
            trayPatched = trayPatched.replace(insertTrayRegex, (m, params) => `function insertTrayMenuItem(${params}) {\n    ${trayInsertBlock}`);

            const dblClickTarget = /tray\.setContextMenu\(contextMenu\);/;
            const dblClickReplacement = `tray.setContextMenu(contextMenu);
    /* --- TRAY DOUBLE CLICK START --- */
    const openAction = actions.find(item => item && typeof item.click === 'function' && !['Quit', '退出', '結束'].includes(item.label));
    if (openAction) {
        tray.on('double-click', () => {
            const wins = (typeof utils_1 !== 'undefined' && typeof utils_1.getLocalHubWindows === 'function' ? (0, utils_1.getLocalHubWindows)() : null)
                || (electron_1.BaseWindow && typeof electron_1.BaseWindow.getAllWindows === 'function' ? electron_1.BaseWindow.getAllWindows() : null)
                || electron_1.BrowserWindow.getAllWindows();
            if (wins.length > 0 && wins[0].isMinimized && wins[0].isMinimized()) {
                wins[0].restore();
            }
            openAction.click();
        });
    }
    /* --- TRAY DOUBLE CLICK END --- */`;
            trayPatched = trayPatched.replace(dblClickTarget, dblClickReplacement);

            const countRegex = /countItem\.label\s*=\s*(?:\([\s\S]*?' running'|count > 0 \? `\$\{count\} (?:个智能体运行中|個代理執行中)` : '(?:无运行中的智能体|無執行中的代理)');/g;
            const replacementCount = USE_TW
                ? "countItem.label = count > 0 ? `${count} 個代理執行中` : '無執行中的代理';"
                : "countItem.label = count > 0 ? `${count} 个智能体运行中` : '无运行中的智能体';";
            trayPatched = trayPatched.replace(countRegex, replacementCount);
            const formatFnRegex = /function formatRunningAgentsLabel\(([A-Za-z_$][\w$]*)\)\s*\{\s*return\s+(?:\([\s\S]*?' running'\)|[A-Za-z_$][\w$]* > 0 \? `\$\{[A-Za-z_$][\w$]*\} (?:个智能体运行中|個代理執行中)` : '(?:无运行中的智能体|無執行中的代理)');\s*\}/g;
            trayPatched = trayPatched.replace(formatFnRegex, (m, p) => USE_TW
                ? `function formatRunningAgentsLabel(${p}) {\n    return ${p} > 0 ? \`\${${p}} 個代理執行中\` : '無執行中的代理';\n}`
                : `function formatRunningAgentsLabel(${p}) {\n    return ${p} > 0 ? \`\${${p}} 个智能体运行中\` : '无运行中的智能体';\n}`);

            fs.writeFileSync(trayPath, trayPatched, 'utf-8');
            console.log(`[修改] 任务栏菜单汉化注入成功！`);
        }

        // 3.3 注入 loadingOverlay.js (加载页汉化)
        const loadingPath = path.join(ctx.distDir, 'loadingOverlay.js');
        if (fs.existsSync(loadingPath)) {
            const loadingContent = fs.readFileSync(loadingPath, 'utf-8');
            const replacementText = USE_TW
                ? '<div class="text">正在載入 Antigravity…</div>'
                : '<div class="text">正在加载 Antigravity…</div>';
            const updatedLoading = loadingContent
                .replace('<div class="text">Loading Antigravity</div>', replacementText)
                .replace('<div class="text">反重力引擎已啟動，正在努力擺脫地心引力...</div>', replacementText)
                .replace('<div class="text">反重力引擎已启动，正在努力摆脱地心引力...</div>', replacementText);
            if (updatedLoading !== loadingContent) {
                fs.writeFileSync(loadingPath, updatedLoading, 'utf-8');
                console.log(`[修改] 加载页汉化注入成功！`);
            } else {
                console.log(`[跳过] 当前版本的 loadingOverlay.js 为纯图标加载页，无需文本汉化。`);
            }
        }

        // 3.4 注入 updater.js (更新弹窗汉化)
        const updaterPath = path.join(ctx.distDir, 'updater.js');
        if (fs.existsSync(updaterPath)) {
            console.log(`[修改] 正在向 updater.js 注入更新弹窗汉化...`);
            let updaterContent = fs.readFileSync(updaterPath, 'utf-8');

            const targetOptions = `                title: 'Check for Updates',
                message: 'No updates available',
                buttons: ['OK'],`;
            const replacementOptions = USE_TW
                ? `                title: '檢查更新',
                message: '目前沒有可用的更新',
                buttons: ['好'],`
                : `                title: '检查更新',
                message: '暂无可用更新',
                buttons: ['确定'],`;

            updaterContent = updaterContent.replace(targetOptions, replacementOptions);
            fs.writeFileSync(updaterPath, updaterContent, 'utf-8');
            console.log(`[修改] 更新弹窗汉化注入成功！`);
        }
    },

    getPreloadRuntime(ctx) {
        const { useTw, brandTitle } = getI18nState(ctx);
        const vendor = require('./vendor/antigravity-cn-community/src/build-injection.js');
        const dictionary = useTw ? traditionalDictionary(ctx.rootDir) : { ...vendor.dictionary };
        if (brandTitle === 'hidden') dictionary.Antigravity = '';
        else if (brandTitle === 'english') dictionary.Antigravity = 'Antigravity';
        else if (!useTw) dictionary.Antigravity = '反重力智能编程';
        return vendor.buildDomTranslatorInjection(dictionary, useTw ? {} : vendor.coreWords);
    }
};
