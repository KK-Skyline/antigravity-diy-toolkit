'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const childProcess = require('node:child_process');
const readline = require('node:readline');
const { promisify } = require('node:util');
const { sameFileIdentity } = require('./file_identity');

const WINDOWS = process.platform === 'win32';
const INVALID_NAME = /[\x00-\x1f<>:"|?*]|[. ]$/;
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm']);
const INACCESSIBLE_PATH = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP', 'ENAMETOOLONG', 'EINVAL']);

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
    return relative === null ? null : path.join(WINDOWS ? root.toUpperCase() : root, relative);
}

const DRIVE_TYPES = Symbol('drive types');
const DRIVE_PROBE_FAILED = Symbol('drive probe failed');
const STEAM_PATH = Symbol('Steam path');
const PENDING_DIRECTORY_READS = Symbol('pending directory reads');
const POWERSHELL_ARGS = ['-NoProfile', '-NonInteractive', '-Command'];
const LOCAL_DRIVES = "[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -in 'Fixed','Removable','Ram','CDRom' }";
const DRIVE_PROBE_ARGS = [...POWERSHELL_ARGS, LOCAL_DRIVES + ' | ForEach-Object { $_.Name }'];
const DRIVE_PROBE_TIMEOUT = 15000;
const DRIVE_PROBE_IDLE = 30000;
const DRIVE_PROBE_OPTIONS = { encoding: 'utf8', windowsHide: true, timeout: DRIVE_PROBE_TIMEOUT };
let pendingDrives;
let driveWorker;
const directoryNameIndexes = new WeakMap();

function findDirectoryEntry(entries, name) {
    const foldedName = name.toLowerCase();
    if (entries.length < 32) {
        return entries.find(entry => entry.name === name)
            || entries.find(entry => entry.name.toLowerCase() === foldedName);
    }
    let index = directoryNameIndexes.get(entries);
    if (!index) {
        index = { exact: new Map(), folded: new Map() };
        for (const entry of entries) {
            index.exact.set(entry.name, entry);
            const folded = entry.name.toLowerCase();
            if (!index.folded.has(folded)) index.folded.set(folded, entry);
        }
        directoryNameIndexes.set(entries, index);
    }
    return index.exact.get(name) || index.folded.get(foldedName);
}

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
    const drives = new Set(output.trim().split(/\r?\n/).filter(Boolean).map(driveKey));
    return { drives, failed: false };
}

function stopDriveWorker(worker, error) {
    if (driveWorker !== worker) return;
    driveWorker = undefined;
    clearTimeout(worker.timer);
    process.removeListener('exit', worker.onExit);
    worker.lines.close();
    worker.child.kill();
    worker.reply?.(error);
}

function startDriveWorker() {
    // Classify on each command so a completed probe cannot outlive a drive remapping.
    // 每条命令重新分类，已完成的探测结果不会在驱动器重映射后继续使用。
    const script = "$ErrorActionPreference = 'Stop'; while ($null -ne ($line = [Console]::ReadLine())) { " +
        "if ($line -ne 'classify') { exit 2 }; $drives = " + LOCAL_DRIVES +
        ' | ForEach-Object { $_.Name.Substring(0,1) }; ' +
        "$steam = ''; try { $value = [Microsoft.Win32.Registry]::GetValue('HKEY_CURRENT_USER\\Software\\Valve\\Steam', 'SteamPath', $null); " +
        'if ($value -is [string]) { $steam = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($value)) } ' +
        "} catch { $steam = '!' }; [Console]::WriteLine((-join $drives) + '|' + $steam) }";
    // Windows locks the working directory until the resident worker exits, sometimes after the Hub.
    // Windows 会锁定工作目录直到常驻进程退出，而它可能比 Hub 更晚退出。
    const shell = powershellPath();
    const child = childProcess.spawn(shell, [...POWERSHELL_ARGS, script], {
        cwd: path.dirname(shell), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
    });
    const lines = readline.createInterface({ input: child.stdout });
    child.unref();
    child.stdin.unref?.();
    child.stdout.unref?.();
    const worker = { child, lines, timer: null, reply: null, onExit: () => child.kill() };
    const fail = error => stopDriveWorker(worker, error);
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    lines.on('error', fail);
    child.once('exit', () => fail(new Error('Drive classification process exited')));
    lines.on('line', line => {
        const result = /^([a-z]{0,26})(?:\|(!|[a-z0-9+/]*={0,2}))?$/i.exec(line);
        if (!worker.reply || !result) {
            fail(new Error('Invalid drive classification response'));
            return;
        }
        const [, letters, encoded] = result;
        const pathUnavailable = encoded === undefined || encoded === '!';
        const steamPath = pathUnavailable ? undefined
            : localAbsolutePath(Buffer.from(encoded, 'base64').toString('utf16le').trim());
        const drives = new Set(Array.from(letters, letter => letter.toUpperCase() + ':\\'));
        worker.reply(null, { drives, steamPath });
    });
    process.once('exit', worker.onExit);
    return worker;
}

