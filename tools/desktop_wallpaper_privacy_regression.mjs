import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import * as asar from '@electron/asar';

const repo = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);

test('the stock wallpaper diagnostic only reports whether the video source exists', async () => {
    const source = fs.readFileSync(path.join(repo, 'tools', 'check-wallpaper.js'), 'utf8');
    const result = await vm.runInNewContext(source, {
        document: {
            getElementById: id => id === 'ag-wallpaper-video' ? {
                currentSrc: 'ag-wallpaper://media/private-capability-canary', currentTime: 2, paused: false
            } : null,
            querySelector: () => null,
            documentElement: {}
        },
        window: {}, getComputedStyle: () => ({ getPropertyValue: () => '' })
    });
    assert.equal(JSON.parse(result).video.hasSource, true);
    assert.doesNotMatch(result, /private-capability-canary|ag-wallpaper:\/\//);
});

test('macOS sudo resolves and uses the invoking account while touching private state', () => {
    const hostFile = path.join(repo, 'core', 'host_env.js');
    const loaded = { exports: {} };
    let uid = 0;
    let gid = 0;
    let verified = false;
    vm.runInNewContext(fs.readFileSync(hostFile, 'utf8'), {
        module: loaded,
        require: name => name === 'child_process' ? { execFileSync(command, args) {
            assert.equal(command, '/usr/bin/dscl');
            assert.equal(args[2], '/Users/fixture');
            verified = true;
            return 'NFSHomeDirectory: /Users/Fixture wallpaper\nPrimaryGroupID: 20\nUniqueID: 501\n';
        } } : require(name),
        process: { platform: 'darwin', getuid: () => 0,
            env: { SUDO_UID: '501', SUDO_GID: '20', SUDO_USER: 'fixture' },
            getegid: () => gid, setegid: value => { gid = value; }, seteuid: value => { uid = value; }
        }
    });
    const owner = loaded.exports.wallpaperStateOwner();
    assert.equal(verified, true);
    assert.equal(owner.home, '/Users/Fixture wallpaper');
    assert.throws(() => owner.run(() => {
        assert.equal(uid, 501);
        assert.equal(gid, 20);
        throw new Error('synthetic private write failure');
    }), /synthetic private write failure/);
    assert.equal(uid, 0);
    assert.equal(gid, 0);
});

async function checkPackagedProtocol({ output, runtimeDir, enabled, extraction }) {
    asar.extractAll(output, extraction);
    const main = path.join(extraction, 'dist', 'agWallpaperVideo.js');
    const packagedRequire = createRequire(main);
    const paths = packagedRequire('./agWallpaperPaths');
    let pathLookups = 0;
    let openedVideo = 0;
    let closedVideo = 0;
    let notifyRead;
    let releaseRead;
    const notifications = [];
    function renderer(url) {
        const debuggerClient = new EventEmitter();
        let attached = false;
        let request;
        debuggerClient.isAttached = () => attached;
        debuggerClient.attach = () => { attached = true; };
        debuggerClient.detach = () => { attached = false; debuggerClient.emit('detach'); };
        debuggerClient.sendCommand = async (command, options) => {
            if (command === 'Page.getFrameTree') return { frameTree: { frame: { id: 'top-frame' } } };
            if (command === 'Fetch.enable') assert.equal(options.patterns[0].resourceType, 'Media');
            if (command === 'Fetch.continueRequest') request = options;
        };
        debuggerClient.sendMedia = (target, origin, frameId = 'top-frame', method = 'GET') => {
            request = undefined;
            debuggerClient.emit('message', {}, 'Fetch.requestPaused', {
                requestId: 'synthetic-request', resourceType: 'Media', frameId,
                request: { url: target, method, headers: { Origin: origin } }
            });
            return Object.fromEntries((request?.headers || [{ name: 'Origin', value: origin }]).map(({ name, value }) => [name, value]));
        };
        return Object.assign(new EventEmitter(), {
            mainFrame: { url }, isDestroyed: () => false, debugger: debuggerClient,
            send: name => notifications.push(name), isDevToolsOpened: () => false
        });
    }
    const host = renderer('http://127.0.0.1:29034/workbench');
    const other = renderer(host.mainFrame.url);
    const windows = [{ hub: host }];
    const app = Object.assign(new EventEmitter(), { getAppPath: () => output });
    let handle;
    const handlers = new Map();
    const modules = {
        'node:fs': { ...fs,
            closeSync(fd) { fs.closeSync(fd); closedVideo++; },
            read(fd, buffer, offset, length, position, callback) {
                const notify = notifyRead;
                if (!notify) return fs.read(fd, buffer, offset, length, position, callback);
                notifyRead = undefined;
                return fs.read(fd, buffer, offset, length, position, (...result) => {
                    releaseRead = () => callback(...result);
                    notify();
                });
            }
        },
        './agWallpaperPaths': { ...paths,
            localFile(...args) { pathLookups++; return paths.localFile(...args); },
            openLocalFile(...args) { openedVideo++; return paths.openLocalFile(...args); }
        },
        electron: { app, BaseWindow: { getAllWindows: () => windows },
            ipcMain: { handle(channel, callback) {
                handlers.set(channel, callback);
                if (channel === 'antigravity:wallpaper-state') handle = callback;
            } } },
        './agWallpaperHubSession': { getPrivateRuntimeDir: () => runtimeDir }
    };
    vm.runInNewContext(fs.readFileSync(main, 'utf8'), {
        require: id => modules[id] ?? packagedRequire(id), __dirname: path.dirname(main),
        process: { resourcesPath: path.dirname(output), getuid: () => 1000 }, URL, Buffer, console
    }, { filename: path.basename(main) });
    try {
        const event = { sender: host, senderFrame: host.mainFrame };
        assert.equal(await handle({ sender: other, senderFrame: other.mainFrame }), null);
        assert.equal(await handle({ ...event, senderFrame: { url: host.mainFrame.url } }), null);
        assert.equal(await handle(event, 'unexpected argument'), null);
        assert.equal(host.debugger.isAttached(), false);
        const status = await handle(event);
        if (!enabled) {
            assert.equal(status, null);
            assert.equal(host.debugger.isAttached(), false);
            return;
        }
        assert.equal(status.type, 'video');
        assert.equal(openedVideo, 1, 'an authorized view opens its video once');
        const lookupCount = pathLookups;
        assert.equal(status.config.blur, 3);
        assert.equal(status.dataUrl, 'data:image/png;base64,' + Buffer.from('private-poster-bytes-canary').toString('base64'));
        assert.doesNotMatch(JSON.stringify(status), /private-(?:video|poster)-canary|private-title-canary|112233445566778899/);
        assert.match(status.videoUrl, /^http:\/\/127\.0\.0\.1:\d+\/wallpaper\/[a-f0-9]{48}$/);
        const origin = 'http://127.0.0.1:29034';
        const get = (url, headers, method = 'GET') => fetch(url, { headers, method });
        const signed = host.debugger.sendMedia(status.videoUrl, origin);
        assert.equal((await get(status.videoUrl)).status, 404);
        assert.equal((await get(status.videoUrl, other.debugger.sendMedia(status.videoUrl, origin))).status, 404);
        assert.equal((await get(status.videoUrl, host.debugger.sendMedia(status.videoUrl, origin, 'nested-frame'))).status, 404);
        assert.equal((await get(status.videoUrl, { ...signed, Origin: 'https://foreign.invalid' })).status, 404);
        const full = await get(status.videoUrl, signed);
        assert.equal(full.status, 200);
        assert.equal(full.headers.get('Access-Control-Allow-Origin'), origin);
        assert.equal(await full.text(), 'private-video-bytes-canary');
        const range = await get(status.videoUrl, { ...signed, Range: 'bytes=8-12' });
        assert.equal(range.status, 206);
        assert.equal(range.headers.get('Content-Range'), 'bytes 8-12/26');
        assert.equal(await range.text(), 'video');
        assert.equal(await (await get(status.videoUrl, { ...signed, Range: 'bytes=-6' })).text(), 'canary');
        assert.equal((await get(status.videoUrl, { ...signed, Range: 'bytes=26-' })).status, 416);
        const head = await get(status.videoUrl, host.debugger.sendMedia(status.videoUrl, origin, 'top-frame', 'HEAD'), 'HEAD');
        assert.equal(head.headers.get('Content-Type'), 'video/mp4');
        assert.equal(await head.text(), '');
        assert.equal(pathLookups, lookupCount, 'Range and HEAD use the already validated descriptor');
        assert.equal(openedVideo, 1);
        assert.equal(closedVideo, 0, 'an active grant keeps its video descriptor');
        const startedReading = new Promise(resolve => { notifyRead = resolve; });
        const interrupted = fetch(status.videoUrl, { headers: signed, signal: AbortSignal.timeout(3000) })
            .then(response => response.text()).catch(error => error);
        await Promise.race([startedReading, interrupted.then(() => assert.fail('read never reached the descriptor'))]);
        host.emit('did-start-navigation', {}, { isMainFrame: true, isSameDocument: false });
        assert.equal(closedVideo, 0, 'a pending read keeps its descriptor until the stream has closed');
        releaseRead();
        releaseRead = undefined;
        assert.ok(await interrupted instanceof Error, 'the revoked response cannot deliver its remaining bytes');
        assert.equal((await get(status.videoUrl, signed)).status, 404);
        assert.equal(closedVideo, 1, 'revocation releases the descriptor');
        host.debugger.attach();
        const debugState = await handle(event);
        assert.equal(debugState.videoUrl, null);
        assert.equal(debugState.dataUrl, status.dataUrl);
        host.debugger.detach();
        const refreshed = await handle(event);
        host.debugger.detach();
        assert.deepEqual(notifications, ['antigravity:wallpaper-video-revoked']);
        assert.equal((await get(refreshed.videoUrl, signed)).status, 404);
        host.mainFrame.url = 'https://foreign.invalid/';
        assert.equal(await handle(event), null);

        const legacy = renderer(pathToFileURL(path.join(output, 'dist', 'index.html')).href);
        legacy.getLastWebPreferences = () => ({ preload: path.join(extraction, 'dist', 'preload.js') });
        assert.equal(await handle({ sender: legacy, senderFrame: legacy.mainFrame }), null);
        windows.push({ webContents: legacy });
        const legacyStatus = await handle({ sender: legacy, senderFrame: legacy.mainFrame });
        assert.equal((await get(legacyStatus.videoUrl, { Origin: 'null' })).status, 404);
        const local = await get(legacyStatus.videoUrl, legacy.debugger.sendMedia(legacyStatus.videoUrl, 'null'));
        assert.equal(local.headers.get('Access-Control-Allow-Origin'), 'null');
        assert.equal(await local.text(), 'private-video-bytes-canary');
    } finally {
        releaseRead?.();
        app.emit('will-quit');
    }
    assert.equal(closedVideo, openedVideo, 'quit releases every remaining authorized descriptor');
}

async function checkStandaloneHub({ temp, toolkit, shim, env, state, resources, second }) {
    const { installationKey } = require('../core/wallpaper_state');
    const scopeA = installationKey(resources);
    const scopeB = installationKey(second);
    const item = path.join(temp, 'standalone-steam', 'steamapps', 'workshop', 'content', '431960', '303');
    fs.mkdirSync(item, { recursive: true });
    fs.copyFileSync(path.join(repo, 'tools', 'fixtures', 'first-apply', 'orange.png'), path.join(item, 'preview.png'));
    fs.writeFileSync(path.join(item, 'project.json'), JSON.stringify({ type: 'image', file: 'preview.png' }));
    const browserArgs = path.join(temp, 'standalone-browser-arguments');
    const browserShim = path.join(temp, 'open-browser.cjs');
    fs.writeFileSync(browserShim, `const fs = require('node:fs');
const { EventEmitter } = require('node:events');
require('node:child_process').spawn = (_program, args) => {
    fs.writeFileSync(${JSON.stringify(browserArgs)}, JSON.stringify(args));
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => child.emit('spawn'));
    return child;
};\n`);
    const hubFile = path.join(toolkit, 'wallpaper_hub_server.js');
    const source = fs.readFileSync(path.join(repo, 'wallpaper_hub_server.js'), 'utf8');
    fs.writeFileSync(hubFile, source.replace('const PORT = 3210;', 'let PORT = Number(process.env.FIXTURE_HUB_PORT || 0);')
        .replace('server.listen(PORT, HOST, () => {', 'server.listen(PORT, HOST, () => { PORT = server.address().port;'));
    const hubEnv = { ...env, NODE_OPTIONS: '--require="' + shim.replaceAll('\\', '/') + '"' };
    const hub = spawn(process.execPath, [hubFile], { cwd: toolkit, env: hubEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
        const port = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Synthetic standalone Hub did not start')), 5000);
            hub.once('exit', () => { clearTimeout(timer); reject(new Error('Synthetic standalone Hub exited')); });
            hub.stdout.on('data', line => {
                const port = /http:\/\/127\.0\.0\.1:(\d+)/.exec(line.toString())?.[1];
                if (port) { clearTimeout(timer); resolve(Number(port)); }
            });
        });
        assert.notEqual(port, 3210);
        const origin = 'http://127.0.0.1:' + port;
        const browserSession = async () => {
            execFileSync(process.execPath, ['--require', browserShim, hubFile, '--open-browser'],
                { cwd: toolkit, env: { ...hubEnv, FIXTURE_HUB_PORT: String(port) } });
            const launchFile = JSON.parse(fs.readFileSync(browserArgs, 'utf8')).at(-1);
            const html = fs.readFileSync(launchFile, 'utf8');
            let navigation;
            vm.runInNewContext(/<script>([\s\S]*)<\/script>/.exec(html)[1], { location: { replace: url => { navigation = url; } } });
            const ticket = new URLSearchParams(new URL(navigation).hash.slice(1)).get('launch');
            const response = await fetch(origin + '/_hub/session', { method: 'POST',
                headers: { Origin: origin, Authorization: 'Bearer ' + ticket } });
            assert.equal(response.status, 200);
            assert.equal(fs.existsSync(launchFile), false);
            return { Origin: origin, Authorization: 'Bearer ' + (await response.json()).session };
        };
        const apply = async headers => {
            const catalogue = await fetch(origin + '/api/wallpapers', { headers });
            assert.equal(catalogue.status, 200);
            const { wallpapers } = await catalogue.json();
            const item = wallpapers.find(wallpaper => wallpaper.id === '303');
            assert.match(item?.resourceId || '', /^[a-f0-9]{64}$/);
            const operationId = randomBytes(16).toString('hex');
            const response = await fetch(origin + '/api/apply', { method: 'POST',
                headers: { ...headers, 'Content-Type': 'application/json' },
                body: JSON.stringify({ workshopId: item.id, resourceId: item.resourceId, operationId }) });
            const data = await response.json();
            assert.equal(response.status, 202, JSON.stringify(data));
            assert.equal(data.operation?.status, 'prepared');
            assert.equal(data.operation?.operationId, operationId);
            assert.equal(data.operation?.resourceId, item.resourceId);
        };
        const localize = args => execFileSync(process.execPath,
            [path.join(toolkit, 'localization_engine.js'), '--wallpaper', ...args], { cwd: toolkit, env: hubEnv });

        const standalone = await browserSession();
        const initial = await (await fetch(origin + '/api/config', { headers: standalone })).json();
        assert.equal(initial.workshopId, '8877665544332211');
        localize(['--install-dir', resources]);
        const afterOtherInstall = await (await fetch(origin + '/api/config', { headers: standalone })).json();
        await apply(standalone);
        const appliedAccount = state.read();

        localize(['--install-dir', resources, '--hub-config', '{"workshopId":"112233445566778899","blur":3}']);
        const crashShim = path.join(temp, 'installer-crash.cjs');
        fs.writeFileSync(crashShim, `const fs = require('node:fs');
const scratch = fs.realpathSync.native(require('node:os').tmpdir());
require('node:assert/strict').ok(scratch === fs.realpathSync.native(__dirname), 'Interrupted installer must use the fixture temp directory');
const rename = fs.renameSync;
fs.renameSync = (from, to) => { rename(from, to); if (to === ${JSON.stringify(state.file)} && from.includes('.new-')) process.exit(94); };\n`);
        const interrupted = state.createRequest({ scope: scopeA, config: { workshopId: '404', blur: 12 } });
        // process.exit(94) skips the installer's finally, so the parent fixture must own the extracted files.
        // process.exit(94) 会跳过安装器的 finally，解包文件须由父进程随夹具一起清理。
        const crashEnv = { ...hubEnv, TMPDIR: temp, TEMP: temp, TMP: temp };
        const child = spawnSync(process.execPath, ['--require', crashShim, path.join(toolkit, 'localization_engine.js'),
            '--wallpaper', '--hub-config-request', interrupted], { cwd: toolkit, env: crashEnv });
        assert.equal(child.status, 94, child.stderr?.toString());
        state.removeRequest(interrupted);
        const tx = pathToFileURL(path.join(toolkit, 'asar_transaction.mjs')).href;
        const otherHome = path.join(temp, 'other-account');
        execFileSync(process.execPath, ['--input-type=module', '-e', `import { recover } from ${JSON.stringify(tx)};
            recover(${JSON.stringify(resources)}, { configFile: ${JSON.stringify(path.join(otherHome, 'wallpaper_config.json'))} });`],
            { env: { ...hubEnv, HOME: otherHome, USERPROFILE: otherHome, LOCALAPPDATA: otherHome,
                AG_BASELINE_STORE: path.join(otherHome, 'baselines') } });
        assert.equal(state.read().installations[scopeA].settings.workshopId, '404', 'origin account settings are still awaiting reconciliation');
        const afterRecovery = await browserSession();
        const recovered = await (await fetch(origin + '/api/config', { headers: afterRecovery })).json();
        assert.deepEqual({
            sameSession: afterOtherInstall.workshopId,
            installationA: appliedAccount.installations[scopeA].settings.workshopId,
            installationB: appliedAccount.installations[scopeB].settings.workshopId,
            preparedA: appliedAccount.installations[scopeA].candidate ?? null,
            preparedB: appliedAccount.installations[scopeB].candidate?.settings.workshopId,
            afterRollback: recovered.workshopId, recoveredBlur: recovered.blur
        }, {
            sameSession: initial.workshopId, installationA: '112233445566778899', installationB: initial.workshopId,
            preparedA: null, preparedB: '303',
            afterRollback: '112233445566778899', recoveredBlur: 3
        });
    } finally {
        if (hub.exitCode === null && hub.signalCode === null) {
            const closed = once(hub, 'close');
            hub.kill();
            await closed;
        }
    }
}

