import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import reader from '../wallpaper_engine_reader.js';
import paths from '../core/wallpaper_paths.js';
import stateModule from '../core/wallpaper_state.js';
import session from '../core/wallpaper_original_session.js';
import config from '../core/wallpaper_original_config.js';
import provider from '../core/wallpaper_original_provider.js';

const { openOriginalSession, sendOriginalTexture, startOriginalTextureSource } = session;
const source = Object.freeze({ resourceId: 'a'.repeat(64), projectType: 'scene', originalEntry: 'scene.pkg' });

const scope = (attempt = 'a') => ({
    installation: 'i', deploymentId: 'd', operationId: 'o', resourceId: source.resourceId, attempt, view: {}, frame: {}
});
const deferred = () => Promise.withResolvers();
const turn = () => new Promise(resolve => setImmediate(resolve));

function frame(sequence, returned) {
    return { sequence, release: () => returned.push(sequence) };
}

test('the source lease is returned only after a failed Electron delivery releases all imported references', async () => {
    const returned = [];
    const failure = new Error('renderer disconnected');
    const binding = scope();
    const packet = { operationId: binding.operationId, nonce: 'test', sequence: 1 };
    let input, releaseReferences;
    let localReleases = 0;
    const texture = { release() { localReleases++; } };
    const frameWithTexture = { ...frame(1, returned), width: 128, height: 64, timestamp: 0, handle: Buffer.alloc(8, 1) };
    const transport = {
        importSharedTexture({ textureInfo, allReferencesReleased }) {
            releaseReferences = allReferencesReleased;
            assert.deepEqual(textureInfo.codedSize, { width: 128, height: 64 });
            assert.equal(textureInfo.handle.ntHandle, frameWithTexture.handle);
            return texture;
        },
        async sendSharedTexture({ frame: target, importedSharedTexture }, data) {
            assert.equal(target, binding.frame);
            assert.equal(importedSharedTexture, texture);
            assert.equal(data, packet);
            throw failure;
        }
    };
    const failures = [];
    const playback = openOriginalSession({
        source, binding, isCurrent: owner => owner === binding,
        startSource(request) { input = request; return { stop() {} }; },
        sendFrame(owner, value, signal) { return sendOriginalTexture(transport, owner.frame, value, signal, packet); },
        onFailure(owner, error) { assert.equal(owner, binding); failures.push(error); }
    });
    assert.equal(await playback.ready, true);
    assert.equal(input.offer(frameWithTexture), true);
    await turn();
    assert.equal(localReleases, 1);
    assert.deepEqual(returned, []);
    releaseReferences();
    await turn();
    await playback.close();
    assert.deepEqual(failures, [failure]);
    assert.deepEqual(returned, [1]);
    assert.equal(localReleases, 1);
});

test('aborted or malformed texture frames never reach Electron', async () => {
    const media = { width: 128, height: 64, timestamp: 1200, handle: Buffer.alloc(8, 1) };
    const untouched = { importSharedTexture: assert.fail, sendSharedTexture: assert.fail };
    assert.equal(await sendOriginalTexture(untouched, {}, media, AbortSignal.abort(), {}), false);
    const signal = new AbortController().signal;
    for (const fields of [{ width: 0 }, { height: 16385 }, { handle: Buffer.alloc(4) }, { timestamp: NaN }]) {
        await assert.rejects(sendOriginalTexture(untouched, {}, { ...media, ...fields }, signal, {}), /Invalid original wallpaper texture/);
    }
});

test('the native source boundary owns timestamps and refuses invalid leases during a live attempt', async () => {
    const binding = scope();
    const released = [];
    const seen = [];
    const errors = [];
    let capture;
    const playback = openOriginalSession({
        source, binding, isCurrent: owner => owner === binding,
        startSource(request) {
            return startOriginalTextureSource(input => {
                capture = input;
                return { stop() {} };
            }, binding, request);
        },
        sendFrame(_owner, value) { seen.push(value.timestamp); },
        onFailure(_owner, error) { errors.push(error.message); }
    });
    assert.equal(await playback.ready, true);
    const nativeTime = Number.MAX_SAFE_INTEGER - 300;
    const submit = (sequence, sourceTime) => capture.offer({ ...frame(sequence, released), sourceTime });
    assert.equal(submit(1, nativeTime), true);
    await turn();
    assert.equal(submit(1, nativeTime + 130), false);
    assert.equal(submit(2, nativeTime + 111), true);
    await turn();
    assert.deepEqual(seen, [0, 11]);
    assert.equal(submit(3, Symbol('invalid timestamp')), false);
    await playback.close();
    assert.equal(capture.signal.aborted, true);
    assert.equal(submit(4, nativeTime + 200), false);
    assert.deepEqual(errors, ['Invalid original wallpaper source timestamp or sequence']);
    assert.deepEqual(released, [1, 1, 2, 3, 4]);
});

