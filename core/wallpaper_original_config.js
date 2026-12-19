'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function stageError(code, message) {
    return Object.assign(new Error(message), { code });
}

const ENGINE_COPY_WORKERS = 8;
const FILE_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
// Windows can briefly retain handles after the engine exits, so deleting our own stage is bounded and retryable.
// Windows 可能在引擎退出后短暂保留句柄，因此删除自有暂存目录要采用有界重试。
const STAGE_REMOVE_RETRY_MS = Object.freeze([25, 50, 100, 200, 300, 500, 800]);
const STAGE_REMOVE_RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

// The pipeline carries 60 frames per second at most, so a faster engine setting is staged at the ceiling.
// 本通路最多承载每秒 60 帧，因此更高的引擎帧率设置按上限写入。
const FRAME_RATE_CEILING = 60;
const CONFIG_BYTES_LIMIT = 1024n * 1024n;

// 'native' follows the account's own engine setting (the engine decides when it names none); a number forces that rate.
// 'native' 跟随该账户在引擎中的帧率设置（未设置时由引擎决定）；数字则强制该帧率。
function frameRatePlan(frameRate, engineFps) {
    const wanted = frameRate === 'native' ? engineFps : frameRate;
    if (wanted !== undefined && (!Number.isInteger(wanted) || wanted < 1)) {
        throw stageError('ORIGINAL_STAGE_FRAME_RATE', 'Original wallpaper preview has no valid frame rate');
    }
    if (wanted === undefined && frameRate !== 'native') {
        throw stageError('ORIGINAL_STAGE_FRAME_RATE', 'Original wallpaper preview has no valid frame rate');
    }
    const fps = wanted === undefined ? undefined : Math.min(wanted, FRAME_RATE_CEILING);
    return { fps, pipeline: fps ?? FRAME_RATE_CEILING };
}

// The engine's own configuration is only read, never written; anything unreadable counts as "not configured".
// 引擎自己的配置只读不写；无法读取的一律视为"未配置"。
async function engineConfiguredFps(enginePath, account, paths, directories, signal) {
    const { localFileAsync, readLocalFileAsync } = paths;
    for (let attempt = 0; attempt < 3; attempt++) {
        signal.throwIfAborted();
        try {
            const entry = await localFileAsync(enginePath, 'config.json', undefined, directories);
            if (!entry || entry.stat.size > CONFIG_BYTES_LIMIT) return undefined;
            const parsed = JSON.parse((await readLocalFileAsync(entry)).toString('utf8').replace(/^\uFEFF/, ''));
            if (!parsed || typeof parsed !== 'object') return undefined;
            const key = Object.hasOwn(parsed, account) ? account
                : Object.keys(parsed).find(name => name.toLowerCase() === account.toLowerCase());
            const fps = key === undefined ? undefined : parsed[key]?.general?.user?.fps;
            return Number.isInteger(fps) && fps >= 1 && fps <= 1000 ? fps : undefined;
        } catch (error) {
            // The running engine rewrites this file now and then, so a torn read is retried.
            // 运行中的引擎会不时改写此文件，读到不一致时重试。
            if (error?.code === 'ESTALE' && attempt < 2) continue;
            if (error instanceof SyntaxError || error?.code === 'ESTALE') return undefined;
            throw error;
        }
    }
    return undefined;
}

