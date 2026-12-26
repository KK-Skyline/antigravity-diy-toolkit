'use strict';

const { app, BaseWindow, BrowserWindow, ipcMain, powerMonitor, sharedTexture } = require('electron');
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
let effectiveOriginal;
let originalShutdown;
let drainingOriginalOnQuit = false;
let originalQuitMayProceed = false;
let deploymentWatcher;
let stopPresentationFocusObserver;
const PRESENTATION_TIMEOUT_MS = 15_000;
// Staging, signature verification and engine start have a budget of their own; the presentation budget starts after them.
// 暂存、签名校验与引擎启动有独立预算；呈现预算在它们完成之后才开始计时。
const PREPARATION_TIMEOUT_MS = 120_000;
const RECOVERY_COOLDOWN_MS = 2000;
const PRESENTED_MIN_MS = 1000;
// A workbench, input desktop or graphics device that went away, or an engine that could not be paused, ends the native source
// but not the wallpaper itself; other failures stay terminal.
// 工作台、输入桌面或图形设备暂时离开，或引擎无法暂停，只会结束原生源而非壁纸本身；其他失败仍是终止性的。
const RECOVERABLE_ORIGINAL = new Set(['ORIGINAL_NATIVE_WORKBENCH', 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN',
    'ORIGINAL_ADMISSION_RESERVED_WORKBENCH_HIDDEN', 'ORIGINAL_ADMISSION_RESERVED_WORKBENCH_SMALL',
    'ORIGINAL_NATIVE_INPUT_DESKTOP_LOST', 'ORIGINAL_NATIVE_INPUT_DESKTOP', 'ORIGINAL_NATIVE_PAUSE',
    'ORIGINAL_NATIVE_DEVICE_LOST']);
// These can be reported after the window is already back, or with no window event at all, so nothing else would ask for a
// reopen. A source that keeps failing gets this many attempts of its own until one has played for a while.
// 这些失败可能在窗口已返回后才上报，或根本没有窗口事件，因此没有别的信号会请求重开。
// 持续失败的源只有这么多次自动机会，直到某一次稳定播放一段时间。
const UNANNOUNCED_ORIGINAL = new Set(['ORIGINAL_NATIVE_PAUSE', 'ORIGINAL_NATIVE_DEVICE_LOST']);
const AUTO_REOPEN_LIMIT = 2;
const STEADY_PLAY_MS = 5 * 60_000;
let powerWatched = false;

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
    if (effectiveOriginal?.sender === view.sender) teardownEffective(effectiveOriginal);
    mediaViews.delete(view.sender);
    for (const [event, handler] of view.listeners) view.sender.removeListener(event, handler);
    owners.get(view.sender)?.revoke();
}