test('isolated preview setup refuses linked assets and a changed selection without leaving a staging folder', async t => {
    const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'ag-original-config-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const dir = path.join(root, 'project');
    const runtime = path.join(root, 'runtime');
    const foreign = path.join(root, 'outside');
    const steam = path.join(root, 'Steam');
    const library = path.join(root, 'Another Library');
    const engineName = 'Wallpaper Engine Fixture';
    const engineDirectory = path.join(library, 'steamapps', 'common', engineName);
    const manifestFile = path.join(library, 'steamapps', 'appmanifest_431960.acf');
    for (const directory of [dir, runtime, foreign, path.join(steam, 'steamapps'), engineDirectory]) {
        fs.mkdirSync(directory, { recursive: true });
    }
    const aliases = [library, library + path.sep + '.'].map(folder => '"path" "' + folder.replaceAll('\\', '\\\\') + '"');
    fs.writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), '"libraryfolders"\n{\n' + aliases.join('\n') + '\n}\n');
    const writeManifest = (id, name) =>
        fs.writeFileSync(manifestFile, '"AppState"\n{\n"appid" "' + id + '"\n"installdir" "' + name + '"\n}\n');
    const fixturePaths = { ...paths, steamLibraryRoots: lookup => paths.steamLibraryRoots(lookup, [steam]) };
    const components = { 'wallpaper64.exe': 'synthetic engine', 'version.json': '{\r\n\t"version" : "2.8.52"\r\n}\r\n' };
    const localVersion = '{"version":"2.8.52","success":true,"incompatibleapplications":["Fixture application"]}';
    for (const [name, data] of Object.entries(components)) fs.writeFileSync(path.join(engineDirectory, name), data);
    fs.writeFileSync(path.join(engineDirectory, 'version.json'), localVersion);
    // The engine is trusted by its signature, which a stand-in verifier judges here: any executable whose bytes changed is refused.
    // 引擎凭签名被信任，这里由替身校验器判断：任何字节被改动的可执行文件都会被拒绝。
    const trust = {
        policy: { signers: [{ subject: 'CN=Fixture', issuerOrganization: 'Fixture' }],
            staged: { required: ['wallpaper64.exe'], optional: [], trees: [], excluded: [], limits: { files: 100, fileBytes: 1024, totalBytes: 4096 } } },
        verifier: { verifyFile(file) {
            if (fs.readFileSync(file, 'utf8') !== components['wallpaper64.exe']) {
                throw Object.assign(new Error('Original preview engine signature is not valid'), { code: 'ORIGINAL_ENGINE_SIGNATURE' });
            }
        } }
    };
    const entry = path.join(dir, 'index.html');
    const manifest = path.join(dir, 'project.json');
    fs.writeFileSync(entry, '<main>Web test</main>');
    fs.writeFileSync(manifest, '{"type":"web","file":"index.html"}');
    fs.writeFileSync(path.join(foreign, 'unselected.txt'), 'unselected');
    const linked = path.join(dir, 'outside');
    fs.symlinkSync(foreign, linked, process.platform === 'win32' ? 'junction' : 'dir');
    const source = {
        dir, entry, directoryRevision: paths.directoryRevision(paths.localEntry(dir, 'directory')),
        manifestRevision: paths.fileRevision(paths.localEntry(manifest, 'file')),
        entryRevision: paths.fileRevision(paths.localEntry(entry, 'file')),
        manifestDigest: createHash('sha256').update(fs.readFileSync(manifest)).digest('hex')
    };
    const options = { account: 'Fixture Account', displays: 1, engineDirectory };
    const stage = (input, signal = new AbortController().signal, files = trust) =>
        config.stageOriginalPreview(source, runtime, input, fixturePaths, signal, files);
    await assert.rejects(stage(options), /known local engine build/);
    writeManifest('999990', engineName);
    await assert.rejects(stage(options), /known local engine build/);
    writeManifest('431960', '../common/' + engineName);
    await assert.rejects(stage(options), /known local engine build/);
    writeManifest('431960', engineName);
    await assert.rejects(stage(options), /Unsafe original wallpaper project entry/);
    assert.deepEqual(fs.readdirSync(runtime), []);
    assert.deepEqual(fs.readdirSync(foreign), ['unselected.txt']);
    if (process.platform === 'win32') fs.rmdirSync(linked);
    else fs.unlinkSync(linked);
    await assert.rejects(config.stageOriginalPreview(source, dir, options, fixturePaths, new AbortController().signal, trust),
        /outside the selected project/);
    await assert.rejects(stage({ ...options, displays: 2 }), /one display/);
    await assert.rejects(stage(options, AbortSignal.abort()), { name: 'AbortError' });
    await assert.rejects(stage(options, undefined, { ...trust, verifier: {} }), { code: 'ORIGINAL_ENGINE_TRUST' });
    assert.deepEqual(fs.readdirSync(runtime), []);
    fs.appendFileSync(path.join(engineDirectory, 'version.json'), 'changed');
    await assert.rejects(stage(options), /known local engine build/);
    fs.writeFileSync(path.join(engineDirectory, 'version.json'), '{"version":"unreadable"}');
    await assert.rejects(stage(options), /known local engine build/);
    fs.writeFileSync(path.join(engineDirectory, 'version.json'), localVersion);
    fs.appendFileSync(path.join(engineDirectory, 'wallpaper64.exe'), 'changed');
    await assert.rejects(stage(options), { code: 'ORIGINAL_ENGINE_SIGNATURE' });
    assert.deepEqual(fs.readdirSync(runtime), []);
    fs.writeFileSync(path.join(engineDirectory, 'wallpaper64.exe'), components['wallpaper64.exe']);
    const prepared = await stage({ ...options, engineDirectory: foreign });
    assert.equal(fs.readFileSync(prepared.executable, 'utf8'), components['wallpaper64.exe']);
    assert.equal(fs.readFileSync(path.join(prepared.directory, 'version.json'), 'utf8'), components['version.json']);
    assert.equal(fs.readFileSync(path.join(engineDirectory, 'version.json'), 'utf8'), localVersion);
    const realRemove = fs.promises.rm;
    let removeCalls = 0;
    fs.promises.rm = async (...args) => {
        if (++removeCalls <= 2) throw Object.assign(new Error('fixture handle still closing'), { code: 'EBUSY' });
        return realRemove(...args);
    };
    try { await prepared.remove(); }
    finally { fs.promises.rm = realRemove; }
    assert.equal(removeCalls, 3);
    assert.equal(fs.existsSync(prepared.directory), false);

    const stalled = await stage(options);
    removeCalls = 0;
    fs.promises.rm = async () => {
        removeCalls++;
        throw Object.assign(new Error('fixture persistent busy handle'), { code: 'EBUSY' });
    };
    try {
        await assert.rejects(stalled.remove(), error => error.code === 'ORIGINAL_STAGE_CLEANUP' && error.cause?.code === 'EBUSY');
    } finally {
        fs.promises.rm = realRemove;
        await realRemove(stalled.directory, { recursive: true, force: true });
    }
    assert.equal(removeCalls, 8);
    assert.equal(fs.existsSync(stalled.directory), false);

    // The staged configuration carries the chosen frame rate; the engine's own configuration is only read.
    // 暂存配置写入所选帧率；引擎自己的配置只读不写。
    const engineConfiguration = path.join(engineDirectory, 'config.json');
    const staged = async (frameRate, text) => {
        if (text === undefined) fs.rmSync(engineConfiguration, { force: true });
        else fs.writeFileSync(engineConfiguration, text);
        const before = fs.existsSync(engineConfiguration) ? fs.readFileSync(engineConfiguration) : null;
        const preview = await stage({ ...options, ...(frameRate === undefined ? {} : { frameRate }) });
        try {
            const user = JSON.parse(fs.readFileSync(preview.config, 'utf8'))['Fixture Account'].general.user;
            if (before) assert.deepEqual(fs.readFileSync(engineConfiguration), before);
            return { fps: user.fps, timer: user.highprecisiontimer, rate: preview.frameRate };
        } finally { await preview.remove(); }
    };
    const profile = fps => JSON.stringify({ 'Fixture Account': { general: { user: { fps } } } });
    assert.deepEqual(await staged('native', profile(45)), { fps: 45, timer: true, rate: 45 });
    assert.deepEqual(await staged(undefined, profile(45)), { fps: 45, timer: true, rate: 45 });
    assert.deepEqual(await staged('native', profile(144)), { fps: 60, timer: true, rate: 60 });
    assert.deepEqual(await staged(30, profile(144)), { fps: 30, timer: true, rate: 30 });
    assert.deepEqual(await staged(60, profile(30)), { fps: 60, timer: true, rate: 60 });
    assert.deepEqual(await staged('native', undefined), { fps: undefined, timer: true, rate: 60 });
    assert.deepEqual(await staged('native', '{ torn'), { fps: undefined, timer: true, rate: 60 });
    await assert.rejects(stage({ ...options, frameRate: 'fast' }), { code: 'ORIGINAL_STAGE_FRAME_RATE' });
    assert.deepEqual(fs.readdirSync(runtime), []);
    fs.rmSync(engineConfiguration, { force: true });
    fs.appendFileSync(entry, '<p>changed</p>');
    await assert.rejects(stage(options), /does not match the selected revision/);
    assert.deepEqual(fs.readdirSync(runtime), []);
});

