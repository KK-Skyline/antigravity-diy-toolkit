const http = require('http');
const fs = require('fs');
const path = require('path');
const child_process = require('child_process');
const { createHash } = require('node:crypto');
const { promisify } = require('node:util');
const { sameFileIdentity } = require('./core/file_identity');
const { createHubAuth, getPrivateRuntimeDir, loadHubKey, requestHubTicket, createBrowserLaunchDocument,
    clearBrowserLaunchDocuments } = require('./core/hub_session');
const { createWallpaperState, installationKey, wallpaperSettings, NUMBER_RANGES, isFrameRate, OPERATION_ID, RESOURCE_ID } = require('./core/wallpaper_state');
const { probeInstallationDir, resolveResourcesDir } = require('./core/host_env');
const { wallpaperHost, hasOriginalWallpaperProvider } = require('./core/wallpaper_host');
const { listWorkshopWithPreviews, resolveWorkshopResource, resolveWorkshopResourceAsync, workshopRoots, catalogueIdForDriveAlias,
    workshopPreviewAsync, workshopStillAsync, workshopPreparationError } = require('./wallpaper_engine_reader');
const { openLocalFileAsync, prepareLocalLookup, forkLocalLookup, fileRevision, warmDriveWorker, hasDriveProbeFailed } = require('./core/wallpaper_paths');

const PORT = 3210;
const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_PREVIEW_BYTES = 16 * 1024 * 1024;
const MAX_ORIGINAL_PREVIEW_BYTES = 64 * 1024 * 1024;
const MAX_IN_FLIGHT_PREVIEW_BYTES = 96 * 1024 * 1024;
const MAX_BATCH_PREVIEWS = 30;
const MAX_ACTIVE_COLD_PREVIEWS = 18;
const PREVIEW_BATCH_TYPES = ['', 'image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const PREVIEW_DIGEST = /^[0-9a-f]{64}$/;
const readFileChunk = promisify(fs.read);
let previewBytesInFlight = 0;
let previewBatchesInFlight = 0;
const APPLY_TIMEOUT_MS = 120_000;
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

function restorePending(resourcesDir) {
    return resourcesDir && fs.existsSync(path.join(resourcesDir, 'app.asar.restore.pending'));
}

function recoveryPending(resourcesDir) {
    return resourcesDir && fs.existsSync(path.join(resourcesDir, 'app.asar.config.pending'));
}

function registeredInstallation(account, scope) {
    const { resourcesDir } = account?.installations?.[scope] || {};
    if (typeof resourcesDir !== 'string' || !path.isAbsolute(resourcesDir) ||
        (!fs.existsSync(path.join(resourcesDir, 'app.asar')) && !restorePending(resourcesDir) && !recoveryPending(resourcesDir)) ||
        installationKey(resourcesDir) !== scope) return null;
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
        if (resources) return { scope: installationKey(resources), bootstrap: true, bootstrapResources: resources };
    } catch (error) {
        recordHubError('INSTALLATION_SELECT_FAILED', error);
    }
    return null;
}

function readConfig(target) {
    const state = wallpaperState.read() || wallpaperState.readLegacy(__dirname) || {};
    const current = target && registeredInstallation(state, target.scope);
    const restoring = restorePending(current?.resourcesDir);
    const recovering = recoveryPending(current?.resourcesDir || target?.bootstrapResources);
    const host = !restoring && !recovering && current?.transaction && wallpaperHost(current.resourcesDir);
    const deploymentReplaced = host?.deploymentId && current?.deploymentId && host.deploymentId !== current.deploymentId;
    const runtimeMissing = host && (!host.installed || (current.runtimeKey && current.runtimeKey !== host.runtimeKey));
    const runtimeUnverified = current && !current.deploymentId &&
        Boolean(current.presentation || current.effectiveOperation || RESOURCE_ID.test(current.media?.resourceId));
    const unavailable = restoring || recovering || deploymentReplaced || runtimeMissing;
    const legacyDir = current?.media?.dir;
    const effectiveMedia = !unavailable && !runtimeUnverified && current?.settings?.enabled === true &&
        typeof legacyDir === 'string' && path.isAbsolute(legacyDir) &&
        current.media.selectedId === current.settings.workshopId;
    const presentation = current?.presentation;
    const candidate = current?.candidate;
    return {
        config: wallpaperSettings(unavailable ? { enabled: false } : current?.settings || (!target || target.bootstrap ? state : {})),
        activeResourceId: effectiveMedia &&
            typeof current?.media?.resourceId === 'string' && RESOURCE_ID.test(current.media.resourceId)
            ? current.media.resourceId : null,
        legacyDir: effectiveMedia ? legacyDir : null,
        presentation: presentation && candidate?.coverPreparationFailed === true &&
            candidate.operationId === presentation.operationId && candidate.resourceId === presentation.resourceId
            ? { ...presentation, coverPreparationFailed: true } : presentation,
        effectiveOperation: current?.effectiveOperation,
        closedCandidate: current?.closedCandidate,
        restoring, recovering, deploymentReplaced, runtimeMissing, runtimeUnverified, hostUnsupported: host && !host.canPresent
    };
}

let cachedWallpapers = null;
let cachedWallpaperIndex = new Map();
let lastScanTime = 0;
let catalogScan = null;
let pendingRefresh = null;
let catalogPrefix = null;

function createCatalogPrefix() {
    let publish;
    const first = new Promise(resolve => { publish = resolve; });
    return { first, publish, index: new Map() };
}

function previewCatalogItem(resourceId) {
    return catalogPrefix?.index.get(resourceId) || cachedWallpaperIndex.get(resourceId);
}

async function readCatalogResponse(force, initial) {
    const full = scanWallpapers(force).then(list => ({ list, partial: false }));
    const prefix = catalogPrefix;
    if (!initial || !prefix) return full;
    return Promise.race([full, prefix.first.then(list => list ? { list, partial: true } : full)]);
}

async function previewLookup(directories) {
    const lookup = directories || await prepareLocalLookup();
    return { directories: lookup, roots: workshopRoots(lookup) };
}

function previewRevision(resource, preview) {
    return createHash('sha256').update(JSON.stringify([
        resource.resourceId, preview?.path || null, fileRevision(preview)
    ])).digest('hex');
}

function catalogEntries(entries) {
    return new Map(entries.map(({ resource: item, preview }) => [item.resourceId, {
        id: item.id, resourceId: item.resourceId, dir: item.dir, type: item.type, mtime: item.mtime,
        title: typeof item.metadata?.title === 'string' ? item.metadata.title : 'Wallpaper ' + item.id,
        hasPreview: Boolean(preview), hasAnimated: Boolean(preview && /\.(gif|webp)$/i.test(preview.path)),
        largePreview: Boolean(preview && preview.stat.size > BigInt(DEFAULT_PREVIEW_BYTES)),
        previewRevision: previewRevision(item, preview),
    }]));
}

async function buildCatalog(directories, prefix) {
    const lookup = await previewLookup(directories);
    if (hasDriveProbeFailed(lookup.directories)) {
        cachedWallpaperIndex = new Map();
        cachedWallpapers = null;
        lastScanTime = 0;
        throw Object.assign(new Error('Drive classification unavailable'), { code: 'WORKSHOP_SCAN_FAILED' });
    }
    const entries = await listWorkshopWithPreviews(lookup.directories, lookup.roots, prefix && (async items => {
        prefix.index = catalogEntries(items);
        prefix.publish([...prefix.index.values()]);
    }));
    const map = catalogEntries(entries);
    cachedWallpaperIndex = map;
    cachedWallpapers = Array.from(map.values());
    lastScanTime = Date.now();
    return cachedWallpapers;
}

function startCatalogScan(directories) {
    const prefix = !cachedWallpapers ? createCatalogPrefix() : null;
    catalogPrefix = prefix;
    const scan = buildCatalog(directories, prefix).finally(() => {
        prefix?.publish(null);
        if (catalogScan !== scan) return;
        catalogScan = null;
        catalogPrefix = null;
    });
    catalogScan = scan;
    return scan;
}