function warmDriveWorker() {
    if (!WINDOWS || driveWorker) return;
    const worker = driveWorker = startDriveWorker();
    worker.timer = setTimeout(() => stopDriveWorker(worker), DRIVE_PROBE_IDLE);
    worker.timer.unref();
}

function probeLocalDrives() {
    const startedAt = process.hrtime.bigint();
    return new Promise((resolve, reject) => {
        const worker = driveWorker ||= startDriveWorker();
        clearTimeout(worker.timer);
        worker.reply = (error, drives) => {
            clearTimeout(worker.timer);
            worker.reply = null;
            if (error) {
                reject(error);
                return;
            }
            worker.timer = setTimeout(() => stopDriveWorker(worker), DRIVE_PROBE_IDLE);
            worker.timer.unref();
            resolve(drives);
        };
        worker.timer = setTimeout(() => stopDriveWorker(worker, new Error('Drive classification timed out')),
            DRIVE_PROBE_TIMEOUT);
        worker.child.stdin.write('classify\n');
    }).catch(() => {
        const elapsedMs = Number((process.hrtime.bigint() - startedAt) / 1_000_000n);
        const timeout = DRIVE_PROBE_TIMEOUT - elapsedMs;
        if (timeout <= 0) return driveTypes(null, { code: 'ETIMEDOUT' });
        console.warn('[Wallpaper] Resident drive classification failed; retrying once.');
        return new Promise(resolve => {
            childProcess.execFile(powershellPath(), DRIVE_PROBE_ARGS, { ...DRIVE_PROBE_OPTIONS, timeout },
                (fallbackError, stdout) => resolve(driveTypes(stdout, fallbackError)));
        });
    });
}

async function prepareLocalLookup() {
    if (!WINDOWS) return new Map();
    if (!pendingDrives) {
        pendingDrives = probeLocalDrives().finally(() => { pendingDrives = undefined; });
    }
    const { drives, steamPath, failed } = await pendingDrives;
    const lookup = new Map([[DRIVE_TYPES, drives]]);
    if (steamPath !== undefined) lookup.set(STEAM_PATH, steamPath);
    if (failed) lookup.set(DRIVE_PROBE_FAILED, true);
    return lookup;
}

function hasDriveProbeFailed(lookup) {
    return Boolean(lookup?.get(DRIVE_PROBE_FAILED));
}

function steamPathFromLookup(lookup) {
    return lookup.get(STEAM_PATH);
}

function parseLibraryFolders(vdfPath, directories, parsedFiles) {
    const vdf = localEntry(vdfPath, 'file', directories);
    if (!vdf || parsedFiles.has(vdf.path)) return [];
    try {
        const text = readLocalFile(vdf, 'utf8');
        parsedFiles.add(vdf.path);
        return Array.from(text.matchAll(/^\s*"path"\s+"([^"\r\n]+)"\s*$/gm), match =>
            match[1].replace(/\\\\/g, '\\'));
    } catch (error) {
        console.warn('[Wallpaper] Steam library list could not be read:', error.code || error.name);
        return [];
    }
}