test('revocation before or during native opening cannot leave a preview running', async () => {
    const lease = scope();
    const staged = deferred();
    const controller = new AbortController();
    const options = { account: 'Fixture', displays: 1, engineDirectory: 'synthetic' };
    const start = provider.createOriginalSource({ inspect: () => options, openPreview: assert.fail });
    const early = start({ lease, signal: controller.signal, offer: assert.fail, fail: assert.fail, prepare: () => staged.promise });
    await turn();
    controller.abort();
    staged.resolve({});
    await assert.rejects(early, { name: 'AbortError' });

    const later = new AbortController();
    const opened = deferred();
    let starts = 0;
    let stops = 0;
    const open = provider.createOriginalSource({ inspect: () => options, openPreview: () => { starts++; return opened.promise; } });
    const pending = open({ lease, signal: later.signal, offer: assert.fail, fail: assert.fail, prepare: () => ({}) });
    await turn();
    assert.equal(starts, 1);
    later.abort();
    opened.resolve({ stop: () => { stops++; } });
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(stops, 1);

    const releasing = deferred();
    const preparing = deferred();
    const stillOpen = new AbortController();
    const revoked = new Error('Fixture grant replaced during staging');
    let admitted = true;
    let removed = 0;
    const active = provider.createOriginalSource({ inspect: () => options, openPreview: assert.fail },
        () => { if (!admitted) throw revoked; });
    const stagedThenRevoked = startOriginalTextureSource(active, lease, {
        source, signal: stillOpen.signal, offer: assert.fail, fail: assert.fail,
        stage: async () => {
            preparing.resolve();
            return releasing.promise;
        }
    });
    await preparing.promise;
    admitted = false;
    releasing.resolve({ remove() { removed++; } });
    await assert.rejects(stagedThenRevoked, error => error === revoked);
    assert.equal(stillOpen.signal.aborted, false);
    assert.equal(removed, 1);
});

