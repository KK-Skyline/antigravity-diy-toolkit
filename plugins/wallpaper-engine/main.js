'use strict';

const { app, BaseWindow, BrowserWindow, ipcMain, sharedTexture } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { fileURLToPath } = require('node:url');
const { getPrivateRuntimeDir } = require('./agWallpaperHubSession');
const { createWallpaperState, wallpaperSettings } = require('./agWallpaperState');
const { DEPLOYMENT_FILE, parseDeployment, readAvailableWallpaperDeployment } = require('./wallpaper_deployment');
const wallpaperPaths = require('./agWallpaperPaths');
const { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, localEntry, localFile, openLocalFile, readLocalFile,
    fileRevision, directoryRevision, relativeMediaPath, workshopResourceId } = wallpaperPaths;

const state = createWallpaperState(getPrivateRuntimeDir());
const bootDeployment = readBootDeployment();
const owners = new WeakMap();
const playbackIdentityKey = crypto.randomBytes(32);
const origins = new WeakMap();
const grants = new Map();
const mediaViews = new Map();
const proofHeader = 'x-ag-wallpaper-view';
const IMAGE_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
let endpoint;
let presentation;
let originalShutdown;
let deploymentWatcher;
let stopPresentationFocusObserver;
const PRESENTATION_TIMEOUT_MS = 15_000;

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

function presentationOwner() {
    const utilsFile = path.join(__dirname, 'utils.js');
    const utils = fs.existsSync(utilsFile) && require('./utils');
    if (typeof utils?.getLastFocusedLocalHubWindow !== 'function' || typeof utils?.getHubWebContents !== 'function') {
        throw unsupportedPresenter();
    }
    const window = utils.getLastFocusedLocalHubWindow();
    const sender = window && !window.isDestroyed?.() && utils.getHubWebContents(window);
    return sender && !sender.isDestroyed() ? { window, sender } : null;
}

function activeHubOrigin() {
    const bootstrap = fs.existsSync(path.join(__dirname, 'authBootstrap.js')) && require('./authBootstrap');
    if (typeof bootstrap?.getActiveLsBaseUrl !== 'function') throw unsupportedPresenter();
    const url = bootstrap.getActiveLsBaseUrl();
    return url ? new URL(url).origin : null;
}

function unsupportedPresenter() {
    return Object.assign(new Error('Host has no verified wallpaper presenter'), { code: 'PRESENTER_UNSUPPORTED' });
}

function canPresent(window) {
    return !window.isDestroyed?.() && window.isVisible?.() === true && !window.isMinimized?.();
}

function presentationResources(selected) {
    const directories = new Map();
    if (selected.resourceId) {
        const manifest = localFile(selected.dir, 'project.json', undefined, directories);
        if (directoryRevision(localEntry(selected.dir, 'directory', directories)) !== selected.directoryRevision ||
            !manifest || fileRevision(manifest) !== selected.manifestRevision ||
            (selected.manifestDigest && crypto.createHash('sha256').update(readLocalFile(manifest)).digest('hex') !==
            selected.manifestDigest)) return {};
    }
    let poster = localFile(selected.dir, selected.poster, IMAGE_EXTENSIONS, directories);
    let video = localFile(selected.dir, selected.video, VIDEO_EXTENSIONS, directories);
    if (selected.resourceId) {
        if (fileRevision(poster) !== selected.posterRevision || !poster?.stat.size) poster = null;
        if (fileRevision(video) !== selected.videoRevision || !video?.stat.size) video = null;
    }
    return { poster, video };
}

function notifyRefresh(sender) {
    if (!sender.isDestroyed()) sender.send('antigravity:wallpaper-refresh');
}

