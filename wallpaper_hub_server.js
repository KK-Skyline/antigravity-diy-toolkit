const http = require('http');
const fs = require('fs');
const path = require('path');
const child_process = require('child_process');
const { createHubAuth, getPrivateRuntimeDir, loadHubKey, requestHubTicket, createBrowserLaunchDocument,
    clearBrowserLaunchDocuments } = require('./core/hub_session');
const { createWallpaperState, installationKey, wallpaperSettings, NUMBER_RANGES } = require('./core/wallpaper_state');
const { probeInstallationDir, resolveResourcesDir } = require('./core/host_env');

const { IMAGE_EXTENSIONS, localEntry, localFile, openLocalFile, readLocalFile, relativeMediaPath,
    prepareLocalLookup, hasDriveProbeFailed } = require('./core/wallpaper_paths');

const PORT = 3210;
const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 64 * 1024;
const openBrowser = process.argv.includes('--open-browser') || Boolean(process.stdout.isTTY);
const wallpaperState = createWallpaperState(getPrivateRuntimeDir());

function sendJson(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        if (!/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type'] || '')) {
            req.resume();
            reject({ status: 415, message: 'Content-Type must be application/json' });
            return;
        }
        let body = '';
        let size = 0;
        let done = false;
        req.on('data', chunk => {
            if (done) return;
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                done = true;
                reject({ status: 413, message: 'Request body too large' });
                return;
            }
            body += chunk;
        });
        req.on('end', () => {
            if (done) return;
            try {
                const data = JSON.parse(body);
                if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid JSON object');
                resolve(data);
            } catch (error) {
                reject({ status: 400, message: 'Invalid JSON object' });
            }
        });
        req.on('error', reject);
    });
}

function registeredInstallation(account, scope) {
    const { resourcesDir } = account?.installations?.[scope] || {};
    if (typeof resourcesDir !== 'string' || !path.isAbsolute(resourcesDir) ||
        !fs.existsSync(path.join(resourcesDir, 'app.asar')) || installationKey(resourcesDir) !== scope) return null;
    return wallpaperState.readInstallation(resourcesDir, account);
}

function selectDefaultTarget() {
    try {
        const account = wallpaperState.read();
        let latest;
        for (const scope of Object.keys(account?.installations || {})) {
            const installation = registeredInstallation(account, scope);
            if (installation && (!latest || (installation.updated || 0) > latest.updated)) {
                latest = { scope, updated: installation.updated || 0 };
            }
        }
        if (latest) return { scope: latest.scope };
        const resources = resolveResourcesDir(probeInstallationDir());
        if (resources) return { scope: installationKey(resources), bootstrap: true };
    } catch (error) {
        recordHubError('INSTALLATION_SELECT_FAILED', error);
    }
    return null;
}

function readConfig(target) {
    try {
        const state = wallpaperState.read() || wallpaperState.readLegacy(__dirname) || {};
        const current = target && registeredInstallation(state, target.scope);
        return wallpaperSettings(current?.settings || (!target || target.bootstrap ? state : {}));
    } catch (error) {
        recordHubError('CONFIG_READ_FAILED', error);
        return wallpaperSettings();
    }
}

// 缓存壁纸列表
let cachedWallpapers = null;
let lastScanTime = 0;

