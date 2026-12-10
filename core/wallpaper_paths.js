'use strict';

const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { sameFileIdentity } = require('./file_identity');

const WINDOWS = process.platform === 'win32';
const INVALID_NAME = /[\x00-\x1f<>:"|?*]|[. ]$/;
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm']);

function relativeMediaPath(value) {
    if (typeof value !== 'string' || /^[\\/]/.test(value)) return null;
    const parts = value.split(/[\\/]/).filter(part => part && part !== '.');
    if (!parts.length || parts.some(part => INVALID_NAME.test(part) || DEVICE_NAME.test(part))) return null;
    return parts.join(path.sep);
}

function localAbsolutePath(value) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) return null;
    const root = path.parse(value).root;
    if (WINDOWS ? !/^[a-z]:[\\/]$/i.test(root) : !/^\/(?!\/)/.test(value)) return null;
    const suffix = value.slice(root.length);
    const relative = suffix ? relativeMediaPath(suffix) : '';
    return relative === null ? null : path.join(root, relative);
}

const DRIVE_TYPES = Symbol('drive types');
const DRIVE_PROBE_FAILED = Symbol('drive probe failed');
const DRIVE_PROBE_ARGS = ['-NoProfile', '-NonInteractive', '-Command',
    "[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -in 'Fixed','Removable','Ram','CDRom' } | ForEach-Object { $_.Name }"];
const DRIVE_PROBE_OPTIONS = { encoding: 'utf8', windowsHide: true, timeout: 15000 };
let pendingDrives;

function powershellPath() {
    return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function driveTypes(output, error) {
    if (error) {
        const detail = error.code || error.signal;
        console.warn(detail
            ? `[Wallpaper] Could not identify local Windows drives (${detail}).`
            : '[Wallpaper] Could not identify local Windows drives.');
        return { drives: new Set(), failed: true };
    }
    return {
        drives: new Set(output.trim().split(/\r?\n/).map(drive => drive.toUpperCase())),
        failed: false
    };
}

async function prepareLocalLookup() {
    if (!WINDOWS) return new Map();
    if (!pendingDrives) {
        pendingDrives = new Promise(resolve => {
            childProcess.execFile(powershellPath(), DRIVE_PROBE_ARGS, DRIVE_PROBE_OPTIONS,
                (error, stdout) => resolve(driveTypes(stdout, error)));
        }).finally(() => { pendingDrives = undefined; });
    }
    const result = await pendingDrives;
    const directories = new Map([[DRIVE_TYPES, result.drives]]);
    if (result.failed) directories.set(DRIVE_PROBE_FAILED, true);
    return directories;
}

function hasDriveProbeFailed(directories) {
    return Boolean(directories && directories.get(DRIVE_PROBE_FAILED));
}

function isLocalDrive(root, directories) {
    if (!directories.has(DRIVE_TYPES)) {
        try {
            const output = childProcess.execFileSync(powershellPath(), DRIVE_PROBE_ARGS,
                { ...DRIVE_PROBE_OPTIONS, stdio: ['ignore', 'pipe', 'ignore'] });
            const result = driveTypes(output);
            directories.set(DRIVE_TYPES, result.drives);
        } catch (error) {
            const result = driveTypes(null, error);
            directories.set(DRIVE_TYPES, result.drives);
            directories.set(DRIVE_PROBE_FAILED, true);
        }
    }
    return directories.get(DRIVE_TYPES).has(root.toUpperCase());
}

function localEntry(value, type, directories = new Map()) {
    const absolute = localAbsolutePath(value);
    if (!absolute) return null;
    const root = path.parse(absolute).root;
    if (WINDOWS && !isLocalDrive(root, directories)) return null;
    const parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
    let current = root;
    try {
        for (const [index, part] of parts.entries()) {
            const needsDirectory = index < parts.length - 1 || type === 'directory';
            if (WINDOWS) {
                // Directory enumeration identifies all Windows reparse points without opening the child.
                // 枚举目录可以识别 Windows 重解析点，无需打开子路径。
                if (!directories.has(current)) directories.set(current, fs.readdirSync(current, { withFileTypes: true }));
                const entries = directories.get(current);
                const entry = entries.find(item => item.name === part)
                    || entries.find(item => item.name.toLowerCase() === part.toLowerCase());
                if (!entry || !(needsDirectory ? entry.isDirectory() : entry.isFile())) return null;
                current = path.join(current, entry.name);
            } else {
                current = path.join(current, part);
                const stat = fs.lstatSync(current);
                if (!(needsDirectory ? stat.isDirectory() : stat.isFile())) return null;
            }
        }
        const stat = fs.lstatSync(current, { bigint: true });
        if (type === 'directory' ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n) return null;
        return { path: current, stat };
    } catch (error) {
        if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP', 'ENAMETOOLONG', 'EINVAL'].includes(error.code)) return null;
        throw error;
    }
}

function localFile(directory, name, extensions, directories) {
    const relative = relativeMediaPath(name);
    if (!relative || (extensions && !extensions.has(path.extname(relative).toLowerCase()))) return null;
    const base = localAbsolutePath(directory);
    return base ? localEntry(path.join(base, relative), 'file', directories) : null;
}

function openLocalFile(entry) {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
    const fd = fs.openSync(entry.path, flags);
    try {
        const opened = fs.fstatSync(fd, { bigint: true });
        if (!opened.isFile() || opened.nlink !== 1n || !sameFileIdentity(entry.stat, opened)) {
            throw Object.assign(new Error('Wallpaper file changed during validation'), { code: 'ESTALE' });
        }
        return fd;
    } catch (error) {
        fs.closeSync(fd);
        throw error;
    }
}

function readLocalFile(entry, encoding) {
    const fd = openLocalFile(entry);
    try {
        return fs.readFileSync(fd, encoding);
    } finally {
        fs.closeSync(fd);
    }
}

module.exports = {
    IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, localAbsolutePath, localEntry, localFile,
    openLocalFile, readLocalFile, relativeMediaPath, prepareLocalLookup, hasDriveProbeFailed
};