function readBootDeployment() {
    try { return parseDeployment(fs.readFileSync(path.join(__dirname, DEPLOYMENT_FILE), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function matchingDeployment(left, right) {
    return left && right && left.id === right.id && left.runtimeKey === right.runtimeKey;
}

function liveMediaDeployment() {
    try {
        const deployed = bootDeployment && readAvailableWallpaperDeployment(process.resourcesPath);
        return matchingDeployment(bootDeployment, deployed) ? deployed : null;
    } catch (error) {
        reportPersistenceError(error);
        return null;
    }
}

function forgetMediaView(view) {
    if (mediaViews.get(view.sender) !== view) return;
    mediaViews.delete(view.sender);
    for (const [event, handler] of view.listeners) view.sender.removeListener(event, handler);
    owners.get(view.sender)?.();
}

function suspendMediaView(view) {
    if (!atSamePage(view)) { forgetMediaView(view); return; }
    if (view.suspended) return;
    view.suspended = true;
    view.generation++;
    owners.get(view.sender)?.();
    view.sender.send('antigravity:wallpaper-unavailable');
}

function suspendMedia() {
    if (presentation) cancelPresentation(presentation);
    for (const view of mediaViews.values()) suspendMediaView(view);
}

function watchMediaDeployment() {
    if (deploymentWatcher) return;
    try {
        const watcher = fs.watch(process.resourcesPath, { persistent: false }, (_event, file) => {
            const name = file?.toLowerCase();
            if (deploymentWatcher !== watcher || (name && name !== 'app.asar' &&
                name !== 'app.asar.restore.pending' && name !== 'app.asar.config.pending')) return;
            if (!liveMediaDeployment()) { suspendMedia(); return; }
            presentation?.revalidateOriginalAttempt?.();
            for (const view of mediaViews.values()) {
                if (!atSamePage(view)) forgetMediaView(view);
                else if (view.suspended) {
                    view.suspended = false;
                    notifyRefresh(view.sender);
                }
            }
        });
        deploymentWatcher = watcher;
        watcher.on('error', error => {
            watcher.close();
            if (deploymentWatcher === watcher) deploymentWatcher = undefined;
            reportPersistenceError(error);
        });
    } catch (error) {
        reportPersistenceError(error);
    }
}

function trackMediaView(sender, frame, origin) {
    const existing = mediaViews.get(sender);
    if (existing?.frame === frame && atSamePage(existing)) {
        watchMediaDeployment();
        return existing;
    }
    if (existing) forgetMediaView(existing);
    const url = new URL(frame.url);
    const view = { sender, frame, origin, generation: 0, filePage: url.protocol === 'file:' ? fileURLToPath(url) : null };
    const remove = () => forgetMediaView(view);
    const navigate = (_event, details, inPlace, isMainFrame) => {
        if (typeof details === 'object' ? details?.isMainFrame && !details.isSameDocument : isMainFrame && !inPlace) remove();
    };
    view.listeners = [['did-start-navigation', navigate], ['render-process-gone', remove], ['destroyed', remove]];
    for (const [event, handler] of view.listeners) sender.on(event, handler);
    mediaViews.set(sender, view);
    watchMediaDeployment();
    return view;
}

function sameAttempt(left, right) {
    return left.operationId === right.operationId && left.resourceId === right.resourceId &&
        left.transaction === right.transaction && left.deploymentId === right.deploymentId;
}

function releaseOwnedAttempt(lease) {
    try { state.releasePresentation(process.resourcesPath, lease.expected, lease.attempt); }
    catch (error) { reportPersistenceError(error); }
}

function reportPersistenceError(error) {
    const cause = [error.code || error.name, ...(error.errors?.slice(1).map(detail => detail.code || detail.name) || [])];
    console.warn('[Antigravity] Wallpaper presentation state unavailable:', cause.join(' / '));
}

function disarm(lease) {
    if (presentation !== lease) return;
    presentation = undefined;
    clearTimeout(lease.timer);
    for (const [target, event, listener] of lease.listeners) target.removeListener(event, listener);
    lease.releaseVideo?.();
    lease.originalAttemptWatcher?.close();
    if (lease.originalPlayback) {
        if (!lease.sender.isDestroyed() && lease.sender.mainFrame === lease.frame) {
            try { lease.sender.send('antigravity:wallpaper-original-revoked', lease.expected.operationId, lease.nonce); }
            catch (error) { reportPersistenceError(error); }
        }
        originalShutdown = lease.originalPlayback.close();
        void originalShutdown.catch(reportPersistenceError);
    }
}

function cancelPresentation(lease) {
    if (presentation !== lease) return;
    disarm(lease);
    releaseOwnedAttempt(lease);
}

function rejectPresentation(expected, code, lease) {
    try {
        if (state.finishPresentation(process.resourcesPath, expected, 'failed', code, lease?.attempt) && lease) {
            releaseOwnedAttempt(lease);
        }
    } catch (error) {
        reportPersistenceError(error);
    }
    if (lease) notifyRefresh(lease.sender);
}

function failPresentation(lease, code) {
    if (presentation !== lease) return;
    disarm(lease);
    rejectPresentation(lease.expected, code, lease);
}

function updatePresentationOwner(owner) {
    if (presentation) {
        if (owner?.window === presentation.window && owner.sender === presentation.sender) return;
        const previous = presentation.sender;
        cancelPresentation(presentation);
        notifyRefresh(previous);
    }
    if (owner && state.readInstallation(process.resourcesPath)?.presentation?.status === 'prepared') {
        notifyRefresh(owner.sender);
    }
}

function onPresentationFocusChange() {
    try { updatePresentationOwner(presentationOwner()); }
    catch (error) {
        console.warn('[Antigravity] Wallpaper presentation owner unavailable:', error.code || error.name);
    }
}

function watchPresentationFocus() {
    if (stopPresentationFocusObserver || !fs.existsSync(path.join(__dirname, 'utils.js'))) return;
    const { onHubWindowFocusChange } = require('./utils');
    if (typeof onHubWindowFocusChange === 'function') {
        stopPresentationFocusObserver = onHubWindowFocusChange(onPresentationFocusChange);
    }
}

function armPresentation(owner, frame, origin, installation) {
    const { sender, window } = owner;
    if (presentation || bootDeployment?.id !== installation.deploymentId ||
        bootDeployment?.runtimeKey !== installation.runtimeKey) return null;
    const { candidate, presentation: expected } = installation;
    const attempt = crypto.randomBytes(16).toString('hex');
    if (!state.claimPresentation(process.resourcesPath, expected, attempt)) return null;
    const lease = {
        sender, window, frame, origin, nonce: crypto.randomUUID(),
        expected, attempt,
        selected: candidate.media, listeners: [], remaining: PRESENTATION_TIMEOUT_MS
    };
    const watch = (target, event, listener) => {
        target.on(event, listener);
        lease.listeners.push([target, event, listener]);
    };
    const cancel = () => cancelPresentation(lease);
    const navigate = (_event, details, inPlace, isMainFrame) => {
        if (typeof details === 'object' ? details?.isMainFrame && !details.isSameDocument : isMainFrame && !inPlace) cancel();
    };
    const onUnavailable = () => {
        try { failPresentation(lease, 'MEDIA_INVALID'); }
        catch (error) {
            disarm(lease);
            console.warn('[Antigravity] Wallpaper presentation could not be saved:', error.code || error.name);
        }
    };
    const syncTimer = () => {
        clearTimeout(lease.timer);
        if (lease.timerStarted !== undefined) {
            lease.remaining -= performance.now() - lease.timerStarted;
            lease.timerStarted = undefined;
        }
        if (presentation !== lease || lease.browserHole || !canPresent(window)) return;
        if (!sender.isDestroyed()) sender.send('antigravity:wallpaper-recheck');
        lease.timerStarted = performance.now();
        lease.timer = setTimeout(() => {
            try { failPresentation(lease, lease.mediaReady ? 'PRESENTATION_UNVERIFIED' : 'PRESENTATION_TIMEOUT'); }
            catch (error) {
                disarm(lease);
                console.warn('[Antigravity] Wallpaper presentation could not be saved:', error.code || error.name);
            }
        }, Math.max(0, lease.remaining));
    };
    lease.updateBrowserHole = blocked => {
        if (lease.browserHole === blocked) return;
        lease.browserHole = blocked;
        syncTimer();
    };
    watch(sender, 'did-start-navigation', navigate);
    watch(sender, 'render-process-gone', (_event, details) => {
        if (details?.reason === 'clean-exit') cancel();
        else failPresentation(lease, 'PRESENTATION_INTERRUPTED');
    });
    watch(sender, 'destroyed', cancel);
    watch(sender, 'devtools-opened', onUnavailable);
    for (const name of ['show', 'hide', 'minimize', 'restore']) watch(window, name, syncTimer);
    presentation = lease;
    syncTimer();
    return lease;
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

function atSamePage(grant) {
    try {
        if (grant.sender.isDestroyed() || grant.sender.mainFrame !== grant.frame) return false;
        const url = new URL(grant.frame.url);
        return url.origin === grant.origin && (url.protocol !== 'file:' || fileURLToPath(url) === grant.filePage);
    } catch {
        return false;
    }
}

function mediaDeploymentIsLive(deployment) {
    if (matchingDeployment(deployment, liveMediaDeployment())) return true;
    suspendMedia();
    return false;
}

function atGrantedPage(grant) {
    return atSamePage(grant) && mediaDeploymentIsLive(grant.deployment);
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
        const rangeIO = {
            // The pending read must finish without delivering more bytes or closing the shared descriptor early.
            // 挂起的读取须在不继续交付字节且不提前关闭共用描述符的情况下结束。
            read(fd, buffer, offset, length, position, callback) {
                fs.read(fd, buffer, offset, length, position, (error, count, result) => {
                    if (!mediaDeploymentIsLive(grant.deployment)) {
                        callback(new Error('Wallpaper deployment is no longer available'));
                    } else callback(error, count, result);
                });
            },
            close: (_fd, done) => done(null)
        };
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

async function grantVideo(sender, frame, origin, video, deployment, lease) {
    const debuggerClient = sender.debugger;
    if (!debuggerClient || debuggerClient.isAttached() || sender.isDevToolsOpened?.()) return null;
    const route = '/wallpaper/' + crypto.randomBytes(24).toString('hex');
    const frameUrl = new URL(frame.url);
    const grant = { sender, frame, origin, filePage: frameUrl.protocol === 'file:' ? fileURLToPath(frameUrl) : null,
        deployment, proof: crypto.randomBytes(32),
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
        if (!atGrantedPage(grant)) return null;
        grant.fd = openLocalFile(video);
        if (!atGrantedPage(grant)) { revoke(); return null; }
        debuggerClient.attach('1.3');
        attached = true;
        owners.set(sender, revoke);
        if (lease) lease.releaseVideo = revoke;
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
        if (revoked || !atGrantedPage(grant)) { revoke(); return null; }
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
    stopPresentationFocusObserver?.();
    if (presentation) cancelPresentation(presentation);
    deploymentWatcher?.close();
    deploymentWatcher = undefined;
    for (const view of mediaViews.values()) forgetMediaView(view);
    for (const grant of grants.values()) grant.revoke();
    media.close();
});

app.on('browser-window-focus', () => {
    if (stopPresentationFocusObserver) return;
    // The host records its last-focused window from the window's own focus listener.
    // 宿主在窗口自身的 focus 监听器中记录最近聚焦的窗口。
    queueMicrotask(onPresentationFocusChange);
});

function checkedOriginalSource(selected) {
    const ext = selected.projectType === 'scene' ? new Set(['.pkg', '.json']) : new Set(['.html', '.htm']);
    const directories = new Map();
    const directory = localEntry(selected.dir, 'directory', directories);
    const manifest = localFile(selected.dir, 'project.json', undefined, directories);
    const entry = localFile(selected.dir, selected.originalEntry, ext, directories);
    if (!directory || !manifest || !entry?.stat.size || manifest.stat.size > 1024n * 1024n ||
        directoryRevision(directory) !== selected.directoryRevision || fileRevision(manifest) !== selected.manifestRevision ||
        fileRevision(entry) !== selected.entryRevision) return null;
    const bytes = readLocalFile(manifest);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    if (digest !== selected.manifestDigest) return null;
    const metadata = JSON.parse(bytes.toString('utf8'));
    const entryName = relativeMediaPath(metadata?.file);
    if (!entryName || typeof metadata?.type !== 'string' || metadata.type.toLowerCase() !== selected.projectType) return null;
    const manifestEntry = localFile(directory.path, entryName, ext, directories);
    const scenePackage = selected.projectType === 'scene' && entryName === 'scene.json' &&
        localFile(directory.path, 'scene.pkg', ext, directories);
    if ((manifestEntry || scenePackage)?.path !== entry.path) return null;
    const revisions = { directory: selected.directoryRevision, manifest: selected.manifestRevision,
        manifestDigest: digest, entry: selected.entryRevision };
    const resourceId = workshopResourceId(directory.path, revisions, selected.projectType, entryName);
    if (resourceId !== selected.resourceId) return null;
    return { ...selected, dir: directory.path, entry: entry.path };
}

async function loadOriginalMedia(view, selected, deployment, lease, config, available) {
    if (!lease || !available()) return null;
    const hasEntry = name => fs.existsSync(path.join(__dirname, name));
    if (!hasEntry('agWallpaperOriginalProvider.js') || !hasEntry('agWallpaperOriginalSession.js') ||
        !hasEntry('agWallpaperOriginalConfig.js') || !hasEntry('agWallpaperOriginalRuntime.js') ||
        !hasEntry('agWallpaperOriginalNative.js') ||
        typeof sharedTexture?.importSharedTexture !== 'function' || typeof sharedTexture?.sendSharedTexture !== 'function') {
        if (presentation === lease) failPresentation(lease, 'ENGINE_REQUIRED');
        return null;
    }
    await originalShutdown;
    const isCurrent = () => presentation === lease && available() && !lease.sender.isDevToolsOpened?.();
    if (!isCurrent()) return null;
    const source = checkedOriginalSource(selected);
    if (!source) {
        failPresentation(lease, 'RESOURCE_CHANGED');
        return null;
    }
    const { openOriginalSession, sendOriginalTexture, startOriginalTextureSource } = require('./agWallpaperOriginalSession');
    const { createOriginalSource } = require('./agWallpaperOriginalProvider');
    const verifyCurrent = () => {
        const owner = isCurrent() && presentationOwner();
        if (owner?.window === lease.window && owner.sender === lease.sender &&
            activeHubOrigin() === lease.origin && canPresent(lease.window) &&
            state.holdsPresentationAttempt(process.resourcesPath, lease.expected, lease.attempt)) return;
        cancelPresentation(lease);
        throw Object.assign(new Error('Original wallpaper presentation grant was revoked'),
            { code: 'ORIGINAL_PREVIEW_REVOKED' });
    };
    const revokeIfStale = () => {
        if (presentation !== lease) return;
        try { verifyCurrent(); }
        catch (error) {
            cancelPresentation(lease);
            if (error.code !== 'ORIGINAL_PREVIEW_REVOKED') reportPersistenceError(error);
        }
    };
    verifyCurrent();
    const native = require('./agWallpaperOriginalNative');
    if (hasEntry('agWallpaperOriginalCapture.node') && typeof native?.createForWindow !== 'function') {
        failPresentation(lease, 'ENGINE_REQUIRED');
        return null;
    }
    const driver = typeof native?.createForWindow === 'function'
        ? native.createForWindow(Object.freeze({ app, window: lease.window, contents: lease.sender, frame: lease.frame }))
        : native;
    const startSource = createOriginalSource(driver, verifyCurrent);
    const { stageOriginalPreview } = require('./agWallpaperOriginalConfig');
    const runtimeFiles = require('./agWallpaperOriginalRuntime');
    const binding = { ...lease.expected, attempt: lease.attempt, installation: process.resourcesPath,
        deploymentId: deployment.id, view: view.sender, frame: lease.frame };
    const watcher = state.watchPresentationAttempt(process.resourcesPath, lease.expected, revokeIfStale);
    lease.originalAttemptWatcher = watcher;
    lease.revalidateOriginalAttempt = revokeIfStale;
    watcher.on('error', error => {
        cancelPresentation(lease);
        reportPersistenceError(error);
    });
    const playback = openOriginalSession({
        source, binding, isCurrent,
        startSource: request => startOriginalTextureSource(startSource, binding, {
            ...request, stage: options => stageOriginalPreview(source, getPrivateRuntimeDir(), options, wallpaperPaths, request.signal, runtimeFiles)
        }),
        async sendFrame(owner, frame, signal) {
            if (!lease.originalReceiverReady || !canPresent(lease.window) || lease.browserHole) return;
            const packet = { operationId: owner.operationId, nonce: lease.nonce, sequence: frame.sequence };
            const delivered = await sendOriginalTexture(sharedTexture, owner.frame, frame, signal, packet);
            if (delivered && isCurrent()) lease.mediaReady = true;
        },
        onFailure(_owner, error) {
            reportPersistenceError(error);
            if (presentation === lease) failPresentation(lease, 'PRESENTATION_INTERRUPTED');
        }
    });
    lease.originalPlayback = playback;
    if (!await playback.ready || !isCurrent()) return null;
    return { type: 'original', config };
}

async function loadMedia(view, settings, selected, deployment, lease) {
    const { enabled, workshopId, monitor, ...config } = wallpaperSettings(settings);
    if (!enabled || !selected || selected.selectedId !== workshopId || typeof selected.dir !== 'string') return null;
    const generation = view.generation;
    const available = () => view.generation === generation && atSamePage(view) && mediaDeploymentIsLive(deployment);
    if (!available()) return null;
    if (selected.resourceId && ['scene', 'web'].includes(selected.projectType)) {
        return loadOriginalMedia(view, selected, deployment, lease, config, available);
    }
    const { poster, video } = presentationResources(selected);
    if (selected.resourceId && selected.projectType === 'video' && !video) return null;
    const videoUrl = video ? await grantVideo(view.sender, view.frame, view.origin, video, deployment, lease) : null;
    if (lease && selected.projectType === 'video' && !videoUrl) return null;
    if (lease && selected.projectType === 'image' && !poster) return null;
    if (!available()) return null;
    const dataUrl = poster ? 'data:' + IMAGE_MIME[path.extname(poster.path).toLowerCase()] + ';base64,' +
        readLocalFile(poster).toString('base64') : '';
    if (!available()) return null;
    if (!(poster || videoUrl)) return null;
    const intensity = selected.effects?.rain?.intensity;
    const videoPlaybackId = videoUrl ? crypto.createHmac('sha256', playbackIdentityKey)
        .update(JSON.stringify([deployment.id, video.path, fileRevision(video)])).digest('hex') : undefined;
    return {
        type: videoUrl ? 'video' : 'image', config, dataUrl, videoUrl, videoPlaybackId,
        effects: typeof intensity === 'number' && intensity >= 0 && intensity <= 1 ? { rain: { intensity } } : {}
    };
}

ipcMain.handle('antigravity:wallpaper-state', async (event, ...args) => {
    const { sender, senderFrame } = event;
    if (args.length || !senderFrame || senderFrame !== sender.mainFrame || process.getuid?.() === 0) return null;
    try {
        const origin = hostOrigin(sender, senderFrame);
        if (!origin) return null;
        watchPresentationFocus();
        const view = trackMediaView(sender, senderFrame, origin);
        const deployment = liveMediaDeployment();
        if (!deployment) { suspendMedia(); return null; }
        const account = state.read();
        const installation = account && state.readInstallation(process.resourcesPath, account);
        if (installation?.deploymentId !== deployment.id || installation?.runtimeKey !== deployment.runtimeKey) {
            if (presentation) cancelPresentation(presentation);
            suspendMediaView(view);
            return null;
        }
        view.suspended = false;
        if (presentation && (installation.presentation?.status !== 'prepared' ||
            !sameAttempt(installation.presentation, presentation.expected))) cancelPresentation(presentation);
        if (presentation?.sender === sender) return presentation.loading;
        owners.get(sender)?.();
        if (installation.presentation?.status === 'prepared' && !presentation) {
            let owner;
            try {
                const selectedOwner = presentationOwner();
                if (selectedOwner?.sender === sender && activeHubOrigin() === origin) owner = selectedOwner;
            } catch (error) {
                if (error.code === 'PRESENTER_UNSUPPORTED') {
                    rejectPresentation(installation.presentation, error.code);
                } else console.warn('[Antigravity] Wallpaper presentation owner unavailable:', error.code || error.name);
            }
            if (owner) {
                let lease;
                try { lease = armPresentation(owner, senderFrame, origin, installation); }
                catch (error) { reportPersistenceError(error); }
                const { settings, media } = installation.candidate;
                if (lease) {
                    lease.loading = (async () => {
                        try {
                            const loaded = !sender.isDevToolsOpened?.() &&
                                await loadMedia(view, settings, media, deployment, lease);
                            if (presentation !== lease) return null;
                            if (!mediaDeploymentIsLive(deployment)) {
                                cancelPresentation(lease);
                                return null;
                            }
                            if (loaded) {
                                return { ...loaded, presentation: { operationId: lease.expected.operationId, nonce: lease.nonce } };
                            }
                        } catch (error) {
                            console.warn('[Antigravity] Wallpaper candidate could not load:', error.code || error.name);
                        }
                        if (presentation === lease) failPresentation(lease, 'MEDIA_INVALID');
                        return null;
                    })();
                    return lease.loading;
                }
            }
        }
        return loadMedia(view, installation.settings || account, installation.media, deployment);
    } catch (error) {
        console.warn('[Antigravity] Wallpaper media unavailable:', /^[\w-]{1,48}$/.test(error.code) ? error.code : 'ERROR');
        return null;
    }
});

ipcMain.handle('antigravity:wallpaper-presentation', (event, operationId, nonce, status, ...extra) => {
    const lease = presentation;
    if (extra.length || !lease || event.sender !== lease.sender || event.senderFrame !== lease.frame ||
        lease.sender.mainFrame !== lease.frame ||
        operationId !== lease.expected.operationId || nonce !== lease.nonce ||
        !['media-ready', 'failed', 'browser-hole-open', 'browser-hole-closed', 'original-receiver-ready'].includes(status)) return false;
    if (status === 'media-ready' && (lease.browserHole || !canPresent(lease.window))) return false;
    try {
        if (!mediaDeploymentIsLive(bootDeployment)) return false;
        const owner = presentationOwner();
        if (owner?.window !== lease.window || owner.sender !== lease.sender) {
            updatePresentationOwner(owner);
            return false;
        }
        if (activeHubOrigin() !== lease.origin || new URL(lease.frame.url).origin !== lease.origin) {
            cancelPresentation(lease);
            return false;
        }
        if (!lease.sender.isDevToolsOpened?.() && status.startsWith('browser-hole-')) {
            lease.updateBrowserHole(status === 'browser-hole-open');
            return true;
        }
        if (status === 'original-receiver-ready') {
            if (!lease.originalPlayback || lease.sender.isDevToolsOpened?.()) return false;
            lease.originalReceiverReady = true;
            return true;
        }
        if (lease.originalPlayback && status === 'media-ready') return false;
        const { poster, video } = presentationResources(lease.selected);
        if (status !== 'media-ready' || lease.sender.isDevToolsOpened?.() || (lease.selected.projectType === 'image' ? !poster : !video)) {
            failPresentation(lease, 'MEDIA_INVALID');
            return false;
        }
        lease.mediaReady = true;
        return true;
    } catch (error) {
        console.warn('[Antigravity] Wallpaper presentation could not be saved:', error.code || error.name);
        return false;
    }
});