function scanWallpapers(force = false, directories = new Map()) {
    const now = Date.now();
    if (!force && cachedWallpapers && (now - lastScanTime < 15000)) {
        return cachedWallpapers;
    }

    // 聚合所有可能的 Steam 库
    const candidateDirs = [
        'E:/SteamLibrary/steamapps/workshop/content/431960',
        'C:/SteamLibrary/steamapps/workshop/content/431960',
        'C:/Program Files (x86)/Steam/steamapps/workshop/content/431960',
        'D:/SteamLibrary/steamapps/workshop/content/431960',
        'F:/SteamLibrary/steamapps/workshop/content/431960'
    ];

    const map = new Map();

    for (const root of candidateDirs) {
        const base = localEntry(root, 'directory', directories);
        if (!base) continue;
        let items;
        try {
            items = fs.readdirSync(base.path, { withFileTypes: true });
        } catch (error) {
            console.warn('[Hub] Workshop library could not be read:', error.code || error.name);
            continue;
        }
        directories.set(base.path, items);
        for (const entry of items) {
            const id = entry.name;
            if (!entry.isDirectory() || !/^\d{1,20}$/.test(id) || map.has(id)) continue;
            const item = localEntry(path.join(base.path, id), 'directory', directories);
            if (!item) continue;

            const itemDirectories = new Map(directories);
            const manifest = localFile(item.path, 'project.json', undefined, itemDirectories);
            let metadata = {};
            if (manifest) {
                try {
                    const value = JSON.parse(readLocalFile(manifest, 'utf8'));
                    if (value && typeof value === 'object') metadata = value;
                } catch (error) {
                    if (!(error instanceof SyntaxError)) {
                        console.warn('[Hub] Workshop metadata could not be read:', error.code || error.name);
                    }
                }
            }
            const customPreview = relativeMediaPath(metadata.preview);
            const preview = getBestPreviewFile(item.path, customPreview, itemDirectories);
            map.set(id, {
                id,
                title: typeof metadata.title === 'string' ? metadata.title : 'Wallpaper ' + id,
                type: typeof metadata.type === 'string' ? metadata.type.toLowerCase() : 'scene',
                previewFile: preview ? path.relative(item.path, preview.path).replace(/\\/g, '/') : 'preview.jpg',
                hasAnimated: Boolean(localFile(item.path, 'preview_animated.webp', IMAGE_EXTENSIONS, itemDirectories)),
                hasGif: Boolean(localFile(item.path, 'preview.gif', IMAGE_EXTENSIONS, itemDirectories)),
                hasPreview: Boolean(preview),
                tags: Array.isArray(metadata.tags) ? metadata.tags.filter(tag => typeof tag === 'string')
                    : typeof metadata.tags === 'string' ? [metadata.tags] : [],
                desc: typeof metadata.description === 'string' ? metadata.description.slice(0, 300) : '',
                dir: item.path,
                baseDir: base.path,
                customPreview,
                mtime: Number(item.stat.mtimeMs),
            });
        }
    }

    const result = Array.from(map.values()).sort((a, b) => b.mtime - a.mtime);
    if (!hasDriveProbeFailed(directories)) {
        cachedWallpapers = result;
        lastScanTime = now;
    }
    return result;
}

// 寻找壁纸目录下的最佳预览图
function getBestPreviewFile(itemDir, customPreview, directories = new Map()) {
    const candidates = ['preview_animated.webp', 'preview_hd.jpg', 'preview_hd.png', 'preview.gif',
        'preview.jpg', 'preview.png', 'preview.jpeg', customPreview];
    for (const name of candidates) {
        const file = localFile(itemDir, name, IMAGE_EXTENSIONS, directories);
        if (file) return file;
    }
    return null;
}

async function servePreview(id, res) {
    const directories = await prepareLocalLookup();
    if (res.destroyed) return;
    const wp = scanWallpapers(false, directories).find(item => item.id === id);
    const preview = wp && getBestPreviewFile(wp.dir, wp.customPreview, directories);
    if (!preview) {
        res.writeHead(404);
        res.end(wp ? 'Preview not found' : 'Wallpaper not found');
        return;
    }
    const mime = { '.webp': 'image/webp', '.gif': 'image/gif', '.png': 'image/png' };
    const fd = openLocalFile(preview);
    const stream = fs.createReadStream(null, { fd });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    res.writeHead(200, { 'Content-Type': mime[path.extname(preview.path).toLowerCase()] || 'image/jpeg' });
    stream.pipe(res);
}

function publicConfig(target) {
    const config = readConfig(target);
    const workshopId = typeof config.workshopId === 'string' && /^\d{1,20}$/.test(config.workshopId) ? config.workshopId : '0';
    const settings = { enabled: config.enabled === true, workshopId };
    for (const [name, [min, max]] of Object.entries(NUMBER_RANGES)) {
        const value = config[name];
        if (typeof value === 'number' && value >= min && value <= max) settings[name] = value;
    }
    if (typeof config.flipHorizontal === 'boolean') settings.flipHorizontal = config.flipHorizontal;
    return settings;
}

function recordHubError(operation, error) {
    const code = error?.code || error?.name;
    console.error('[Hub]', operation, typeof code === 'number' || /^[A-Z][A-Z0-9_]{0,47}$/.test(code) ? code : 'FAILED');
}

