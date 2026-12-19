'use strict';

const path = require('node:path');
const { createHash } = require('node:crypto');
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const { sameFileIdentity } = require('./file_identity');

const DEPLOYMENT_FILE = 'agWallpaperDeployment.json';
const DEPLOYMENT_ID = /^[0-9a-f]{32}$/;
const RUNTIME_KEY = /^[0-9a-f]{64}$/;
const ORIGINAL_PROVIDER = 'agWallpaperOriginalProvider.js';
const ORIGINAL_SESSION = 'agWallpaperOriginalSession.js';
const ORIGINAL_CONFIG = 'agWallpaperOriginalConfig.js';
const ORIGINAL_RUNTIME = 'agWallpaperOriginalRuntime.js';
const ORIGINAL_NATIVE = 'agWallpaperOriginalNative.js';
const ORIGINAL_CAPTURE_BINARY = 'agWallpaperOriginalCapture.node';
const ORIGINAL_CAPTURE_SUPPORT = Object.freeze(['wallpaper_original_gpu.js', 'wallpaper_original_windows.js']);
const MAX_HEADER_BYTES = 16 * 1024 * 1024;
const MAX_RUNTIME_ENTRY_BYTES = 32 * 1024 * 1024;
const runtimeKeyEntries = ['main.js', 'agWallpaperVideo.js', 'utils.js', 'authBootstrap.js', 'preload.js',
    'agWallpaperState.js', 'agWallpaperPaths.js', 'agWallpaperHubSession.js', 'install_lock.js', 'file_identity.js',
    'wallpaper_deployment.js'];
const versions = new Map();

function parseDeployment(text) {
    try {
        const value = JSON.parse(text);
        return value?.version === 1 && DEPLOYMENT_ID.test(value.id) && RUNTIME_KEY.test(value.runtimeKey)
            ? { id: value.id, runtimeKey: value.runtimeKey } : null;
    } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
    }
}

function readBytes(fd, size, position) {
    const bytes = Buffer.alloc(size);
    for (let offset = 0; offset < size;) {
        const read = fs.readSync(fd, bytes, offset, size - offset, position + offset);
        if (!read) throw invalidArchive();
        offset += read;
    }
    return bytes;
}

function invalidArchive() {
    return Object.assign(new Error('Invalid live ASAR deployment entry'), { code: 'WALLPAPER_DEPLOYMENT_INVALID' });
}