test('an abandoned startup retains the stage until native process cleanup can be verified', async () => {
    const binding = scope();
    const opening = deferred();
    const opened = deferred();
    let removals = 0;
    const failures = [];
    const start = provider.createOriginalSource({
        inspect: () => ({ account: 'Fixture', displays: 1, engineDirectory: 'fixture' }),
        openPreview() {
            opened.resolve();
            return opening.promise;
        }
    });
    const playback = openOriginalSession({
        source, binding, isCurrent: owner => owner === binding,
        startSource: request => startOriginalTextureSource(start, binding, {
            ...request, stage: async () => ({ remove() { removals++; } })
        }),
        sendFrame: assert.fail,
        onFailure(owner, error) {
            assert.equal(owner, binding);
            failures.push(error.code);
        }
    });
    await opened.promise;
    const closing = playback.close();
    opening.resolve({ stop() { throw new Error('cleanup fixture'); } });
    await assert.rejects(closing, { code: 'ORIGINAL_PREVIEW_CLEANUP_UNVERIFIED' });
    assert.equal(await playback.ready, false);
    await turn();
    assert.deepEqual(failures, ['ORIGINAL_PREVIEW_CLEANUP_UNVERIFIED']);
    assert.equal(removals, 0);
});

test('matching source frames are serialized and returned, replays and excess work are dropped', async () => {
    const returned = [];
    const sent = [];
    const delivery = deferred();
    const binding = scope();
    let request;
    const playback = openOriginalSession({
        source, binding, isCurrent: owner => owner === binding,
        startSource(input) { request = input; return { stop() {} }; },
        async sendFrame(owner, value) { assert.equal(owner, binding); sent.push(value.sequence); await delivery.promise; },
        onFailure: assert.fail
    });
    assert.equal(await playback.ready, true);
    assert.equal(request.source, source);
    request.offer(frame(1, returned));
    request.offer(frame(2, returned));
    assert.deepEqual(returned, [2]);
    delivery.resolve();
    await turn();
    request.offer(frame(1, returned));
    request.offer(frame(2, returned));
    request.offer(frame(3, returned));
    await playback.close();
    assert.deepEqual(sent, [1, 3]);
    assert.deepEqual(returned, [2, 1, 1, 2, 3]);
});