function scanWallpapers(force = false, directories) {
    if (!force && cachedWallpapers && Date.now() - lastScanTime < 15000) return Promise.resolve(cachedWallpapers);
    if (force && catalogScan) {
        if (!pendingRefresh) {
            const refresh = () => {
                pendingRefresh = null;
                return startCatalogScan();
            };
            pendingRefresh = catalogScan.then(refresh, refresh);
        }
        return pendingRefresh;
    }
    return catalogScan || startCatalogScan(directories);
}

function samePreviewFile(previous, fresh) {
    return sameFileIdentity(previous, fresh) && previous.size === fresh.size &&
        previous.mtimeNs === fresh.mtimeNs && previous.ctimeNs === fresh.ctimeNs;
}

async function readPreviewSnapshot(fd, length, keepBytes, isClosed) {
    const buffer = Buffer.allocUnsafe(keepBytes ? length : Math.min(length, 1024 * 1024));
    const hash = createHash('sha256');
    let position = 0;
    while (position < length && !isClosed()) {
        const offset = keepBytes ? position : 0;
        const count = Math.min(length - position, buffer.length - offset, 1024 * 1024);
        const { bytesRead } = await readFileChunk(fd, buffer, offset, count, position);
        if (!bytesRead || isClosed()) return null;
        hash.update(buffer.subarray(offset, offset + bytesRead));
        position += bytesRead;
    }
    return position === length ? { digest: hash.digest('hex'), body: keepBytes ? buffer : null } : null;
}

function previewFailure(status, code, message) {
    return { status, code, message };
}

