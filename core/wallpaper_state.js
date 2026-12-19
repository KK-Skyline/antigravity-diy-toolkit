'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { sameFileIdentity } = require('./file_identity');
const { acquireLock, processAlive } = require('./install_lock');
const { DEPLOYMENT_ID, readWallpaperDeployment } = require('./wallpaper_deployment');

const CONFIG_NAME = 'wallpaper_config.json';
const REQUEST_ID = /^[0-9a-f]{64}$/;
const OPERATION_ID = /^[0-9a-f]{32}$/;
const RESOURCE_ID = /^[0-9a-f]{64}$/;
const PRESENTATION_CODE = /^[A-Z][A-Z0-9_]{0,47}$/;
const HISTORY_LIMIT = 32;
const TRANSACTION_ID = /^[1-9]\d*-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const DEFAULTS = {
    enabled: true, workshopId: null, monitor: 'Monitor0', opacity: 0.68, blur: 0,
    brightness: 105, contrast: 110, saturate: 110, darken: 18, flipHorizontal: false, caretColor: '#4f8cff',
    frameRate: 'native'
};
const NUMBER_RANGES = { opacity: [0.15, 1], blur: [0, 25], brightness: [50, 150],
    contrast: [50, 160], saturate: [30, 180], darken: [0, 50] };

// 'native' follows the Wallpaper Engine frame rate of the account; the numbers force that rate.
// 'native' 跟随该账户在 Wallpaper Engine 中的帧率；数字则强制该帧率。
const FRAME_RATES = Object.freeze(['native', 30, 60]);
const isFrameRate = value => FRAME_RATES.includes(value);

