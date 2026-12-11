'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);

function originalPreviewConfiguration(account, displays, projectFile) {
    if (displays !== 1 || typeof account !== 'string' || !account.trim() || account.includes('\0')) {
        throw new Error('Original wallpaper preview requires a Windows account and one display');
    }
    return {
        [account]: { general: {
            user: { monitordetection: 'layoutrelative', language: 'en-us', vdesktopenabled: false, hasshownwelcomedialog: true },
            wallpaperconfig: { layout: 0, selectedwallpapers: {} },
            wallpaperconfigscreensaver: {
                sameaswallpaper: false, layout: 0,
                selectedwallpapers: { MonitorPositionL0T0: { file: projectFile.split(path.sep).join('/') } }
            }
        } }
    };
}

function cleanEngineVersion(bytes) {
    let version;
    try {
        version = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))?.version;
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return null;
    }
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) return null;
    // The engine writes local hardware and compatibility data here after launch.
    // 引擎启动后会在此写入本机硬件与兼容性数据。
    return Buffer.from('{\r\n\t"version" : ' + JSON.stringify(version) + '\r\n}\r\n');
}

async function localOriginalEngine(paths, drives, signal, runtimeFiles) {
    const { localEntryAsync, localFileAsync, readLocalFileAsync, relativeMediaPath, steamLibraryRoots,
        forkLocalLookup, directoryRevision } = paths;
    if (!runtimeFiles?.['wallpaper64.exe'] || !runtimeFiles['version.json']) return null;
    const entries = forkLocalLookup(drives);
    const installations = new Map();
    for (const root of steamLibraryRoots(entries)) {
        signal.throwIfAborted();
        const manifest = await localFileAsync(root, 'steamapps/appmanifest_431960.acf', undefined, entries);
        if (!manifest || manifest.stat.size > 64n * 1024n) continue;
        const fields = [...(await readLocalFileAsync(manifest)).toString('utf8')
            .matchAll(/^\s*"(appid|installdir)"\s*"([^"\r\n]*)"\s*$/gmi)];
        const ids = fields.filter(([, key]) => key.toLowerCase() === 'appid');
        const names = fields.filter(([, key]) => key.toLowerCase() === 'installdir');
        if (ids.length !== 1 || ids[0][2] !== '431960' || names.length !== 1) continue;
        const name = names[0][2];
        if (relativeMediaPath(name) !== name || /[\\/]/.test(name)) continue;
        const declared = await localEntryAsync(path.join(root, 'steamapps', 'common', name), 'directory', entries);
        if (!declared) continue;
        const engine = await localEntryAsync(await fs.promises.realpath(declared.path), 'directory', entries);
        if (!engine || directoryRevision(engine) !== directoryRevision(declared) || installations.has(engine.path)) continue;
        const executable = await localFileAsync(engine.path, 'wallpaper64.exe', undefined, entries);
        const version = await localFileAsync(engine.path, 'version.json', undefined, entries);
        if (!executable || !version || version.stat.size > 64n * 1024n) continue;
        const cleanVersion = cleanEngineVersion(await readLocalFileAsync(version));
        if (cleanVersion && crypto.createHash('sha256').update(cleanVersion).digest('hex') === runtimeFiles['version.json']) {
            installations.set(engine.path, { engine, cleanVersion });
        }
    }
    if (installations.size > 1) throw new Error('Original wallpaper preview found multiple matching Steam installations');
    return installations.values().next().value ?? null;
}