function previewReadFailure(error, revision, operation) {
    if (revision !== null && ['ESTALE', 'ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].includes(error.code)) {
        return previewFailure(409, 'HUB_SOURCE_CHANGED');
    }
    recordHubError(operation, error);
    return previewFailure(404, undefined, 'Preview not found');
}

function createPreviewRechecks(warm) {
    const schedule = warm ? task => setTimeout(task, 4) : setImmediate;
    let pending = [];
    return check => new Promise((resolve, reject) => {
        pending.push({ check, resolve, reject });
        if (pending.length !== 1) return;
        schedule(async () => {
            // Start a fresh lookup after all group members have read their snapshots.
            // 在组内各项完成快照读取后，重新检查来源。
            const checks = pending;
            pending = [];
            try {
                const lookup = await previewLookup();
                const sharedReads = new Map();
                for (const { check, resolve, reject } of checks) check(lookup, sharedReads).then(resolve, reject);
            } catch (error) {
                for (const { reject } of checks) reject(error);
            }
        });
    });
}

async function servePreview(resourceId, { revision: expectedRevision, content, reuse, original, still = false }, context, batch) {
    if (!cachedWallpapers && !previewCatalogItem(resourceId)) {
        await scanWallpapers();
    }
    if (context.isClosed()) return;
    if (!context.isAuthorized()) return previewFailure(401, 'HUB_SESSION_REQUIRED');
    const selection = previewCatalogItem(resourceId);
    if (!selection) return previewFailure(404, undefined, 'Wallpaper not found');
    if (expectedRevision === null && !selection.hasPreview) return previewFailure(404, undefined, 'Preview not found');
    const selectedRevision = expectedRevision ?? selection.previewRevision;
    const lookup = await (batch?.lookup || previewLookup());
    if (context.isClosed()) return;
    const directories = forkLocalLookup(lookup.directories, batch?.pendingDirectories);
    const item = await resolveWorkshopResourceAsync(selection, directories, lookup.roots);
    if (context.isClosed()) return;
    if (!item) {
        return expectedRevision !== null ? previewFailure(409, 'HUB_SOURCE_CHANGED')
            : previewFailure(404, undefined, 'Wallpaper not found');
    }
    const preview = await workshopPreviewAsync(item, directories);
    if (context.isClosed()) return;
    if (!context.isAuthorized()) return previewFailure(401, 'HUB_SESSION_REQUIRED');
    const revision = previewRevision(item, preview);
    if (selectedRevision !== revision || selection.previewRevision !== revision) {
        return previewFailure(409, 'HUB_SOURCE_CHANGED');
    }
    if (!preview) return previewFailure(404, undefined, 'Preview not found');
    // The cover keeps the revision; a large-view request may be served the folder's sharper still instead.
    // 封面决定修订号；大图请求可改为提供目录里更清晰的静态图。
    const served = still ? await workshopStillAsync(item, directories) || preview : preview;
    if (context.isClosed()) return;
    const length = Number(served.stat.size);
    const byteLimit = expectedRevision === null || original || reuse || still ? MAX_ORIGINAL_PREVIEW_BYTES : DEFAULT_PREVIEW_BYTES;
    if (length > byteLimit) return previewFailure(413, 'HUB_PREVIEW_TOO_LARGE');
    if (previewBytesInFlight + length > MAX_IN_FLIGHT_PREVIEW_BYTES) {
        return previewFailure(503, 'HUB_PREVIEW_BUSY');
    }
    previewBytesInFlight += length;
    let reserved = true;
    const mime = { '.webp': 'image/webp', '.gif': 'image/gif', '.png': 'image/png' };
    const type = mime[path.extname(served.path).toLowerCase()] || 'image/jpeg';
    let fd = null;
    try {
        fd = await openLocalFileAsync(served);
        if (context.isClosed()) return;
        if (!context.isAuthorized()) return previewFailure(401, 'HUB_SESSION_REQUIRED');
        const opened = fs.fstatSync(fd, { bigint: true });
        if (!samePreviewFile(served.stat, opened)) {
            return previewFailure(409, 'HUB_SOURCE_CHANGED');
        }
        const snapshot = await readPreviewSnapshot(fd, length, !reuse, context.isClosed);
        if (context.isClosed()) return;
        const check = async (freshLookup, pendingReads) => {
            if (context.isClosed()) return {};
            const directories = forkLocalLookup(freshLookup.directories, pendingReads);
            const currentItem = await resolveWorkshopResourceAsync(selection, directories, freshLookup.roots);
            const currentFile = currentItem && await workshopPreviewAsync(currentItem, directories);
            const currentServed = still ? currentItem && await workshopStillAsync(currentItem, directories) || currentFile : currentFile;
            return { currentItem, currentFile, currentServed };
        };
        const { currentItem, currentFile, currentServed } = await (batch ? batch.recheck(check) : check(await previewLookup()));
        if (context.isClosed()) return;
        if (!currentFile || currentFile.path !== preview.path || !samePreviewFile(preview.stat, currentFile.stat) ||
            !currentServed || currentServed.path !== served.path || !samePreviewFile(served.stat, currentServed.stat) ||
            previewRevision(currentItem, currentFile) !== revision ||
            previewCatalogItem(resourceId)?.previewRevision !== revision ||
            !snapshot || !samePreviewFile(opened, fs.fstatSync(fd, { bigint: true })) ||
            (content !== null && snapshot.digest !== content)) {
            return previewFailure(409, 'HUB_SOURCE_CHANGED');
        }
        if (!context.isAuthorized()) return previewFailure(401, 'HUB_SESSION_REQUIRED');
        if (reuse) return { status: 204, digest: snapshot.digest };
        const openedFd = fd;
        fd = null;
        fs.closeSync(openedFd);
        let held = true;
        const release = () => {
            if (held) previewBytesInFlight -= length;
            held = false;
        };
        reserved = false;
        return { status: 200, type, digest: snapshot.digest, body: snapshot.body, release };
    } finally {
        if (reserved) previewBytesInFlight -= length;
        if (fd !== null) fs.closeSync(fd);
    }
}

function previewContext(req, res, origin) {
    return {
        isClosed: () => res.destroyed,
        isAuthorized: () => Boolean(auth.authorizedSession(origin, req.headers.authorization)),
    };
}

function publishSinglePreview(res, result, context) {
    if (!result) return;
    if (context.isClosed() || !context.isAuthorized()) {
        result.release?.();
        if (context.isClosed()) return;
        result = previewFailure(401, 'HUB_SESSION_REQUIRED');
    }
    if (result.digest) res.setHeader('X-Hub-Preview-Digest', result.digest);
    if (result.status === 200) {
        res.once('close', result.release);
        res.once('finish', result.release);
        res.writeHead(200, { 'Content-Type': result.type, 'Content-Length': result.body.length });
        res.end(result.body);
    } else if (result.code) {
        sendJson(res, result.status, result.status === 401
            ? { code: result.code, error: '请从本机启动入口重新打开壁纸库。' } : { code: result.code });
    } else {
        res.writeHead(result.status);
        res.end(result.message);
    }
}

function validatePreviewBatch(items) {
    if (!Array.isArray(items) || !items.length || items.length > MAX_BATCH_PREVIEWS) return false;
    const ids = new Set();
    for (const item of items) {
        if (!item || typeof item.resourceId !== 'string' || typeof item.revision !== 'string' ||
            !RESOURCE_ID.test(item.resourceId) || !PREVIEW_DIGEST.test(item.revision) || ids.has(item.resourceId) ||
            (item.content !== null && (typeof item.content !== 'string' || !PREVIEW_DIGEST.test(item.content))) ||
            typeof item.reuse !== 'boolean' || (item.reuse && !item.content)) return false;
        ids.add(item.resourceId);
    }
    return true;
}

async function publishPreviewBatch(req, res, origin) {
    const { items } = await readJsonBody(req);
    if (!validatePreviewBatch(items)) {
        sendJson(res, 400, { code: 'HUB_INVALID_PREVIEW_BATCH' });
        return;
    }
    const prefix = catalogPrefix;
    if (!cachedWallpapers && !items.every(item => prefix?.index.has(item.resourceId))) {
        await scanWallpapers();
    }
    const context = previewContext(req, res, origin);
    if (context.isClosed()) return;
    if (!context.isAuthorized()) {
        sendJson(res, 401, { code: 'HUB_SESSION_REQUIRED' });
        return;
    }
    const pendingRelease = new Set();
    res.once('close', () => {
        for (const release of pendingRelease) release();
        pendingRelease.clear();
    });
    res.setHeader('Content-Type', 'application/octet-stream');
    const batch = { lookup: previewLookup(), pendingDirectories: new Map(), recheck: createPreviewRechecks(items.every(item => item.reuse)) };
    const publishItem = async ({ resourceId, revision, content, reuse }, index) => {
        let result;
        try {
            result = await servePreview(resourceId, { revision, content, reuse, original: false }, context, batch);
        } catch (error) {
            result = previewReadFailure(error, revision, 'PREVIEW_BATCH_ITEM_FAILED');
        }
        if (!result) return;
        if (context.isClosed()) {
            result.release?.();
            return;
        }
        if (!context.isAuthorized()) {
            result.release?.();
            result = previewFailure(401, 'HUB_SESSION_REQUIRED');
        }
        const { status, type, digest, body, release } = result;
        // A frame has an item index, status, byte count and format, then the digest for 200/204.
        // 每帧依次包含请求项序号、状态、字节数、格式，200／204 后附内容摘要。
        const header = Buffer.alloc(digest ? 40 : 8);
        header.writeUInt8(index, 0);
        header.writeUInt16BE(status, 1);
        header.writeUInt32BE(body?.length || 0, 3);
        header.writeUInt8(type ? PREVIEW_BATCH_TYPES.indexOf(type) : 0, 7);
        if (digest) header.write(digest, 8, 32, 'hex');
        res.write(header);
        if (body) {
            await new Promise((resolve, reject) => {
                const finish = () => {
                    if (pendingRelease.delete(finish)) release();
                    resolve();
                };
                pendingRelease.add(finish);
                try {
                    res.write(body, finish);
                } catch (error) {
                    if (pendingRelease.delete(finish)) release();
                    reject(error);
                }
            });
        }
    };
    const lanes = items.every(item => item.reuse) ? items.length : Math.min(items.length, MAX_ACTIVE_COLD_PREVIEWS);
    let index = 0;
    await Promise.all(Array.from({ length: lanes }, async () => {
        while (!context.isClosed() && index < items.length) {
            const next = index++;
            await publishItem(items[next], next);
        }
    }));
    if (!context.isClosed()) res.end();
}

async function publicSnapshot(target) {
    let view = readConfig(target);
    let directories;
    if (process.platform === 'win32' && view.activeResourceId && /^[a-z]:[\\/]/.test(view.legacyDir || '')) {
        directories = await prepareLocalLookup();
        view = readConfig(target);
    }
    return { view, configuration: publicConfig(view, directories) };
}

function publicConfig(state, directories) {
    const { config, legacyDir } = state;
    const workshopId = typeof config.workshopId === 'string' && /^\d{1,20}$/.test(config.workshopId) ? config.workshopId : '0';
    const legacy = !state.activeResourceId && legacyDir && cachedWallpapers?.find(item =>
        item.id === workshopId && path.relative(item.dir, legacyDir) === '');
    const alias = directories && state.activeResourceId && legacyDir && catalogueIdForDriveAlias({
        id: path.basename(legacyDir), dir: legacyDir, resourceId: state.activeResourceId
    }, directories);
    const activeResourceId = alias || state.activeResourceId || legacy?.resourceId || null;
    const settings = { enabled: config.enabled === true, workshopId, activeResourceId };
    for (const [name, [min, max]] of Object.entries(NUMBER_RANGES)) {
        const value = config[name];
        if (typeof value === 'number' && value >= min && value <= max) settings[name] = value;
    }
    if (typeof config.flipHorizontal === 'boolean') settings.flipHorizontal = config.flipHorizontal;
    if (isFrameRate(config.frameRate)) settings.frameRate = config.frameRate;
    return settings;
}

const APPLY_ERRORS = {
    RESOURCE_CHANGED: '素材已移动或发生变化，请刷新后重新选择。',
    ENGINE_REQUIRED: '此壁纸需要 Wallpaper Engine 原引擎呈现，当前版本尚未接通。',
    MISSING_MEDIA: '所选壁纸缺少完整的入口素材。',
    INVALID_PROJECT: '项目清单或场景包无法读取。',
    UNSUPPORTED_PROJECT: '所选壁纸类型目前无法呈现。',
    APPLICATION_TIMEOUT: '安装器没有返回可核验的结果，请重试。',
    APPLICATION_REPLACED: '这次准备已由后续应用替换。',
    PRESENTER_UNSUPPORTED: '此客户端版本缺少可验证的壁纸呈现入口。当前设置已保留。',
    WALLPAPER_RUNTIME_MISSING: '此安装已移除壁纸运行模块，历史壁纸已停用。',
    WALLPAPER_RUNTIME_UNVERIFIED: '无法核实此旧安装的壁纸呈现记录。原设置已保留。',
    WALLPAPER_DEPLOYMENT_REPLACED: '客户端包已更替。请重新提交壁纸应用。',
    WALLPAPER_RECOVERY_PENDING: '壁纸安装中断，请重新应用壁纸以恢复安装。',
    WALLPAPER_RESTORE_PENDING: '此安装的恢复尚未完成，待恢复完成后可继续应用壁纸。',
    OPERATION_UNAVAILABLE: '此次应用已结束，请重新选择壁纸。',
    APPLY_BUSY: '已有应用任务正在执行。',
    CLIENT_RUNNING: 'Antigravity 正在运行。请先关闭客户端，再重新应用壁纸。',
    ARCHIVE_IN_USE: '客户端归档正在被占用。请关闭 Antigravity 后重试。',
    BASELINE_CONSENT_REQUIRED: '请按 README 的「首次安装（建立当前版本基线）」核对来源并手动完成安装，再回到壁纸库应用。',
    RUNTIME_DEPENDENCIES_MISSING: '缺少项目依赖。请在项目根目录执行 npm ci --omit=dev，然后重试。',
    APPLY_FAILED: '应用失败，请查看服务端日志。'
};

const PRESENTATION_ERRORS = {
    MEDIA_INVALID: '客户端未能解码所选壁纸。',
    ORIGINAL_CAPTURE_UNAVAILABLE: '无法加载原版壁纸的捕获模块，已保留当前壁纸。',
    PRESENTATION_TIMEOUT: '客户端等待画面超时。',
    PRESENTATION_PREPARE_TIMEOUT: '准备原版壁纸（暂存、校验、启动引擎）超时。',
    PRESENTATION_UNVERIFIED: '壁纸已解码，但无法确认工作台出画。',
    WALLPAPER_ATTEMPT_INVALID: '无法验证壁纸呈现记录。',
    PRESENTATION_INTERRUPTED: '上次呈现中断，结果无法确认，请重新应用。',
    PRESENTATION_OUTCOME_UNCOMMITTED: '未能保存本次呈现结果，请重新应用。'
};

function applicationStatus(target, operationId, view = readConfig(target)) {
    if (!target) return null;
    const request = wallpaperState.readApplication(target.scope, operationId);
    const { presentation, effectiveOperation, closedCandidate, restoring, recovering, deploymentReplaced,
        runtimeMissing, runtimeUnverified, hostUnsupported } = view;
    const current = operationId
        ? [presentation, effectiveOperation, closedCandidate].find(record => record?.operationId === operationId)
        : request?.status === 'requested' && Date.now() - request.requestedAt <= APPLY_TIMEOUT_MS * 2 &&
            request.operationId !== presentation?.operationId ? null : presentation || effectiveOperation;
    const entry = current || request;
    if (!entry) return null;
    const { operationId: id, resourceId, workshopId } = entry;
    let { status, code } = entry;
    const decision = current && current === closedCandidate && wallpaperState.applicationDecision(target.scope, entry);
    if (decision) {
        ({ status, code } = decision);
    } else if (recovering && !applyInFlight && ['requested', 'prepared'].includes(status)) {
        status = 'unavailable';
        code = 'WALLPAPER_RECOVERY_PENDING';
    } else if (!current && status === 'prepared') {
        status = 'failed';
        code = 'APPLICATION_REPLACED';
    } else if (status === 'requested' && Date.now() - entry.requestedAt > APPLY_TIMEOUT_MS * 2) {
        status = 'failed';
        code = 'APPLICATION_TIMEOUT';
    }
    if ((restoring || recovering || runtimeMissing || deploymentReplaced || runtimeUnverified) &&
        ['visible', 'prepared', 'unavailable'].includes(status)) {
        status = 'unavailable';
        if (restoring) code = 'WALLPAPER_RESTORE_PENDING';
        else if (recovering) code = 'WALLPAPER_RECOVERY_PENDING';
        else if (deploymentReplaced) code = 'WALLPAPER_DEPLOYMENT_REPLACED';
        else if (runtimeMissing) code = 'WALLPAPER_RUNTIME_MISSING';
        else code = 'WALLPAPER_RUNTIME_UNVERIFIED';
    } else if (hostUnsupported && status === 'prepared') {
        status = 'unavailable';
        code = 'PRESENTER_UNSUPPORTED';
    }
    const coverWarning = ['prepared', 'visible'].includes(status) && entry.coverPreparationFailed === true;
    const manualStartRequired = status === 'prepared' && entry.phase !== 'attempt-open' &&
        request?.manualStartRequired === true && request.operationId === id &&
        request.resourceId === resourceId && request.transaction === entry.transaction;
    return { operationId: id, resourceId, workshopId, status, ...(code ? { code } : {}),
        ...(coverWarning ? { warnings: ['未能生成高清封面，仍将使用原始视频。'] } : {}),
        ...(manualStartRequired ? { manualStartRequired: true } : {}),
        ...(status === 'prepared' && entry.phase ? { phase: entry.phase } : {}) };
}

async function statusResponse(target, operationId, snapshot) {
    const { view, configuration } = snapshot || await publicSnapshot(target);
    const describe = operation => {
        if (!['failed', 'unavailable'].includes(operation?.status)) return operation;
        const presentationError = PRESENTATION_ERRORS[operation.code] ??
            (/^ORIGINAL_[A-Z0-9_]{1,39}$/.test(operation.code) ? PRESENTATION_ERRORS.PRESENTATION_INTERRUPTED : undefined);
        const retained = configuration.enabled && configuration.activeResourceId;
        const error = presentationError
            ? presentationError + (retained ? '已保留原壁纸。' : '')
            : APPLY_ERRORS[operation.code] || APPLY_ERRORS.APPLY_FAILED;
        return { ...operation, error };
    };
    const selectedOperation = describe(applicationStatus(target, operationId, view));
    const operation = !operationId && selectedOperation?.status === 'visible' &&
        selectedOperation.resourceId === view.activeResourceId &&
        configuration.activeResourceId !== view.activeResourceId
        ? { ...selectedOperation, resourceId: configuration.activeResourceId } : selectedOperation;
    const pendingId = view.presentation?.status === 'prepared' && view.presentation.operationId;
    const pending = pendingId ? applicationStatus(target, pendingId, view) : null;
    const pendingOperation = pending?.status === 'prepared' ? pending : null;
    const latest = target && wallpaperState.readApplication(target.scope);
    const latestRequest = latest && latest.operationId !== operation?.operationId
        ? describe(applicationStatus(target, latest.operationId, view)) : null;
    return { operation, pendingOperation, latestRequest, ...configuration,
        ...(operationId && !operation ? { code: 'OPERATION_UNAVAILABLE' } : {}) };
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
        if (grant) {
            setImmediate(() => {
                scanWallpapers().catch(error => recordHubError('WORKSHOP_CATALOG_WARMUP_FAILED', error));
            });
        }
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
    res.setHeader('Content-Security-Policy', HUB_CSP);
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
        const force = requestUrl.searchParams.get('refresh') === '1';
        const initial = !force && requestUrl.searchParams.get('initial') === '1';
        readCatalogResponse(force, initial).then(async ({ list, partial }) => {
            let cfg;
            try {
                ({ configuration: cfg } = await publicSnapshot(target));
            } catch (error) {
                recordHubError('CONFIG_READ_FAILED', error);
            }
            if (res.destroyed) return;
            if (!auth.authorizedSession(origin, req.headers.authorization)) {
                sendJson(res, 401, { code: 'HUB_SESSION_REQUIRED', error: '请从本机启动入口重新打开壁纸库。' });
                return;
            }
            const activeResourceId = cfg?.activeResourceId ?? null;
            const result = list.map(({ id, resourceId, title, type, hasAnimated, hasPreview, largePreview, previewRevision }) =>
                ({ id, resourceId, title, type, hasAnimated, hasPreview, largePreview: largePreview || undefined,
                    previewRevision, isActive: resourceId === activeResourceId }));
            const payload = { count: result.length, activeId: cfg?.workshopId ?? null, activeResourceId, wallpapers: result };
            if (!cfg) payload.configurationUnavailable = true;
            if (initial) payload.partial = partial;
            sendJson(res, 200, payload);
        }).catch(error => {
            recordHubError('WORKSHOP_SCAN_FAILED', error);
            if (!res.destroyed) sendJson(res, 500, { code: 'WORKSHOP_SCAN_FAILED', error: '无法读取 Steam 壁纸库。' });
        });
        return;
    }

    // 2. 获取壁纸预览图 API
    if (pathname === '/api/preview-batch' && req.method === 'POST') {
        if (previewBatchesInFlight >= 2) {
            sendJson(res, 503, { code: 'HUB_PREVIEW_BUSY' });
            return;
        }
        previewBatchesInFlight++;
        publishPreviewBatch(req, res, origin).catch(error => {
            recordHubError('PREVIEW_BATCH_FAILED', error);
            if (res.headersSent || res.destroyed) res.destroy();
            else sendJson(res, error.status || 500, { code: 'HUB_PREVIEW_BATCH_FAILED' });
        }).finally(() => { previewBatchesInFlight--; });
        return;
    }
    if (/^\/api\/preview\/[0-9a-f]{64}$/.test(pathname) && req.method === 'GET') {
        const resourceId = pathname.slice('/api/preview/'.length);
        const revision = requestUrl.searchParams.get('revision');
        const content = requestUrl.searchParams.get('content');
        const reuse = requestUrl.searchParams.get('reuse') === '1';
        const original = requestUrl.searchParams.get('original') === '1';
        const still = requestUrl.searchParams.get('still') === '1';
        if ((revision !== null && !PREVIEW_DIGEST.test(revision)) ||
            (content !== null && (!revision || !PREVIEW_DIGEST.test(content))) ||
            (reuse && !content) || (original && !revision) || (still && (!revision || reuse || content !== null))) {
            sendJson(res, 400, { code: 'HUB_INVALID_PREVIEW_REVISION' });
            return;
        }
        const context = previewContext(req, res, origin);
        servePreview(resourceId, { revision, content, reuse, original, still }, context)
            .catch(error => previewReadFailure(error, revision, 'PREVIEW_READ_FAILED'))
            .then(result => publishSinglePreview(res, result, context))
            .catch(error => {
                recordHubError('PREVIEW_PUBLISH_FAILED', error);
                res.destroy();
            });
        return;
    }

    if (/^\/api\/preview\/\d{1,20}$/.test(pathname) && req.method === 'GET') {
        const workshopId = pathname.slice('/api/preview/'.length);
        const context = previewContext(req, res, origin);
        scanWallpapers().then(list => {
            if (context.isClosed()) return;
            if (!context.isAuthorized()) return previewFailure(401, 'HUB_SESSION_REQUIRED');
            const items = list.filter(item => item.id === workshopId);
            if (items.length !== 1) return previewFailure(404, undefined, 'Wallpaper not found');
            return servePreview(items[0].resourceId, { revision: null, content: null, reuse: false, original: false }, context);
        }).catch(error => previewReadFailure(error, null, 'PREVIEW_READ_FAILED'))
            .then(result => publishSinglePreview(res, result, context))
            .catch(error => {
                recordHubError('PREVIEW_PUBLISH_FAILED', error);
                res.destroy();
            });
        return;
    }

    if (pathname === '/api/preview-hd/warm' && (req.method === 'GET' || req.method === 'POST')) {
        const change = req.method === 'POST' ? readJsonBody(req).then(data => {
            if (typeof data.enabled !== 'boolean') throw Object.assign(new Error('Invalid warm request'), { status: 400 });
            setHdWarm(data.enabled);
        }) : Promise.resolve();
        change.then(() => hdWarmStatus(true)).then(status => {
            if (res.destroyed) return;
            if (!auth.authorizedSession(origin, req.headers.authorization)) return sendJson(res, 401, { code: 'HUB_SESSION_REQUIRED' });
            sendJson(res, 200, status);
        }).catch(error => {
            if (error.status === 400) return sendJson(res, 400, { code: 'INVALID_REQUEST' });
            recordHubError('PREVIEW_HD_WARM_FAILED', error);
            if (!res.destroyed) sendJson(res, 500, { code: 'HUB_PREVIEW_HD_FAILED' });
        });
        return;
    }

    if (/^\/api\/preview-hd\/[0-9a-f]{64}$/.test(pathname) && req.method === 'GET') {
        const revision = requestUrl.searchParams.get('revision');
        if (!PREVIEW_DIGEST.test(revision || '')) {
            sendJson(res, 400, { code: 'HUB_INVALID_PREVIEW_REVISION' });
            return;
        }
        const context = previewContext(req, res, origin);
        serveHdPreview(pathname.slice('/api/preview-hd/'.length), revision, context).then(result => {
            if (context.isClosed()) return;
            if (!context.isAuthorized()) return sendJson(res, 401, { code: 'HUB_SESSION_REQUIRED' });
            if (result.body) {
                res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': result.body.length });
                res.end(result.body);
            } else {
                sendJson(res, result.status, { code: result.code });
            }
        }).catch(error => {
            recordHubError('PREVIEW_HD_FAILED', error);
            if (!res.destroyed) sendJson(res, 500, { code: 'HUB_PREVIEW_HD_FAILED' });
        });
        return;
    }

    if (req.method === 'GET' && (pathname === '/api/config' || pathname === '/api/application')) {
        const application = pathname === '/api/application';
        const id = application ? requestUrl.searchParams.get('operationId') : null;
        if (id !== null && !OPERATION_ID.test(id)) {
            sendJson(res, 400, { code: 'INVALID_REQUEST', error: '应用请求标识无效。' });
            return;
        }
        const snapshot = application ? statusResponse(target, id)
            : publicSnapshot(target).then(({ configuration }) => configuration);
        snapshot.then(data => {
            if (res.destroyed) return;
            if (!auth.authorizedSession(origin, req.headers.authorization)) {
                sendJson(res, 401, { code: 'HUB_SESSION_REQUIRED', error: '请从本机启动入口重新打开壁纸库。' });
                return;
            }
            sendJson(res, 200, data);
        }).catch(error => {
            recordHubError(application ? 'APPLICATION_READ_FAILED' : 'CONFIG_READ_FAILED', error);
            if (!res.destroyed) sendJson(res, 500, { code: 'APPLY_FAILED', error: APPLY_ERRORS.APPLY_FAILED });
        });
        return;
    }

    if (pathname === '/api/apply' && req.method === 'POST') {
        readJsonBody(req).then(async data => {
            const { workshopId, resourceId, operationId } = data;
            const invalidNumber = Object.entries(NUMBER_RANGES).some(([name, [min, max]]) =>
                data[name] !== undefined && (typeof data[name] !== 'number' || !Number.isFinite(data[name]) ||
                    data[name] < min || data[name] > max));
            // The frame rate only shapes original playback, but every wallpaper type may carry it.
            // 帧率只影响原版播放，但所有类型的壁纸请求都可以携带它。
            if (invalidNumber || ['flipHorizontal', 'autoRestart'].some(name =>
                data[name] !== undefined && typeof data[name] !== 'boolean') ||
                (data.frameRate !== undefined && !isFrameRate(data.frameRate)) ||
                typeof workshopId !== 'string' || !/^\d{1,20}$/.test(workshopId) ||
                typeof resourceId !== 'string' || !RESOURCE_ID.test(resourceId) ||
                typeof operationId !== 'string' || !OPERATION_ID.test(operationId)) {
                sendJson(res, 400, { success: false, code: 'INVALID_REQUEST', error: '请求参数无效。' });
                return;
            }
            if (!target) {
                sendJson(res, 409, { success: false, code: 'INSTALLATION_REQUIRED',
                    error: '找不到可用的 Antigravity 安装。请按 README 的首次安装步骤安装换肤组件。若使用自定义安装目录，请在安装命令中加 --install-dir，完成后从启动入口重新打开壁纸库。' });
                return;
            }
            let ownsApplyLock = false;
            let recorded = false;
            let failedCode;
            const request = { operationId, resourceId, workshopId, requestedAt: Date.now() };
            const reportFailure = async (status, code) => {
                failedCode = code;
                if (!wallpaperState.failApplication(target.scope, { ...request, code })) {
                    throw new Error('Wallpaper failure has no registered application');
                }
                sendJson(res, status, { ...await statusResponse(target, operationId), success: false, code,
                    error: APPLY_ERRORS[code] || APPLY_ERRORS.APPLY_FAILED });
            };
            try {
                const view = readConfig(target);
                const pinned = [view.presentation?.operationId, view.effectiveOperation?.operationId].filter(Boolean);
                const existing = applicationStatus(target, operationId, view);
                if (existing && (existing.resourceId !== resourceId || existing.workshopId !== workshopId)) {
                    sendJson(res, 409, { success: false, code: 'RESOURCE_CHANGED', error: APPLY_ERRORS.RESOURCE_CHANGED });
                    return;
                }
                if (existing) {
                    sendJson(res, ['requested', 'prepared'].includes(existing.status) ? 202 : 200, await statusResponse(target, operationId));
                    return;
                }
                if (applyInFlight) {
                    sendJson(res, 409, { success: false, code: 'APPLY_BUSY', error: APPLY_ERRORS.APPLY_BUSY });
                    return;
                }
                applyInFlight = true;
                ownsApplyLock = true;
                if (view.restoring) {
                    sendJson(res, 409, { success: false, code: 'WALLPAPER_RESTORE_PENDING', error: APPLY_ERRORS.WALLPAPER_RESTORE_PENDING });
                    return;
                }
                if (wallpaperState.hasPresentationDecision(target.scope, operationId)) {
                    sendJson(res, 409, { success: false, code: 'OPERATION_UNAVAILABLE', error: APPLY_ERRORS.OPERATION_UNAVAILABLE });
                    return;
                }
                if (view.presentation) {
                    wallpaperState.writeApplication(target.scope, {
                        ...view.presentation, status: 'prepared'
                    }, pinned);
                }
                wallpaperState.writeApplication(target.scope, { ...request, status: 'requested' }, pinned);
                recorded = true;
                const directories = await prepareLocalLookup();
                const selection = (await scanWallpapers(false, directories)).find(item => item.id === workshopId && item.resourceId === resourceId);
                const selected = selection && resolveWorkshopResource(selection, directories);
                if (!selected) return await reportFailure(409, 'RESOURCE_CHANGED');
                const failure = workshopPreparationError(selected);
                if (failure && (failure !== 'ENGINE_REQUIRED' || !hasOriginalWallpaperProvider())) return await reportFailure(422, failure);
                const patch = { workshopId };
                for (const name of [...Object.keys(NUMBER_RANGES), 'flipHorizontal', 'frameRate']) {
                    if (data[name] !== undefined) patch[name] = data[name];
                }
                const resource = { id: workshopId, dir: selected.dir, resourceId };
                const script = path.join(__dirname, 'localization_engine.js');
                const restartFlag = data.autoRestart === false ? '--no-kill' : '--close-app';
                const requestId = wallpaperState.createRequest({ scope: target.scope, bootstrap: target.bootstrap, config: patch, resource, operationId });
                const args = [script, '--wallpaper', '--hub-config-request', requestId, restartFlag];
                const result = await new Promise(resolve => child_process.execFile(process.execPath, args, {
                    cwd: __dirname, windowsHide: true, shell: false, timeout: APPLY_TIMEOUT_MS
                }, (error, _stdout, stderr) => resolve({ error, stderr }))).finally(() => {
                    // The localizer is the last reader. A client can see the response before the route's finally runs.
                    // 安装器是最后一个读取者。客户端可能在路由的 finally 执行前就收到响应。
                    try { wallpaperState.removeRequest(requestId); }
                    catch (error) { recordHubError('CONFIG_REQUEST_CLEANUP_FAILED', error); }
                });
                const snapshot = await publicSnapshot(target);
                const { view: installed } = snapshot;
                let response = await statusResponse(target, operationId, snapshot);
                if (response.operation?.status && response.operation.status !== 'requested') {
                    if (installed.presentation?.operationId === operationId) {
                        const manualStartRequired = restartFlag === '--close-app' &&
                            /(?:^|\n)\[壁纸应用\] CLIENT_RESTART_REQUIRED(?:\r?\n|$)/.test(result.stderr || '');
                        wallpaperState.writeApplication(target.scope, {
                            ...request, status: 'prepared', transaction: installed.presentation.transaction,
                            ...(manualStartRequired ? { manualStartRequired: true } : {})
                        }, pinned);
                        if (manualStartRequired) response = await statusResponse(target, operationId);
                    }
                    sendJson(res, response.operation?.status === 'prepared' ? 202 : 200, response);
                } else if (result.error) {
                    const busy = result.error.code === 75 && /(?:^|\n)(?:\[错误\] )?ASAR_BUSY:?(?:\s|$)/.test(result.stderr || '');
                    const failure = /(?:^|\n)\[壁纸应用\] (RESOURCE_CHANGED|ENGINE_REQUIRED|MISSING_MEDIA|INVALID_PROJECT|UNSUPPORTED_PROJECT|PRESENTER_UNSUPPORTED|OPERATION_UNAVAILABLE|BASELINE_CONSENT_REQUIRED|CLIENT_RUNNING|ARCHIVE_IN_USE|RUNTIME_DEPENDENCIES_MISSING)(?:\r?\n|$)/
                        .exec(result.stderr || '')?.[1];
                    if (installed.recovering && !busy && !failure) {
                        recordHubError('WALLPAPER_RECOVERY_PENDING', result.error);
                        return await reportFailure(409, 'WALLPAPER_RECOVERY_PENDING');
                    }
                    const code = busy ? 'APPLY_BUSY' : failure ||
                        (result.error.killed ? 'APPLICATION_TIMEOUT' : 'APPLY_FAILED');
                    recordHubError(code, result.error);
                    const conflict = ['APPLY_BUSY', 'BASELINE_CONSENT_REQUIRED', 'CLIENT_RUNNING', 'ARCHIVE_IN_USE',
                        'RUNTIME_DEPENDENCIES_MISSING'].includes(code);
                    await reportFailure(conflict ? 409 : failure ? 422 : 500, code);
                } else {
                    await reportFailure(500, 'APPLY_FAILED');
                }
            } catch (error) {
                recordHubError('APPLY_FAILED', error);
                if (recorded) {
                    try {
                        const response = await statusResponse(target, operationId);
                        if (response.operation?.status === 'requested') return await reportFailure(500, failedCode || 'APPLY_FAILED');
                        if (response.operation) {
                            const failure = response.operation.status === 'failed';
                            sendJson(res, failure ? 500 : response.operation.status === 'prepared' ? 202 : 200, response);
                            return;
                        }
                    } catch (failure) {
                        recordHubError('APPLICATION_RESULT_WRITE_FAILED', failure);
                    }
                }
                sendJson(res, 500, { success: false, code: 'APPLY_FAILED', error: APPLY_ERRORS.APPLY_FAILED });
            } finally {
                if (ownsApplyLock) applyInFlight = false;
            }
        }).catch(error => {
            const status = [400, 413, 415].includes(error.status) ? error.status : 400;
            sendJson(res, status, { success: false, code: 'INVALID_REQUEST', error: '请求格式无效。' });
        });
        return;
    }
    // 5. 打开本地文件夹 API
    if (pathname === '/api/open-folder' && req.method === 'POST') {
        readJsonBody(req).then(async data => {
            if (typeof data.resourceId !== 'string' || !RESOURCE_ID.test(data.resourceId)) {
                sendJson(res, 400, { success: false, code: 'INVALID_REQUEST', error: '壁纸 ID 无效。' });
                return;
            }
            try {
                const directories = await prepareLocalLookup();
                const selection = (await scanWallpapers(false, directories)).find(item => item.resourceId === data.resourceId);
                const wp = selection && resolveWorkshopResource(selection, directories);
                if (!wp) {
                    sendJson(res, 400, { success: false, code: 'INVALID_REQUEST', error: '未找到壁纸。' });
                    return;
                }
                const child = child_process.spawn('explorer.exe', [wp.dir], { shell: false, detached: true, stdio: 'ignore' });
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

    if (pathname === '/candidates') {
        res.writeHead(302, { Location: '/candidates/' });
        res.end();
        return;
    }
    if (pathname.startsWith('/candidates/') && req.method === 'GET') {
        serveCandidate(res, pathname.slice('/candidates/'.length));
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

    // 6. 管理用壁纸库：选关页左上角的「进入壁纸库」从这里回来；默认入口仍然直达选关
    if (pathname === '/library') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(renderDashboardHtml(installedUiLocale()));
        return;
    }

    // 7. 默认入口直达选关页，旧管理页不再作为跳板出现
    if (pathname === '/' || pathname === '/index.html') {
        res.writeHead(302, { Location: '/candidates/' + STAGE_PAGE, 'Cache-Control': 'no-store' });
        res.end();
        return;
    }

    res.writeHead(404);
    res.end('Not Found');
});

const HUB_STATIC_FILES = new Set(['/hub.css', '/hub.js', '/hub_i18n.css', '/hub_i18n.js']);

// 超清 builds a real still (scene composite or video frame) with hd_source.py into a private cache keyed by
// resource and cover revision, so a changed wallpaper never reuses an old picture.
// 「超清」用 hd_source.py 生成真实高清静态图（场景合成或视频截帧），存入按资源和封面修订区分的私有缓存，
// 壁纸变了就不会复用旧图。
const PREVIEW_HD_DIR = path.join(getPrivateRuntimeDir(), 'preview-hd');
const PREVIEW_HD_SCRIPT = path.join(__dirname, 'design', 'hub-redesign', 'hd_source.py');
const PREVIEW_HD_TYPES = new Set(['scene', 'video', 'other']);
const PREVIEW_HD_QUEUE = 16;
const PREVIEW_HD_TIMEOUT_MS = 60_000;
const PREVIEW_HD_WARM_FILE = path.join(PREVIEW_HD_DIR, 'warm.json');
const PREVIEW_HD_RETRIES = 2;
const hdJobs = new Map();
const hdQueue = [];
// Library-wide pre-sampling runs behind whatever a page is waiting on.
// 全库预采样排在页面正在等的任务之后。
const hdWarmQueue = [];
const hdTransientFailures = new Map();
let hdWorker = null;
let hdCurrent = null;
let hdUnavailable = false;

function hdPaths(resourceId, revision) {
    const key = createHash('sha256').update(resourceId + '\0' + revision).digest('hex').slice(0, 40);
    return { image: path.join(PREVIEW_HD_DIR, key + '.jpg'), none: path.join(PREVIEW_HD_DIR, key + '.v2.none') };
}

function startHdWorker() {
    const worker = child_process.spawn('python', ['-B', PREVIEW_HD_SCRIPT, '--serve'], {
        cwd: __dirname, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
    });
    let buffer = '';
    worker.stdout.setEncoding('utf8');
    worker.stdout.on('data', chunk => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, end).trim();
            buffer = buffer.slice(end + 1);
            if (line.startsWith('{')) finishHdJob(worker, line);
        }
    });
    const lost = () => {
        if (hdWorker === worker) hdWorker = null;
        if (hdCurrent?.worker === worker) finishHdJob(worker, '{"ok":false,"source":"worker-exit"}');
    };
    worker.on('error', error => {
        if (error.code === 'ENOENT') hdUnavailable = true;
        recordHubError('PREVIEW_HD_WORKER_FAILED', error);
        lost();
    });
    worker.on('exit', lost);
    worker.stdin.on('error', () => {});
    return worker;
}