test('navigation before producer startup completes discards late frames and stops the late producer', async () => {
    const startup = deferred();
    const returned = [];
    const binding = scope();
    let request;
    let stopCount = 0;
    const playback = openOriginalSession({
        source, binding, isCurrent: () => true,
        startSource(input) { request = input; return startup.promise; },
        sendFrame: assert.fail, onFailure: assert.fail
    });
    await turn();
    const closing = playback.close();
    assert.equal(request.signal.aborted, true);
    request.offer(frame(1, returned));
    startup.resolve({ stop: () => { stopCount++; } });
    assert.equal(await playback.ready, false);
    await closing;
    await playback.close();
    assert.deepEqual(returned, [1]);
    assert.equal(stopCount, 1);
});

test('replace scope invalidates old source frames without cancelling the new scope', async () => {
    let current = scope('old');
    const returned = [];
    const sent = [];
    const stop = [];
    function make(binding) {
        let producer;
        const playback = openOriginalSession({
            source, binding, isCurrent: owner => owner === current,
            startSource(input) { producer = input; return { stop: () => stop.push(binding.attempt) }; },
            sendFrame(owner, value) { sent.push([owner.attempt, value.sequence]); },
            onFailure: assert.fail
        });
        return { playback, get producer() { return producer; } };
    }
    const old = make(current);
    assert.equal(await old.playback.ready, true);
    old.producer.offer(frame(1, returned));
    await turn();
    current = scope('new');
    const next = make(current);
    assert.equal(await next.playback.ready, true);
    old.producer.offer(frame(2, returned));
    next.producer.offer(frame(1, returned));
    await old.playback.close();
    assert.equal(next.producer.signal.aborted, false);
    await next.playback.close();
    assert.deepEqual(sent, [['old', 1], ['new', 1]]);
    assert.deepEqual(stop, ['old', 'new']);
    assert.deepEqual(returned.sort(), [1, 1, 2]);
});

test('a failed live delivery reports once and returns the frame before stopping', async () => {
    const returned = [];
    const events = [];
    const binding = scope();
    let producer;
    const playback = openOriginalSession({
        source, binding, isCurrent: owner => owner === binding,
        startSource(input) { producer = input; return { stop: () => events.push('stopped') }; },
        sendFrame() { throw new Error('receiver closed'); },
        onFailure(owner, error) { assert.equal(owner, binding); events.push(error.message); }
    });
    assert.equal(await playback.ready, true);
    producer.offer(frame(1, returned));
    await turn();
    producer.offer(frame(2, returned));
    await playback.close();
    assert.deepEqual(events, ['receiver closed', 'stopped']);
    assert.deepEqual(returned, [1, 2]);
});