async function stageOriginalPreview(source, runtime, options, paths, signal, runtimeFiles) {
    const { account, displays } = options;
    const { localEntryAsync, fileRevision, directoryRevision, relativeMediaPath, prepareLocalLookup, forkLocalLookup } = paths;
    signal.throwIfAborted();
    const drives = await prepareLocalLookup();
    const directories = forkLocalLookup(drives);

    const parent = await localEntryAsync(runtime, 'directory', directories);
    const project = await localEntryAsync(source.dir, 'directory', directories);
    if (!parent || directoryRevision(project) !== source.directoryRevision) {
        throw new Error('Original wallpaper or private runtime directory changed');
    }
    const installation = await localOriginalEngine(paths, drives, signal, runtimeFiles);
    if (!installation) {
        throw new Error('Original wallpaper preview requires a known local engine build');
    }
    const { engine, cleanVersion } = installation;
    const fromProject = path.relative(project.path, parent.path);
    const fromEngine = path.relative(engine.path, parent.path);
    if ([fromProject, fromEngine].some(relative =>
        !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
        throw new Error('Original wallpaper staging must be outside the selected project and engine directories');
    }
    signal.throwIfAborted();
    const directory = await fs.promises.mkdtemp(path.join(parent.path, 'original-preview-'));
    const created = await fs.promises.lstat(directory, { bigint: true });
    const stagedProject = path.join(directory, 'project');
    const projectFile = path.join(stagedProject, 'project.json');
    const config = path.join(directory, 'config.json');
    const executable = path.join(directory, 'wallpaper64.exe');
    const buffer = Buffer.alloc(256 * 1024);
    const revisions = new Map();

    const remove = async () => {
        const opened = await fs.promises.lstat(directory, { bigint: true });
        if (!opened.isDirectory() || directoryRevision({ stat: opened }) !== directoryRevision({ stat: created })) {
            throw new Error('Original wallpaper staging directory changed before cleanup');
        }
        await fs.promises.rm(directory, { recursive: true });
    };

    async function copyFile(entry, target, expectedHash) {
        const revision = fileRevision(entry);
        const digest = expectedHash && crypto.createHash('sha256');
        const file = await fs.promises.open(entry.path, FILE_FLAGS);
        try {
            const opened = await file.stat({ bigint: true });
            if (!opened.isFile() || opened.nlink !== 1n || fileRevision({ stat: opened }) !== revision) {
                throw new Error('Original wallpaper file changed before staging');
            }
            const destination = await fs.promises.open(target, 'wx', 0o600);
            try {
                for (;;) {
                    signal.throwIfAborted();
                    const { bytesRead } = await file.read(buffer);
                    if (!bytesRead) break;
                    const bytes = buffer.subarray(0, bytesRead);
                    if (digest) digest.update(bytes);
                    await destination.writeFile(bytes);
                }
            } finally {
                await destination.close();
            }
            if (fileRevision({ stat: await file.stat({ bigint: true }) }) !== revision) {
                throw new Error('Original wallpaper file changed during staging');
            }
            if (!digest) revisions.set(entry.path, { type: 'file', revision });
            else if (digest.digest('hex') !== expectedHash) throw new Error('Original wallpaper engine build has changed');
        } finally {
            await file.close();
        }
    }

    async function copyProject(entry, target) {
        signal.throwIfAborted();
        await fs.promises.mkdir(target, { mode: 0o700 });
        revisions.set(entry.path, { type: 'directory', revision: fileRevision(entry) });
        const inputs = await fs.promises.readdir(entry.path, { withFileTypes: true });
        for (const input of inputs) {
            const name = relativeMediaPath(input.name);
            const type = input.isDirectory() ? 'directory' : 'file';
            const child = name && name === input.name &&
                await localEntryAsync(path.join(entry.path, name), type, directories);
            if (!child || !(input.isFile() || input.isDirectory())) throw new Error('Unsafe original wallpaper project entry');
            const output = path.join(target, name);
            if (type === 'directory') await copyProject(child, output);
            else await copyFile(child, output);
        }
    }

    try {
        const settings = originalPreviewConfiguration(account, displays, projectFile);
        await copyProject(project, stagedProject);
        const manifest = path.join(project.path, 'project.json');
        if (revisions.get(manifest)?.revision !== source.manifestRevision || revisions.get(source.entry)?.revision !== source.entryRevision ||
            crypto.createHash('sha256').update(await fs.promises.readFile(projectFile)).digest('hex') !== source.manifestDigest) {
            throw new Error('Staged original wallpaper does not match the selected revision');
        }
        const copied = new Set();
        for (const [name, hash] of Object.entries(runtimeFiles)) {
            signal.throwIfAborted();
            const relative = relativeMediaPath(name);
            const normalized = relative?.split(path.sep).join('/').toLowerCase();
            if (!relative || relative.split(path.sep).join('/') !== name ||
                copied.has(normalized) || normalized === 'config.json' || normalized === 'project' ||
                normalized.startsWith('project/') || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
                throw new Error('Invalid original wallpaper engine inventory');
            }
            copied.add(normalized);
            const destination = path.join(directory, relative);
            if (name === 'version.json') {
                await fs.promises.writeFile(destination, cleanVersion, { flag: 'wx', mode: 0o600, signal });
                continue;
            }
            const component = await localEntryAsync(path.join(engine.path, relative), 'file', directories);
            if (!component) throw new Error('Original wallpaper engine component is missing or unsafe');
            await fs.promises.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
            await copyFile(component, destination, hash);
        }
        const verified = forkLocalLookup(drives);
        for (const [file, { type, revision }] of revisions) {
            signal.throwIfAborted();
            const current = await localEntryAsync(file, type, verified);
            if (fileRevision(current) !== revision) throw new Error('Original wallpaper inputs changed before configuration');
        }
        signal.throwIfAborted();
        await fs.promises.writeFile(config, JSON.stringify(settings), { flag: 'wx', mode: 0o600, signal });
        return { directory, config, projectFile, executable, remove };
    } catch (error) {
        try { await remove(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'Original wallpaper staging failed'); }
        throw error;
    }
}

module.exports = { stageOriginalPreview };