function finishHdJob(worker, line) {
    const job = hdCurrent;
    if (!job || job.worker !== worker) return;
    clearTimeout(job.timer);
    hdCurrent = null;
    let result = { ok: false, source: 'bad-output' };
    try { result = JSON.parse(line); } catch { /* keep the failure */ }
    // Only a definite "no better source" is remembered; a killed or confused worker is retried later.
    // 只记住确定的“没有更好来源”；进程被杀或输出异常的下次再试。
    const missing = result?.ok === false && result.source === 'no-source';
    const transient = result?.ok !== true && !missing;
    if (missing) {
        try { fs.writeFileSync(job.paths.none, ''); } catch (error) { recordHubError('PREVIEW_HD_MARK_FAILED', error); }
    }
    if (transient) {
        recordHubError('PREVIEW_HD_TRANSIENT', { code: 'HUB_PREVIEW_HD_FAILED' });
        hdTransientFailures.set(job.key, (hdTransientFailures.get(job.key) || 0) + 1);
    } else hdTransientFailures.delete(job.key);
    hdJobs.delete(job.key);
    job.resolve(result?.ok === true);
    pumpHdJobs();
}

function pumpHdJobs() {
    if (hdCurrent || (!hdQueue.length && !hdWarmQueue.length)) return;
    const job = hdQueue.length ? hdQueue.shift() : hdWarmQueue.shift();
    if (hdUnavailable) {
        hdJobs.delete(job.key);
        job.resolve(false);
        return pumpHdJobs();
    }
    try {
        fs.mkdirSync(PREVIEW_HD_DIR, { recursive: true, mode: 0o700 });
        hdWorker ||= startHdWorker();
    } catch (error) {
        recordHubError('PREVIEW_HD_WORKER_FAILED', error);
        hdJobs.delete(job.key);
        job.resolve(false);
        return pumpHdJobs();
    }
    job.worker = hdWorker;
    hdCurrent = job;
    // A stuck decode must not block the queue; the next job starts a new worker.
    // 某张解码卡住不能堵住队列；下一项会重新启动进程。
    job.timer = setTimeout(() => job.worker.kill(), PREVIEW_HD_TIMEOUT_MS);
    job.worker.stdin.write(JSON.stringify({ dir: job.dir, out: job.paths.image }) + '\n');
}

