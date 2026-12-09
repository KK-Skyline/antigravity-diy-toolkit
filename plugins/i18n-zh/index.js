'use strict';

const fs = require('fs');
const path = require('path');

function normalizeText(text) {
    if (!text) return '';
    return text.replace(/\s+/g, ' ')
        .trim()
        .replace(/’/g, "'")
        .replace(/‘/g, "'")
        .replace(/“/g, '"')
        .replace(/”/g, '"')
        .replace(/…/g, '...');
}

function loadDictionary(rootDir, locale, brandTitleMode) {
    const dictsFolder = locale === 'zh-TW' ? 'dicts_tw' : 'dicts';
    const totalMap = {};
    const dictsDir = path.join(rootDir, dictsFolder);
    if (fs.existsSync(dictsDir)) {
        const files = fs.readdirSync(dictsDir);
        for (const file of files) {
            if (file.endsWith('.json')) {
                try {
                    const filePath = path.join(dictsDir, file);
                    const fileContent = fs.readFileSync(filePath, 'utf-8');
                    const data = JSON.parse(fileContent);
                    for (const [k, v] of Object.entries(data)) {
                        const normK = normalizeText(k);
                        if (normK) totalMap[normK] = v;
                    }
                } catch (e) {
                    // ignore
                }
            }
        }
    }
    if (brandTitleMode === 'english') {
        delete totalMap[normalizeText('Antigravity')];
    } else if (brandTitleMode === 'hidden') {
        totalMap[normalizeText('Antigravity')] = '';
    }
    return totalMap;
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
    const fullDict = loadDictionary(ctx.rootDir, locale, brandTitle);
    const longEntries = Object.entries(fullDict)
        .filter(([k]) => k.length > 15 && k.includes(' '))
        .sort((a, b) => b[0].length - a[0].length);
    const state = {
        useTw,
        locale,
        brandTitle,
        dictJson: JSON.stringify(fullDict, null, 4),
        entriesJson: JSON.stringify(longEntries)
    };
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
        const { useTw: USE_TW, dictJson, entriesJson } = getI18nState(ctx);
        const runtimeTemplate = `
    // V12.0 终极隔离版：基于容器回溯的物理隔离引擎
    // 逻辑：不再仅仅检查当前标签，而是向上回溯父级，识别“代码/编辑器”禁区
    const USE_TW = ${USE_TW ? "true" : "false"};
    const map = new Map(Object.entries(DICT_PLACEHOLDER));
    const lowerMap = new Map();
    const LOWER_WORDS_EXCLUDE = new Set(['on', 'in', 'to', 'at', 'by', 'for', 'with', 'as', 'system', 'review', 'active', 'browser', 'global', 'including', 'and', 'or', 'file', 'files', 'help', 'app', 'plan', 'search', 'coordinator', 'verify', 'applied', 'chosen', 'failed', 'move', 'never', 'resolve', 'self', 'context usage', 'navigation', 'suggestions', 'recommended', 'days', 'arguments', 'output', 'result', 'response', 'input', 'parameters', 'folder', 'drive', 'steps', 'step', 'automation', 'open', 'close', 'all', 'end', 'more', 'mode', 'hold', 'read', 'see']);
    for (const [k, v] of map.entries()) {
        const lowerK = k.toLowerCase();
        if (LOWER_WORDS_EXCLUDE.has(lowerK) && k !== lowerK) continue;
        lowerMap.set(lowerK, v);
    }

    const longEntries = REPLACEMENT_ENTRIES_PLACEHOLDER;
    const translatedValues = new WeakMap();

    // 轻量级安全隔离：跳过脚本、样式、代码块(pre/code)、编辑器区域以及终端容器
    const SKIP_TAGS = ['SCRIPT', 'STYLE', 'PRE', 'CODE'];

    // 代码及编辑器隔离选择器：排除代码块、编辑器、文件预览器、代码差异区、终端、对话用户正文、图标字体、浏览器地址栏与嵌入视口及语法高亮 Token
    const CODE_ISOLATION_SELECTOR = 'pre, code, .monaco-editor, .cm-editor, .cm-line, [contenteditable="true"], [contenteditable="plaintext-only"], [data-lexical-editor], .terminal, .xterm, .code-line, .code-block, .line-content, [aria-label="File Viewer"], [data-file-uri], [class*="diffEditor"], .token, .hljs, [class*="mtk"], [data-testid="background-task-command"], [data-testid="browser-url-display"], [data-browser-hole], [data-testid="planner-response-text"], [data-testid="user-input-step"] [data-quotable="true"], [data-testid="user-input-step"] .whitespace-pre-wrap, [data-testid="conversation-row-sidebar"] span.truncate, [data-testid="conversation-row-history"] span.truncate, .google-symbols, .material-symbols-outlined, .material-symbols-rounded, .material-symbols-sharp, .material-icons, webview, .notranslate, [translate="no"]';

    function isCodeOrEditor(node) {
        try {
            if (!node) return false;
            let el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
            while (el) {
                if (typeof el.closest === 'function' && el.closest(CODE_ISOLATION_SELECTOR)) {
                    return true;
                }
                const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
                el = (root && root.host) ? root.host : null;
            }
            return false;
        } catch (e) {
            return false;
        }
    }

    function norm(s) {
        if (!s) return '';
        return s.replace(/\\s+/g, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').trim();
    }

    function translateWithShortcut(val) {
        if (!val) return null;
        const match = val.match(/^(.+?)\\s*\\((Ctrl|Cmd|Alt|Shift|⌘|⌥|⇧|⌃)\\+?([^)]*)\\)$/i);
        if (match) {
            const prefix = match[1].trim();
            const normPref = norm(prefix);
            const lowerPref = normPref.toLowerCase();
            let transPref = null;
            if (map.has(normPref)) {
                transPref = map.get(normPref);
            } else if (lowerMap.has(lowerPref)) {
                transPref = lowerMap.get(lowerPref);
            }
            if (transPref) {
                return transPref + " (" + match[2] + (match[3] ? "+" + match[3] : "") + ")";
            }
        }
        return null;
    }

    const USAGE_UNIT_MAP = {
        s: ['秒', '秒'], m: ['分钟', '分鐘'], h: ['小时', '小時'],
        d: ['天', '天'], w: ['周', '週'], mo: ['个月', '個月'], yr: ['年', '年']
    };
    const USAGE_UNIT_ALIAS = {
        year: 'yr', years: 'yr', yr: 'yr',
        month: 'mo', months: 'mo', mo: 'mo',
        week: 'w', weeks: 'w', w: 'w',
        day: 'd', days: 'd', d: 'd',
        hour: 'h', hours: 'h', h: 'h',
        minute: 'm', minutes: 'm', min: 'm', m: 'm',
        second: 's', seconds: 's', sec: 's', s: 's'
    };

    function formatUsageDuration(value) {
        const text = String(value || '').trim();
        const tokens = /([0-9]+(?:\\.[0-9]+)?)\\s*(years?|yr|months?|mo|weeks?|w|days?|d|hours?|h|minutes?|min|m|seconds?|sec|s)(?![a-z])/gi;
        const parts = [];
        let end = 0;
        const langIdx = USE_TW ? 1 : 0;
        for (const match of text.matchAll(tokens)) {
            const gap = text.slice(end, match.index);
            if (!/^[\\s,]*$/.test(gap) && !(end === 0 && gap.trim() === '<')) return null;
            const unitKey = USAGE_UNIT_ALIAS[match[2].toLowerCase()] || 's';
            parts.push((end === 0 && gap.trim() === '<' ? '<' : '') + match[1] + ' ' + USAGE_UNIT_MAP[unitKey][langIdx]);
            end = match.index + match[0].length;
        }
        return parts.length && !text.slice(end).trim() ? parts.join(' ') : null;
    }

    function translateLimitLabel(raw) {
        const s = String(raw || '').trim();
        if (/^daily\\s+limit$/i.test(s)) return USE_TW ? '每日上限' : '每日限额';
        if (/^weekly\\s+limit$/i.test(s)) return USE_TW ? '每週上限' : '每周限额';
        if (/^monthly\\s+limit$/i.test(s)) return USE_TW ? '每月上限' : '每月限额';
        const m = s.match(/^([0-9]+)(?:[- ]*(s|sec|seconds?|m|min|minutes?|h|hr|hours?|d|days?|w|wk|weeks?))\\s+limit$/i);
        if (m) {
            const unit = m[2].toLowerCase();
            const unitName = /^(?:w|wk|weeks?)$/.test(unit) ? (USE_TW ? '週' : '周')
                : /^(?:d|days?)$/.test(unit) ? '天'
                : /^(?:h|hr|hours?)$/.test(unit) ? (USE_TW ? '小時' : '小时')
                : /^(?:m|min|minutes?)$/.test(unit) ? (USE_TW ? '分鐘' : '分钟') : '秒';
            return m[1] + ' ' + unitName + (USE_TW ? '上限' : '限额');
        }
        return null;
    }

    function translateUsageText(value) {
        if (!value) return null;
        const combo = value.match(/^(.+?),\\s*((?:resets|refreshes)\\s+in\\s+.+)$/i);
        if (combo) {
            const limitPart = translateLimitLabel(combo[1]) || map.get(combo[1].trim()) || lowerMap.get(combo[1].trim().toLowerCase());
            const resetMatch = combo[2].trim().match(/^(?:Resets|Refreshes)\\s+in\\s+(.+)$/i);
            const dur = resetMatch ? formatUsageDuration(resetMatch[1]) : null;
            if (limitPart && dur) return limitPart + '，' + dur + (USE_TW ? ' 後重設' : ' 后重置');
        }
        const limitLabel = translateLimitLabel(value);
        if (limitLabel) return limitLabel;
        const remaining = value.match(/^([0-9]+(?:\\.[0-9]+)?\\s*%|%)\\s+left$/i);
        if (remaining) return remaining[1] + (USE_TW ? ' 剩餘' : ' 剩余');
        const resetOnly = value.match(/^(?:Resets|Refreshes)\\s+in\\s+(.+?)(?:\\.)?$/i);
        if (resetOnly) {
            const dur = formatUsageDuration(resetOnly[1]);
            if (dur) return dur + (USE_TW ? ' 後重設' : ' 后重置');
        }
        return null;
    }

    function translateExtraDynamic(valNorm) {
        if (!valNorm) return null;
        const usage = translateUsageText(valNorm);
        if (usage) return usage;

        // Thought duration (e.g. "Thought for 1m 12s", "Thought for 5s")
        const th = valNorm.match(/^Thought\\s+for\\s+(.+)$/i);
        if (th) {
            const dur = formatUsageDuration(th[1]);
            if (dur) return (USE_TW ? '已思考 ' : '已思考 ') + dur;
        }
        // Truncated display notice
        const mMore = valNorm.match(/^(\\.\\.\\.\\s*)?([\\d,]+)\\s+more\\s+(lines?|characters?|chars?|bytes?|items?),\\s*truncated for display\\.?$/i);
        if (mMore) {
            const uLow = mMore[3].toLowerCase();
            const uZh = uLow.startsWith('line') ? '行'
                : (uLow.startsWith('char') ? (USE_TW ? '個字元' : '个字符')
                : (uLow.startsWith('byte') ? (USE_TW ? '個位元組' : '个字节')
                : (USE_TW ? '項' : '项')));
            return (mMore[1] ? '... ' : '') + (USE_TW ? ('還有 ' + mMore[2] + ' ' + uZh + '，已截斷顯示。') : ('还有 ' + mMore[2] + ' ' + uZh + '，已截断显示。'));
        }
        if (/^(\\.\\.\\.\\s*)?truncated for display\\.?$/i.test(valNorm)) {
            return (/^\\.\\.\\./.test(valNorm) ? '... ' : '') + (USE_TW ? '已截斷顯示。' : '已截断显示。');
        }
        // Counts: replies, matches, unread, attachments, subagents, references, cookies, tools, plugins, turns
        let m;
        if ((m = valNorm.match(/^(\\d+)\\s+repl(?:y|ies)$/i))) return m[1] + (USE_TW ? ' 則回覆' : ' 条回复');
        if ((m = valNorm.match(/^(\\d+\\+?)\\s+match(?:es)?$/i))) return m[1] + (USE_TW ? ' 個相符項目' : ' 个匹配项');
        if ((m = valNorm.match(/^Scroll to Bottom\\s*\\((\\d+)\\s+unread\\)$/i))) return USE_TW ? ('捲動至底部 (' + m[1] + ' 則未讀)') : ('滚动到底部 (' + m[1] + ' 条未读)');
        if ((m = valNorm.match(/^(\\d+)\\s+attachments?$/i))) return m[1] + (USE_TW ? ' 個附件' : ' 个附件');
        if ((m = valNorm.match(/^(\\d+)\\s+subagents?$/i))) return m[1] + (USE_TW ? ' 個子代理' : ' 个子智能体');
        if ((m = valNorm.match(/^(\\d+)\\s+references?$/i))) return m[1] + (USE_TW ? ' 個引用' : ' 个引用');
        if ((m = valNorm.match(/^(\\d+)\\s+cookies?$/i))) return m[1] + (USE_TW ? ' 個 Cookie' : ' 个 Cookie');
        if ((m = valNorm.match(/^Import cookies from Chrome\\s*\\((\\d+)\\)$/i))) return USE_TW ? ('從 Chrome 匯入 Cookie (' + m[1] + ')') : ('从 Chrome 导入 Cookie (' + m[1] + ')');
        if ((m = valNorm.match(/^(\\d+)\\s+posts?$/i))) return m[1] + (USE_TW ? ' 則訊息' : ' 条消息');
        if ((m = valNorm.match(/^(\\d+)\\s+bees?$/i))) return m[1] + (USE_TW ? ' 位成員' : ' 位成员');
        if ((m = valNorm.match(/^(\\d+)\\s+of\\s+(\\d+)\\s+(?:tasks\\s+)?done$/i))) return '已完成 ' + m[1] + ' / ' + m[2] + (USE_TW ? ' 項' : ' 项');
        if ((m = valNorm.match(/^Working for\\s+(@\\S+)$/i))) return USE_TW ? ('為 ' + m[1] + ' 執行中') : ('正在为 ' + m[1] + ' 工作');
        if ((m = valNorm.match(/^Waiting on\\s+(@\\S+)$/i))) return '正在等待 ' + m[1];
        if ((m = valNorm.match(/^Waiting on\\s+(\\d+)$/i))) return USE_TW ? ('正在等待 ' + m[1] + ' 位成員') : ('正在等待 ' + m[1] + ' 位成员');
        if ((m = valNorm.match(/^Runs on\\s+(.+)$/))) return (USE_TW ? '執行於 ' : '运行于 ') + m[1];
        if ((m = valNorm.match(/^Shared\\s+(.+?)\\s+board$/i))) return (USE_TW ? '共用 ' : '共享 ') + m[1] + ' 看板';
        if ((m = valNorm.match(/^Exited with code\\s+(-?\\d+)$/i))) return USE_TW ? ('已結束，結束碼 ' + m[1]) : ('已退出，退出码 ' + m[1]);
        if ((m = valNorm.match(/^Exit code\\s+(-?\\d+)$/i))) return USE_TW ? ('結束碼 ' + m[1]) : ('退出码 ' + m[1]);
        if ((m = valNorm.match(/^(Created automation|Enabled|Deleted|Started|Restarted|Failed to delete|Failed to start)\\s+"(.+?)"\\.?$/i))) {
            const vMap = USE_TW
                ? { 'created automation': '已建立自動化任務', 'enabled': '已啟用', 'deleted': '已刪除', 'started': '已啟動', 'restarted': '已重新啟動', 'failed to delete': '刪除失敗', 'failed to start': '啟動失敗' }
                : { 'created automation': '已创建自动化任务', 'enabled': '已启用', 'deleted': '已删除', 'started': '已启动', 'restarted': '已重启', 'failed to delete': '删除失败', 'failed to start': '启动失败' };
            return (vMap[m[1].toLowerCase()] || m[1]) + (USE_TW ? '「' : '“') + m[2] + (USE_TW ? '」。' : '”。');
        }
        if ((m = valNorm.match(/^No MCP servers found for "(.+)"$/i))) return USE_TW ? ('找不到符合「' + m[1] + '」的 MCP 伺服器') : ('未找到匹配“' + m[1] + '”的 MCP 服务器');
        if ((m = valNorm.match(/^Start Best-of-(\\d+)$/i))) return (USE_TW ? '啟動 Best-of-' : '启动 Best-of-') + m[1];
        if ((m = valNorm.match(/^(\\d+)\\s+agents?\\s+working quietly in the background\\./i))) return USE_TW ? (m[1] + ' 個代理正在背景靜默執行。任何需要您輸入的事項都會顯示於此。') : (m[1] + ' 个智能体正在后台静默运行。需要您输入的任何事项都会显示在这里。');
        return null;
    }

    function translateNode(node) {
        try {
            if (!node) return;
            if (isCodeOrEditor(node)) return;

            if (node.nodeType === Node.ELEMENT_NODE) {
                const tag = node.tagName.toUpperCase();
                if (SKIP_TAGS.includes(tag)) return;
                if (node.isContentEditable) return;
                if (node.classList && (node.classList.contains('monaco-editor') || node.classList.contains('terminal') || node.classList.contains('xterm'))) return;

                // 翻译属性：placeholder, title, aria-label
                for (const attr of ['placeholder', 'title', 'aria-label']) {
                    const v = node.getAttribute(attr);
                    if (v) {
                        const t = norm(v);
                        const shortcutTrans = translateWithShortcut(t);
                        if (shortcutTrans) node.setAttribute(attr, shortcutTrans);
                        else if (map.has(t)) node.setAttribute(attr, map.get(t));
                        else if (lowerMap.has(t.toLowerCase())) node.setAttribute(attr, lowerMap.get(t.toLowerCase()));
                        else if (/^Show\\s+(\\d+)\\s+more/i.test(t)) {
                            const trans = t.replace(/^Show\\s+(\\d+)\\s+more(\\s+(results?|items?|commands?|options?))?(\\.\\.\\.|…)?$/i, (m, num, p2, type) => {
                                if (type) {
                                    if (/result/i.test(type)) return USE_TW ? ("顯示另外 " + num + " 個結果...") : ("显示另外 " + num + " 个结果...");
                                    if (/command/i.test(type)) return USE_TW ? ("顯示另外 " + num + " 個命令...") : ("显示另外 " + num + " 个命令...");
                                    if (/item/i.test(type)) return USE_TW ? ("顯示另外 " + num + " 個項目...") : ("显示另外 " + num + " 个项目...");
                                    if (/option/i.test(type)) return USE_TW ? ("顯示另外 " + num + " 個選項...") : ("显示另外 " + num + " 个选项...");
                                }
                                return USE_TW ? ("顯示另外 " + num + " 個...") : ("显示另外 " + num + " 个...");
                            });
                            node.setAttribute(attr, trans);
                        } else if (/^(?:(Permanently delete)\\s+)?(.+?)\\s+including\\s+(\\d+)\\s+active conversations?([.。])?$/i.test(t)) {
                            const trans = t.replace(/^(?:(Permanently delete)\\s+)?(.+?)\\s+including\\s+(\\d+)\\s+active conversations?([.。])?$/i, (match, del, name, count, dot) => {
                                const delPrefix = del ? (USE_TW ? "永久刪除 " : "永久删除 ") : "";
                                const suffix = dot ? "。" : "";
                                return delPrefix + name + (USE_TW ? ("（包含 " + count + " 個活躍對話）") : ("（包含 " + count + " 个活跃会话）")) + suffix;
                            });
                            node.setAttribute(attr, trans);
                        }
                    }
                }

                if (node.shadowRoot) translateNode(node.shadowRoot);
                for (const child of node.childNodes) translateNode(child);

            } else if (node.nodeType === Node.TEXT_NODE) {
                if (isCodeOrEditor(node)) return;

                let originalVal = node.nodeValue;
                if (!originalVal || originalVal.trim().length < 1) return;

                if (originalVal.toLowerCase().includes('pack.info')) {
                    const parent = node.parentElement;
                    if (parent) {
                        if (parent.getAttribute('translate') !== 'no') {
                            parent.setAttribute('translate', 'no');
                        }
                        try {
                            if (!parent.classList.contains('notranslate')) {
                                parent.classList.add('notranslate');
                            }
                        } catch (e) {}
                    }
                    return;
                }

                if (translatedValues.get(node) === originalVal) return;

                let newVal = originalVal;
                const valNorm = norm(originalVal);
                const valLower = valNorm.toLowerCase();

                const shortcutTrans = translateWithShortcut(valNorm);
                if (shortcutTrans) {
                    newVal = shortcutTrans;
                } else if (map.has(valNorm)) {
                    newVal = map.get(valNorm);
                } else if (lowerMap.has(valLower)) {
                    newVal = lowerMap.get(valLower);
                } else if (/^The AlloyDB for PostgreSQL remote/i.test(valNorm)) {
                    newVal = USE_TW ? "AlloyDB for PostgreSQL 遠端 MCP 伺服器可讓您存取並執行 AlloyDB 工具，用於管理 AlloyDB 叢集及執行個體、管理使用者，以及建立和復原資料備份。" : "AlloyDB for PostgreSQL 远程 MCP 服务器可让您访问并运行 AlloyDB 工具，用于管理 AlloyDB 集群及实例、管理用户，以及创建和恢复数据备份。";
                } else if (/^The Cloud SQL remote/i.test(valNorm)) {
                    newVal = USE_TW ? "Cloud SQL 遠端 MCP 伺服器可讓您存取並執行 Cloud SQL 工具，用於管理 Cloud SQL 執行個體、管理使用者、建立和復原資料備份及資料庫維運。" : "Cloud SQL 远程 MCP 服务器可让您访问并运行 Cloud SQL 工具，用于管理 Cloud SQL 实例、管理用户、创建和恢复数据备份及数据库运维。";
                } else if (/^The Spanner remote/i.test(valNorm)) {
                    newVal = USE_TW ? "Spanner 遠端 MCP 伺服器可讓您從 AI 開發環境中存取並執行 Spanner 工具，以建立、管理和查詢分散式資料庫資源。" : "Spanner 远程 MCP 服务器可让您从 AI 开发环境中访问并运行 Spanner 工具，以创建、管理和查询分布式数据库资源。";
                } else if (/^Ask questions\\.\\s*Get answers\\./i.test(valNorm) || /PostHog data/i.test(valNorm)) {
                    newVal = USE_TW ? "提問，即得答案。該 MCP 是供您的程式設計代理呼叫的伺服器。用英語提出問題，它會針對您的 PostHog 資料執行查詢，結果將直接呈現在您的編輯器中。" : "提问，即得答案。该 MCP 是供您的编程智能体调用的服务器。用英语提出问题，它会针对您的 PostHog 数据运行查询，结果将直接呈现在您的编辑器中。";
                } else if (/^The GKE remote MCP server/i.test(valNorm)) {
                    newVal = USE_TW ? "GKE 遠端 MCP 伺服器提供對 GKE Kubernetes 資源的讀寫存取權限。允許 AI 代理檢查並監控您的執行環境。" : "GKE 远程 MCP 服务器提供对 GKE Kubernetes 资源的读写权限。允许 AI 智能体检查并监控您的运行环境。";
                } else if (/^Cloud CLI MCP Server/i.test(valNorm)) {
                    newVal = USE_TW ? "Cloud CLI MCP 伺服器提供在遠端沙箱環境中執行 gcloud 與 bq CLI 指令的工具集。" : "Cloud CLI MCP 服务器提供在远程沙箱环境中运行 gcloud 与 bq CLI 命令的工具集。";
                } else if (/^The Apigee API hub remote MCP server/i.test(valNorm)) {
                    newVal = USE_TW ? "Apigee API hub 遠端 MCP 伺服器可讓您管理註冊在 Apigee API hub 中的 API、版本、規格、操作、部署、屬性、外部 API 以及相依性。" : "Apigee API hub 远程 MCP 服务器可让您管理注册在 Apigee API hub 中的 API、版本、规范、操作、部署、属性、外部 API 以及依赖项。";
                } else if (/^The Google Home Developer MCP server/i.test(valNorm)) {
                    newVal = USE_TW ? "Google Home Developer MCP 伺服器支援檢索 Google Home 文件、OpenThread 與 Matter 規格文件。" : "Google Home Developer MCP 服务器支持检索 Google Home 文档、OpenThread 与 Matter 规范文档。";
                } else if (/^The Cloud Quotas MCP server/i.test(valNorm)) {
                    newVal = USE_TW ? "Cloud Quotas MCP 伺服器支援檢視配額分配、申請提升配額以及管理 Quota Adjuster 自動調整設定。" : "Cloud Quotas MCP 服务器支持查看配额分配、申请提升配额以及管理 Quota Adjuster 自动调整配置。";
                } else if (/^Build, edit, deploy, and manage full-stack web apps with Lovable/i.test(valNorm)) {
                    newVal = USE_TW ? "使用自然語言，藉助 AI 應用程式建構工具 Lovable 建構、編輯、部署和管理全端 Web 應用程式。該 MCP 伺服器將您的 AI 用戶端連接至 Lovable，允許您的 AI 代理直接在偏好的編輯器或助手內互動、建立和管理 Lovable 專案。" : "使用自然语言，借助 AI 应用构建工具 Lovable 构建、编辑、部署和管理全栈 Web 应用。该 MCP 服务器将您的 AI 客户端连接至 Lovable，允许您的 AI 智能体直接在偏好的编辑器或助手中交互、创建和管理 Lovable 项目。";
                } else if (/^Build applications with the Gemini Interactions API and Live API/i.test(valNorm)) {
                    newVal = USE_TW ? "使用 Gemini Interactions API 與 Live API 建構應用程式，涵蓋文字生成、多輪對話、串流、函式呼叫、託管代理及即時音訊與視訊互動。" : "使用 Gemini Interactions API 和 Live API 构建应用，涵盖文本生成、多轮对话、流式传输、函数调用、托管智能体以及实时音视频交互。";
                } else if (/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) days?, (\\d+) hours?\\.?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) days?, (\\d+) hours?\\.?$/i, (match, d, h) => {
                        return USE_TW ? (d + " 天 " + h + " 小時後更新") : (d + " 天 " + h + " 小时后刷新");
                    });
                } else if (/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) hours?, (\\d+) minutes?\\.?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) hours?, (\\d+) minutes?\\.?$/i, (match, h, m) => {
                        return USE_TW ? (h + " 小時 " + m + " 分鐘後更新") : (h + " 小时 " + m + " 分钟后刷新");
                    });
                } else if (/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) days?\\.?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) days?\\.?$/i, (match, d) => {
                        return USE_TW ? (d + " 天後更新") : (d + " 天后刷新");
                    });
                } else if (/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) hours?\\.?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) hours?\\.?$/i, (match, h) => {
                        return USE_TW ? (h + " 小時後更新") : (h + " 小时后刷新");
                    });
                } else if (/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) minutes?\\.?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in (\\d+) minutes?\\.?$/i, (match, m) => {
                        return USE_TW ? (m + " 分鐘後更新") : (m + " 分钟后刷新");
                    });
                } else if (/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in less than a minute\\.?$/i.test(valNorm)) {
                    newVal = USE_TW ? "不到 1 分鐘後更新" : "不到 1 分钟后刷新";
                } else if (/^(?:Refreshes|You have (?:used (?:some|all) of|reached) your (?:weekly|5-hour) limit, it will fully refresh) in a few seconds\\.?$/i.test(valNorm)) {
                    newVal = USE_TW ? "幾秒後更新" : "几秒后刷新";
                } else if (/^Learn more about$/i.test(valNorm)) {
                    newVal = USE_TW ? "瞭解更多關於" : "了解更多关于";
                } else if (/^Learn more about (.+)$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^Learn more about (.+)$/i, (match, p) => {
                        let translatedPreset = p;
                        const pLow = p.toLowerCase();
                        if (pLow === 'default' || pLow.includes('默认') || pLow.includes('預設')) translatedPreset = USE_TW ? "預設 (Default)" : "默认 (Default)";
                        else if (pLow === 'full machine' || pLow.includes('全机') || pLow.includes('全機')) translatedPreset = USE_TW ? "全機存取 (Full Machine)" : "全机访问 (Full Machine)";
                        else if (pLow === 'turbo mode' || pLow.includes('极速') || pLow.includes('極速')) translatedPreset = USE_TW ? "極速模式 (Turbo Mode)" : "极速模式 (Turbo Mode)";
                        else if (pLow === 'custom' || pLow.includes('自定义') || pLow.includes('自訂')) translatedPreset = USE_TW ? "自訂 (Custom)" : "自定义 (Custom)";
                        return USE_TW ? ("瞭解更多關於 " + translatedPreset + " 的詳細資訊") : ("了解更多关于 " + translatedPreset + " 的信息");
                    });
                } else if (/^Yes, and always allow '(.+)' in this project$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^Yes, and always allow '(.+)' in this project$/i, (match, cmd) => {
                        return USE_TW ? ("是，且在此專案中一律允許執行 '" + cmd + "'") : ("是，且在此项目中始终允许运行 '" + cmd + "'");
                    });
                } else if (/^Yes, and always allow '(.+)'$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^Yes, and always allow '(.+)'$/i, (match, cmd) => {
                        return USE_TW ? ("是，且一律允許執行 '" + cmd + "'") : ("是，且始终允许运行 '" + cmd + "'");
                    });
                } else if (/^(\\d+) tools? enabled$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(\\d+) tools? enabled$/i, (match, num) => {
                        return USE_TW ? (num + " 個工具已啟用") : (num + " 个工具已启用");
                    });
                } else if (/^Show\\s+(\\d+)\\s+more(\\s+(results?|items?|commands?|options?))?(\\.\\.\\.|…)?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^Show\\s+(\\d+)\\s+more(\\s+(results?|items?|commands?|options?))?(\\.\\.\\.|…)?$/i, (match, num, p2, type) => {
                        if (type) {
                            if (/result/i.test(type)) return USE_TW ? ("顯示另外 " + num + " 個結果...") : ("显示另外 " + num + " 个结果...");
                            if (/command/i.test(type)) return USE_TW ? ("顯示另外 " + num + " 個指令...") : ("显示另外 " + num + " 个命令...");
                            if (/item/i.test(type)) return USE_TW ? ("顯示另外 " + num + " 個項目...") : ("显示另外 " + num + " 个项目...");
                            if (/option/i.test(type)) return USE_TW ? ("顯示另外 " + num + " 個選項...") : ("显示另外 " + num + " 个选项...");
                        }
                        return USE_TW ? ("顯示另外 " + num + " 個...") : ("显示另外 " + num + " 个...");
                    });
                } else if (/^See all\\s*\\((\\d+)\\)$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^See all\\s*\\((\\d+)\\)$/i, (match, num) => {
                        return USE_TW ? ("顯示全部 (" + num + ")") : ("显示全部 (" + num + ")");
                    });
                } else if (/^Available AI Credits: (\\d+)$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^Available AI Credits: (\\d+)$/i, (match, num) => {
                        return USE_TW ? ("可用 AI 額度: " + num) : ("可用 AI 额度: " + num);
                    });
                } else if (/^Version\\s+([\\d\\.]+)$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^Version\\s+([\\d\\.]+)$/i, (match, v) => {
                        return "版本 " + v;
                    });
                } else if (/^(\\d+)(s|m|h|d|w|mo|yr)$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(\\d+)(s|m|h|d|w|mo|yr)$/i, (match, num, unit) => {
                        const unitLower = unit.toLowerCase();
                        let unitStr = "";
                        if (unitLower === "s") unitStr = USE_TW ? "秒前" : "秒前";
                        else if (unitLower === "m") unitStr = USE_TW ? "分鐘前" : "分钟前";
                        else if (unitLower === "h") unitStr = USE_TW ? "小時前" : "小时前";
                        else if (unitLower === "d") unitStr = USE_TW ? "天前" : "天前";
                        else if (unitLower === "w") unitStr = USE_TW ? "週前" : "周前";
                        else if (unitLower === "mo") unitStr = USE_TW ? "個月前" : "个月前";
                        else if (unitLower === "yr") unitStr = USE_TW ? "年前" : "年前";
                        return num + unitStr;
                    });
                } else if (/^(.+?): context deadline exceeded$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(.+?): context deadline exceeded$/i, (match, prefix) => {
                        return prefix + (USE_TW ? ": 要求逾時 (context deadline exceeded)" : ": 请求超时 (context deadline exceeded)");
                    });
                } else if (/^(.+?): i\\/o timeout$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(.+?): i\\/o timeout$/i, (match, prefix) => {
                        return prefix + (USE_TW ? ": I/O 逾時 (i/o timeout)" : ": I/O 超时 (i/o timeout)");
                    });
                } else if (/^Are you sure you want to delete (the |this )?project (.+?)\\??$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^Are you sure you want to delete (the |this )?project (.+?)\\??$/i, (match, article, name) => {
                        return USE_TW ? ("您確定要刪除專案 " + name + " 嗎？") : ("您确定要删除项目 " + name + " 吗？");
                    });
                } else if (/^(?:(Permanently delete)\\s+)?(.+?)\\s+including\\s+(\\d+)\\s+active conversations?([.。])?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(?:(Permanently delete)\\s+)?(.+?)\\s+including\\s+(\\d+)\\s+active conversations?([.。])?$/i, (match, del, name, count, dot) => {
                        const delPrefix = del ? (USE_TW ? "永久刪除 " : "永久删除 ") : "";
                        const suffix = dot ? "。" : "";
                        return delPrefix + name + (USE_TW ? ("（包含 " + count + " 個活躍對話）") : ("（包含 " + count + " 个活跃会话）")) + suffix;
                    });
                } else if (/^including\\s+(\\d+)\\s+active conversations?([.。])?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^including\\s+(\\d+)\\s+active conversations?([.。])?$/i, (match, count, dot) => {
                        const suffix = dot ? "。" : "";
                        return (USE_TW ? ("包含 " + count + " 個活躍對話") : ("包含 " + count + " 个活跃会话")) + suffix;
                    });
                } else if (/^(\\d+)\\s+active conversations?([.。])?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^(\\d+)\\s+active conversations?([.。])?$/i, (match, count, dot) => {
                        const suffix = dot ? "。" : "";
                        return (USE_TW ? (count + " 個活躍對話") : (count + " 个活跃会话")) + suffix;
                    });
                } else if (/^The (.+?) remote MCP server lets you access and run (.+?) tools to (.+)$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^The (.+?) remote MCP server lets you access and run (.+?) tools to (.+)$/i, (match, name, tools, action) => {
                        return name + (USE_TW ? " 遠端 MCP 伺服器可讓您存取並執行 " : " 远程 MCP 服务器可让您访问并运行 ") + tools + (USE_TW ? " 工具以進行管理與操作。" : " 工具以进行管理与操作。");
                    });
                } else if (/^The (.+?) remote MCP server lets you manage (.+) resources\\.?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^The (.+?) remote MCP server lets you manage (.+) resources\\.?$/i, (match, name, res) => {
                        return name + (USE_TW ? " 遠端 MCP 伺服器可讓您管理 " : " 远程 MCP 服务器可让您管理 ") + res + (USE_TW ? " 資源。" : " 资源。");
                    });
                } else if (/^Send feedback as(\\s+(.+))?$/i.test(valNorm)) {
                    newVal = valNorm.replace(/^Send feedback as(\\s+(.+))?$/i, (match, p1, email) => {
                        if (email) {
                            return "以 " + email + (USE_TW ? " 身分傳送意見回饋" : " 身份发送反馈");
                        }
                        return USE_TW ? "以此身分傳送意見回饋：" : "以如下身份发送反馈：";
                    });
                } else {
                    const dynVal = translateExtraDynamic(valNorm);
                    if (dynVal) {
                        newVal = dynVal;
                    } else {
                        const truncatedPrefix = valNorm.endsWith('...') && valLower.length >= 27 ? valLower.slice(0, -3) : '';
                        for (const [key, translated] of longEntries) {
                            if (key.length > 15 && key.includes(' ') && valNorm.includes(key)) {
                                newVal = newVal.split(key).join(translated);
                                break;
                            } else if (truncatedPrefix && key.length >= 32 && key.toLowerCase().startsWith(truncatedPrefix)) {
                                newVal = translated;
                                break;
                            }
                        }
                    }
                }

                if (newVal !== originalVal) {
                    translatedValues.set(node, newVal);
                    node.nodeValue = newVal;
                }
            }
        } catch (e) {}
    }

    const observer = new MutationObserver(mutations => {
        for (const m of mutations) {
            if (m.type === 'childList') {
                for (const n of m.addedNodes) translateNode(n);
            } else if (m.type === 'characterData') {
                translateNode(m.target);
            }
        }
    });

    const obsOpts = { childList: true, subtree: true, characterData: true };

    const startEngine = () => {
        const target = document.body || document.documentElement;
        if (target) {
            try {
                observer.observe(target, obsOpts);
                translateNode(target);
            } catch (e) {}
        }
    };

    const origAttachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function() {
        const sr = origAttachShadow.apply(this, arguments);
        try {
            if (this.getAttribute && this.getAttribute('translate') === 'no') return sr;
            if (this.classList && this.classList.contains('notranslate')) return sr;
            observer.observe(sr, obsOpts);
        } catch(e) {}
        return sr;
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startEngine);
    } else {
        startEngine();
    }
    window.addEventListener('load', startEngine);
    setTimeout(startEngine, 100);
    setTimeout(startEngine, 300);
    setTimeout(startEngine, 1000);
    setTimeout(startEngine, 3000);
    setTimeout(startEngine, 6000);
`;
        return runtimeTemplate
            .replace('DICT_PLACEHOLDER', () => dictJson)
            .replace('REPLACEMENT_ENTRIES_PLACEHOLDER', () => entriesJson);
    }
};