function handleAuthRoute(req, res, route, origin, auth) {
    const nonce = req.headers['x-hub-nonce'];
    if (route === '/_hub/challenge' && req.method === 'GET') {
        const challenge = auth.challenge(origin, nonce);
        sendJson(res, challenge ? 200 : 400, challenge || { code: 'INVALID_CHALLENGE' });
        return;
    }
    if (route === '/_hub/launch' && req.method === 'POST') {
        const grant = auth.launch(origin, nonce, Number(req.headers['x-hub-expires']), req.headers['x-hub-proof'],
            req.headers['x-hub-installation']);
        sendJson(res, grant ? 200 : 401, grant || { code: 'INVALID_LAUNCH' });
        return;
    }
    if (route === '/_hub/session' && req.method === 'POST') {
        if (req.headers.origin !== origin) {
            sendJson(res, 403, { code: 'INVALID_ORIGIN' });
            return;
        }
        const header = req.headers['authorization'];
        const ticket = typeof header === 'string' && /^Bearer ([0-9a-f]{64})$/.exec(header);
        const session = ticket && auth.exchange(origin, ticket[1]);
        if (session) removeLaunchDocuments(ticket[1]);
        sendJson(res, session ? 200 : 401, session ? { session } : { code: 'INVALID_TICKET' });
        return;
    }
    sendJson(res, 404, { code: 'NOT_FOUND' });
}