function buildHdPreview(key, dir, paths) {
    if (hdJobs.has(key)) {
        const job = hdJobs.get(key);
        const queued = hdQueue.indexOf(job);
        if (queued > 0) hdQueue.unshift(...hdQueue.splice(queued, 1));
        const warming = hdWarmQueue.indexOf(job);
        if (warming >= 0) hdQueue.unshift(...hdWarmQueue.splice(warming, 1));
        return job.done;
    }
    const job = { key, dir, paths };
    job.done = new Promise(resolve => { job.resolve = resolve; });
    hdJobs.set(key, job);
    // The newest request is what the page is showing; the oldest waiting ones are dropped.
    // 最新请求才是页面正在看的；排队最久的会被丢弃。
    hdQueue.unshift(job);
    while (hdQueue.length > PREVIEW_HD_QUEUE) {
        const dropped = hdQueue.pop();
        hdJobs.delete(dropped.key);
        dropped.resolve(false);
    }
    pumpHdJobs();
    return job.done;
}

function hdWarmEnabled() {
    try { return JSON.parse(fs.readFileSync(PREVIEW_HD_WARM_FILE, 'utf8')).enabled === true; }
    catch (error) { return false; }
}

function setHdWarm(enabled) {
    if (enabled) {
        fs.mkdirSync(PREVIEW_HD_DIR, { recursive: true, mode: 0o700 });
        fs.writeFileSync(PREVIEW_HD_WARM_FILE, JSON.stringify({ enabled: true }));
    } else {
        fs.rmSync(PREVIEW_HD_WARM_FILE, { force: true });
        for (const job of hdWarmQueue.splice(0)) {
            hdJobs.delete(job.key);
            job.resolve(false);
        }
    }
}