function steamInstallations(steamRoot) {
    const commonRoots = process.platform === 'win32' ? [
        'E:/SteamLibrary',
        'C:/Program Files (x86)/Steam',
        'C:/Program Files/Steam',
        'C:/SteamLibrary',
        'D:/SteamLibrary',
        'D:/Steam',
        'F:/SteamLibrary',
        'G:/SteamLibrary'
    ] : process.platform === 'darwin' ? [path.join(os.homedir(), 'Library/Application Support/Steam')]
        : [path.join(os.homedir(), '.local/share/Steam'), path.join(os.homedir(), '.steam/steam')];
    return new Set(steamRoot ? [steamRoot, ...commonRoots] : commonRoots);
}

function steamLibraryRoots(directories, installations = steamInstallations(steamPathFromLookup(directories))) {
    const candidates = new Set();
    const parsedFiles = new Set();
    for (const root of installations) {
        candidates.add(root);
        for (const library of parseLibraryFolders(path.join(root, 'steamapps', 'libraryfolders.vdf'), directories, parsedFiles)) {
            candidates.add(library);
        }
    }
    return [...candidates];
}

function driveKey(value) {
    // path.parse keeps the separator style of its input, so E:/SteamLibrary and E:\ must share one key.
    // path.parse 保留输入的斜杠风格，因此 E:/SteamLibrary 与 E:\ 必须归一成同一个键。
    return path.win32.parse(String(value).trim()).root.replaceAll('/', '\\').toUpperCase();
}

function isLocalDrive(root, directories) {
    if (!directories.has(DRIVE_TYPES)) {
        let result;
        try {
            const output = childProcess.execFileSync(powershellPath(), DRIVE_PROBE_ARGS,
                { ...DRIVE_PROBE_OPTIONS, stdio: ['ignore', 'pipe', 'ignore'] });
            result = driveTypes(output);
        } catch (error) {
            result = driveTypes(null, error);
        }
        directories.set(DRIVE_TYPES, result.drives);
        if (result.failed) directories.set(DRIVE_PROBE_FAILED, true);
    }
    return directories.get(DRIVE_TYPES).has(driveKey(root));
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
                const entry = findDirectoryEntry(entries, part);
                if (!entry || !(needsDirectory ? entry.isDirectory() : entry.isFile())) return null;
                current = path.join(current, entry.name);
            } else {
                current = path.join(current, part);
                const stat = fs.lstatSync(current);
                if (!(needsDirectory ? stat.isDirectory() : stat.isFile())) return null;
            }
        }
        const stat = fs.lstatSync(current, { bigint: true });
        return checkedLocalEntry(current, type, stat);
    } catch (error) {
        if (INACCESSIBLE_PATH.has(error.code)) return null;
        throw error;
    }
}

function checkedLocalEntry(value, type, stat) {
    if (type === 'directory' ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n) return null;
    return { path: value, stat };
}

function forkLocalLookup(lookup, pendingReads) {
    const directories = new Map(lookup);
    if (pendingReads) directories.set(PENDING_DIRECTORY_READS, pendingReads);
    return directories;
}

async function readLocalDirectory(directory, pendingReads) {
    const pending = pendingReads?.get(directory);
    if (pending) return pending;
    const read = fs.promises.readdir(directory, { withFileTypes: true });
    if (!pendingReads) return read;
    pendingReads.set(directory, read);
    try {
        return await read;
    } finally {
        pendingReads.delete(directory);
    }
}