function wallpaperSettings(value = {}) {
    const result = { ...DEFAULTS };
    if (typeof value.enabled === 'boolean') result.enabled = value.enabled;
    if (typeof value.flipHorizontal === 'boolean') result.flipHorizontal = value.flipHorizontal;
    if (isFrameRate(value.frameRate)) result.frameRate = value.frameRate;
    if (['string', 'number'].includes(typeof value.workshopId) && /^\d{1,20}$/.test(String(value.workshopId))) {
        result.workshopId = String(value.workshopId);
    }
    if (typeof value.monitor === 'string' && /^[\w -]{1,40}$/.test(value.monitor)) result.monitor = value.monitor;
    for (const key of ['accent', 'caretColor']) {
        if (typeof value[key] === 'string' && /^#[0-9a-f]{6}$/i.test(value[key])) result[key] = value[key];
    }
    for (const [key, [min, max]] of Object.entries(NUMBER_RANGES)) {
        if (typeof value[key] === 'number' && value[key] >= min && value[key] <= max) result[key] = value[key];
    }
    return result;
}

function verifyPrivate(stat, type) {
    const owner = process.geteuid?.();
    if (!(type === 'directory' ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n) ||
        (owner !== undefined && (stat.uid !== BigInt(owner) || (stat.mode & 0o077n)))) {
        throw Object.assign(new Error('Unsafe wallpaper state permissions'), { code: 'WALLPAPER_STATE_PERMISSIONS' });
    }
}

function readObject(file, privateFile) {
    let fd;
    try {
        const visible = fs.lstatSync(file, { bigint: true });
        if (!visible.isFile() || visible.nlink !== 1n) throw new Error('Unsafe wallpaper configuration');
        fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
        const opened = fs.fstatSync(fd, { bigint: true });
        if (!opened.isFile() || opened.nlink !== 1n || !sameFileIdentity(visible, opened)) {
            throw new Error('Wallpaper configuration changed during validation');
        }
        if (privateFile) verifyPrivate(opened, 'file');
        if (opened.size > 1024n * 1024n) throw new Error('Wallpaper configuration is too large');
        let value;
        try { value = JSON.parse(fs.readFileSync(fd, 'utf8')); }
        catch (error) { if (error instanceof SyntaxError) throw new Error('Invalid wallpaper configuration'); throw error; }
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid wallpaper configuration');
        return value;
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

function syncPrivateDirectory(file) {
    if (process.platform === 'win32') return;
    const fd = fs.openSync(file, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function renamePrivateObject(staged, file, wasPublished) {
    const pauses = process.platform === 'win32' ? [15, 30, 60, 120] : [];
    for (let attempt = 0; ; attempt++) {
        try {
            fs.renameSync(staged, file);
            return true;
        } catch (error) {
            if (wasPublished?.()) return false;
            if (!pauses[attempt] || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
            // Retry publication of the same flushed object after a short Windows sharing violation.
            // Windows 短时共享冲突后，重新发布同一份已刷盘的暂存内容。
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauses[attempt]);
        }
    }
}

function writePrivateObject(file, value) {
    const staged = file + '.' + crypto.randomUUID() + '.tmp';
    try {
        fs.writeFileSync(staged, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
        renamePrivateObject(staged, file);
        syncPrivateDirectory(path.dirname(file));
    } finally {
        fs.rmSync(staged, { force: true });
    }
}

function validCandidate(candidate) {
    return typeof candidate?.operationId === 'string' && OPERATION_ID.test(candidate.operationId) &&
        typeof candidate.resourceId === 'string' && RESOURCE_ID.test(candidate.resourceId) &&
        typeof candidate.settings?.workshopId === 'string' && /^\d{1,20}$/.test(candidate.settings.workshopId) &&
        candidate.media?.selectedId === candidate.settings.workshopId &&
        candidate.media?.resourceId === candidate.resourceId;
}

function lastGoodIdentity(media, id) {
    return typeof id === 'string' && /^\d{1,20}$/.test(id) &&
        typeof media?.dir === 'string' && path.isAbsolute(media.dir) && path.basename(media.dir) === id &&
        typeof media.resourceId === 'string' && RESOURCE_ID.test(media.resourceId)
        ? { id, dir: media.dir, resourceId: media.resourceId } : null;
}

function createWallpaperState(runtimeDir, { readDeployment = readWallpaperDeployment } = {}) {
    const directory = path.join(runtimeDir, 'wallpaper');
    const file = path.join(directory, CONFIG_NAME);

    function checkDirectory(create) {
        if (create) fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
        try {
            const root = fs.lstatSync(runtimeDir);
            const owner = process.geteuid?.();
            if (!root.isDirectory() || (owner !== undefined && (root.uid !== owner || (root.mode & 0o022)))) {
                throw new Error('Unsafe runtime state directory');
            }
            if (create) {
                try { fs.mkdirSync(directory, { mode: 0o700 }); }
                catch (error) { if (error.code !== 'EEXIST') throw error; }
            }
            verifyPrivate(fs.lstatSync(directory, { bigint: true }), 'directory');
            return true;
        } catch (error) {
            if (error.code === 'ENOENT' && !create) return false;
            throw error;
        }
    }

    function requestFile(id) {
        if (!REQUEST_ID.test(id)) throw new Error('Invalid Hub configuration request');
        return path.join(directory, 'request-' + id + '.json');
    }

    function applicationFile(scope) {
        if (!RESOURCE_ID.test(scope)) throw new Error('Invalid wallpaper installation scope');
        return path.join(directory, 'apply-' + scope + '.json');
    }

    function applicationFailureFile(scope, id) {
        return path.join(directory, 'apply-failure-' + scope + '-' + id + '.json');
    }

    function presentationFile(scope, id) {
        return path.join(directory, 'presentation-' + scope + '-' + id + '.json');
    }

    function presentationDirectory(scope, id) {
        return path.join(directory, 'presentation-' + scope + '-' + id + '.decision');
    }

    function attemptDirectory(scope, id) {
        return path.join(directory, 'presentation-' + scope + '-' + id + '.attempt');
    }

    const read = () => checkDirectory(false) ? readObject(file, true) : null;

    function readInstallationRecord(resources, value = read()) {
        const scope = installationKey(resources);
        const record = value?.installations?.[scope];
        const id = record?.transaction;
        if (!TRANSACTION_ID.test(id)) return record;
        const pending = pendingConfigPath(resources);
        const marker = readObject(pending, false);
        if (marker?.id !== id && !fs.existsSync(abortedConfigPath(resources, id))) return record;
        const journal = readObject(scopedJournalPath(file, scope, id), true);
        return reconcileInstallation(value, scope, id, journal).installations[scope];
    }

    function readReceipt(scope, id) {
        const valid = receipt => receipt?.scope === scope && receipt.operationId === id &&
            RESOURCE_ID.test(receipt.resourceId) &&
            (receipt.transaction === null || TRANSACTION_ID.test(receipt.transaction)) &&
            (receipt.deploymentId == null || DEPLOYMENT_ID.test(receipt.deploymentId)) &&
            (receipt.status === 'visible' || (receipt.status === 'failed' && PRESENTATION_CODE.test(receipt.code)));
        const invalid = () => Object.assign(new Error('Invalid published wallpaper decision'),
            { code: 'WALLPAPER_DECISION_INVALID' });
        const legacy = readObject(presentationFile(scope, id), true);
        if (legacy) {
            if (!valid(legacy)) throw invalid();
            return legacy;
        }
        const decision = presentationDirectory(scope, id);
        let entry;
        try { entry = fs.lstatSync(decision, { bigint: true }); }
        catch (error) { if (error.code === 'ENOENT') return null; throw error; }
        verifyPrivate(entry, 'directory');
        const receipt = readObject(path.join(decision, 'receipt.json'), true);
        if (!valid(receipt)) throw invalid();
        return receipt;
    }

    function invalidAttempt(cause) {
        return Object.assign(new Error('Invalid durable wallpaper presentation attempt', { cause }),
            { code: 'WALLPAPER_ATTEMPT_INVALID' });
    }

    function readAttemptObject(file) {
        try { return readObject(file, true); }
        catch (error) { if (error.code) throw error; throw invalidAttempt(error); }
    }

    function readAttempt(scope, id) {
        const dir = attemptDirectory(scope, id);
        let entry;
        try { entry = fs.lstatSync(dir, { bigint: true }); }
        catch (error) { if (error.code === 'ENOENT') return null; throw error; }
        verifyPrivate(entry, 'directory');
        const attempt = readAttemptObject(path.join(dir, 'attempt.json'));
        if (!attempt && !fs.existsSync(dir)) return null;
        if (!attempt || attempt.scope !== scope || attempt.operationId !== id ||
            !RESOURCE_ID.test(attempt.resourceId) || !TRANSACTION_ID.test(attempt.transaction) ||
            !DEPLOYMENT_ID.test(attempt.deploymentId) || !OPERATION_ID.test(attempt.runId) ||
            !Number.isSafeInteger(attempt.pid) || attempt.pid <= 0) {
            throw invalidAttempt();
        }
        return attempt;
    }

    function attemptOutcomePath(scope, id) {
        return path.join(attemptDirectory(scope, id), 'settling');
    }

    function readAttemptOutcome(attempt) {
        const dir = attemptOutcomePath(attempt.scope, attempt.operationId);
        let entry;
        try { entry = fs.lstatSync(dir, { bigint: true }); }
        catch (error) { if (error.code === 'ENOENT') return null; throw error; }
        verifyPrivate(entry, 'directory');
        const outcome = readAttemptObject(path.join(dir, 'intent.json'));
        if (!outcome && !fs.existsSync(dir)) return null;
        if (!outcome || outcome.scope !== attempt.scope || !matchesPresentation(attempt, outcome) ||
            attempt.runId !== outcome.runId ||
            (outcome.status !== 'visible' && (outcome.status !== 'failed' || !PRESENTATION_CODE.test(outcome.code)))) {
            throw invalidAttempt();
        }
        return outcome;
    }

    function publishPresentationFile(stagePrefix, filename, target, value, wasPublished) {
        const staged = fs.mkdtempSync(path.join(directory, stagePrefix));
        let primaryError;
        try {
            fs.writeFileSync(path.join(staged, filename), JSON.stringify(value),
                { flag: 'wx', mode: 0o600, flush: true });
            syncPrivateDirectory(staged);
            // A complete, nonempty directory can win the final name once on both Windows and POSIX.
            // 非空且已写完的目录仅能在 Windows 和 POSIX 上争得一次最终名称。
            const committed = renamePrivateObject(staged, target, wasPublished);
            if (committed) syncPrivateDirectory(directory);
            return committed;
        } catch (error) {
            primaryError = error;
            throw error;
        } finally {
            try { fs.rmSync(staged, { recursive: true, force: true }); }
            catch (cleanupError) {
                if (!primaryError) throw cleanupError;
                throw Object.assign(new AggregateError([primaryError, cleanupError],
                    'Wallpaper presentation publication and cleanup failed'), { code: primaryError.code });
            }
        }
    }

    function publishReceipt(scope, value) {
        const id = value.operationId;
        if (readReceipt(scope, id)) return false;
        return publishPresentationFile('.presentation-stage-', 'receipt.json', presentationDirectory(scope, id),
            { ...value, scope }, () => readReceipt(scope, id));
    }

    function matchesPresentation(left, right) {
        return left?.operationId === right.operationId && left.resourceId === right.resourceId &&
            (left.transaction || null) === (right.transaction || null) &&
            (left.deploymentId || null) === (right.deploymentId || null);
    }

    function ownsAttempt(attempt, expected, runId) {
        return Boolean(OPERATION_ID.test(runId) && matchesPresentation(attempt, expected) &&
            attempt.runId === runId && attempt.pid === process.pid);
    }

    function matchingReceipt(receipt, expected) {
        if (!receipt || !matchesPresentation(receipt, expected)) return null;
        return { status: receipt.status, ...(PRESENTATION_CODE.test(receipt.code) ? { code: receipt.code } : {}) };
    }

    function expectedPresentation(record) {
        const candidate = record?.candidate;
        if (!validCandidate(candidate)) return null;
        return { operationId: candidate.operationId, resourceId: candidate.resourceId,
            workshopId: candidate.settings.workshopId, transaction: record.transaction || null,
            deploymentId: record.deploymentId || null };
    }

    function deploymentIssue(resources, record) {
        if (!DEPLOYMENT_ID.test(record?.deploymentId)) return 'WALLPAPER_RUNTIME_UNVERIFIED';
        if (fs.existsSync(path.join(resources, 'app.asar.restore.pending'))) return 'WALLPAPER_RESTORE_PENDING';
        let current;
        try { current = readDeployment(resources); }
        catch (error) {
            if (error.code === 'WALLPAPER_DEPLOYMENT_INVALID') return 'WALLPAPER_RUNTIME_UNVERIFIED';
            throw error;
        }
        if (!current) return 'WALLPAPER_RUNTIME_MISSING';
        if (current.id !== record.deploymentId || current.runtimeKey !== record.runtimeKey) return 'WALLPAPER_DEPLOYMENT_REPLACED';
        return null;
    }

    function readPresentation(resources, scope, record) {
        const expected = expectedPresentation(record);
        if (!expected) return null;
        const receipt = readReceipt(scope, expected.operationId);
        const result = receipt ? matchingReceipt(receipt, expected) || { status: 'failed', code: 'APPLICATION_REPLACED' } : null;
        if (result?.status === 'failed') return { ...expected, ...result };
        const issue = deploymentIssue(resources, record);
        if (issue) return { ...expected, status: 'unavailable', code: issue, wasVisible: result?.status === 'visible' };
        if (result) return { ...expected, ...result };
        let attempt;
        let outcome;
        try {
            attempt = readAttempt(scope, expected.operationId);
            if (attempt) outcome = readAttemptOutcome(attempt);
        }
        catch (error) {
            if (error.code !== 'WALLPAPER_ATTEMPT_INVALID') throw error;
            return { ...expected, status: 'unavailable', code: error.code };
        }
        if (outcome) return { ...expected, status: 'unavailable', code: 'PRESENTATION_OUTCOME_UNCOMMITTED' };
        if (attempt && (!matchesPresentation(attempt, expected) || !processAlive(attempt.pid))) {
            return { ...expected, status: 'unavailable', code: 'PRESENTATION_INTERRUPTED' };
        }
        return { ...expected, status: 'prepared', ...(attempt ? { phase: 'attempt-open' } : {}) };
    }

    function readApplications(scope) {
        const saved = checkDirectory(false) ? readObject(applicationFile(scope), true) : null;
        return Array.isArray(saved?.entries) ? saved.entries : saved ? [saved] : [];
    }

    function matchesFailure(entry, failure) {
        return failure && failure.resourceId === entry.resourceId && failure.requestedAt === entry.requestedAt &&
            PRESENTATION_CODE.test(failure.code);
    }

    function applicationDecision(scope, entry) {
        if (!RESOURCE_ID.test(scope) || !OPERATION_ID.test(entry?.operationId)) return null;
        const receipt = readReceipt(scope, entry.operationId);
        if (!receipt || receipt.resourceId !== entry.resourceId || (entry.transaction && entry.transaction !== receipt.transaction)) return null;
        return { status: receipt.status, ...(receipt.code ? { code: receipt.code } : {}) };
    }

    return {
        file, directory,
        ensure: () => checkDirectory(true),
        exists: () => checkDirectory(false),
        read,
        readInstallation(resources, value = read()) {
            const scope = installationKey(resources);
            const record = readInstallationRecord(resources, value);
            if (!record) return record;
            const presentation = readPresentation(resources, scope, record);
            if (presentation?.status !== 'visible' && !presentation?.wasVisible) {
                const lastGoodResource = record.lastGoodResource === undefined &&
                    record.media?.selectedId === record.settings?.workshopId
                    ? lastGoodIdentity(record.media, record.lastGood) : record.lastGoodResource;
                return { ...record, lastGoodResource, ...(presentation ? { presentation } : {}) };
            }
            const { settings, media } = record.candidate;
            const effectiveOperation = { ...expectedPresentation(record), status: 'visible' };
            return { ...record, settings, media, lastGood: settings.workshopId,
                lastGoodResource: lastGoodIdentity(media, settings.workshopId), effectiveOperation, presentation };
        },
        claimPresentation(resources, expected, runId) {
            if (!OPERATION_ID.test(runId) || !checkDirectory(false)) return false;
            const release = acquireLock(directory);
            try {
                if (fs.existsSync(pendingConfigPath(resources)) ||
                    fs.existsSync(path.join(resources, 'app.asar.restore.pending'))) return false;
                const scope = installationKey(resources);
                const current = readPresentation(resources, scope, readInstallationRecord(resources));
                if (current?.status !== 'prepared' || !matchesPresentation(current, expected)) return false;
                if (readAttempt(scope, expected.operationId)) return false;
                return publishPresentationFile('.attempt-stage-', 'attempt.json', attemptDirectory(scope, expected.operationId),
                    { ...current, scope, runId, pid: process.pid }, () => readAttempt(scope, expected.operationId));
            } finally {
                release();
            }
        },
        holdsPresentationAttempt(resources, expected, runId) {
            if (fs.existsSync(pendingConfigPath(resources)) || !checkDirectory(false)) return false;
            const scope = installationKey(resources);
            const record = readInstallationRecord(resources);
            const current = expectedPresentation(record);
            if (!matchesPresentation(current, expected) || deploymentIssue(resources, record) ||
                readReceipt(scope, expected.operationId)) return false;
            const attempt = readAttempt(scope, expected.operationId);
            return ownsAttempt(attempt, expected, runId) && !readAttemptOutcome(attempt);
        },
        watchPresentationAttempt(resources, expected, changed) {
            const scope = installationKey(resources);
            const id = expected.operationId;
            const entries = new Set([file, presentationFile(scope, id),
                presentationDirectory(scope, id), attemptDirectory(scope, id)].map(name => path.basename(name)));
            return fs.watch(directory, { persistent: false }, (_event, name) => {
                if (!name || entries.has(name)) changed();
            });
        },
        releasePresentation(resources, expected, runId) {
            const scope = installationKey(resources);
            const attempt = readAttempt(scope, expected.operationId);
            if (!ownsAttempt(attempt, expected, runId)) return;
            if (!readReceipt(scope, expected.operationId) && readAttemptOutcome(attempt)) return;
            const dir = attemptDirectory(scope, expected.operationId);
            const retired = dir + '.retired-' + crypto.randomUUID();
            fs.renameSync(dir, retired);
            syncPrivateDirectory(directory);
            fs.rmSync(retired, { recursive: true });
        },
        finishPresentation(resources, expected, status, code, runId) {
            if (!['visible', 'failed'].includes(status) || (status === 'failed' && !PRESENTATION_CODE.test(code))) return false;
            if (!OPERATION_ID.test(expected?.operationId) || !RESOURCE_ID.test(expected?.resourceId) ||
                !checkDirectory(false)) return false;
            const releaseInstall = status === 'visible' ? acquireLock(directory) : null;
            try {
                if (status === 'visible' && (fs.existsSync(pendingConfigPath(resources)) ||
                    fs.existsSync(path.join(resources, 'app.asar.restore.pending')))) return false;
                const scope = installationKey(resources);
                const record = readInstallationRecord(resources);
                const current = expectedPresentation(record);
                if (!current || !matchesPresentation(current, expected) || readReceipt(scope, expected.operationId)) return false;
                if (runId || status === 'visible') {
                    const attempt = readAttempt(scope, expected.operationId);
                    if (!ownsAttempt(attempt, expected, runId) || deploymentIssue(resources, record)) return false;
                    const existing = readAttemptOutcome(attempt);
                    if (existing && (existing.status !== status || existing.code !== code)) return false;
                    if (!existing) {
                        const destination = attemptOutcomePath(scope, expected.operationId);
                        if (!publishPresentationFile('.attempt-stage-', 'intent.json', destination,
                            { ...current, scope, runId, status, code }, () => readAttemptOutcome(attempt))) return false;
                    }
                }
                return publishReceipt(scope, { ...current, status, code });
            } finally {
                releaseInstall?.();
            }
        },
        hasPresentationDecision(scope, id) {
            return RESOURCE_ID.test(scope) && OPERATION_ID.test(id) && checkDirectory(false) &&
                Boolean(readReceipt(scope, id) || readAttempt(scope, id));
        },
        archiveClosedPresentation(resources) {
            const closed = readInstallationRecord(resources)?.closedCandidate;
            if (closed?.status !== 'failed' || !OPERATION_ID.test(closed.operationId) ||
                !RESOURCE_ID.test(closed.resourceId) || !PRESENTATION_CODE.test(closed.code)) return;
            publishReceipt(installationKey(resources), closed);
        },
        applicationDecision,
        readApplication(scope, operationId) {
            const history = readApplications(scope);
            const entry = operationId ? history.find(record => record.operationId === operationId) : history[0];
            if (!OPERATION_ID.test(entry?.operationId)) return null;
            const decision = applicationDecision(scope, entry);
            if (decision) return { ...entry, ...decision };
            const failure = readObject(applicationFailureFile(scope, entry.operationId), true);
            return matchesFailure(entry, failure)
                ? { ...entry, status: 'failed', code: failure.code } : entry;
        },
        failApplication(scope, value) {
            applicationFile(scope);
            if (!OPERATION_ID.test(value.operationId) || !RESOURCE_ID.test(value.resourceId) ||
                !PRESENTATION_CODE.test(value.code)) throw new Error('Invalid failed wallpaper application');
            if (!checkDirectory(false)) return false;
            const entry = readApplications(scope).find(record => record.operationId === value.operationId);
            if (entry?.resourceId !== value.resourceId || entry.status !== 'requested') return false;
            if (matchesFailure(entry, readObject(applicationFailureFile(scope, value.operationId), true))) return true;
            return publishReceipt(scope, { operationId: value.operationId, resourceId: value.resourceId,
                workshopId: entry.workshopId, transaction: null, status: 'failed', code: value.code }) ||
                applicationDecision(scope, entry)?.status === 'failed';
        },
        writeApplication(scope, value, pinned = []) {
            checkDirectory(true);
            const history = readApplications(scope);
            const previous = history.findIndex(entry => entry.operationId === value.operationId);
            if (previous < 0) history.unshift(value);
            else history[previous] = { ...history[previous], ...value };
            const recent = history.slice(0, HISTORY_LIMIT);
            for (const id of pinned) {
                const entry = history.find(entry => entry.operationId === id);
                if (entry && !recent.includes(entry)) recent.push(entry);
            }
            writePrivateObject(applicationFile(scope), { entries: recent });
            const retained = new Set(recent.map(entry => entry.operationId));
            for (const entry of history) {
                if (OPERATION_ID.test(entry.operationId) && !retained.has(entry.operationId)) {
                    try { fs.rmSync(applicationFailureFile(scope, entry.operationId), { force: true }); }
                    catch (error) { console.warn('[Antigravity] Wallpaper history cleanup failed:', error.code || error.name); }
                }
            }
        },
        readLegacy: toolkit => readObject(path.join(toolkit, CONFIG_NAME), false),
        readLegacyLastGood: toolkit => readObject(path.join(toolkit, 'last_good_wallpaper.json'), false),
        createRequest(value) {
            checkDirectory(true);
            const id = crypto.randomBytes(32).toString('hex');
            fs.writeFileSync(requestFile(id), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
            return id;
        },
        readRequest: id => checkDirectory(false) ? readObject(requestFile(id), true) : null,
        removeRequest(id) { if (checkDirectory(false)) fs.rmSync(requestFile(id), { force: true }); }
    };
}

function installationKey(resourcesDir) {
    const resolved = fs.realpathSync.native(resourcesDir);
    return crypto.createHash('sha256').update(process.platform === 'win32' ? resolved.toLowerCase() : resolved).digest('hex');
}

const scopedJournalPath = (file, scope, id) => `${file}.rollback-${scope}-${id}`;
const abortedConfigPath = (resources, id) => path.join(resources, `app.asar.config.aborted-${id}`);
const pendingConfigPath = resources => path.join(resources, 'app.asar.config.pending');

function reconcileInstallation(value, scope, id, journal) {
    if (value?.installations?.[scope]?.transaction !== id) return value;
    if (journal?.scope !== scope || typeof journal.hadConfig !== 'boolean' || typeof journal.original !== 'string') {
        throw new Error('Invalid private ASAR rollback journal');
    }
    const original = Buffer.from(journal.original, 'base64');
    if (crypto.createHash('sha256').update(original).digest('hex') !== journal.originalSha256) {
        throw new Error('Private ASAR config rollback hash mismatch');
    }
    const installations = { ...value.installations };
    if (journal.hadConfig) installations[scope] = JSON.parse(original);
    else delete installations[scope];
    return { ...value, installations };
}

module.exports = { createWallpaperState, installationKey, wallpaperSettings, NUMBER_RANGES, FRAME_RATES, isFrameRate,
    scopedJournalPath, abortedConfigPath, reconcileInstallation, TRANSACTION_ID, OPERATION_ID, RESOURCE_ID };