function hdCandidates(list) {
    return list.filter(item => PREVIEW_HD_TYPES.has(String(item.type || '').toLowerCase()) && item.hasPreview)
        .map(item => ({ item, paths: hdPaths(item.resourceId, item.previewRevision) }));
}

// Counts the library from disk each time, so progress survives restarts and new wallpapers join the pass.
// 每次都按磁盘统计全库，重启后进度不丢，新加的壁纸也会排进来。
async function hdWarmStatus(enqueue) {
    const list = await scanWallpapers();
    const enabled = hdWarmEnabled();
    let ready = 0;
    let none = 0;
    let skipped = 0;
    const missing = [];
    for (const entry of hdCandidates(list)) {
        if (fs.existsSync(entry.paths.image)) ready++;
        else if (fs.existsSync(entry.paths.none)) none++;
        else if ((hdTransientFailures.get(entry.paths.image) || 0) >= PREVIEW_HD_RETRIES) skipped++;
        else missing.push(entry);
    }
    if (enabled && enqueue && !hdUnavailable) {
        for (const { item, paths } of missing) {
            if (hdJobs.has(paths.image)) continue;
            const job = { key: paths.image, dir: item.dir, paths };
            job.done = new Promise(resolve => { job.resolve = resolve; });
            hdJobs.set(job.key, job);
            hdWarmQueue.push(job);
        }
        pumpHdJobs();
    }
    if (enabled && !missing.length && !hdCurrent) pruneHdCache(list);
    return { enabled, unavailable: hdUnavailable, total: ready + none + skipped + missing.length, ready, none, skipped,
        pending: missing.length, done: !missing.length };
}