// HTTP 服务器
let applyInFlight = false;
let auth;
let key;
const server = http.createServer((req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const allowedHosts = [HOST + ':' + PORT, 'localhost:' + PORT];
    const origin = 'http://' + req.headers.host;
    if (!allowedHosts.includes(req.headers.host) ||
        (req.headers.origin !== undefined && req.headers.origin !== origin)) {
        res.writeHead(403);
        res.end();
        return;
    }
    let requestUrl;
    try { requestUrl = new URL(req.url, `http://${req.headers.host}`); }
    catch (error) { res.writeHead(400); res.end(); return; }
    if (requestUrl.origin !== origin) { res.writeHead(403); res.end(); return; }
    const pathname = requestUrl.pathname;
    if (pathname.startsWith('/_hub/')) {
        res.setHeader('Cache-Control', 'no-store');
        handleAuthRoute(req, res, pathname, origin, auth);
        return;
    }
    let target;
    if (pathname.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        const session = auth.authorizedSession(origin, req.headers.authorization);
        if (req.method !== 'OPTIONS' && !session) {
            sendJson(res, 401, { code: 'HUB_SESSION_REQUIRED', error: '请从本机启动入口重新打开壁纸库。' });
            return;
        }
        target = session?.target;
    }

    // 1. 获取壁纸列表 API
    if (pathname === '/api/wallpapers' && req.method === 'GET') {
        const list = scanWallpapers(requestUrl.searchParams.get('refresh') === '1');
        const cfg = publicConfig(target);
        const result = list.map(({ id, title, type, hasAnimated, hasPreview }) =>
            ({ id, title, type, hasAnimated, hasPreview, isActive: id === cfg.workshopId }));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
            count: result.length,
            activeId: cfg.workshopId,
            wallpapers: result
        }));
        return;
    }

    // 2. 获取壁纸预览图 API
    if (/^\/api\/preview\/\d{1,20}$/.test(pathname) && req.method === 'GET') {
        const id = pathname.slice('/api/preview/'.length);
        servePreview(id, res).catch(error => {
            recordHubError('PREVIEW_READ_FAILED', error);
            if (res.headersSent || res.destroyed) res.destroy();
            else { res.writeHead(404); res.end('Preview not found'); }
        });
        return;
    }

    // 3. 获取当前配置 API
    if (pathname === '/api/config' && req.method === 'GET') {
        sendJson(res, 200, publicConfig(target));
        return;
    }

    // 4. 一键应用壁纸 API
    if (pathname === '/api/apply' && req.method === 'POST') {
        readJsonBody(req).then(data => {
            let validated = false;
            let ownsApplyLock = false;
            let requestId;
            const removeRequest = () => {
                if (!requestId) return;
                try { wallpaperState.removeRequest(requestId); }
                catch (error) { recordHubError('CONFIG_REQUEST_CLEANUP_FAILED', error); }
            };
            try {
                for (const [key, [min, max]] of Object.entries(NUMBER_RANGES)) {
                    if (data[key] !== undefined &&
                        (typeof data[key] !== 'number' || !Number.isFinite(data[key]) || data[key] < min || data[key] > max)) {
                        throw new Error(`Invalid ${key}`);
                    }
                }
                for (const key of ['flipHorizontal', 'autoRestart']) {
                    if (data[key] !== undefined && typeof data[key] !== 'boolean') throw new Error(`Invalid ${key}`);
                }
                const id = data.workshopId;
                if (typeof id !== 'string' || !/^\d{1,20}$/.test(id) ||
                    !scanWallpapers().some(item => item.id === id)) {
                    throw new Error('Invalid workshopId');
                }
                validated = true;
                if (!target) {
                    sendJson(res, 409, { success: false, code: 'INSTALLATION_REQUIRED', error: '请安装客户端后重新打开壁纸库。' });
                    return;
                }
                if (applyInFlight) {
                    sendJson(res, 409, { success: false, code: 'APPLY_BUSY', error: '已有应用任务正在执行。' });
                    return;
                }
                applyInFlight = true;
                ownsApplyLock = true;
                const patch = { workshopId: id };
                for (const key of [...Object.keys(NUMBER_RANGES), 'flipHorizontal']) {
                    if (data[key] !== undefined) patch[key] = data[key];
                }

                // 执行注入打包引擎
                const scriptPath = path.join(__dirname, 'localization_engine.js');
                requestId = wallpaperState.createRequest({ ...target, config: patch });
                const autoRestart = data.autoRestart !== false;
                const args = [scriptPath, '--wallpaper', '--hub-config-request', requestId];
                args.push(autoRestart ? '--close-app' : '--no-kill');
                
                child_process.execFile(process.execPath, args, { cwd: __dirname, windowsHide: true, shell: false }, (err, _stdout, stderr) => {
                    removeRequest();
                    applyInFlight = false;
                    if (err) {
                        recordHubError('APPLY_FAILED', err);
                        const busy = err.code === 75 && /(?:^|\n)(?:\[错误\] )?ASAR_BUSY:?(?:\s|$)/.test(stderr || '');
                        sendJson(res, busy ? 409 : 500, busy
                            ? { success: false, code: 'APPLY_BUSY', error: '已有应用任务正在执行。' }
                            : { success: false, code: 'APPLY_FAILED', error: '应用失败，请查看服务端日志。' });
                        return;
                    }
                    const substituted = String(stderr || '').split(/\r?\n/).some(
                        line => line.includes('[壁纸引擎]') && /继续使用上一张|本次不使用/.test(line));
                    const warnings = substituted ? ['所选壁纸的素材暂不可用。'] : [];

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        restarting: autoRestart,
                        warnings,
                        substituted,
                        message: '壁纸应用成功！' + (autoRestart ? ' 客户端正在自动重启...' : ' 请手动重启客户端以生效。'),
                        workshopId: id
                    }));
                });
            } catch(e) {
                removeRequest();
                if (ownsApplyLock) applyInFlight = false;
                if (validated) recordHubError('APPLY_FAILED', e);
                sendJson(res, validated ? 500 : 400, validated
                    ? { success: false, code: 'APPLY_FAILED', error: '应用失败，请查看服务端日志。' }
                    : { success: false, code: 'INVALID_REQUEST', error: '请求参数无效。' });
            }
        }).catch(e => {
            const status = [400, 413, 415].includes(e.status) ? e.status : 400;
            sendJson(res, status, { success: false, code: 'INVALID_REQUEST', error: '请求格式无效。' });
        });
        return;
    }

    // 5. 打开本地文件夹 API
    if (pathname === '/api/open-folder' && req.method === 'POST') {
        readJsonBody(req).then(data => {
            if (typeof data.id !== 'string' || !/^\d{1,20}$/.test(data.id)) {
                sendJson(res, 400, { success: false, code: 'INVALID_REQUEST', error: '壁纸 ID 无效。' });
                return;
            }
            try {
                const wp = scanWallpapers().find(item => item.id === data.id);
                if (!wp) {
                    sendJson(res, 400, { success: false, code: 'INVALID_REQUEST', error: '未找到壁纸。' });
                    return;
                }
                const dir = localEntry(wp.dir, 'directory');
                if (!dir || path.dirname(dir.path) !== wp.baseDir) throw new Error('Invalid wallpaper directory');
                const child = child_process.spawn('explorer.exe', [dir.path], { shell: false, detached: true, stdio: 'ignore' });
                child.once('spawn', () => { child.unref(); sendJson(res, 200, { success: true }); });
                child.once('error', e => {
                    recordHubError('OPEN_FOLDER_FAILED', e);
                    sendJson(res, 500, { success: false, code: 'OPEN_FOLDER_FAILED', error: '无法打开壁纸目录。' });
                });
            } catch(e) {
                recordHubError('OPEN_FOLDER_FAILED', e);
                sendJson(res, 500, { success: false, code: 'OPEN_FOLDER_FAILED', error: '无法打开壁纸目录。' });
            }
        }).catch(e => {
            const status = [400, 413, 415].includes(e.status) ? e.status : 400;
            sendJson(res, status, { success: false, code: 'INVALID_REQUEST', error: '请求格式无效。' });
        });
        return;
    }

    if (HUB_STATIC_FILES.has(pathname)) {
        try {
            const content = fs.readFileSync(path.join(__dirname, pathname.slice(1)));
            res.writeHead(200, { 'Content-Type': pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8' });
            res.end(content);
        } catch (error) {
            res.writeHead(404);
            res.end();
        }
        return;
    }

    // 6. 默认页面：主交互式 Web 控制台
    if (pathname === '/' || pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(renderDashboardHtml(installedUiLocale()));
        return;
    }

    res.writeHead(404);
    res.end('Not Found');
});

