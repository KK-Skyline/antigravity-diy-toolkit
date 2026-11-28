'use strict';

const { app, BaseWindow, BrowserWindow, ipcMain } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { getPrivateRuntimeDir } = require('./agWallpaperHubSession');
const { createWallpaperState, wallpaperSettings } = require('./agWallpaperState');
const { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, localFile, openLocalFile, readLocalFile } = require('./agWallpaperPaths');

const state = createWallpaperState(getPrivateRuntimeDir());
const owners = new WeakMap();
const origins = new WeakMap();
const grants = new Map();
const proofHeader = 'x-ag-wallpaper-view';
const IMAGE_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
let endpoint;

// A range stream must finish its pending read without closing the grant's shared descriptor.
// Range 流须先完成挂起的读取，并保留本次授权共用的文件描述符。
const rangeIO = { read: fs.read, close: (_fd, done) => done(null) };

function hostOrigin(sender, frame) {
    const url = new URL(frame.url);
    const localFilePage = url.protocol === 'file:' && (() => {
        const relative = path.relative(app.getAppPath(), fileURLToPath(url));
        return relative && !path.isAbsolute(relative) && !relative.split(path.sep).includes('..') && /\.html?$/i.test(relative);
    })();
    const localWebPage = ['http:', 'https:'].includes(url.protocol) &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && !url.username && !url.password;
    if (!(localFilePage || localWebPage)) return null;
    const windows = BaseWindow?.getAllWindows?.() ?? BrowserWindow.getAllWindows();
    const utilsFile = path.join(__dirname, 'utils.js');
    const getHub = fs.existsSync(utilsFile) ? require('./utils').getHubWebContents : undefined;
    const isHub = typeof getHub === 'function' && windows.some(win => getHub(win) === sender);
    const preferences = sender.getLastWebPreferences?.();
    const isLegacyHub = localFilePage && typeof preferences?.preload === 'string' &&
        path.relative(path.join(__dirname, 'preload.js'), preferences.preload) === '' &&
        windows.some(win => win.webContents === sender);
    if (!(isHub || isLegacyHub) || preferences?.contextIsolation === false) return null;
    const prior = origins.get(sender);
    const identity = localFilePage ? fileURLToPath(url) : url.origin;
    if (prior !== undefined && prior !== identity) return null;
    origins.set(sender, identity);
    return url.origin;
}

function byteRange(header, size) {
    if (header === undefined) return { start: 0, end: size - 1, status: 200 };
    const match = /^bytes=(\d*)-(\d*)$/.exec(header);
    if (!match || (!match[1] && !match[2]) || !size) return null;
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (!Number.isSafeInteger(start) || start > end) return null;
    return { start, end, status: 206 };
}

function atGrantedPage(grant) {
    try {
        if (grant.sender.isDestroyed() || grant.sender.mainFrame !== grant.frame) return false;
        const url = new URL(grant.frame.url);
        return url.origin === grant.origin && (url.protocol !== 'file:' || fileURLToPath(url) === grant.filePage);
    } catch {
        return false;
    }
}

function serve(req, res) {
    const grant = grants.get(req.url);
    const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
    const fail = () => { res.writeHead(404, headers); res.end(); };
    const proof = req.headers[proofHeader];
    if (!grant || req.headers.host !== grant.host || req.headers.origin !== grant.origin ||
        !['GET', 'HEAD'].includes(req.method) || typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof) ||
        !crypto.timingSafeEqual(Buffer.from(proof, 'hex'), grant.proof) || !atGrantedPage(grant)) {
        fail();
        return;
    }

    try {
        const size = fs.fstatSync(grant.fd).size;
        const range = byteRange(req.headers.range, size);
        Object.assign(headers, {
            'Access-Control-Allow-Origin': grant.origin, Vary: 'Origin', 'Accept-Ranges': 'bytes', 'Content-Type': grant.mime
        });
        if (!range) {
            headers['Content-Range'] = 'bytes */' + size;
            res.writeHead(416, headers);
            res.end();
            return;
        }
        const { start, end, status } = range;
        headers['Content-Length'] = String(end - start + 1);
        if (status === 206) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
        if (req.method === 'HEAD' || !size) { res.writeHead(status, headers); res.end(); return; }
        const stream = fs.createReadStream(null, { fd: grant.fd, start, end, fs: rangeIO });
        grant.streams.add(stream);
        stream.once('close', () => {
            grant.streams.delete(stream);
            grant.closeIfIdle();
            if (!res.writableEnded) res.destroy();
        });
        stream.once('error', () => res.destroy());
        res.once('close', () => stream.destroy());
        res.writeHead(status, headers);
        stream.pipe(res);
    } catch {
        if (res.headersSent) res.destroy();
        else fail();
    }
}

const media = http.createServer(serve);

function mediaHost() {
    if (!endpoint) {
        endpoint = new Promise((resolve, reject) => {
            const failed = error => { endpoint = undefined; reject(error); };
            media.once('error', failed);
            media.listen(0, '127.0.0.1', () => {
                media.removeListener('error', failed);
                media.unref();
                resolve('127.0.0.1:' + media.address().port);
            });
        });
    }
    return endpoint;
}