function revision(stat) {
    return [stat.ino, stat.birthtimeNs, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

function packageUsesWallpaperEntry(text) {
    try {
        const main = JSON.parse(text)?.main;
        return typeof main === 'string' && /^(?:\.\/)?dist\/main(?:\.js)?$/.test(main);
    } catch (error) {
        if (error instanceof SyntaxError) return false;
        throw error;
    }
}

function wallpaperRuntimeKey(read, legacy = false) {
    const entries = (legacy ? runtimeKeyEntries.slice(0, -1) : runtimeKeyEntries).map(name => read(name));
    const provider = read(ORIGINAL_PROVIDER);
    const session = read(ORIGINAL_SESSION);
    const originalConfig = read(ORIGINAL_CONFIG);
    const originalRuntime = read(ORIGINAL_RUNTIME);
    const originalNative = read(ORIGINAL_NATIVE);
    if (provider || session || originalConfig || originalRuntime || originalNative) entries.push(provider, session);
    if (originalConfig || originalRuntime || originalNative) entries.push(originalConfig);
    if (originalRuntime || originalNative) entries.push(originalRuntime);
    if (originalNative) entries.push(originalNative);
    const originalCapture = read(ORIGINAL_CAPTURE_BINARY, 'base64');
    if (originalCapture) entries.push(ORIGINAL_CAPTURE_BINARY, originalCapture);
    const support = ORIGINAL_CAPTURE_SUPPORT.map(name => read(name));
    if (support.some(Boolean)) entries.push(...ORIGINAL_CAPTURE_SUPPORT, ...support);
    return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

function readPackedEntry(fd, entry, dataStart, size, maxEntrySize, encoding = 'utf8') {
    if (!entry) return '';
    const position = Number(entry.offset) + dataStart;
    if (entry.link || entry.unpacked || !/^\d+$/.test(entry.offset) || !Number.isSafeInteger(position) ||
        !Number.isSafeInteger(entry.size) || entry.size < (encoding === 'base64' ? 1 : 0) || entry.size > maxEntrySize ||
        BigInt(position) + BigInt(entry.size) > size) throw invalidArchive();
    return readBytes(fd, entry.size, position).toString(encoding);
}

function readArchiveDeployment(archive, verifyRuntime = false) {
    let visible;
    try { visible = fs.lstatSync(archive, { bigint: true }); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (!visible.isFile()) throw invalidArchive();
    const stamp = revision(visible);
    const cached = versions.get(archive);
    if (cached?.stamp === stamp && (!verifyRuntime || cached.verified !== undefined)) {
        return verifyRuntime ? cached.verified : cached.deployment;
    }
    const fd = fs.openSync(archive, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    let deployment = null;
    let verified;
    try {
        const opened = fs.fstatSync(fd, { bigint: true });
        if (!sameFileIdentity(visible, opened) || revision(opened) !== stamp) throw invalidArchive();
        const prefix = readBytes(fd, 16, 0);
        const headerSize = prefix.readUInt32LE(4);
        const payloadSize = prefix.readUInt32LE(8);
        const textSize = prefix.readUInt32LE(12);
        const dataStart = 8 + headerSize;
        if (prefix.readUInt32LE(0) !== 4 || headerSize > MAX_HEADER_BYTES ||
            payloadSize !== 4 + Math.ceil(textSize / 4) * 4 || headerSize !== payloadSize + 4 ||
            BigInt(dataStart) > opened.size) throw invalidArchive();
        let header;
        try { header = JSON.parse(readBytes(fd, textSize, 16).toString('utf8')); }
        catch (error) { if (error instanceof SyntaxError) throw invalidArchive(); throw error; }
        const entry = header?.files?.dist?.files?.[DEPLOYMENT_FILE];
        if (entry) {
            deployment = parseDeployment(readPackedEntry(fd, entry, dataStart, opened.size, 1024));
            if (!deployment) throw invalidArchive();
        }
        if (verifyRuntime) {
            const read = (entry, encoding) => readPackedEntry(fd, entry, dataStart, opened.size, MAX_RUNTIME_ENTRY_BYTES, encoding);
            const packageMain = deployment && packageUsesWallpaperEntry(read(header.files['package.json']));
            const bundleMatches = packageMain && deployment.runtimeKey ===
                wallpaperRuntimeKey((name, encoding) => read(header.files.dist.files[name], encoding));
            verified = bundleMatches ? deployment : null;
        }
        if (revision(fs.fstatSync(fd, { bigint: true })) !== stamp ||
            revision(fs.lstatSync(archive, { bigint: true })) !== stamp) throw invalidArchive();
    } finally {
        fs.closeSync(fd);
    }
    if (versions.size >= 16) versions.clear();
    versions.set(archive, { stamp, deployment, verified });
    return verifyRuntime ? verified : deployment;
}

const readWallpaperDeployment = resourcesDir => readArchiveDeployment(path.join(resourcesDir, 'app.asar'));
const readAvailableWallpaperDeployment = resourcesDir => {
    if (fs.existsSync(path.join(resourcesDir, 'app.asar.restore.pending'))) return null;
    return readArchiveDeployment(path.join(resourcesDir, 'app.asar'), true);
};

module.exports = { DEPLOYMENT_FILE, DEPLOYMENT_ID, ORIGINAL_CAPTURE_BINARY, ORIGINAL_CAPTURE_SUPPORT,
    parseDeployment, packageUsesWallpaperEntry, wallpaperRuntimeKey,
    readArchiveDeployment, readWallpaperDeployment, readAvailableWallpaperDeployment };