const HUB_STATIC_FILES = new Set(['/hub.css', '/hub.js', '/hub_i18n.css', '/hub_i18n.js']);
const HUB_UI_LOCALES = new Set(['zh-CN', 'zh-TW', 'en']);

// The page only receives one of three fixed locale ids, never anything else from the user's state.
// 页面只拿到三个固定语言 ID 之一，不暴露用户状态中的其他内容。
function installedUiLocale() {
    try {
        const target = selectDefaultTarget();
        if (!target || target.bootstrap) return '';
        const locale = registeredInstallation(wallpaperState.read(), target.scope)?.uiLocale;
        return HUB_UI_LOCALES.has(locale) ? locale : '';
    } catch (error) {
        recordHubError('HUB_LOCALE_READ_FAILED', error);
        return '';
    }
}

// 前端 SPA 页面 HTML
function renderDashboardHtml(installLocale = '') {
    return `<!DOCTYPE html>
<html lang="zh-CN" class="dark" data-install-locale="${HUB_UI_LOCALES.has(installLocale) ? installLocale : ''}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title data-i18n="doc.title">壁纸选择库 · Antigravity</title>
  <link rel="stylesheet" href="/hub.css">
  <link rel="stylesheet" href="/hub_i18n.css">
  <style>
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: #0a0d14; }
    ::-webkit-scrollbar-thumb { background: #1e2638; border-radius: 999px; }
    ::-webkit-scrollbar-thumb:hover { background: #3b82f6; }
    .card-zoom:hover img { transform: scale(1.05); }
    .glass { background: rgba(18, 23, 34, 0.75); backdrop-filter: blur(16px); }

    /* 自定义现代丝滑滑块 */
    input[type="range"].hub-slider {
      -webkit-appearance: none;
      appearance: none;
      width: 100%;
      height: 24px;
      background: transparent;
      outline: none;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      cursor: pointer;
    }
    input[type="range"].hub-slider::-webkit-slider-runnable-track {
      height: 6px;
      border-radius: 999px;
      background: linear-gradient(to right, #3b82f6 0%, #3b82f6 var(--progress, 50%), #1e2638 var(--progress, 50%), #1e2638 100%);
    }
    input[type="range"].hub-slider::-moz-range-track {
      height: 6px;
      border-radius: 999px;
      background: #1e2638;
    }
    input[type="range"].hub-slider::-moz-range-progress {
      height: 6px;
      border-radius: 999px;
      background: #3b82f6;
    }
    input[type="range"].hub-slider::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: #3b82f6;
      border: 2px solid #ffffff;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5), 0 0 10px rgba(59, 130, 246, 0.6);
      margin-top: -7px;
      cursor: grab;
      transition: transform 0.1s ease, box-shadow 0.1s ease, background-color 0.1s ease;
    }
    input[type="range"].hub-slider:active::-webkit-slider-thumb {
      cursor: grabbing;
      transform: scale(1.25);
      background: #60a5fa;
      box-shadow: 0 0 16px rgba(59, 130, 246, 0.9), 0 0 4px #ffffff;
    }
    input[type="range"].hub-slider::-moz-range-thumb {
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: #3b82f6;
      border: 2px solid #ffffff;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5), 0 0 10px rgba(59, 130, 246, 0.6);
      cursor: grab;
      transition: transform 0.1s ease, box-shadow 0.1s ease, background-color 0.1s ease;
    }
    input[type="range"].hub-slider:active::-moz-range-thumb {
      cursor: grabbing;
      transform: scale(1.25);
      background: #60a5fa;
      box-shadow: 0 0 16px rgba(59, 130, 246, 0.9), 0 0 4px #ffffff;
    }
  </style>
</head>
<body class="bg-background text-slate-100 font-sans min-h-screen flex flex-col selection:bg-blue-600 selection:text-white">

  <!-- 顶部导航条 -->
  <header class="sticky top-0 z-40 border-b border-cardBorder glass px-6 py-4 flex flex-wrap items-center justify-between gap-4 shadow-xl">
    <div class="flex items-center gap-3">
      <div class="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center font-bold text-white shadow-lg shadow-blue-500/30">
        <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
      </div>
      <div>
        <h1 class="text-lg font-bold tracking-tight flex items-center gap-2">
          <span data-i18n="brand.title">Antigravity 壁纸选择库</span>
        </h1>
        <p class="text-xs text-slate-400" data-i18n="brand.subtitle">Wallpaper Engine 创意工坊</p>
      </div>
    </div>

    <!-- 搜索与类型过滤 -->
    <div class="flex items-center gap-3 flex-1 max-w-xl">
      <div class="relative w-full">
        <input id="searchInput" type="text" placeholder="搜索壁纸名称或工坊 ID…" data-i18n-placeholder="search.placeholder" data-i18n-aria-label="search.placeholder" aria-label="搜索壁纸名称或工坊 ID…" class="w-full bg-[#161c2a] border border-cardBorder rounded-xl pl-10 pr-4 py-2 text-sm focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all text-slate-200 placeholder-slate-500" />
        <svg class="w-4 h-4 text-slate-400 absolute left-3.5 top-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg>
      </div>
    </div>

    <!-- 状态指示 -->
    <div class="flex items-center gap-3">
      <span id="statBadge" class="text-xs px-3 py-1.5 rounded-lg bg-[#161c2a] border border-cardBorder text-slate-300 font-medium" data-i18n="status.loading" aria-live="polite">正在读取壁纸库…</span>
      <div id="langSwitch" class="hub-lang" role="radiogroup" data-i18n-aria-label="lang.label" aria-label="界面语言">
        <button type="button" role="radio" data-lang="zh-CN" lang="zh-CN" aria-checked="true">简</button>
        <button type="button" role="radio" data-lang="zh-TW" lang="zh-TW" aria-checked="false" tabindex="-1">繁</button>
        <button type="button" role="radio" data-lang="en" lang="en" aria-checked="false" tabindex="-1">EN</button>
      </div>
      <button type="button" data-action="refresh" class="p-2 rounded-xl bg-[#161c2a] hover:bg-[#1f273a] border border-cardBorder text-slate-300 hover:text-white transition" title="刷新壁纸库" data-i18n-title="action.refresh" data-i18n-aria-label="action.refresh" aria-label="刷新壁纸库">
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path></svg>
      </button>
    </div>
  </header>

  <!-- 二级过滤标签 -->
  <div class="px-6 py-3 border-b border-cardBorder/60 bg-[#0d111a] flex items-center justify-between gap-4 text-xs">
    <div class="flex items-center gap-2 overflow-x-auto py-1">
      <button class="tab-btn active px-3 py-1 rounded-lg bg-blue-600 text-white font-medium transition" data-type="all"><span data-i18n="type.all">全部</span> (<span id="countAll">0</span>)</button>
      <button class="tab-btn px-3 py-1 rounded-lg bg-[#161c2a] hover:bg-[#1f273a] text-slate-300 font-medium transition" data-type="scene"><span data-i18n="type.scene">场景</span> (<span id="countScene">0</span>)</button>
      <button class="tab-btn px-3 py-1 rounded-lg bg-[#161c2a] hover:bg-[#1f273a] text-slate-300 font-medium transition" data-type="video"><span data-i18n="type.video">视频</span> (<span id="countVideo">0</span>)</button>
      <button class="tab-btn px-3 py-1 rounded-lg bg-[#161c2a] hover:bg-[#1f273a] text-slate-300 font-medium transition" data-type="web"><span data-i18n="type.web">网页</span> (<span id="countWeb">0</span>)</button>
      <button class="tab-btn px-3 py-1 rounded-lg bg-[#161c2a] hover:bg-[#1f273a] text-emerald-400 font-medium transition" data-type="active"><span data-i18n="type.active">当前生效</span></button>
    </div>
    <div class="text-slate-400 text-xs hidden sm:block" data-i18n="hint.clickCard">点击卡片调整壁纸效果</div>
  </div>

  <!-- 主网格区 -->
  <main class="flex-1 p-6">
    <div id="grid" class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
      <!-- 动态注入壁纸卡片 -->
    </div>
    <div id="emptyTip" class="hidden text-center py-20">
      <p class="text-slate-500 text-sm" data-i18n="empty.noMatch">没有匹配的壁纸</p>
    </div>
  </main>

  <!-- 侧边视觉调参抽屉 (Drawer) -->
  <div id="drawer" class="fixed inset-y-0 right-0 w-full sm:w-[460px] bg-[#101522] border-l border-cardBorder shadow-2xl z-50 transform translate-x-full transition-transform duration-300 flex flex-col">
    <!-- 抽屉头部 -->
    <div class="p-5 border-b border-cardBorder flex items-center justify-between">
      <div class="flex items-center gap-2">
        <h2 class="text-base font-bold text-white" data-i18n="drawer.title">壁纸设置</h2>
      </div>
      <button type="button" data-action="close" data-i18n-aria-label="drawer.close" data-i18n-title="drawer.close" aria-label="关闭" title="关闭" class="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
      </button>
    </div>

    <!-- 抽屉内容 -->
    <div class="flex-1 overflow-y-auto p-5 space-y-5">
      <!-- 预览大卡片 -->
      <div class="relative rounded-2xl overflow-hidden aspect-video bg-black/40 border border-cardBorder group shadow-inner">
        <img id="drawerPreviewImg" class="w-full h-full object-cover transition-all duration-150" />
        <div id="drawerMask" class="absolute inset-0 pointer-events-none transition-all"></div>
        <div class="absolute bottom-2 left-2 right-2 p-2 rounded-xl bg-black/60 backdrop-blur-md border border-white/10 flex items-center justify-between text-xs text-white">
          <span id="drawerTitle" class="font-medium truncate mr-2"></span>
          <span id="drawerTypeBadge" class="px-2 py-0.5 rounded bg-blue-500/30 text-blue-300 font-mono text-[10px]"></span>
        </div>
      </div>

      <!-- 参数微调面板 -->
      <div class="space-y-4 bg-[#141a29] p-4 rounded-xl border border-cardBorder select-none">
        <h3 class="text-xs font-semibold text-slate-300 uppercase tracking-wider" data-i18n="drawer.section">显示效果</h3>
        
        <!-- 透明度 -->
        <div>
          <div class="flex justify-between text-xs mb-1.5">
            <label for="sliderOpacity" class="text-slate-300" data-i18n="slider.opacity">不透明度</label>
            <span id="valOpacity" class="font-mono text-blue-400 font-bold">68%</span>
          </div>
          <input id="sliderOpacity" type="range" min="15" max="100" value="68" class="hub-slider w-full cursor-pointer" />
        </div>

        <!-- 磨砂模糊 -->
        <div>
          <div class="flex justify-between text-xs mb-1.5">
            <label for="sliderBlur" class="text-slate-300" data-i18n="slider.blur">毛玻璃模糊</label>
            <span id="valBlur" class="font-mono text-blue-400 font-bold">0 px</span>
          </div>
          <input id="sliderBlur" type="range" min="0" max="25" value="0" class="hub-slider w-full cursor-pointer" />
        </div>

        <!-- 亮度 -->
        <div>
          <div class="flex justify-between text-xs mb-1.5">
            <label for="sliderBrightness" class="text-slate-300" data-i18n="slider.brightness">亮度</label>
            <span id="valBrightness" class="font-mono text-blue-400 font-bold">105%</span>
          </div>
          <input id="sliderBrightness" type="range" min="50" max="150" value="105" class="hub-slider w-full cursor-pointer" />
        </div>

        <!-- 对比度 -->
        <div>
          <div class="flex justify-between text-xs mb-1.5">
            <label for="sliderContrast" class="text-slate-300" data-i18n="slider.contrast">对比度</label>
            <span id="valContrast" class="font-mono text-blue-400 font-bold">110%</span>
          </div>
          <input id="sliderContrast" type="range" min="50" max="160" value="110" class="hub-slider w-full cursor-pointer" />
        </div>

        <!-- 饱和度 -->
        <div>
          <div class="flex justify-between text-xs mb-1.5">
            <label for="sliderSaturate" class="text-slate-300" data-i18n="slider.saturate">饱和度</label>
            <span id="valSaturate" class="font-mono text-blue-400 font-bold">110%</span>
          </div>
          <input id="sliderSaturate" type="range" min="30" max="180" value="110" class="hub-slider w-full cursor-pointer" />
        </div>

        <!-- 暗化遮罩 -->
        <div>
          <div class="flex justify-between text-xs mb-1.5">
            <label for="sliderDarken" class="text-slate-300" data-i18n="slider.darken">边缘暗角</label>
            <span id="valDarken" class="font-mono text-blue-400 font-bold">18%</span>
          </div>
          <input id="sliderDarken" type="range" min="0" max="50" value="18" class="hub-slider w-full cursor-pointer" />
        </div>

        <!-- 重置参数 -->
        <div class="pt-1 flex justify-end">
          <button type="button" data-action="reset" class="text-[11px] text-slate-400 hover:text-blue-400 transition" data-i18n="action.reset">恢复默认参数</button>
        </div>
      </div>

      <!-- 操作与选项 -->
      <div class="space-y-3 pt-2">
        <button id="btnApply" data-action="apply" class="w-full py-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-sm shadow-lg shadow-blue-500/25 transition-all flex items-center justify-center gap-2">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg>
          <span data-i18n="action.apply">应用壁纸并重启 Antigravity</span>
        </button>

        <div class="flex items-center justify-between text-xs text-slate-400 px-1 pt-1">
          <button type="button" data-action="open-folder" class="hover:text-slate-200 transition underline" data-i18n="action.openFolder">打开壁纸所在文件夹</button>
          <a id="steamLink" href="#" target="_blank" rel="noopener noreferrer" class="hover:text-blue-400 transition flex items-center gap-1">
            <span data-i18n="action.viewOnSteam">在 Steam 创意工坊中查看</span>
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path></svg>
          </a>
        </div>
      </div>
    </div>
  </div>

  <!-- 全局 Toast 提示 -->
  <div id="toast" class="fixed bottom-6 right-6 z-50 transform translate-y-20 opacity-0 transition-all duration-300 pointer-events-none px-4 py-3 rounded-xl text-sm font-medium shadow-2xl flex items-center gap-2"></div>

  <script src="/hub_i18n.js"></script>
  <script src="/hub.js" defer></script>
</body>
</html>`;
}