async function localEntryAsync(value, type, directories) {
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
                if (!directories.has(current)) {
                    const entries = await readLocalDirectory(current, directories.get(PENDING_DIRECTORY_READS));
                    directories.set(current, entries);
                }
                const entry = findDirectoryEntry(directories.get(current), part);
                if (!entry || !(needsDirectory ? entry.isDirectory() : entry.isFile())) return null;
                current = path.join(current, entry.name);
            } else {
                current = path.join(current, part);
                const stat = await fs.promises.lstat(current);
                if (!(needsDirectory ? stat.isDirectory() : stat.isFile())) return null;
            }
        }
        const stat = await fs.promises.lstat(current, { bigint: true });
        return checkedLocalEntry(current, type, stat);
    } catch (error) {
        if (INACCESSIBLE_PATH.has(error.code)) return null;
        throw error;
    }
}

function localFilePath(directory, name, extensions) {
    const relative = relativeMediaPath(name);
    if (!relative || (extensions && !extensions.has(path.extname(relative).toLowerCase()))) return null;
    const base = localAbsolutePath(directory);
    return base ? path.join(base, relative) : null;
}

function localFile(directory, name, extensions, directories) {
    const file = localFilePath(directory, name, extensions);
    return file ? localEntry(file, 'file', directories) : null;
}

async function localFileAsync(directory, name, extensions, directories) {
    const file = localFilePath(directory, name, extensions);
    return file ? localEntryAsync(file, 'file', directories) : null;
}

const LOCAL_FILE_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);

function checkOpenedFile(entry, opened) {
    if (!opened.isFile() || opened.nlink !== 1n || !sameFileIdentity(entry.stat, opened)) {
        throw Object.assign(new Error('Wallpaper file changed during validation'), { code: 'ESTALE' });
    }
}

function openLocalFile(entry) {
    const fd = fs.openSync(entry.path, LOCAL_FILE_FLAGS);
    try {
        checkOpenedFile(entry, fs.fstatSync(fd, { bigint: true }));
        return fd;
    } catch (error) {
        fs.closeSync(fd);
        throw error;
    }
}

const openNumericFile = promisify(fs.open);

async function openLocalFileAsync(entry) {
    const fd = await openNumericFile(entry.path, LOCAL_FILE_FLAGS);
    try {
        checkOpenedFile(entry, fs.fstatSync(fd, { bigint: true }));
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

async function readLocalFileAsync(entry) {
    const file = await fs.promises.open(entry.path, LOCAL_FILE_FLAGS);
    try {
        const start = await file.stat({ bigint: true });
        checkOpenedFile(entry, start);
        const bytes = await file.readFile();
        const end = await file.stat({ bigint: true });
        checkOpenedFile(entry, end);
        if (start.size !== end.size || start.mtimeNs !== end.mtimeNs || start.ctimeNs !== end.ctimeNs) {
            throw Object.assign(new Error('Wallpaper file changed during read'), { code: 'ESTALE' });
        }
        return bytes;
    } finally {
        await file.close();
    }
}

function fileRevision(entry) {
    if (!entry) return null;
    const { dev, ino, birthtimeNs, mtimeNs, ctimeNs, size } = entry.stat;
    return [WINDOWS ? '' : dev, ino, birthtimeNs, mtimeNs, ctimeNs, size].map(String).join(':');
}

function directoryRevision(entry) {
    if (!entry) return null;
    const { dev, ino, birthtimeNs } = entry.stat;
    // Windows Node 22.12 records a zero device ID for path stats while Electron may fill it.
    // Windows Node 22.12 的路径 stat 卷标识为零，而 Electron 可能返回实际值。
    return [WINDOWS ? '' : dev, ino, birthtimeNs].map(String).join(':');
}

function workshopResourceId(dir, revisions, type, entryName) {
    return crypto.createHash('sha256').update(JSON.stringify([dir, revisions, type, entryName])).digest('hex');
}

module.exports = {
    workshopResourceId,
    IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, localAbsolutePath, localEntry, localFile,
    localEntryAsync, localFileAsync, openLocalFile, openLocalFileAsync, readLocalFile, readLocalFileAsync,
    relativeMediaPath, prepareLocalLookup, forkLocalLookup, powershellPath, fileRevision, directoryRevision, steamPathFromLookup, steamInstallations, steamLibraryRoots, warmDriveWorker, hasDriveProbeFailed
};