// Removes stills of wallpapers that changed or left the library; everything current stays.
// 删除已变化或已移出库的壁纸的高清图；当前的都保留。
function pruneHdCache(list) {
    try {
        const keep = new Set(hdCandidates(list).flatMap(({ paths }) => [paths.image, paths.none]));
        for (const name of fs.readdirSync(PREVIEW_HD_DIR)) {
            const file = path.join(PREVIEW_HD_DIR, name);
            if (/^[0-9a-f]{40}\.(?:jpg|(?:v2\.)?none)$/.test(name) && !keep.has(file)) fs.rmSync(file, { force: true });
        }
    } catch (error) {
        recordHubError('PREVIEW_HD_PRUNE_FAILED', error);
    }
}

async function serveHdPreview(resourceId, revision, context) {
    if (!cachedWallpapers && !previewCatalogItem(resourceId)) await scanWallpapers();
    const selection = previewCatalogItem(resourceId);
    if (!selection) return { status: 404, code: 'HUB_PREVIEW_HD_NONE' };
    if (selection.previewRevision !== revision) return { status: 409, code: 'HUB_SOURCE_CHANGED' };
    if (!PREVIEW_HD_TYPES.has(String(selection.type || '').toLowerCase())) return { status: 404, code: 'HUB_PREVIEW_HD_NONE' };
    const paths = hdPaths(resourceId, revision);
    if (!fs.existsSync(paths.image)) {
        if (fs.existsSync(paths.none)) return { status: 404, code: 'HUB_PREVIEW_HD_NONE' };
        const lookup = await previewLookup();
        const item = await resolveWorkshopResourceAsync(selection, lookup.directories, lookup.roots);
        if (!item) return { status: 409, code: 'HUB_SOURCE_CHANGED' };
        if (context.isClosed()) return {};
        if (!await buildHdPreview(paths.image, item.dir, paths) || !fs.existsSync(paths.image)) {
            return fs.existsSync(paths.none) ? { status: 404, code: 'HUB_PREVIEW_HD_NONE' }
                : { status: 503, code: 'HUB_PREVIEW_HD_FAILED' };
        }
    }
    if (previewCatalogItem(resourceId)?.previewRevision !== revision) return { status: 409, code: 'HUB_SOURCE_CHANGED' };
    return { body: await fs.promises.readFile(paths.image) };
}

