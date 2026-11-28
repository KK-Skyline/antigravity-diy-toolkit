'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { sameFileIdentity } = require('./file_identity');

const CONFIG_NAME = 'wallpaper_config.json';
const REQUEST_ID = /^[0-9a-f]{64}$/;
const TRANSACTION_ID = /^[1-9]\d*-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const DEFAULTS = {
    enabled: true, workshopId: null, monitor: 'Monitor0', opacity: 0.68, blur: 0,
    brightness: 105, contrast: 110, saturate: 110, darken: 18, flipHorizontal: false, caretColor: '#4f8cff'
};
const NUMBER_RANGES = { opacity: [0.15, 1], blur: [0, 25], brightness: [50, 150],
    contrast: [50, 160], saturate: [30, 180], darken: [0, 50] };

function wallpaperSettings(value = {}) {
    const result = { ...DEFAULTS };
    if (typeof value.enabled === 'boolean') result.enabled = value.enabled;
    if (typeof value.flipHorizontal === 'boolean') result.flipHorizontal = value.flipHorizontal;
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

function createWallpaperState(runtimeDir) {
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

    const read = () => checkDirectory(false) ? readObject(file, true) : null;
    return {
        file, directory,
        ensure: () => checkDirectory(true),
        exists: () => checkDirectory(false),
        read,
        readInstallation(resources, value = read()) {
            const scope = installationKey(resources);
            const record = value?.installations?.[scope];
            const id = record?.transaction;
            if (!TRANSACTION_ID.test(id) || !fs.existsSync(abortedConfigPath(resources, id))) return record;
            const journal = readObject(scopedJournalPath(file, scope, id), true);
            return reconcileInstallation(value, scope, id, journal).installations[scope];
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

module.exports = { createWallpaperState, installationKey, wallpaperSettings, NUMBER_RANGES,
    scopedJournalPath, abortedConfigPath, reconcileInstallation, TRANSACTION_ID };