test('synthetic installation keeps personal media, configuration and launcher paths outside both ASAR variants', async () => {
    const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-desktop-privacy-')));
    try {
        const toolkit = path.join(temp, 'private-toolkit-canary');
        const userHome = path.join(temp, 'private-home-canary');
        fs.mkdirSync(toolkit);
        fs.mkdirSync(userHome);
        for (const file of ['core', 'plugins', 'dicts', 'dicts_tw', 'localization_engine.js', 'asar_transaction.mjs',
            'theme-acrylic.css', 'package-lock.json', 'plugins.config.example.json', 'wallpaper_engine_reader.js']) {
            fs.cpSync(path.join(repo, file), path.join(toolkit, file), { recursive: true });
        }
        fs.symlinkSync(path.join(repo, 'node_modules'), path.join(toolkit, 'node_modules'),
            process.platform === 'win32' ? 'junction' : 'dir');
        const title = 'private-title-canary';
        const bytes = Buffer.from('private-poster-bytes-canary');
        const poster = path.join(temp, 'private-poster-canary.png');
        const video = path.join(temp, 'private-video-canary.mp4');
        fs.writeFileSync(poster, bytes);
        fs.writeFileSync(video, 'private-video-bytes-canary');
        fs.appendFileSync(path.join(toolkit, 'wallpaper_engine_reader.js'), `\nmodule.exports.getActiveWallpaper = () => {
    require('node:fs').appendFileSync(${JSON.stringify(path.join(temp, 'media-read-log'))}, 'resolved\u005cn');
    return { title: ${JSON.stringify(title)}, dir: ${JSON.stringify(temp)}, type: 'video', mediaType: 'image/png', mediaPath: ${JSON.stringify(poster)},
        videoPath: ${JSON.stringify(video)}, videoMime: 'video/mp4' };
};\n`);
        const config = path.join(toolkit, 'wallpaper_config.json');
        const shim = path.join(temp, 'host.cjs');
        fs.writeFileSync(shim, `const host = require(${JSON.stringify(path.join(toolkit, 'core/host_env.js'))});
const detect = host.detectInstallationDir;
const paths = require(${JSON.stringify(path.join(toolkit, 'core/wallpaper_paths.js'))});
paths.steamPathFromLookup = () => null;
paths.steamInstallations = () => [${JSON.stringify(path.join(temp, 'standalone-steam'))}];
Object.assign(host, {
    detectInstallationDir: value => detect(value || ${JSON.stringify(path.join(temp, 'true'))}),
    probeInstallationDir: () => ${JSON.stringify(path.join(temp, 'true'))},
    checkIfAppIsRunning: () => false, cleanElectronCache: () => {}, resignAppOnMac: () => {}
});\n`);
        const input = path.join(temp, 'original');
        fs.mkdirSync(path.join(input, 'dist'), { recursive: true });
        fs.writeFileSync(path.join(input, 'package.json'), '{"name":"antigravity","version":"2.36.0","main":"dist/main.js"}');
        for (const name of ['main.js', 'preload.js', 'menu.js']) fs.writeFileSync(path.join(input, 'dist', name), '"use strict";\n');
        fs.writeFileSync(path.join(input, 'dist', 'utils.js'),
            'exports.getHubWebContents = win => win.hub;\nexports.getLastFocusedLocalHubWindow = () => null;\n');
        fs.writeFileSync(path.join(input, 'dist', 'authBootstrap.js'), 'exports.getActiveLsBaseUrl = () => null;\n');

        for (const enabled of [false, true]) {
            const profile = path.join(userHome, String(enabled));
            fs.mkdirSync(profile);
            const resources = path.join(temp, String(enabled), 'resources');
            fs.mkdirSync(resources, { recursive: true });
            const output = path.join(resources, 'app.asar');
            await asar.createPackage(input, output);
            const prior = JSON.stringify({ enabled, workshopId: '990887766554433221', custom: 'private-config-canary' });
            fs.writeFileSync(config, prior);
            const env = { ...process.env, HOME: profile, USERPROFILE: profile, LOCALAPPDATA: profile,
                AG_BASELINE_STORE: path.join(temp, 'baselines'), AG_DISABLE_FAST_ASAR: enabled ? '0' : '1' };
            const base = process.platform === 'win32' ? profile : process.platform === 'darwin'
                ? path.join(profile, 'Library', 'Application Support') : path.join(profile, '.local', 'state');
            const runtimeDir = path.join(base, 'antigravity2-cn');
            const { createWallpaperState, installationKey } = require('../core/wallpaper_state');
            const state = createWallpaperState(runtimeDir);
            const requested = { workshopId: '112233445566778899', blur: 3 };
            const requestId = state.createRequest(enabled
                ? { scope: installationKey(resources), bootstrap: true, config: requested } : requested);
            execFileSync(process.execPath, ['--require', shim, path.join(toolkit, 'localization_engine.js'),
                ...(enabled ? [] : ['--install-dir', resources]), '--confirm-unverified-baseline', '--wallpaper',
                '--hub-config-request', requestId], { cwd: toolkit, env });
            state.removeRequest(requestId);
            assert.equal(state.read().installations[installationKey(resources)].settings.workshopId, '112233445566778899');
            const entry = asar.extractFile(output, 'dist/preload.js').toString();
            const injectedCode = asar.listPackage(output).filter(name => name.endsWith('.js')).map(name =>
                asar.extractFile(output, name.replace(/^[/\\]/, '').replaceAll('\\', '/')).toString()).join('\n');
            for (const canary of [title, bytes.toString('base64'), 'private-config-canary', 'private-video-canary',
                'private-toolkit-canary', 'private-home-canary', '990887766554433221', '112233445566778899',
                JSON.stringify(process.execPath).slice(1, -1)]) {
                assert.equal(injectedCode.includes(canary), false, `personal value appeared in ASAR (${canary.replace(/.*[\\/]/, '')})`);
            }
            assert.equal(fs.readFileSync(config, 'utf8'), prior, 'legacy checkout configuration stays unchanged');
            if (!enabled) assert.equal(fs.existsSync(path.join(temp, 'media-read-log')), false, 'disabled wallpaper did not resolve media');
            assert.ok(entry.includes('antigravity-we-style'), 'wallpaper runtime support remains available');
            assert.ok(entry.includes("player.crossOrigin = 'anonymous'"), 'video can be sampled on the canvas');
            if (enabled) {
                const second = path.join(temp, 'second-install', 'resources');
                fs.mkdirSync(second, { recursive: true });
                await asar.createPackage(input, path.join(second, 'app.asar'));
                const secondRequest = state.createRequest({ workshopId: '8877665544332211', blur: 9 });
                execFileSync(process.execPath, ['--require', shim, path.join(toolkit, 'localization_engine.js'),
                    '--install-dir', second, '--confirm-unverified-baseline', '--wallpaper', '--hub-config-request', secondRequest],
                    { cwd: toolkit, env });
                state.removeRequest(secondRequest);
                assert.equal(state.read().installations[installationKey(second)].settings.workshopId, '8877665544332211');
                const scoped = state.createRequest({ scope: installationKey(second), config: { workshopId: '8877665544332211', blur: 7 } });
                execFileSync(process.execPath, ['--require', shim, path.join(toolkit, 'localization_engine.js'),
                    '--confirm-unverified-baseline', '--wallpaper', '--hub-config-request', scoped], { cwd: toolkit, env });
                state.removeRequest(scoped);
                assert.equal(state.read().installations[installationKey(second)].settings.blur, 7);
                assert.equal(state.read().installations[installationKey(resources)].settings.blur, 3);
            }
            const extraction = path.join(temp, `extracted-${enabled}`);
            await checkPackagedProtocol({ output, runtimeDir, enabled, extraction });
            if (enabled && process.env.AG_ELECTRON_BINARY) {
                const preload = path.join(extraction, 'dist', 'preload.js');
                const contents = fs.readFileSync(preload, 'utf8');
                const anchor = '\n})();\n/* --- ANTIGRAVITY CHINESE LOCALIZATION END --- */';
                assert.ok(contents.includes(anchor));
                fs.writeFileSync(preload, contents.replace(anchor, () => `\n    __agBus.on('wallpaper:frame', frame => {
        if (frame?.isVideoSample && frame.bins) require('electron').ipcRenderer.send('fixture-wallpaper-sample', frame.bins.length);
    });${anchor}`));
                fs.copyFileSync(path.join(repo, 'tools', 'electron_wallpaper_fixture.cjs'), path.join(extraction, 'electron-fixture.cjs'));
                fs.writeFileSync(path.join(extraction, 'package.json'), '{"name":"wallpaper-fixture","version":"1.0.0","main":"electron-fixture.cjs"}');
                fs.writeFileSync(path.join(extraction, 'fixture.json'), JSON.stringify({ resources, state: state.file }));
                const electronEnv = { ...env };
                delete electronEnv.ELECTRON_RUN_AS_NODE;
                const native = execFileSync(process.env.AG_ELECTRON_BINARY, [extraction], {
                    env: electronEnv, timeout: 45_000, windowsHide: true, encoding: 'utf8'
                });
                assert.match(native, /Native Electron wallpaper privacy fixture passed/);
            }
            if (enabled) await checkStandaloneHub({ temp, toolkit, shim, env, state, resources,
                second: path.join(temp, 'second-install', 'resources') });
        }
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
});