// Candidate front ends run on the real Hub only with local scripts; the import map is the one inline script, allowed by hash.
// 候选前端在正式 Hub 上只加载本地脚本；唯一的内联脚本是导入映射，按哈希放行。
const CANDIDATE_DIR = path.join(__dirname, 'design', 'hub-redesign');
const STAGE_PAGE = 'b-select.html';
const STAGE_SCRIPTS = new Set(['stage-entry.js', 'b-select.js', 'shared/kit.js', 'shared/superres.js', 'vendor/three/three.module.js']);
const CANDIDATE_IMPORTS = JSON.stringify({ imports: { three: '/candidates/vendor/three/three.module.js' } });
const CANDIDATE_IMPORT_MAP = /<script type="importmap">[\s\S]*?<\/script>/;
const HUB_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function serveCandidate(res, name) {
    res.setHeader('Cache-Control', 'no-store');
    try {
        if (name === '') {
            res.writeHead(302, { Location: '/candidates/' + STAGE_PAGE });
            res.end();
            return;
        }
        if (name === STAGE_PAGE) {
            const page = fs.readFileSync(path.join(CANDIDATE_DIR, name), 'utf8');
            if (!CANDIDATE_IMPORT_MAP.test(page)) throw Object.assign(new Error('Candidate import map missing'), { code: 'CANDIDATE_PAGE_INVALID' });
            const html = page.replace('<html ', `<html data-install-locale="${installedUiLocale()}" `)
                .replace(CANDIDATE_IMPORT_MAP, `<script src="/hub_i18n.js"></script><script type="importmap">${CANDIDATE_IMPORTS}</script>`);
            const digest = createHash('sha256').update(CANDIDATE_IMPORTS).digest('base64');
            res.setHeader('Content-Security-Policy', HUB_CSP.replace("script-src 'self'", `script-src 'self' 'sha256-${digest}'`));
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(html);
            return;
        }
        if (STAGE_SCRIPTS.has(name)) {
            const content = fs.readFileSync(path.join(CANDIDATE_DIR, ...name.split('/')));
            res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
            res.end(content);
            return;
        }
    } catch (error) {
        if (error.code !== 'ENOENT') recordHubError('CANDIDATE_READ_FAILED', error);
    }
    res.writeHead(404);
    res.end();
}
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
      <span id="applyStatus" role="status" class="text-xs text-slate-300"></span>
      <div id="langSwitch" class="hub-lang" role="radiogroup" data-i18n-aria-label="lang.label" aria-label="界面语言">
        <button type="button" role="radio" data-lang="zh-CN" lang="zh-CN" aria-checked="true">简</button>
        <button type="button" role="radio" data-lang="zh-TW" lang="zh-TW" aria-checked="false" tabindex="-1">繁</button>
        <button type="button" role="radio" data-lang="en" lang="en" aria-checked="false" tabindex="-1">EN</button>
      </div>
      <a href="/candidates/b-select.html" class="text-xs px-3 py-1.5 rounded-lg bg-[#161c2a] hover:bg-[#1f273a] border border-cardBorder text-slate-300 hover:text-white transition" data-i18n="action.candidates">壁纸选关</a>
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
        <span data-preview-error hidden role="status" data-i18n="preview.failed" class="absolute inset-x-3 top-3 text-sm text-slate-200">预览加载失败</span>
        <div class="absolute bottom-2 left-2 right-2 p-2 rounded-xl bg-black/60 backdrop-blur-md border border-white/10 flex items-center justify-between text-xs text-white">
          <span id="drawerTitle" class="font-medium truncate mr-2"></span>
          <span id="drawerTypeBadge" class="px-2 py-0.5 rounded bg-blue-500/30 text-blue-300 font-mono text-[10px]"></span>
        </div>
        <span data-preview-error hidden data-i18n="preview.failed" class="absolute bottom-2 left-2 text-xs text-slate-300">预览加载失败</span>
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
        warmDriveWorker();
        removeLaunchDocuments();
        setInterval(removeLaunchDocuments, 30_000).unref();
        console.log('Antigravity 壁纸控制中心已启动: http://' + HOST + ':' + PORT);
        if (openBrowser) openBrowserOnRequest();
        // A user who turned on 超清 keeps pre-sampling after the Hub restarts.
        // 打开过「超清」的用户，Hub 重启后继续预采样。
        if (hdWarmEnabled()) hdWarmStatus(true).catch(error => recordHubError('PREVIEW_HD_WARM_FAILED', error));
    });
} catch (error) {
    recordHubError('HUB_START_FAILED', error);
    process.exitCode = 1;
}