test('an early synchronous producer frame cannot outlive a send failure during startup', async () => {
    const returned = [];
    const events = [];
    const playback = openOriginalSession({
        source, binding: scope(), isCurrent: () => true,
        startSource({ offer }) {
            offer(frame(1, returned));
            return { stop: () => events.push('stopped') };
        },
        sendFrame() { throw new Error('receiver closed during startup'); },
        onFailure(_binding, error) { events.push(error.message); }
    });
    assert.equal(await playback.ready, false);
    await playback.close();
    assert.deepEqual(returned, [1]);
    assert.deepEqual(events, ['receiver closed during startup', 'stopped']);
});

test('a prepared original Scene/Web selection is exact and a failed playback leaves the effective wallpaper', async t => {
    const parent = fs.realpathSync.native(os.tmpdir());
    const folder = fs.mkdtempSync(path.join(parent, 'ag-original-session-test-'));
    t.after(() => {
        assert.equal(path.dirname(folder), parent);
        assert.match(path.basename(folder), /^ag-original-session-test-/);
        fs.rmSync(folder, { recursive: true, force: true });
    });
    const roots = [];
    const gallery = new Map();
    for (const [library, type, entry] of [['lib-a', 'scene', 'scene.json'], ['lib-b', 'web', 'index.html']]) {
        const base = path.join(folder, library);
        const dir = path.join(base, '1001');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: library, type, file: entry }));
        fs.writeFileSync(path.join(dir, entry), type === 'scene' ? '{}' : '<p>fixture only</p>');
        roots.push(paths.localEntry(base, 'directory'));
    }
    const catalogue = await reader.listWorkshopWithPreviews(gallery, roots);
    const selection = catalogue.find(({ resource }) => resource.type === 'web').resource;
    const scene = catalogue.find(({ resource }) => resource.type === 'scene').resource;
    const source = reader.resolveOriginalWorkshopSource(selection, new Map(), roots);
    assert.equal(source.originalEntry, 'index.html');
    assert.equal(source.projectType, 'web');
    assert.equal(source.entryRevision, selection.revisions.entry);
    assert.equal(reader.resolveOriginalWorkshopSource(scene, new Map(), roots).originalEntry, 'scene.json');
    assert.equal(reader.resolveOriginalWorkshopSource({ ...selection, dir: scene.dir }, new Map(), roots), null);
    assert.equal(reader.workshopPreparationError(selection), 'ENGINE_REQUIRED');

    const runtime = path.join(folder, 'runtime');
    const resources = path.join(folder, 'resources');
    fs.mkdirSync(resources);
    const deployment = { id: 'd'.repeat(32), runtimeKey: 'e'.repeat(64) };
    const { createWallpaperState, installationKey } = stateModule;
    const state = createWallpaperState(runtime, { readDeployment: () => deployment });
    const key = installationKey(resources);
    state.ensure();
    const old = { selectedId: '1000', projectType: 'image', resourceId: 'b'.repeat(64) };
    const operationId = 'a'.repeat(32);
    const attempt = 'c'.repeat(32);
    const config = { installations: { [key]: {
        transaction: String(Date.now()) + '-' + randomUUID(),
        deploymentId: deployment.id, runtimeKey: deployment.runtimeKey,
        settings: { enabled: true, workshopId: old.selectedId }, media: old, lastGood: old.selectedId,
        candidate: { operationId, resourceId: source.resourceId, settings: { enabled: true, workshopId: source.selectedId },
            media: source }
    } } };
    fs.writeFileSync(state.file, JSON.stringify(config), { mode: 0o600 });
    const prepared = state.readInstallation(resources);
    assert.equal(prepared.presentation.status, 'prepared');
    assert.equal(state.claimPresentation(resources, prepared.presentation, attempt), true);
    const claimed = state.readInstallation(resources).presentation;
    assert.equal(claimed.status, 'prepared', claimed.code);
    assert.equal(claimed.phase, 'attempt-open');

    const binding = { ...prepared.presentation, installation: key, attempt, view: {}, frame: {} };
    let sourceHandle;
    const returned = [];
    const sent = [];
    const playback = openOriginalSession({
        source, binding,
        isCurrent: scope => {
            const presentation = state.readInstallation(resources).presentation;
            return scope === binding && presentation.status === 'prepared' &&
                presentation.operationId === binding.operationId && presentation.resourceId === binding.resourceId;
        },
        startSource(input) { sourceHandle = input; return { stop() {} }; },
        sendFrame(_owner, value) {
            sent.push(value.sequence);
            if (value.sequence === 2) throw new Error('Fixture receiver lost');
        },
        onFailure(owner) {
            assert.equal(state.finishPresentation(resources, owner, 'failed', 'PRESENTATION_INTERRUPTED', owner.attempt), true);
        }
    });
    assert.equal(await playback.ready, true);
    sourceHandle.offer(frame(1, returned));
    await turn();
    const afterFrame = state.readInstallation(resources);
    assert.equal(afterFrame.presentation.status, 'prepared');
    assert.deepEqual(afterFrame.media, old);
    sourceHandle.offer(frame(2, returned));
    await playback.close();
    assert.deepEqual(sent, [1, 2]);
    assert.deepEqual(returned, [1, 2]);
    const final = state.readInstallation(resources);
    assert.equal(final.presentation.status, 'failed');
    assert.equal(final.lastGood, old.selectedId);
    assert.deepEqual(final.media, old);
    fs.writeFileSync(path.join(source.dir, source.originalEntry), '<p>changed during the selection</p>');
    assert.equal(reader.resolveOriginalWorkshopSource(selection, new Map(), roots), null);
});