async function openAuthenticatedBrowser() {
    const origin = 'http://' + HOST + ':' + PORT;
    const grant = await requestHubTicket(origin, key, Date.now() + 2000);
    if (grant.status !== 'ready') {
        throw Object.assign(new Error('Hub identity could not be verified'), { code: 'HUB_NOT_VERIFIED' });
    }
    const file = createBrowserLaunchDocument(origin, grant.ticket);
    const program = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'rundll32.exe')
        : process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open';
    const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', file] : [file];
    try {
        await new Promise((resolve, reject) => {
            const child = child_process.spawn(program, args, { shell: false, detached: true, stdio: 'ignore', windowsHide: true });
            child.once('error', reject);
            child.once('spawn', () => { child.unref(); resolve(); });
        });
    } catch (error) {
        removeLaunchDocuments(grant.ticket);
        throw error;
    }
}

function removeLaunchDocuments(ticket) {
    try { clearBrowserLaunchDocuments(ticket); }
    catch (error) { recordHubError('HUB_BROWSER_CLEANUP_FAILED', error); }
}

function openBrowserOnRequest() {
    openAuthenticatedBrowser().catch(error => {
        recordHubError('HUB_BROWSER_OPEN_FAILED', error);
        process.exitCode = 1;
    });
}

server.on('error', error => {
    if (error.code === 'EADDRINUSE' && openBrowser) {
        openBrowserOnRequest();
        return;
    }
    if (error.code === 'EADDRINUSE') {
        console.error('[错误] 端口 ' + HOST + ':' + PORT + ' 已被占用，请关闭已有 Hub 实例。');
    } else {
        recordHubError('HUB_START_FAILED', error);
    }
    process.exitCode = 1;
});

try {
    key = loadHubKey({ create: true });
    auth = createHubAuth(key, selectDefaultTarget);
    server.listen(PORT, HOST, () => {
        removeLaunchDocuments();
        setInterval(removeLaunchDocuments, 30_000).unref();
        console.log('Antigravity 壁纸控制中心已启动: http://' + HOST + ':' + PORT);
        if (openBrowser) openBrowserOnRequest();
    });
} catch (error) {
    recordHubError('HUB_START_FAILED', error);
    process.exitCode = 1;
}