async function grantVideo(sender, frame, origin, video) {
    const debuggerClient = sender.debugger;
    if (!debuggerClient || debuggerClient.isAttached() || sender.isDevToolsOpened?.()) return null;
    const route = '/wallpaper/' + crypto.randomBytes(24).toString('hex');
    const frameUrl = new URL(frame.url);
    const grant = { sender, frame, origin, filePage: frameUrl.protocol === 'file:' ? fileURLToPath(frameUrl) : null,
        proof: crypto.randomBytes(32),
        mime: path.extname(video.path).toLowerCase() === '.webm' ? 'video/webm' : 'video/mp4', streams: new Set() };
    let attached = false;
    let revoked = false;
    let mainFrameId;
    let url;
    grant.closeIfIdle = () => {
        if (!revoked || grant.streams.size || grant.fd === undefined) return;
        const fd = grant.fd;
        grant.fd = undefined;
        try { fs.closeSync(fd); }
        catch (error) {
            console.warn('[Antigravity] Wallpaper video close failed:', /^[\w-]{1,48}$/.test(error.code) ? error.code : 'CLOSE');
        }
    };
    const revoke = (notify = false, detached = false) => {
        if (revoked) return;
        revoked = true;
        grants.delete(route);
        for (const stream of grant.streams) stream.destroy();
        grant.closeIfIdle();
        sender.removeListener('did-start-navigation', navigate);
        sender.removeListener('devtools-opened', onDevTools);
        sender.removeListener('render-process-gone', onGone);
        sender.removeListener('destroyed', onGone);
        debuggerClient.removeListener('message', intercept);
        debuggerClient.removeListener('detach', onDetach);
        owners.delete(sender);
        try { if (attached && !detached && debuggerClient.isAttached()) debuggerClient.detach(); } catch {}
        if (notify && atGrantedPage(grant)) sender.send('antigravity:wallpaper-video-revoked');
    };
    const navigate = (_event, details, inPlace, isMainFrame) => {
        if (typeof details === 'object' ? details?.isMainFrame && !details.isSameDocument : isMainFrame && !inPlace) revoke();
    };
    const onGone = () => revoke();
    const onDevTools = () => revoke(true);
    const onDetach = () => revoke(true, true);
    const intercept = (_event, method, info, sessionId) => {
        if (method !== 'Fetch.requestPaused' || sessionId) return;
        const command = { requestId: info.requestId };
        if (!revoked && atGrantedPage(grant) && info.frameId === mainFrameId && info.resourceType === 'Media' &&
            info.request.url === url && ['GET', 'HEAD'].includes(info.request.method)) {
            command.headers = Object.entries(info.request.headers)
                .filter(([name]) => name.toLowerCase() !== proofHeader)
                .map(([name, value]) => ({ name, value }));
            command.headers.push({ name: proofHeader, value: grant.proof.toString('hex') });
        }
        debuggerClient.sendCommand('Fetch.continueRequest', command).catch(() => revoke(true));
    };
    try {
        grant.fd = openLocalFile(video);
        debuggerClient.attach('1.3');
        attached = true;
        owners.set(sender, revoke);
        sender.on('did-start-navigation', navigate);
        sender.once('devtools-opened', onDevTools);
        sender.once('render-process-gone', onGone);
        sender.once('destroyed', onGone);
        debuggerClient.on('detach', onDetach);
        debuggerClient.on('message', intercept);
        grant.host = await mediaHost();
        if (revoked || !atGrantedPage(grant)) { revoke(); return null; }
        url = 'http://' + grant.host + route;
        const tree = await debuggerClient.sendCommand('Page.getFrameTree');
        mainFrameId = tree.frameTree.frame.id;
        await debuggerClient.sendCommand('Fetch.enable', { patterns: [{ urlPattern: url, resourceType: 'Media' }] });
        if (revoked || !mainFrameId || !atGrantedPage(grant)) { revoke(); return null; }
        grant.revoke = revoke;
        grants.set(route, grant);
        return url;
    } catch (error) {
        revoke();
        console.warn('[Antigravity] Wallpaper video unavailable:', /^[\w-]{1,48}$/.test(error.code) ? error.code : 'SESSION');
        return null;
    }
}

app.on('will-quit', () => {
    for (const grant of grants.values()) grant.revoke();
    media.close();
});

ipcMain.handle('antigravity:wallpaper-state', async (event, ...args) => {
    const { sender, senderFrame } = event;
    if (args.length || !senderFrame || senderFrame !== sender.mainFrame || process.getuid?.() === 0) return null;
    try {
        const origin = hostOrigin(sender, senderFrame);
        if (!origin) return null;
        owners.get(sender)?.();
        const account = state.read();
        const installation = account && state.readInstallation(process.resourcesPath, account);
        if (!installation) return null;
        const { enabled, workshopId, monitor, ...config } = wallpaperSettings(installation.settings || account);
        if (!enabled) return null;
        const selected = installation.media;
        if (!selected || selected.selectedId !== workshopId || typeof selected.dir !== 'string') return null;
        const directories = new Map();
        const poster = localFile(selected.dir, selected.poster, IMAGE_EXTENSIONS, directories);
        const video = localFile(selected.dir, selected.video, VIDEO_EXTENSIONS, directories);
        const dataUrl = poster ? 'data:' + IMAGE_MIME[path.extname(poster.path).toLowerCase()] + ';base64,' +
            readLocalFile(poster).toString('base64') : '';
        const videoUrl = video ? await grantVideo(sender, senderFrame, origin, video) : null;
        if (!(poster || videoUrl)) return null;
        const intensity = selected.effects?.rain?.intensity;
        return {
            type: videoUrl ? 'video' : 'image', config, dataUrl, videoUrl,
            effects: typeof intensity === 'number' && intensity >= 0 && intensity <= 1 ? { rain: { intensity } } : {}
        };
    } catch (error) {
        console.warn('[Antigravity] Wallpaper media unavailable:', /^[\w-]{1,48}$/.test(error.code) ? error.code : 'ERROR');
        return null;
    }
});