test('cleanup left after a verified native stop is reported without poisoning the next playback', async () => {
    const warnings = [];
    const originalWarn = console.warn;
    const sent = [];
    let cleanups = 0;
    let starts = 0;
    let stops = 0;
    let producer;
    const makePlayback = binding => openOriginalSession({
        source, binding, isCurrent: () => true,
        startSource(request) {
            starts++;
            return startOriginalTextureSource(async input => {
                await input.prepare({});
                producer = request;
                return { stop() { stops++; } };
            }, binding, {
                ...request,
                stage: async () => ({ remove: async () => {
                    cleanups++;
                    if (cleanups === 1) throw Object.assign(new Error('fixture sharing violation'), { code: 'EBUSY' });
                } })
            });
        },
        sendFrame(owner, value) { sent.push([owner.attempt, value.sequence]); },
        onFailure(owner, error) { assert.fail(`unexpected playback failure: ${owner.attempt} ${error.code}`); }
    });
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
        const first = makePlayback(scope('first'));
        assert.equal(await first.ready, true);
        await first.close();
        assert.equal(starts, 1);
        assert.equal(stops, 1);
        assert.equal(cleanups, 1);
        assert.ok(warnings.some(line => line.includes('Original wallpaper staging cleanup pending:')
            && line.includes('ORIGINAL_PREVIEW_CLEANUP_PENDING / EBUSY')));

        const second = makePlayback(scope('second'));
        assert.equal(await second.ready, true);
        assert.equal(starts, 2);
        const returned = [];
        producer.offer({ sequence: 1, sourceTime: 1, width: 128, height: 64, handle: Buffer.alloc(8, 1), release: () => returned.push(1) });
        await turn();
        assert.deepEqual(sent, [['second', 1]]);
        assert.deepEqual(returned, [1]);
        await second.close();
        assert.equal(stops, 2);
        assert.equal(cleanups, 2);
    } finally {
        console.warn = originalWarn;
    }
});

test('a native cleanup failure is still blocking and does not run staging removal', async () => {
    const nativeFailure = Object.assign(new Error('fixture native cleanup not verified'), { code: 'ORIGINAL_NATIVE_CLEANUP' });
    let removals = 0;
    const playback = openOriginalSession({
        source, binding: scope(), isCurrent: () => true,
        startSource(request) {
            return startOriginalTextureSource(async input => { await input.prepare({}); return { stop() { throw nativeFailure; } }; },
                scope(), { ...request, stage: async () => ({ remove() { removals++; } }) });
        },
        sendFrame: assert.fail, onFailure: assert.fail
    });
    assert.equal(await playback.ready, true);
    await assert.rejects(playback.close(), error => error === nativeFailure);
    await assert.rejects(playback.close(), error => error === nativeFailure);
    assert.equal(removals, 0);
});