function suspendMediaView(view) {
    if (effectiveOriginal?.sender === view.sender) teardownEffective(effectiveOriginal);
    if (!atSamePage(view)) { forgetMediaView(view); return; }
    if (view.suspended) return;
    view.suspended = true;
    view.generation++;
    owners.get(view.sender)?.revoke();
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
            (presentation ?? effectiveOriginal)?.revalidateOriginalAttempt?.();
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

// Only stable stage codes are logged; messages and causes may carry local paths.
// 日志只写稳定阶段码；错误文本与原因可能带有本机路径。
function stageCode(error) {
    const code = error?.code || error?.name;
    return typeof code === 'string' && /^[A-Za-z][\w-]{0,63}$/.test(code) ? code : 'Error';
}

function reportOriginalFailure(error) {
    const causes = Array.isArray(error?.errors) ? error.errors.map(stageCode) : [];
    console.warn('[Antigravity] Original wallpaper playback failed:', [stageCode(error), ...causes].join(' / '));
}

function revokeOriginalPage(owner, preserveFreeze = false) {
    if (!owner.sender.isDestroyed() && owner.sender.mainFrame === owner.frame) {
        try {
            owner.sender.send('antigravity:wallpaper-original-revoked', owner.expected.operationId, owner.nonce, preserveFreeze);
        }
        catch (error) { reportPersistenceError(error); }
    }
}

function closeOriginalPlayback(owner, { preserveFreeze = false } = {}) {
    owner.originalAttemptWatcher?.close();
    owner.originalAttemptWatcher = undefined;
    owner.originalAttempt = undefined;
    const playback = owner.originalPlayback;
    owner.originalPlayback = undefined;
    owner.originalReceiverReady = false;
    owner.mediaReady = false;
    owner.firstDeliveredAt = undefined;
    if (!playback) return;
    revokeOriginalPage(owner, preserveFreeze);
    originalShutdown = playback.close();
    void originalShutdown.catch(reportPersistenceError);
}

// A promoted original keeps its playback, so promotion detaches the lease instead of closing it.
// 已升级的原版壁纸要继续播放，所以升级时只解除租约而不关闭播放。
function disarm(lease, { keepOriginal = false } = {}) {
    if (presentation !== lease) return;
    presentation = undefined;
    clearTimeout(lease.timer);
    clearTimeout(lease.prepareTimer);
    for (const [target, event, listener] of lease.listeners) target.removeListener(event, listener);
    lease.releaseVideo?.();
    if (!keepOriginal) closeOriginalPlayback(lease);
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

// Success is the workbench page's own report that the same media kept reaching composited frames.
// 成功的依据是工作台页面报告同一媒体持续进入合成帧。
function promotePresentation(lease) {
    if (presentation !== lease) return false;
    let promoted;
    try {
        promoted = state.finishPresentation(process.resourcesPath, lease.expected, 'visible', undefined, lease.attempt);
    } catch (error) {
        reportPersistenceError(error);
        return false;
    }
    if (!promoted) return false;
    // Keep the playing grant when the steady read resolves to this exact operation and file revision.
    // 稳态读取仍指向同一操作和文件版本时，保留正在播放的授权。
    const grant = owners.get(lease.sender);
    if (grant && grant.revoke === lease.releaseVideo) grant.steady = true;
    lease.releaseVideo = undefined;
    disarm(lease);
    releaseOwnedAttempt(lease);
    notifyRefresh(lease.sender);
    return true;
}

function promoteOriginal(lease) {
    if (presentation !== lease || !lease.originalPlayback) return false;
    let promoted;
    try {
        promoted = state.finishPresentation(process.resourcesPath, lease.expected, 'visible', undefined, lease.attempt);
    } catch (error) {
        reportPersistenceError(error);
        return false;
    }
    if (!promoted) return false;
    disarm(lease, { keepOriginal: true });
    lease.effective = true;
    lease.phase = 'open';
    lease.lastOpenAt = Date.now();
    effectiveOriginal = lease;
    watchEffective(lease);
    releaseOwnedAttempt(lease);
    notifyRefresh(lease.sender);
    return true;
}

function teardownEffective(record) {
    if (!record || effectiveOriginal !== record) return;
    effectiveOriginal = undefined;
    record.phase = 'closed';
    clearTimeout(record.retryTimer);
    record.retryTimer = undefined;
    for (const [target, event, listener] of record.effectiveListeners) target.removeListener(event, listener);
    record.effectiveListeners = [];
    closeOriginalPlayback(record);
}

// One pending refresh per record: reopening or tearing the record down cancels it, and a hidden window is left to its own
// return event.
// 每条记录至多一个待发刷新：重开或拆除记录都会取消它；窗口仍隐藏时留给它自己的恢复事件。
function scheduleReopen(record, wait, onSent) {
    clearTimeout(record.retryTimer);
    const pending = setTimeout(() => {
        if (record.retryTimer !== pending) return;
        record.retryTimer = undefined;
        if (effectiveOriginal !== record || record.phase !== 'suspended' || !canPresent(record.window)) return;
        onSent?.();
        notifyRefresh(record.sender);
    }, wait);
    pending.unref?.();
    record.retryTimer = pending;
}

// A later failure never rewrites the visible operation; it only ends or suspends the playback.
// 之后的失败不会改写已可见的操作，只会结束或挂起播放。
function settleEffective(record, error) {
    if (effectiveOriginal !== record || record.phase === 'closed') return;
    const returnedAt = record.returnBeforeFailureAt;
    record.visibleBlur = false;
    const wasPlayingOrOpening = record.phase === 'open' || record.phase === 'opening';
    const intentionalAway = record.intentionalAway === true;
    const visibilityLost = record.visibilityLossRequested === true;
    record.returnBeforeFailureAt = undefined;
    record.intentionalAway = false;
    record.visibilityLossRequested = false;
    const reopenAfterSuspend = record.resumeAfterSuspend === true;
    record.resumeAfterSuspend = false;
    const unannounced = UNANNOUNCED_ORIGINAL.has(error?.code) ||
        (error?.code === 'ORIGINAL_NATIVE_WORKBENCH' && record.leftWhilePausable === true);
    record.leftWhilePausable = false;
    record.phase = RECOVERABLE_ORIGINAL.has(error?.code) ? 'suspended' : 'failed';
    // Only a host hide/minimize may skip the recovery backoff, and only for the host-away settlement it caused.
    // 只有窗口主动隐藏/最小化引起的宿主离开挂起才跳过恢复退避，其他原生故障仍按冷却时间重开。
    const hostRelease = error?.code === 'ORIGINAL_NATIVE_WORKBENCH' ||
        error?.code === 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN';
    const suspendedByAway = wasPlayingOrOpening && record.phase === 'suspended' && hostRelease &&
        (intentionalAway || visibilityLost);
    record.suspendedByHost = suspendedByAway && intentionalAway;
    record.suspendedByVisibility = suspendedByAway && !intentionalAway;
    if (record.suspendedByHost) {
        clearTimeout(record.retryTimer);
        record.retryTimer = undefined;
    }
    closeOriginalPlayback(record, { preserveFreeze: suspendedByAway });
    if (unannounced) {
        // The window may have returned before this report, so its present state decides instead of a later event.
        // 窗口可能在本次上报之前就已返回，因此由它当前的状态决定，而不是等待之后的事件。
        if (Date.now() - record.lastOpenAt >= STEADY_PLAY_MS) record.autoReopens = 0;
        const used = record.autoReopens ?? 0;
        if (wasPlayingOrOpening && record.phase === 'suspended' && canPresent(record.window) && used < AUTO_REOPEN_LIMIT) {
            scheduleReopen(record, RECOVERY_COOLDOWN_MS + 50, () => { record.autoReopens = used + 1; });
        }
        return;
    }
    // Native cleanup may report a lost workbench just after Electron reports it visible again, or an interrupted
    // startup may report after focus returned. Refresh once in either case; never reopen while it is still away.
    // 原生清理可能在 Electron 报告工作台恢复可见之后才上报工作台丢失；被中断的启动也可能在重新聚焦后才结算。
    // 两种情况都只刷新一次；仍处于离屏状态时不重开。
    const returnedBeforeFailure = returnedAt !== undefined && performance.now() - returnedAt <= RECOVERY_COOLDOWN_MS;
    const returnedDuringStartup = reopenAfterSuspend;
    if (wasPlayingOrOpening && record.phase === 'suspended' && canPresent(record.window) &&
        (returnedDuringStartup || (error?.code === 'ORIGINAL_NATIVE_WORKBENCH' && returnedBeforeFailure))) {
        notifyRefresh(record.sender);
    }
}

function watchEffective(record) {
    // Navigation, a gone renderer and a destroyed sender reach the record through its tracked view (forgetMediaView).
    // 导航、渲染进程消失与 sender 销毁，经由已跟踪的视图（forgetMediaView）到达该记录。
    const { sender, window } = record;
    const gone = () => teardownEffective(record);
    const away = reason => {
        if (effectiveOriginal !== record) return;
        const playing = record.phase === 'open' || record.phase === 'opening';
        if (!playing) {
            // Electron may emit blur just before hide/minimize while canPresent already reports the new state.
            // Electron 可能在 hide/minimize 之前先发 blur，此时 canPresent 已反映新的不可见状态；
            // 随后的显式 hide/minimize 证明这是主动离场，可豁免这次宿主挂起的恢复退避。
            const explicit = reason === 'hide' || reason === 'minimize';
            if (explicit && record.phase === 'suspended' && record.suspendedByVisibility) {
                record.suspendedByHost = true;
                record.suspendedByVisibility = false;
                clearTimeout(record.retryTimer);
                record.retryTimer = undefined;
            }
            return;
        }
        if (reason === 'blur' && canPresent(window)) {
            record.visibleBlur = record.phase === 'open';
            return;
        }
        record.visibleBlur = false;
        // A source that halts itself keeps its place, so the same playback carries on when the window returns.
        // 能自行暂停的源会停在原处，窗口返回后由同一次播放继续。
        if (record.phase === 'open' && record.originalPlayback?.pausable) {
            record.leftWhilePausable = true;
            return;
        }
        record.windowWasAway = true;
        record.returnBeforeFailureAt = undefined;
        if (reason === 'hide' || reason === 'minimize') record.intentionalAway = true;
        else record.visibilityLossRequested = true;
        // Ordinary blur while still visible keeps playing. Only a real hide/minimize (or a blur proving the
        // window is already not presentable) releases the source so its textures are not silently discarded.
        // 普通失焦但窗口仍可见时继续播放；只有真实隐藏/最小化，或失焦时已确认窗口不可呈现，才释放原生源避免静默丢帧。
        if (record.phase === 'open') settleEffective(record, { code: 'ORIGINAL_NATIVE_WORKBENCH' });
    };
    const resume = () => {
        if (effectiveOriginal !== record || !canPresent(window)) return;
        if (record.phase === 'suspended') {
            record.windowWasAway = false;
            notifyRefresh(sender);
        } else if (record.phase === 'opening' && record.windowWasAway) {
            // Opening does not tear down the transport. A visible restore keeps that attempt; pending away
            // attribution still handles a real delayed failure without releasing the frozen frame.
            // 打开期间尚未拆除传输；恢复可见时继续同一次尝试，保留离场归因以处理真实延迟失败并保住冻结帧。
            record.windowWasAway = false;
            record.resumeAfterSuspend = true;
            record.returnBeforeFailureAt = performance.now();
        } else if ((record.phase === 'open' || record.phase === 'opening') && record.windowWasAway) {
            record.windowWasAway = false;
            record.returnBeforeFailureAt = performance.now();
        }
    };
    record.effectiveListeners = [
        [sender, 'devtools-opened', gone], [window, 'closed', gone],
        [window, 'blur', () => away('blur')], [window, 'hide', () => away('hide')],
        [window, 'minimize', () => away('minimize')],
        [window, 'restore', resume], [window, 'show', resume], [window, 'focus', () => {
            // A late native failure may follow refocus even though the window never became hidden.
            // 可见窗口重新聚焦后也可能迟收到原生故障，记录恢复时刻但不主动重启。
            if (effectiveOriginal !== record) return;
            if (record.visibleBlur && record.phase === 'open' && canPresent(window)) {
                record.returnBeforeFailureAt = performance.now();
            }
            record.visibleBlur = false;
            resume();
        }]
    ];
    for (const [target, event, listener] of record.effectiveListeners) target.on(event, listener);
    watchPower();
}

// Unlocking or resuming the machine is the only signal that a lost input desktop is back.
// 解锁或唤醒机器是输入桌面回来的唯一信号。
function watchPower() {
    if (powerWatched || typeof powerMonitor?.on !== 'function') return;
    powerWatched = true;
    const resume = () => {
        if (effectiveOriginal?.phase === 'suspended') notifyRefresh(effectiveOriginal.sender);
    };
    try {
        for (const event of ['unlock-screen', 'resume']) powerMonitor.on(event, resume);
        app.once('will-quit', () => {
            for (const event of ['unlock-screen', 'resume']) powerMonitor.removeListener?.(event, resume);
            powerWatched = false;
        });
    } catch (error) {
        powerWatched = false;
        reportPersistenceError(error);
    }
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
    teardownEffective(effectiveOriginal);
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
        if (presentation !== lease || lease.browserHole || lease.preparing || !canPresent(window)) {
            lease.visibleSince = undefined;
            return;
        }
        lease.visibleSince ??= performance.now();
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
    lease.syncTimer = syncTimer;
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

async function grantVideo(view, video, deployment, playbackId, lease, effective) {
    const { sender, frame, origin } = view;
    const previous = owners.get(sender);
    const debuggerClient = sender.debugger;
    if (!lease && effective?.status === 'visible' && previous?.steady && previous.url && previous.playbackId === playbackId &&
        previous.operation && sameAttempt(previous.operation, effective) && previous.frame === frame &&
        previous.origin === origin && matchingDeployment(previous.deployment, deployment) &&
        debuggerClient?.isAttached() && !sender.isDevToolsOpened?.() && atGrantedPage(previous)) {
        return previous.url;
    }
    previous?.revoke();
    if (!debuggerClient || debuggerClient.isAttached() || sender.isDevToolsOpened?.()) return null;
    const route = '/wallpaper/' + crypto.randomBytes(24).toString('hex');
    const frameUrl = new URL(frame.url);
    const grant = { sender, frame, origin, filePage: frameUrl.protocol === 'file:' ? fileURLToPath(frameUrl) : null,
        deployment, playbackId, operation: lease?.expected ?? effective, steady: !lease,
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
        if (owners.get(sender) === grant) owners.delete(sender);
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
        grant.revoke = revoke;
        owners.set(sender, grant);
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
        grant.url = url;
        grants.set(route, grant);
        return url;
    } catch (error) {
        revoke();
        console.warn('[Antigravity] Wallpaper video unavailable:', /^[\w-]{1,48}$/.test(error.code) ? error.code : 'SESSION');
        return null;
    }
}

app.on('will-quit', event => {
    if (originalQuitMayProceed) return;
    if (drainingOriginalOnQuit) {
        event?.preventDefault();
        return;
    }
    stopPresentationFocusObserver?.();
    if (presentation) cancelPresentation(presentation);
    deploymentWatcher?.close();
    deploymentWatcher = undefined;
    for (const view of mediaViews.values()) forgetMediaView(view);
    for (const grant of grants.values()) grant.revoke();
    media.close();
    if (!originalShutdown || !event) return;
    // Electron exits without awaiting event handlers, so keep the process alive for the pending native cleanup.
    // Electron 退出时不会等待事件处理函数，因此要保留进程直到原生清理结束。
    event.preventDefault();
    drainingOriginalOnQuit = true;
    const timer = setTimeout(() => {
        console.warn('[Antigravity] Original wallpaper cleanup timed out during quit.');
        finish();
    }, 8000);
    function finish() {
        if (originalQuitMayProceed) return;
        clearTimeout(timer);
        originalQuitMayProceed = true;
        app.quit();
    }
    void originalShutdown.then(finish, finish);
});

app.on('browser-window-focus', () => {
    if (stopPresentationFocusObserver) return;
    // The host records its last-focused window from the window's own focus listener.
    // 宿主在窗口自身的 focus 监听器中记录最近聚焦的窗口。
    queueMicrotask(onPresentationFocusChange);
});

function checkedOriginalSource(selected, directories) {
    const ext = selected.projectType === 'scene' ? new Set(['.pkg', '.json']) : new Set(['.html', '.htm']);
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

function cancelOriginalOwner(owner) {
    if (owner.effective) teardownEffective(owner);
    else cancelPresentation(owner);
}

function rejectOriginal(owner, code) {
    if (owner.effective) settleEffective(owner, { code });
    else if (presentation === owner) failPresentation(owner, code);
}

function effectiveGrantHeld(record) {
    const account = state.read();
    const installation = account && state.readInstallation(process.resourcesPath, account);
    const effective = installation?.effectiveOperation;
    return effective?.status === 'visible' && installation.settings?.enabled === true &&
        installation.media?.resourceId === effective.resourceId && sameAttempt(effective, record.expected);
}

// One session body serves a first presentation lease and an already-visible original that is reopened later.
// 同一段会话逻辑既服务首次呈现租约，也服务之后重新打开的已可见原版壁纸。
// While the original is being prepared, the presentation clock is paused and a separate, cancellable preparation clock runs.
// 原版壁纸准备期间暂停呈现计时，改由独立且可取消的准备计时器负责。
// Preparation never extends the presentation budget: a workbench that becomes presentable late keeps only what is left of it.
// 准备阶段不会补回呈现预算：工作台很晚才可呈现时，准备结束后只剩原来剩下的额度。
function holdPresentation(lease) {
    if (lease.preparing || presentation !== lease) return () => {};
    lease.preparing = true;
    lease.syncTimer();
    lease.prepareTimer = setTimeout(() => {
        try { failPresentation(lease, 'PRESENTATION_PREPARE_TIMEOUT'); }
        catch (error) {
            disarm(lease);
            console.warn('[Antigravity] Wallpaper presentation could not be saved:', error.code || error.name);
        }
    }, PREPARATION_TIMEOUT_MS);
    return () => {
        if (!lease.preparing) return;
        lease.preparing = false;
        clearTimeout(lease.prepareTimer);
        lease.syncTimer();
    };
}

async function openOriginalPlayback(view, selected, deployment, owner, config, available) {
    const opening = owner.openingGeneration;
    const release = owner.effective ? armReopenDeadline(owner, opening) : holdPresentation(owner);
    try { return await startOriginalPlayback(view, selected, deployment, owner, config, available); }
    finally { release?.(); }
}

// A reopen holds no presentation budget, but it must not hold the record open for good when the staging never comes up.
// 重开不占呈现预算，但暂存永远起不来时不该让记录一直挂着。
function armReopenDeadline(owner, opening) {
    const timer = setTimeout(() => {
        if (effectiveOriginal !== owner || owner.phase !== 'opening' || owner.openingGeneration !== opening) return;
        settleEffective(owner, { code: 'ORIGINAL_SOURCE_START' });
        notifyRefresh(owner.sender);
    }, PREPARATION_TIMEOUT_MS);
    timer.unref?.();
    return () => clearTimeout(timer);
}

async function startOriginalPlayback(view, selected, deployment, owner, config, available) {
    const attemptIdentity = Symbol('originalPlayback');
    const attemptNonce = owner.nonce;
    // Reused effective records can start another attempt before an old transport has finished reporting.
    // 复用生效记录时，旧传输可能尚未结束上报就启动下一次尝试；回调只允许操作自己那次句柄。
    owner.originalAttempt = attemptIdentity;
    const ownsAttempt = () => owner.originalAttempt === attemptIdentity;
    const hasEntry = name => fs.existsSync(path.join(__dirname, name));
    if (!hasEntry('agWallpaperOriginalProvider.js') || !hasEntry('agWallpaperOriginalSession.js') ||
        !hasEntry('agWallpaperOriginalConfig.js') || !hasEntry('agWallpaperOriginalRuntime.js') ||
        !hasEntry('agWallpaperOriginalNative.js') ||
        typeof sharedTexture?.importSharedTexture !== 'function' || typeof sharedTexture?.sendSharedTexture !== 'function') {
        rejectOriginal(owner, 'ENGINE_REQUIRED');
        return false;
    }
    await originalShutdown;
    const ownerCurrent = () => owner.effective ? effectiveOriginal === owner : presentation === owner;
    const isCurrent = () => ownsAttempt() && ownerCurrent() && available() && !owner.sender.isDevToolsOpened?.();
    if (!isCurrent()) return false;
    // Reuse the drive worker, never a previous classification. The owner may change during the probe.
    // 只复用磁盘探测进程，不复用上次分类。等待期间归属可能发生变化。
    const directories = await wallpaperPaths.prepareLocalLookup();
    if (!isCurrent()) return false;
    const source = checkedOriginalSource(selected, directories);
    if (!source) {
        rejectOriginal(owner, 'RESOURCE_CHANGED');
        return false;
    }
    const { openOriginalSession, sendOriginalTexture, startOriginalTextureSource } = require('./agWallpaperOriginalSession');
    const { createOriginalSource } = require('./agWallpaperOriginalProvider');
    const holdsGrant = () => owner.effective ? effectiveGrantHeld(owner)
        : state.holdsPresentationAttempt(process.resourcesPath, owner.expected, owner.attempt);
    const verifyCurrent = () => {
        const current = isCurrent() && presentationOwner();
        if (current?.window === owner.window && current.sender === owner.sender &&
            activeHubOrigin() === owner.origin && holdsGrant()) {
            if (owner.effective && owner.windowWasAway) {
                throw Object.assign(new Error('Original wallpaper workbench is away'),
                    { code: 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN' });
            }
            if (canPresent(owner.window)) return;
            // A visible original waits for its workbench instead of being cancelled.
            // 已可见的原版壁纸等待工作台恢复，而不是被取消。
            if (owner.effective) {
                throw Object.assign(new Error('Original wallpaper workbench is not presentable'),
                    { code: 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN' });
            }
        }
        cancelOriginalOwner(owner);
        throw Object.assign(new Error('Original wallpaper presentation grant was revoked'),
            { code: 'ORIGINAL_PREVIEW_REVOKED' });
    };
    const revokeIfStale = () => {
        if (!ownerCurrent()) return;
        try { verifyCurrent(); }
        catch (error) {
            if (error.code === 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN') return;
            cancelOriginalOwner(owner);
            if (error.code !== 'ORIGINAL_PREVIEW_REVOKED') reportPersistenceError(error);
        }
    };
    verifyCurrent();
    const native = require('./agWallpaperOriginalNative');
    if (hasEntry('agWallpaperOriginalCapture.node') && typeof native?.createForWindow !== 'function') {
        rejectOriginal(owner, 'ENGINE_REQUIRED');
        return false;
    }
    const driver = typeof native?.createForWindow === 'function'
        ? native.createForWindow(Object.freeze({ app, window: owner.window, contents: owner.sender, frame: owner.frame }))
        : native;
    const startSource = createOriginalSource(driver, verifyCurrent);
    const { stageOriginalPreview } = require('./agWallpaperOriginalConfig');
    const runtimeFiles = require('./agWallpaperOriginalRuntime');
    const binding = { ...owner.expected, attempt: owner.attempt, installation: process.resourcesPath,
        deploymentId: deployment.id, view: view.sender, frame: owner.frame };
    const watcher = state.watchPresentationAttempt(process.resourcesPath, owner.expected, revokeIfStale);
    owner.originalAttemptWatcher = watcher;
    owner.revalidateOriginalAttempt = revokeIfStale;
    watcher.on('error', error => {
        cancelOriginalOwner(owner);
        reportPersistenceError(error);
    });
    const trace = crypto.createHash('sha256').update(owner.attempt).digest('hex').slice(0, 16);
    const startedAt = performance.now();
    let preparation;
    let firstHandoffAt;
    let lastHandoffAt;
    let longestHandoffGap = 0;
    let handoffs = 0;
    let failureStage;
    const playback = openOriginalSession({
        source, binding, isCurrent,
        startSource: request => startOriginalTextureSource(startSource, binding, {
            ...request, async stage(options) {
                const preview = await stageOriginalPreview(source, getPrivateRuntimeDir(), { ...options, frameRate: config.frameRate },
                    wallpaperPaths, request.signal, { policy: runtimeFiles, verifier: native.signatureVerifier() });
                preparation = { elapsedMs: Math.round(performance.now() - startedAt),
                    engineFps: preview.engineFrameRate ?? null, captureFps: preview.frameRate };
                return preview;
            }
        }),
        async sendFrame(frameOwner, frame, signal) {
            if (!ownsAttempt() || !owner.originalReceiverReady || !canPresent(owner.window) || owner.browserHole) return;
            const packet = { operationId: frameOwner.operationId, nonce: attemptNonce, sequence: frame.sequence };
            const delivered = await sendOriginalTexture(sharedTexture, frameOwner.frame, frame, signal, packet);
            if (delivered && ownsAttempt() && isCurrent()) {
                const completedAt = performance.now();
                firstHandoffAt ??= completedAt;
                if (lastHandoffAt !== undefined) longestHandoffGap = Math.max(longestHandoffGap, completedAt - lastHandoffAt);
                lastHandoffAt = completedAt;
                handoffs++;
                owner.firstDeliveredAt ??= completedAt;
                owner.mediaReady = true;
            }
        },
        onFailure(_owner, error) {
            reportOriginalFailure(error);
            if (!ownsAttempt()) return;
            failureStage ??= stageCode(error);
            if (owner.effective) settleEffective(owner, error);
            else if (presentation === owner) {
                const code = error?.code;
                failPresentation(owner, typeof code === 'string' && /^ORIGINAL_[A-Z0-9_]{1,39}$/.test(code)
                    ? code : 'PRESENTATION_INTERRUPTED');
            }
        }
    });
    owner.originalPlayback = {
        get pausable() { return playback.pausable; },
        async close() {
            try {
                await playback.close();
            } finally {
                // A texture handoff measures transport completion only. The workbench can still be occluded.
                // 纹理交付仅衡量传输完成，工作台仍可能被遮挡。
                console.info('[Antigravity] Original wallpaper transport:', JSON.stringify({
                    trace, projectType: source.projectType, selectedRate: config.frameRate, preparation,
                    failureStage: owner.originalReceiverFailed ? 'ORIGINAL_RECEIVER_FAILED' : failureStage, handoffs,
                    firstHandoffMs: firstHandoffAt === undefined ? undefined : Math.round(firstHandoffAt - startedAt),
                    handoffSpanMs: firstHandoffAt === undefined ? undefined : Math.round(lastHandoffAt - firstHandoffAt),
                    longestHandoffGapMs: Math.round(longestHandoffGap)
                }));
            }
        }
    };
    return Boolean(await playback.ready) && isCurrent();
}

async function loadOriginalMedia(view, selected, deployment, lease, config, available) {
    if (!lease || !available()) return null;
    return await openOriginalPlayback(view, selected, deployment, lease, config, available) ? { type: 'original', config } : null;
}

// An original that is already visible is reopened from the persisted operation, never from a new presentation lease.
// 已可见的原版壁纸按已保存的操作重新打开，不再需要新的呈现租约。
// A reopen holds no presentation budget and nothing waits for a first frame, so the preparation budget becomes its own
// deadline: a staging that never comes up ends the record instead of leaving it open.
// 重开不占呈现预算，也没有人在等首帧，因此准备预算改作它自己的期限：起不来的暂存会结束记录，而不是让记录一直挂着。
async function loadEffectiveOriginal(view, selected, deployment, config, available, operation) {
    let record = effectiveOriginal;
    if (record && record.sender !== view.sender) return null;
    if (record && (record.frame !== view.frame || !operation || !sameAttempt(record.expected, operation))) {
        teardownEffective(record);
        record = undefined;
    }
    if (!operation) return null;
    const shown = () => ({ type: 'original', config, presentation: { operationId: record.expected.operationId, nonce: record.nonce } });
    if (record?.phase === 'open') return shown();
    if (record?.phase === 'opening') return record.loading;
    if (record?.phase === 'failed') return null;
    const owner = presentationOwner();
    if (owner?.sender !== view.sender || activeHubOrigin() !== view.origin || !canPresent(owner.window)) return null;
    if (record && owner.window !== record.window) {
        teardownEffective(record);
        record = undefined;
    }
    // Intentional hide/minimize already waited for a real restore signal; only actual failures keep the backoff.
    // 主动隐藏/最小化已经等到了真实的恢复信号，只有真实故障挂起才继续受恢复退避约束。
    const intentionalReopen = record?.suspendedByHost === true;
    if (record && !intentionalReopen && Date.now() - record.lastOpenAt < RECOVERY_COOLDOWN_MS) {
        // One compensating refresh retries the reopen once the cooldown ends, without waiting for another window event.
        // 冷却结束后补发一次刷新来重试重开，不必等待下一个窗口事件。
        if (!record.retryTimer) scheduleReopen(record, RECOVERY_COOLDOWN_MS - (Date.now() - record.lastOpenAt) + 50);
        return null;
    }
    if (!record) {
        record = { effective: true, phase: 'suspended', sender: view.sender, window: owner.window, frame: view.frame,
            origin: view.origin, expected: { ...operation }, effectiveListeners: [], lastOpenAt: 0 };
        effectiveOriginal = record;
        watchEffective(record);
    }
    const reopening = record;
    clearTimeout(reopening.retryTimer);
    reopening.retryTimer = undefined;
    reopening.suspendedByHost = false;
    reopening.suspendedByVisibility = false;
    reopening.intentionalAway = false;
    reopening.visibilityLossRequested = false;
    reopening.windowWasAway = false;
    reopening.leftWhilePausable = false;
    const opening = (reopening.openingGeneration || 0) + 1;
    reopening.openingGeneration = opening;
    reopening.phase = 'opening';
    reopening.lastOpenAt = Date.now();
    reopening.nonce = crypto.randomUUID();
    reopening.attempt = crypto.randomBytes(16).toString('hex');
    reopening.originalReceiverReady = false;
    reopening.mediaReady = false;
    reopening.firstDeliveredAt = undefined;
    reopening.browserHole = undefined;
    reopening.loading = (async () => {
        try {
            const opened = await openOriginalPlayback(view, selected, deployment, reopening, config, available);
            // A staging that only arrives after the record was ended or replaced has nothing left to open. Its own
            // owner already closed the handles; leave any newer attempt untouched.
            // 记录已被结束或替换之后才回来的暂存没有东西可打开；它自己的句柄已由其所有者关闭，不能碰后来新尝试的句柄。
            // A suspended attempt has already closed its own playback. Never close a newer attempt's handles here.
            // 已挂起的那次尝试已经关掉自己的播放句柄；这里不得误关后来新尝试的句柄。
            if (effectiveOriginal !== reopening || reopening.phase !== 'opening' ||
                reopening.openingGeneration !== opening) {
                return null;
            }
            if (!opened) {
                if (reopening.phase === 'opening') settleEffective(reopening, { code: 'ORIGINAL_SOURCE_START' });
                return null;
            }
            if (reopening.windowWasAway || !canPresent(reopening.window)) {
                settleEffective(reopening, { code: 'ORIGINAL_NATIVE_WORKBENCH' });
                return null;
            }
            // A restore observed while this attempt was starting clears the away flag. The native source was
            // never torn down, so accepting its ready handle avoids an unnecessary close and second startup.
            // 本次尝试启动期间的恢复会清掉离场标记；原生源尚未拆除，可直接接管就绪句柄，避免多余关闭和二次启动。
            reopening.intentionalAway = false;
            reopening.visibilityLossRequested = false;
            reopening.resumeAfterSuspend = false;
            reopening.returnBeforeFailureAt = undefined;
            reopening.phase = 'open';
            record = reopening;
            return shown();
        } catch (error) {
            if (effectiveOriginal !== reopening || reopening.phase !== 'opening' ||
                reopening.openingGeneration !== opening) return null;
            reportOriginalFailure(error);
            settleEffective(reopening, error);
            return null;
        }
    })();
    return reopening.loading;
}

function reconcileEffective(sender, loaded, installation, account) {
    const record = effectiveOriginal;
    if (!record || record.sender !== sender || loaded?.type === 'original' || record.phase === 'opening') return;
    const wanted = wallpaperSettings(installation.settings || account);
    const kept = ['failed', 'suspended'].includes(record.phase) && wanted.enabled && installation.effectiveOperation &&
        sameAttempt(record.expected, installation.effectiveOperation) && installation.media?.selectedId === wanted.workshopId;
    if (!kept) teardownEffective(record);
}

// A host-away suspension still owns the frozen frame; report the hold instead of no wallpaper so the page keeps it.
// 宿主离场挂起仍保有冻结帧；报告该挂起而不是“没有壁纸”，页面才不会被清空。
function suspendedOriginalState(view, loaded) {
    if (loaded) return loaded;
    const record = effectiveOriginal;
    if (record?.sender === view.sender && record.phase === 'suspended' &&
        (record.suspendedByHost === true || record.suspendedByVisibility === true)) return { type: 'original', suspended: true };
    return null;
}

async function loadMedia(view, settings, selected, deployment, lease, effective) {
    const { enabled, workshopId, monitor, ...config } = wallpaperSettings(settings);
    const revokeVideo = () => owners.get(view.sender)?.revoke();
    if (!enabled || !selected || selected.selectedId !== workshopId || typeof selected.dir !== 'string') {
        revokeVideo();
        return null;
    }
    const generation = view.generation;
    const available = () => view.generation === generation && atSamePage(view) && mediaDeploymentIsLive(deployment);
    if (!available()) return null;
    if (selected.resourceId && ['scene', 'web'].includes(selected.projectType)) {
        revokeVideo();
        return lease ? loadOriginalMedia(view, selected, deployment, lease, config, available)
            : loadEffectiveOriginal(view, selected, deployment, config, available, effective);
    }
    let resources, dataUrl;
    try {
        resources = presentationResources(selected);
        const { poster } = resources;
        dataUrl = poster ? 'data:' + IMAGE_MIME[path.extname(poster.path).toLowerCase()] + ';base64,' +
            readLocalFile(poster).toString('base64') : '';
    } catch (error) {
        revokeVideo();
        throw error;
    }
    const { poster, video } = resources;
    if (!video) revokeVideo();
    if (selected.resourceId && selected.projectType === 'video' && !video) return null;
    if (lease && selected.projectType === 'image' && !poster) return null;
    const playbackId = video ? crypto.createHmac('sha256', playbackIdentityKey)
        .update(JSON.stringify([deployment.id, video.path, fileRevision(video)])).digest('hex') : undefined;
    const videoUrl = video ? await grantVideo(view, video, deployment, playbackId, lease, effective) : null;
    if (lease && selected.projectType === 'video' && !videoUrl) return null;
    if (!available()) return null;
    if (!(poster || videoUrl)) return null;
    const intensity = selected.effects?.rain?.intensity;
    return {
        type: videoUrl ? 'video' : 'image', config, dataUrl, videoUrl, videoPlaybackId: videoUrl ? playbackId : undefined,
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
                    owners.get(sender)?.revoke();
                    lease.loading = (async () => {
                        let failure = 'MEDIA_INVALID';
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
                            if (error.code === 'ORIGINAL_CAPTURE_UNAVAILABLE') failure = error.code;
                        }
                        if (presentation === lease) failPresentation(lease, failure);
                        return null;
                    })();
                    return lease.loading;
                }
            }
        }
        const loaded = await loadMedia(view, installation.settings || account, installation.media, deployment,
            undefined, installation.effectiveOperation);
        reconcileEffective(sender, loaded, installation, account);
        return suspendedOriginalState(view, loaded);
    } catch (error) {
        console.warn('[Antigravity] Wallpaper media unavailable:', /^[\w-]{1,48}$/.test(error.code) ? error.code : 'ERROR');
        return null;
    }
});

function reportEffectiveOriginal(record, status) {
    try {
        if (!mediaDeploymentIsLive(bootDeployment)) return false;
        if (activeHubOrigin() !== record.origin || new URL(record.frame.url).origin !== record.origin) {
            teardownEffective(record);
            return false;
        }
        if (record.phase !== 'open' || record.sender.isDevToolsOpened?.()) return false;
        if (status.startsWith('browser-hole-')) {
            record.browserHole = status === 'browser-hole-open';
            return true;
        }
        if (status === 'original-receiver-ready') {
            if (!record.originalPlayback) return false;
            record.originalReceiverReady = true;
            return true;
        }
        // The operation is already visible, so a repeated confirmation from the page is simply accepted.
        // 该操作已可见，页面重复的确认直接接受即可。
        if (status === 'original-presented') return true;
        if (status === 'failed') {
            settleEffective(record, { code: 'ORIGINAL_RECEIVER_FAILED' });
            return false;
        }
        return false;
    } catch (error) {
        console.warn('[Antigravity] Wallpaper presentation could not be saved:', error.code || error.name);
        return false;
    }
}

ipcMain.handle('antigravity:wallpaper-presentation', (event, operationId, nonce, status, ...extra) => {
    const lease = presentation ?? effectiveOriginal;
    if (extra.length || !lease || event.sender !== lease.sender || event.senderFrame !== lease.frame ||
        lease.sender.mainFrame !== lease.frame ||
        operationId !== lease.expected.operationId || nonce !== lease.nonce ||
        !['media-ready', 'media-presented', 'failed', 'browser-hole-open', 'browser-hole-closed', 'original-receiver-ready',
            'original-presented'].includes(status)) return false;
    if (lease.effective) return reportEffectiveOriginal(lease, status);
    if (status.startsWith('media-') && (lease.browserHole || !canPresent(lease.window))) return false;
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
        if (status === 'original-presented') {
            // Frames must have reached the page and kept drawing before the wallpaper becomes the effective one.
            // 帧必须已抵达页面并持续绘制，壁纸才会成为生效壁纸。
            // The main process measures a full visible second after delivery, even when the scene stays static.
            // 主进程在交付后独立累计一整秒可见时间，场景静止时也一样。
            if (!lease.originalPlayback || !lease.originalReceiverReady || !lease.mediaReady || lease.browserHole ||
                lease.firstDeliveredAt === undefined || lease.visibleSince === undefined ||
                performance.now() - Math.max(lease.firstDeliveredAt, lease.visibleSince) < PRESENTED_MIN_MS ||
                !canPresent(lease.window) || lease.sender.isDevToolsOpened?.()) return false;
            return promoteOriginal(lease);
        }
        if (lease.originalPlayback && status.startsWith('media-')) return false;
        if (status === 'media-presented' && (!lease.mediaReady || lease.sender.isDevToolsOpened?.() ||
            lease.visibleSince === undefined || performance.now() - lease.visibleSince < PRESENTED_MIN_MS)) return false;
        if (status === 'failed' && lease.originalPlayback) {
            lease.originalReceiverFailed = true;
            failPresentation(lease, 'ORIGINAL_RECEIVER_FAILED');
            return false;
        }
        const { poster, video } = presentationResources(lease.selected);
        if (status === 'failed' || lease.sender.isDevToolsOpened?.() || (lease.selected.projectType === 'image' ? !poster : !video)) {
            failPresentation(lease, 'MEDIA_INVALID');
            return false;
        }
        if (status === 'media-presented') return promotePresentation(lease);
        lease.mediaReady = true;
        return true;
    } catch (error) {
        console.warn('[Antigravity] Wallpaper presentation could not be saved:', error.code || error.name);
        return false;
    }
});