// A high precision timer keeps the engine's own limiter close to the chosen rate (53 to 57 fps at 60 without it, measured).
// 高精度计时器让引擎自己的限速贴近所选帧率（实测 60 帧时未开启仅 53 到 57）。
function originalPreviewConfiguration(account, displays, projectFile, fps) {
    if (displays !== 1 || typeof account !== 'string' || !account.trim() || account.includes('\0')) {
        throw stageError('ORIGINAL_STAGE_ACCOUNT', 'Original wallpaper preview requires a Windows account and one display');
    }
    return {
        [account]: { general: {
            user: { monitordetection: 'layoutrelative', language: 'en-us', vdesktopenabled: false, hasshownwelcomedialog: true,
                highprecisiontimer: true, ...(fps === undefined ? {} : { fps }) },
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

async function localOriginalEngine(paths, drives, signal) {
    const { localEntryAsync, localFileAsync, readLocalFileAsync, relativeMediaPath, steamLibraryRoots,
        forkLocalLookup, directoryRevision } = paths;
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
        // The version file is a sanity check only; trust comes from the signature of the engine's own code.
        // 版本文件只用于合理性检查；信任来自引擎自身代码的签名。
        if (cleanVersion) installations.set(engine.path, { engine, cleanVersion });
    }
    if (installations.size > 1) throw stageError('ORIGINAL_ENGINE_AMBIGUOUS', 'Original wallpaper preview found multiple matching Steam installations');
    return installations.values().next().value ?? null;
}

// Native signature failures keep a stable stage code; only these fixed messages ever reach the log.
// 原生签名校验的失败带有稳定的阶段码；日志里只会出现这些固定文本。
const SIGNATURE_STAGES = new Map([
    ['Original preview engine file is not signed', 'ORIGINAL_ENGINE_UNSIGNED'],
    ['Original preview engine signature is not valid', 'ORIGINAL_ENGINE_SIGNATURE'],
    ['Original preview engine signature was revoked', 'ORIGINAL_ENGINE_REVOKED'],
    ['Original preview engine signer is not allowed', 'ORIGINAL_ENGINE_SIGNER'],
    ['Original preview stage file is unsafe', 'ORIGINAL_ENGINE_COMPONENT']
]);

async function verifySigned(verifier, file, signers) {
    try {
        // The verifier may answer from another thread, so the online revocation lookup never blocks the main thread.
        // 校验器可能在其他线程应答，所以在线吊销查询不会阻塞主线程。
        return await verifier.verifyFile(file, signers);
    } catch (error) {
        const message = typeof error?.message === 'string' ? error.message : '';
        throw Object.assign(new Error(message || 'Original wallpaper engine signature could not be verified', { cause: error }),
            { code: SIGNATURE_STAGES.get(message) ?? 'ORIGINAL_ENGINE_SIGNATURE' });
    }
}

// Unsigned engine files are data the signed engine itself loads in normal desktop use, so they are staged only from the
// same install whose main executable passed verification: regular files, no links, inside the engine root, size-capped.
// 无签名的引擎文件是已签名引擎在日常桌面使用中本就会加载的数据，只从主程序通过校验的同一安装中暂存：普通文件、无链接、位于引擎根目录内、有大小上限。
async function engineComponents(engine, policy, paths, directories, signal) {
    const { localEntryAsync, relativeMediaPath } = paths;
    const { required, optional, trees, excluded, limits } = policy.staged;
    const skipped = excluded.map(name => name.toLowerCase());
    const components = [];
    const seen = new Set();
    let total = 0n;
    const unsafe = () => stageError('ORIGINAL_ENGINE_COMPONENT', 'Original wallpaper engine component is missing or unsafe');
    const add = async relative => {
        const key = relative.toLowerCase();
        if (seen.has(key)) throw unsafe();
        const entry = await localEntryAsync(path.join(engine.path, ...relative.split('/')), 'file', directories);
        if (!entry || entry.stat.size > BigInt(limits.fileBytes) || components.length >= limits.files ||
            (total += entry.stat.size) > BigInt(limits.totalBytes)) throw unsafe();
        seen.add(key);
        components.push({ relative: relative.split('/').join(path.sep), entry });
    };
    const excludedPath = relative => {
        const key = relative.toLowerCase();
        return skipped.some(name => name.endsWith('/') ? key.startsWith(name) || key + '/' === name : key === name);
    };
    const walk = async relative => {
        signal.throwIfAborted();
        for (const child of await fs.promises.readdir(path.join(engine.path, ...relative.split('/')), { withFileTypes: true })) {
            const name = relativeMediaPath(child.name);
            if (!name || name !== child.name) throw unsafe();
            const next = relative + '/' + name;
            if (excludedPath(next)) continue;
            if (child.isDirectory()) await walk(next);
            else if (child.isFile()) await add(next);
            else throw unsafe();
        }
    };
    for (const relative of required) await add(relative);
    for (const relative of optional) {
        if (await localEntryAsync(path.join(engine.path, ...relative.split('/')), 'file', directories)) await add(relative);
    }
    for (const tree of trees) {
        if (!await localEntryAsync(path.join(engine.path, tree), 'directory', directories)) throw unsafe();
        await walk(tree);
    }
    return components;
}

async function stageOriginalPreview(source, runtime, options, paths, signal, trust) {
    const { account, displays } = options;
    const { localEntryAsync, localFileAsync, fileRevision, directoryRevision, relativeMediaPath, prepareLocalLookup, forkLocalLookup } = paths;
    signal.throwIfAborted();
    const drives = await prepareLocalLookup();
    const directories = forkLocalLookup(drives);

    const parent = await localEntryAsync(runtime, 'directory', directories);
    const project = await localEntryAsync(source.dir, 'directory', directories);
    if (!parent || directoryRevision(project) !== source.directoryRevision) {
        throw stageError('ORIGINAL_STAGE_SOURCE_CHANGED', 'Original wallpaper or private runtime directory changed');
    }
    const { policy, verifier } = trust ?? {};
    if (!Array.isArray(policy?.signers) || !policy.signers.length || typeof verifier?.verifyFile !== 'function') {
        throw stageError('ORIGINAL_ENGINE_TRUST', 'Original wallpaper engine trust policy is unavailable');
    }
    const installation = await localOriginalEngine(paths, drives, signal);
    if (!installation) {
        throw stageError('ORIGINAL_ENGINE_UNKNOWN', 'Original wallpaper preview requires a known local engine build');
    }
    const { engine, cleanVersion } = installation;
    const fromProject = path.relative(project.path, parent.path);
    const fromEngine = path.relative(engine.path, parent.path);
    if ([fromProject, fromEngine].some(relative =>
        !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
        throw stageError('ORIGINAL_STAGE_LOCATION', 'Original wallpaper staging must be outside the selected project and engine directories');
    }
    // Nothing is copied from an engine directory whose main executable is not officially signed.
    // 主程序没有通过官方签名校验的引擎目录，不会从中复制任何内容。
    const executableSource = await localFileAsync(engine.path, 'wallpaper64.exe', undefined, directories);
    if (!executableSource) throw stageError('ORIGINAL_ENGINE_COMPONENT', 'Original wallpaper engine component is missing or unsafe');
    const gate = await verifySigned(verifier, executableSource.path, policy.signers);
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
        let opened;
        try { opened = await fs.promises.lstat(directory, { bigint: true }); }
        catch (error) { if (error?.code === 'ENOENT') return; throw error; }
        if (!opened.isDirectory() || directoryRevision({ stat: opened }) !== directoryRevision({ stat: created })) {
            throw stageError('ORIGINAL_STAGE_CLEANUP', 'Original wallpaper staging directory changed before cleanup');
        }
        for (let attempt = 0; ; attempt++) {
            try {
                await fs.promises.rm(directory, { recursive: true });
                return;
            } catch (error) {
                if (error?.code === 'ENOENT') return;
                if (!STAGE_REMOVE_RETRY_CODES.has(error?.code) || attempt >= STAGE_REMOVE_RETRY_MS.length) {
                    throw Object.assign(stageError('ORIGINAL_STAGE_CLEANUP', 'Original wallpaper staging files could not be removed'), { cause: error });
                }
                await new Promise(resolve => setTimeout(resolve, STAGE_REMOVE_RETRY_MS[attempt]));
            }
        }
    };

    async function copyFile(entry, target, scratch = buffer, track = true) {
        const revision = fileRevision(entry);
        const file = await fs.promises.open(entry.path, FILE_FLAGS);
        try {
            const opened = await file.stat({ bigint: true });
            if (!opened.isFile() || opened.nlink !== 1n || fileRevision({ stat: opened }) !== revision) {
                throw stageError('ORIGINAL_STAGE_INPUT_CHANGED', 'Original wallpaper file changed before staging');
            }
            const destination = await fs.promises.open(target, 'wx', 0o600);
            try {
                for (;;) {
                    signal.throwIfAborted();
                    const { bytesRead } = await file.read(scratch);
                    if (!bytesRead) break;
                    const bytes = scratch.subarray(0, bytesRead);
                    await destination.writeFile(bytes);
                }
            } finally {
                await destination.close();
            }
            if (fileRevision({ stat: await file.stat({ bigint: true }) }) !== revision) {
                throw stageError('ORIGINAL_STAGE_INPUT_CHANGED', 'Original wallpaper file changed during staging');
            }
            if (track) revisions.set(entry.path, { type: 'file', revision });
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
            if (!child || !(input.isFile() || input.isDirectory())) throw stageError('ORIGINAL_STAGE_PROJECT_UNSAFE', 'Unsafe original wallpaper project entry');
            const output = path.join(target, name);
            if (type === 'directory') await copyProject(child, output);
            else await copyFile(child, output);
        }
    }

    try {
        const plan = frameRatePlan(options.frameRate ?? 'native',
            options.frameRate === undefined || options.frameRate === 'native'
                ? await engineConfiguredFps(engine.path, account, paths, directories, signal) : undefined);
        const settings = originalPreviewConfiguration(account, displays, projectFile, plan.fps);
        await copyProject(project, stagedProject);
        const manifest = path.join(project.path, 'project.json');
        if (revisions.get(manifest)?.revision !== source.manifestRevision || revisions.get(source.entry)?.revision !== source.entryRevision ||
            crypto.createHash('sha256').update(await fs.promises.readFile(projectFile)).digest('hex') !== source.manifestDigest) {
            throw stageError('ORIGINAL_STAGE_MISMATCH', 'Staged original wallpaper does not match the selected revision');
        }
        const components = await engineComponents(engine, policy, paths, directories, signal);
        await fs.promises.writeFile(path.join(directory, 'version.json'), cleanVersion, { flag: 'wx', mode: 0o600, signal });
        // The engine holds thousands of small files, so a few workers copy them at once; each one owns its read buffer.
        // 引擎含数千个小文件，所以由少量工作线程并行复制，各自持有读取缓冲区。
        let next = 0;
        let failure;
        const worker = async () => {
            const scratch = Buffer.alloc(256 * 1024);
            while (failure === undefined && next < components.length) {
                const { relative, entry } = components[next++];
                try {
                    signal.throwIfAborted();
                    const destination = path.join(directory, relative);
                    await fs.promises.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
                    await copyFile(entry, destination, scratch, false);
                } catch (error) {
                    failure ??= { error };
                }
            }
        };
        // Every worker settles before cleanup can remove the directory they are writing into.
        // 所有工作线程结束后才允许清理，避免清理时仍有文件在写入。
        await Promise.all(Array.from({ length: Math.min(ENGINE_COPY_WORKERS, components.length) }, worker));
        if (failure) throw failure.error;
        const verified = forkLocalLookup(drives);
        for (const [file, { type, revision }] of revisions) {
            signal.throwIfAborted();
            const current = await localEntryAsync(file, type, verified);
            if (fileRevision(current) !== revision) throw stageError('ORIGINAL_STAGE_INPUT_CHANGED', 'Original wallpaper inputs changed before configuration');
        }
        signal.throwIfAborted();
        await fs.promises.writeFile(config, JSON.stringify(settings), { flag: 'wx', mode: 0o600, signal });
        return { directory, config, projectFile, executable, frameRate: plan.pipeline, engineFrameRate: plan.fps, signers: policy.signers,
            revocationUnchecked: gate?.revocationChecked === false, remove };
    } catch (error) {
        try { await remove(); } catch (cleanup) { throw Object.assign(new AggregateError([error, cleanup], 'Original wallpaper staging failed'), { code: 'ORIGINAL_STAGE_CLEANUP' }); }
        throw error;
    }
}

module.exports = { stageOriginalPreview, engineComponents, verifySigned, originalPreviewConfiguration, frameRatePlan, engineConfiguredFps, FRAME_RATE_CEILING };
