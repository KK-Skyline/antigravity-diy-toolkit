'use strict';

const fs = require('node:fs');
const path = require('node:path');
const registerWallpaperHub = require('./main');
const mountLauncher = require('./renderer');
const { labels } = require('./labels');

function addMenuItem(menu, MenuItem, label) {
    const file = menu.items.find(item => {
        const name = (item.label || '').replace(/\(&[a-z]\)|&/gi, '').trim();
        return item.role === 'filemenu' || /^(File|文件|檔案)$/i.test(name);
    }) || menu.items[0];
    if (!file?.submenu || file.submenu.items.some(item => item.id === 'ag-open-wallpaper-hub')) return;
    file.submenu.append(new MenuItem({ type: 'separator' }));
    file.submenu.append(new MenuItem({
        id: 'ag-open-wallpaper-hub', label, accelerator: 'CmdOrCtrl+Alt+W',
        click: () => {
            try {
                return require('./agWallpaperHubLauncher').openWallpaperHub();
            } catch (error) {
                console.error('[Wallpaper Hub] Failed to open:', error);
            }
        }
    }));
}

function patchMenu(ctx) {
    const menuPath = path.join(ctx.distDir, 'menu.js');
    const showMenu = Boolean(ctx.pluginConfig.showMenuItem);
    if (!fs.existsSync(menuPath)) {
        if (showMenu) console.warn('[Wallpaper Hub] Missing dist/menu.js');
        return;
    }
    const original = fs.readFileSync(menuPath, 'utf8');
    let menu = original.replace(/\/\* --- AG WALLPAPER HUB MENU START --- \*\/[\s\S]*?\/\* --- AG WALLPAPER HUB MENU END --- \*\/\r?\n/g, '');
    if (showMenu) {
        const anchor = 'electron_1.Menu.setApplicationMenu(menu);';
        if (menu.includes(anchor)) {
            const block = '/* --- AG WALLPAPER HUB MENU START --- */\n(' + addMenuItem.toString() +
                ')(menu, electron_1.MenuItem, ' + JSON.stringify(labels(ctx).menu) + ');\n/* --- AG WALLPAPER HUB MENU END --- */\n';
            menu = menu.replace(anchor, () => block + anchor);
        } else {
            console.warn('[Wallpaper Hub] Missing application menu anchor in dist/menu.js');
        }
    }
    if (menu !== original) fs.writeFileSync(menuPath, menu, 'utf8');
}

module.exports = {
    patchMain(ctx) {
        if (!ctx.isV2) return;
        const mainPath = path.join(ctx.distDir, 'main.js');
        const original = fs.readFileSync(mainPath, 'utf8');
        const loc = labels(ctx);
        const config = {
            openMode: ctx.pluginConfig.openMode,
            title: loc.title,
            messages: loc.messages
        };
        const sessionFile = path.join(ctx.rootDir, 'core', 'hub_session.js');
        fs.copyFileSync(sessionFile, path.join(ctx.distDir, 'agWallpaperHubSession.js'));
        fs.copyFileSync(path.join(ctx.rootDir, 'core', 'wallpaper_state.js'), path.join(ctx.distDir, 'agWallpaperState.js'));
        fs.copyFileSync(path.join(ctx.rootDir, 'core', 'file_identity.js'), path.join(ctx.distDir, 'file_identity.js'));
        const moduleCode = "'use strict';\nmodule.exports = (" + registerWallpaperHub.toString() + ')(' +
            JSON.stringify(config) + ", require('./agWallpaperHubSession'), require('./agWallpaperState'));\n";
        fs.writeFileSync(path.join(ctx.distDir, 'agWallpaperHubLauncher.js'), moduleCode, 'utf8');
        const load = "require('./agWallpaperHubLauncher')";
        if (!original.includes(load)) {
            fs.writeFileSync(mainPath, original + '\n/* --- AG WALLPAPER HUB MAIN --- */\ntry { ' + load +
                "; } catch (error) { console.error('[Wallpaper Hub] Launcher registration failed', error); }\n", 'utf8');
        }
        patchMenu(ctx);
    },

    getStyles(ctx) {
        if (!ctx.isV2 || !ctx.pluginConfig.showTopLeftButton) return null;
        return {
            id: 'antigravity-hub-launcher-style', layerOrder: 28,
            css: fs.readFileSync(path.join(__dirname, 'launcher.css'), 'utf8')
        };
    },

    getPreloadRuntime(ctx) {
        if (!ctx.isV2 || !ctx.pluginConfig.showTopLeftButton) return '';
        const showShortcut = Boolean(ctx.pluginConfig.showMenuItem);
        const loc = labels(ctx);
        return '(' + mountLauncher.toString() + ')(' +
            JSON.stringify({ short: loc.short, open: loc.open, failure: loc.failure }) +
            ', ' + showShortcut + ');';
    }
};
