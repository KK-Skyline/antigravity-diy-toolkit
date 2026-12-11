import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { createPackage, extractFile, getRawHeader } from '@electron/asar';

const repository = fileURLToPath(new URL('../', import.meta.url));
const fixtureFiles = fileURLToPath(new URL('./fixtures/first-apply/', import.meta.url));
const shim = path.join(fixtureFiles, 'host.cjs');
const workshopId = '91000217';
const archiveHash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function writeSteamLibraries(steam, libraries) {
    const apps = path.join(steam, 'steamapps');
    fs.mkdirSync(apps, { recursive: true });
    const values = libraries.map((library, index) => `"${index}"\n{\n"path" "${library.replaceAll('\\', '\\\\')}"\n"apps"\n{\n"431960" "1"\n}\n}`).join('\n');
    fs.writeFileSync(path.join(apps, 'libraryfolders.vdf'), '"libraryfolders"\n{\n' + values + '\n}\n');
}

async function fixture(t, { stock = false, secondImage = false, noPython = false, restartFailure = false, legacyRegistry = false,
    omitRuntimeDeps = false, staleSteam = false, customInstall = false } = {}) {
    const parent = fs.realpathSync.native(os.tmpdir());
    const root = fs.mkdtempSync(path.join(parent, 'ag-first-apply-'));
    const host = { root };
    t.after(async () => {
        if (host.server) {
            if (host.server.exitCode === null && host.server.signalCode === null) host.server.kill();
            await host.closed;
        }
        assert.equal(path.dirname(root), parent);
        assert.match(path.basename(root), /^ag-first-apply-/);
        fs.rmSync(root, { recursive: true, force: true });
    });
    fs.writeFileSync(path.join(root, '.first-apply-fixture'), '');

    const home = path.join(root, 'home');
    const toolkit = path.join(root, 'toolkit');
    const resources = path.join(root, 'host', 'resources');
    const live = path.join(resources, 'app.asar');
    const baselineStore = path.join(root, 'baselines');
    const env = {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
        HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, XDG_STATE_HOME: path.join(home, '.local', 'state'),
        TEMP: root, TMP: root, TMPDIR: root, AG_BASELINE_STORE: baselineStore, PYTHONDONTWRITEBYTECODE: '1',
        ATG_FIRST_APPLY_ROOT: root, ATG_FIRST_APPLY_STOCK: stock ? '1' : '0', ATG_FIRST_APPLY_NO_PYTHON: noPython ? '1' : '0',
        ATG_FIRST_APPLY_RESTART_FAILURE: restartFailure ? '1' : '0', ATG_FIRST_APPLY_LEGACY_REGISTRY: legacyRegistry ? '1' : '0',
        ATG_FIRST_APPLY_STALE_STEAM: staleSteam ? '1' : '0', ATG_FIRST_APPLY_CUSTOM_INSTALL: customInstall ? '1' : '0'
    };
    for (const directory of [home, toolkit, resources]) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (restartFailure) fs.writeFileSync(path.join(root, 'host', 'Antigravity.exe'), 'A test marker, never an executable.');
    const deps = omitRuntimeDeps ? [] : ['node_modules'];
    for (const entry of ['package.json', 'package-lock.json', ...deps, 'README.md', 'asar_transaction.mjs',
        'localization_engine.js', 'wallpaper_engine_reader.js', 'wallpaper_config.json', 'wallpaper_hub_server.js',
        'prepare_hd_wallpaper.py', 'extract_scene_pkg.py', 'wallpaper_paths.py', 'hub.js', 'hub.css', 'theme-acrylic.css',
        'hub_i18n.js', 'hub_i18n.css', 'core', 'plugins', 'dicts', 'dicts_tw']) {
        fs.cpSync(path.join(repository, entry), path.join(toolkit, entry), { recursive: true });
    }
    const defaults = JSON.parse(fs.readFileSync(path.join(toolkit, 'wallpaper_config.json'), 'utf8'));
    assert.equal(defaults.enabled, false, 'A clean download must keep its shipped disabled preference');
    assert.equal(defaults.workshopId, '0');

    const source = path.join(root, 'source');
    fs.mkdirSync(path.join(source, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(source, 'package.json'), '{"name":"first-apply-fixture","version":"2.37.0","main":"dist/main.js"}');
    for (const file of ['main.js', 'preload.js', 'menu.js', 'tray.js', 'updater.js', 'keybindings.js', 'debugConsole.js']) {
        fs.writeFileSync(path.join(source, 'dist', file), 'void 0;\n');
    }
    // The synthetic host exposes the same callable boundaries checked by the installer.
    // 合成宿主提供安装器实际检查的可调用接口。
    fs.writeFileSync(path.join(source, 'dist', 'utils.js'), [
        'exports.getLastFocusedLocalHubWindow = () => null;',
        'exports.getHubWebContents = () => null;',
        ''
    ].join('\n'));
    fs.writeFileSync(path.join(source, 'dist', 'authBootstrap.js'), 'exports.getActiveLsBaseUrl = () => null;\n');
    await createPackage(source, live);

    const steam = path.join(root, legacyRegistry ? 'Steam 游戏' : 'SteamLibrary');
    let libraries = stock ? [steam] : [path.join(root, 'Library A'), path.join(root, '素材 Library B')];
    if (staleSteam) {
        const oldSteam = path.join(root, 'Old Steam installation');
        writeSteamLibraries(oldSteam, [oldSteam, path.join(root, 'Removed Steam library')]);
        libraries = [path.join(root, 'Downloaded 库')];
        const common = process.platform === 'win32' ? steam : process.platform === 'darwin'
            ? path.join(home, 'Library', 'Application Support', 'Steam') : path.join(home, '.local', 'share', 'Steam');
        writeSteamLibraries(common, libraries);
    } else {
        writeSteamLibraries(steam, libraries);
    }
    const wallpaperDirs = libraries.map((library, index) => {
        const directory = path.join(library, 'steamapps', 'workshop', 'content', '431960', workshopId);
        fs.mkdirSync(path.join(directory, 'media'), { recursive: true });
        const cover = index ? 'orange.png' : 'teal.png';
        const image = secondImage && index === 1;
        const entry = image ? 'art.png' : 'clip.mp4';
        fs.copyFileSync(path.join(fixtureFiles, image ? 'teal.png' : entry), path.join(directory, 'media', entry));
        // Windows copies retain source timestamps, so write the poster after the fixture media.
        // Windows 复制会保留源文件时间，因此在夹具媒体写入后再创建封面。
        fs.writeFileSync(path.join(directory, 'preview.png'), fs.readFileSync(path.join(fixtureFiles, cover)));
        fs.writeFileSync(path.join(directory, 'project.json'), JSON.stringify({
            title: 'Fixture ' + (index ? 'B' : 'A'), type: image ? 'image' : 'video', file: 'media/' + entry, preview: 'preview.png'
        }));
        return directory;
    });
    const runtime = path.join(process.platform === 'win32' ? home : process.platform === 'darwin'
        ? path.join(home, 'Library', 'Application Support') : path.join(home, '.local', 'state'), 'antigravity2-cn');
    return Object.assign(host, { toolkit, resources, baselineStore, live, env, runtime, steam, libraries, wallpaperDirs });
}

function installFixture(host, wallpaper) {
    const args = ['--require', shim, path.join(host.toolkit, 'localization_engine.js'),
        '--confirm-unverified-baseline', '--no-kill', '--install-dir', path.dirname(host.resources)];
    if (wallpaper) args.push('--wallpaper');
    const result = spawnSync(process.execPath, args, { cwd: host.toolkit, env: host.env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(result.error?.code, undefined, 'Fixture installer did not complete');
    assert.equal(result.status, 0, 'Fixture installer failed: ' + result.stderr);
    assert.ok(fs.existsSync(host.baselineStore), 'The synthetic archive must receive an actual baseline');
    assert.match(extractFile(host.live, 'dist/preload.js').toString(), /ANTIGRAVITY CHINESE LOCALIZATION START/);
}

function installation(host) {
    const file = path.join(host.runtime, 'wallpaper', 'wallpaper_config.json');
    if (!fs.existsSync(file)) return null;
    const values = Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).installations || {});
    assert.equal(values.length, 1, 'The fixture must have only one registered installation');
    return values[0];
}

async function startHub(host) {
    const script = path.join(host.toolkit, 'wallpaper_hub_server.js');
    if (!host.server) {
        const production = fs.readFileSync(script, 'utf8');
        assert.match(production, /const PORT = 3210;/);
        assert.match(production, /server\.listen\(PORT, HOST, \(\) => \{/);
        // Only the fixture copy binds an ephemeral port to avoid the user's running Hub.
        // 仅让夹具副本监听临时端口，避开用户正在运行的 Hub。
        fs.writeFileSync(script, production.replace('const PORT = 3210;', 'let PORT = 0;')
            .replace('server.listen(PORT, HOST, () => {', 'server.listen(PORT, HOST, () => { PORT = server.address().port;'));
    }
    const server = fork(script, ['--open-browser'], { cwd: host.toolkit, env: host.env, execArgv: ['--require', shim],
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    host.server = server;
    host.closed = once(server, 'close');
    server.stdout.resume();
    server.stderr.resume();
    const launchFile = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Fixture Hub did not launch the browser')), 10_000);
        server.once('message', file => { clearTimeout(timer); resolve(file); });
        server.once('exit', code => { clearTimeout(timer); reject(new Error('Fixture Hub exited before launch: ' + code)); });
    });
    const launch = fs.readFileSync(launchFile, 'utf8').match(/location\.replace\("(http:\/\/127\.0\.0\.1:\d+\/#launch=[a-f0-9]{64})"\)/);
    assert.ok(Boolean(launch), 'The official launch document must supply the session ticket');
    const url = new URL(launch[1]);
    assert.notEqual(url.port, '3210');
    return url;
}

async function openHub(host) {
    const url = await startHub(host);
    const response = await fetch(url.origin + '/_hub/session', { method: 'POST', signal: AbortSignal.timeout(5000),
        headers: { Origin: url.origin, Authorization: 'Bearer ' + url.hash.slice('#launch='.length) } });
    assert.equal(response.status, 200, 'The official Hub launch must establish a browser session');
    const { session } = await response.json();
    assert.ok(typeof session === 'string' && session.length > 0);
    return async (route, value) => fetch(url.origin + route, {
        method: value ? 'POST' : 'GET', signal: AbortSignal.timeout(20_000), body: value ? JSON.stringify(value) : undefined,
        headers: { Origin: url.origin, Authorization: 'Bearer ' + session, ...(value ? { 'Content-Type': 'application/json' } : {}) }
    });
}

async function catalog(hub) {
    const response = await hub('/api/wallpapers');
    assert.equal(response.status, 200);
    return response.json();
}

async function choose(hub, item, { operationId = randomBytes(16).toString('hex'), autoRestart = false } = {}) {
    assert.ok(item, 'The requested fixture must be visible before applying');
    const response = await hub('/api/apply', { workshopId: item.id, autoRestart,
        ...(item.resourceId ? { resourceId: item.resourceId, operationId } : {}) });
    return { status: response.status, data: await response.json(), operationId };
}

function applicationResult(status, data) {
    const code = data.operation?.code || data.code;
    return 'HTTP ' + status + (typeof code === 'string' && /^[A-Z_]+$/.test(code) ? ' ' + code : '');
}

test('F00: a clean Hub serves the scripts and styles referenced by its page', async t => {
    const host = await fixture(t, { omitRuntimeDeps: true });
    const { origin } = await startHub(host);
    const page = await fetch(origin, { signal: AbortSignal.timeout(5000) });
    assert.equal(page.status, 200);
    const html = await page.text();
    for (const [asset, attribute, mime] of [
        ['hub.js', 'src', 'text/javascript'],
        ['hub.css', 'href', 'text/css'],
        ['hub_i18n.js', 'src', 'text/javascript'],
        ['hub_i18n.css', 'href', 'text/css']
    ]) {
        assert.ok(html.includes(`${attribute}="/${asset}"`), asset + ' must be referenced by the page');
        const response = await fetch(origin + '/' + asset, { signal: AbortSignal.timeout(5000) });
        assert.equal(response.status, 200, asset);
        assert.equal(response.headers.get('content-type')?.split(';')[0], mime, asset);
        const body = Buffer.from(await response.arrayBuffer());
        assert.ok(body.equals(fs.readFileSync(path.join(repository, asset))), asset);
    }
});

test('F00: first installation explains missing local runtime dependencies', async t => {
    const host = await fixture(t, { omitRuntimeDeps: true });
    const before = archiveHash(host.live);
    const result = spawnSync(process.execPath, ['--require', shim, path.join(host.toolkit, 'localization_engine.js'),
        '--wallpaper', '--no-kill', '--install-dir', path.dirname(host.resources)], {
        cwd: host.toolkit, env: host.env, encoding: 'utf8', timeout: 20_000
    });
    assert.equal(result.error?.code, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /@electron\/asar/);
    assert.match(result.stderr, /npm ci --omit=dev/, 'Missing dependencies must explain the project-root install command');

    const hub = await openHub(host);
    const [resource] = (await catalog(hub)).wallpapers;
    const { status, data, operationId } = await choose(hub, resource);
    assert.equal(status, 409);
    assert.equal(data.code, 'RUNTIME_DEPENDENCIES_MISSING');
    assert.match(data.error, /npm ci --omit=dev/);
    const poll = await hub('/api/application?operationId=' + operationId);
    assert.equal(poll.status, 200);
    assert.deepEqual((await poll.json()).operation, data.operation);
    assert.deepEqual((await choose(hub, resource, { operationId })).data.operation, data.operation);

    assert.equal(archiveHash(host.live), before);
    assert.deepEqual(fs.readdirSync(host.resources), ['app.asar']);
    assert.equal(fs.existsSync(host.baselineStore), false);
    assert.equal(installation(host), null);
});

test('F00: a clean Hub directs users to first installation when baseline consent is missing', async t => {
    const host = await fixture(t, { stock: true });
    const original = archiveHash(host.live);
    const hub = await openHub(host);
    const { status, data } = await choose(hub, (await catalog(hub)).wallpapers[0]);
    assert.ok(status >= 400 && data.success === false, 'Apply must refuse an unconfirmed baseline');
    assert.equal(archiveHash(host.live), original);
    assert.equal(fs.existsSync(host.baselineStore), false);
    assert.equal(installation(host), null);
    assert.match(String(data.error || data.message || ''), /首次安装|先安装|确认.*基线|--confirm-unverified-baseline|first[ -]time install|confirm.*baseline/i,
        'Rejection must explain the first-installation step');
});

for (const wallpaper of [true, false]) {
    const scenario = wallpaper ? 'a persisted disabled installation' : 'a confirmed baseline without an installation record';
    test('F01: choosing the first wallpaper prepares media from ' + scenario, async t => {
        const host = await fixture(t, { stock: true });
        installFixture(host, wallpaper);
        const hub = await openHub(host);
        const before = await catalog(hub);
        const registered = installation(host);
        assert.equal(wallpaper ? registered?.settings.enabled : registered, wallpaper ? false : null);
        assert.equal(before.wallpapers.some(item => item.isActive), false, 'Opening Hub does not select a wallpaper');
        const initialApplication = await hub('/api/application');
        assert.equal(initialApplication.status, 200);
        assert.equal((await initialApplication.json()).enabled, false);
        const { status, data, operationId } = await choose(hub, before.wallpapers[0]);
        const result = installation(host);
        assert.equal(result?.candidate?.settings?.enabled ?? result?.settings.enabled, true,
            'Selecting a wallpaper must enable the prepared selection (' + applicationResult(status, data) + ')');
        assert.equal(status, 202, 'Preparing a wallpaper must wait for its first display');
        assert.equal(data.operation?.operationId, operationId);
        assert.equal(data.operation?.status, 'prepared');
        assert.equal(data.enabled, false, 'The effective enabled setting changes only after presentation');
        assert.equal(result.settings.enabled, false);
        assert.equal(result.candidate.media.dir, host.wallpaperDirs[0]);
        assert.equal(path.normalize(result.candidate.media.video), path.join('media', 'clip.mp4'));
        assert.equal(result.lastGood, null);
        const after = await catalog(hub);
        assert.equal(after.wallpapers.some(item => item.isActive), false, 'Prepared media cannot become current without display');
        const polled = await hub('/api/application?operationId=' + operationId);
        assert.equal(polled.status, 200);
        const polledApplication = await polled.json();
        assert.equal(polledApplication.operation?.status, 'prepared');
        assert.equal(polledApplication.enabled, false);
        const replay = await choose(hub, before.wallpapers[0], { operationId });
        assert.equal(replay.status, 202);
        assert.equal(replay.data.operation?.operationId, operationId);
        assert.equal(installation(host).candidate.preparedAt, result.candidate.preparedAt,
            'Replaying the same operation cannot repack or replace the pending installation');
    });
}

test('F02: a stale Steam library list and a custom client location recover through first installation', async t => {
    const host = await fixture(t, { stock: true, staleSteam: true, customInstall: true });
    const archiveBefore = archiveHash(host.live);
    const firstHub = await openHub(host);
    const { wallpapers } = await catalog(firstHub);
    assert.equal(wallpapers.length, 1, 'Hub must find the wallpaper in the surviving Steam library');
    const [item] = wallpapers;
    assert.equal(item.id, workshopId);
    assert.match(item.resourceId, /^[a-f0-9]{64}$/);

    const blocked = await choose(firstHub, item);
    assert.equal(blocked.status, 409, applicationResult(blocked.status, blocked.data));
    assert.equal(blocked.data.code, 'INSTALLATION_REQUIRED');
    assert.match(blocked.data.error, /README.*首次安装.*--install-dir.*重新打开壁纸库/);
    assert.equal(archiveHash(host.live), archiveBefore);
    assert.equal(fs.existsSync(host.baselineStore), false);

    installFixture(host, true);
    assert.equal(installation(host).installDir, path.dirname(host.resources));
    assert.equal(installation(host).settings.enabled, false);
    const oldSession = await choose(firstHub, item);
    assert.equal(oldSession.status, 409, applicationResult(oldSession.status, oldSession.data));
    assert.equal(oldSession.data.code, 'INSTALLATION_REQUIRED');
    host.server.kill();
    await host.closed;

    const reopened = await openHub(host);
    const choice = (await catalog(reopened)).wallpapers.find(wallpaper => wallpaper.resourceId === item.resourceId);
    const { status, data } = await choose(reopened, choice);
    assert.equal(status, 202, applicationResult(status, data));
    assert.equal(data.operation.status, 'prepared');
    assert.equal(data.operation.resourceId, item.resourceId);
    assert.equal(data.enabled, false);
    const record = installation(host);
    assert.equal(record.candidate.media.dir, host.wallpaperDirs[0]);
    const entry = path.join('media', 'clip.mp4');
    assert.equal(path.normalize(record.candidate.media.video), entry);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(host.root, 'prepare-args.json'), 'utf8')),
        [host.wallpaperDirs[0], '--project-entry', entry, '--preview-revision', item.resourceId]);
    assert.equal(record.settings.enabled, false);
    assert.equal(record.lastGood, null);
});

test('F02: Hub discovers VDF custom libraries and keeps duplicate Workshop IDs distinct', async t => {
    const host = await fixture(t);
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const sorted = wallpapers.sort((a, b) => a.title.localeCompare(b.title));
    assert.deepEqual(sorted.map(item => [item.id, item.title]), [[workshopId, 'Fixture A'], [workshopId, 'Fixture B']],
        'Both custom library entries must appear, even with the same Workshop ID');
    assert.ok(sorted.every(item => /^[a-f0-9]{64}$/.test(item.resourceId)));
    assert.notEqual(sorted[0].resourceId, sorted[1].resourceId);
    for (const [index, item] of sorted.entries()) {
        const response = await hub('/api/preview/' + item.resourceId);
        assert.equal(response.status, 200);
        const expected = fs.readFileSync(path.join(fixtureFiles, index ? 'orange.png' : 'teal.png'));
        assert.ok(Buffer.from(await response.arrayBuffer()).equals(expected), 'Preview must belong to the selected library');
    }
});

test('F02: Win32 drive-letter aliases keep one card and one stable identity per library',
    { skip: process.platform !== 'win32' && 'Win32 drive-letter aliases' }, async t => {
        const host = await fixture(t);
        const [firstLibrary, secondLibrary] = host.libraries;
        const upperAlias = firstLibrary[0].toUpperCase() + firstLibrary.slice(1);
        const lowerAlias = firstLibrary[0].toLowerCase() + firstLibrary.slice(1);
        assert.notEqual(upperAlias, lowerAlias);
        writeSteamLibraries(host.steam, [upperAlias, secondLibrary]);
        const hub = await openHub(host);
        const identities = wallpapers => wallpapers.map(item => [item.title, item.id, item.resourceId]).sort();
        const initial = identities((await catalog(hub)).wallpapers);
        assert.deepEqual(initial.map(([title, id]) => [title, id]),
            [['Fixture A', workshopId], ['Fixture B', workshopId]]);
        assert.notEqual(initial[0][2], initial[1][2]);

        async function catalogueAfter(libraries) {
            writeSteamLibraries(host.steam, libraries);
            const refresh = await hub('/api/wallpapers?refresh=1');
            assert.equal(refresh.status, 200);
            return identities((await refresh.json()).wallpapers);
        }

        await t.test('both aliases share one card while separate libraries stay distinct', async () => {
            assert.deepEqual(await catalogueAfter([upperAlias, secondLibrary, lowerAlias]), initial);
        });
        await t.test('changing only the drive-letter spelling preserves the identity', async () => {
            assert.deepEqual(await catalogueAfter([lowerAlias, secondLibrary]), initial);
        });
    });

test('F02: upgrading drive-letter handling keeps the existing active library',
    { skip: process.platform !== 'win32' && 'Win32 drive-letter upgrade' }, async t => {
        const host = await fixture(t, { secondImage: true });
        const [otherLibrary, imageLibrary] = host.libraries;
        const lowerAlias = imageLibrary[0].toLowerCase() + imageLibrary.slice(1);
        writeSteamLibraries(host.steam, [otherLibrary, lowerAlias]);
        installFixture(host, true);
        const paths = path.join(host.toolkit, 'core', 'wallpaper_paths.js');
        const original = fs.readFileSync(paths, 'utf8');
        const canonical = 'return relative === null ? null : path.join(WINDOWS ? root.toUpperCase() : root, relative);';
        const legacy = 'return relative === null ? null : path.join(root, relative);';
        assert.ok(original.includes(canonical) || original.includes(legacy));
        fs.writeFileSync(paths, original.replace(canonical, legacy));
        const oldHub = await openHub(host);
        const previous = (await catalog(oldHub)).wallpapers.find(item => item.title === 'Fixture B');
        assert.ok(previous);
        const prepared = await choose(oldHub, previous);
        assert.equal(prepared.status, 202, applicationResult(prepared.status, prepared.data));

        const stateModule = await import(pathToFileURL(path.join(host.toolkit, 'core', 'wallpaper_state.js')));
        const state = stateModule.default.createWallpaperState(host.runtime);
        const presentation = state.readInstallation(host.resources).presentation;
        const runId = randomBytes(16).toString('hex');
        assert.equal(presentation.operationId, prepared.operationId);
        assert.equal(state.claimPresentation(host.resources, presentation, runId), true);
        assert.equal(state.finishPresentation(host.resources, presentation, 'visible', undefined, runId), true);

        const oldList = await catalog(oldHub);
        assert.equal(oldList.activeResourceId, previous.resourceId);
        assert.deepEqual(oldList.wallpapers.filter(item => item.isActive).map(item => item.title), ['Fixture B']);
        const before = state.readInstallation(host.resources);
        assert.equal(before.settings.enabled, true);
        assert.equal(before.media.dir[0], lowerAlias[0]);
        assert.equal(path.relative(before.media.dir, host.wallpaperDirs[1]), '');
        host.server.kill();
        await host.closed;

        fs.writeFileSync(paths, original);

        const upgradeHub = await openHub(host);
        const receipt = path.join(host.root, 'fixture-drive-alias-probes');
        fs.writeFileSync(receipt, '', { flag: 'wx' });
        const probeMarks = () => fs.readFileSync(receipt, 'utf8');
        const application = await upgradeHub('/api/application');
        assert.equal(application.status, 200);
        const snapshot = await application.json();
        const upgraded = await catalog(upgradeHub);
        const after = state.readInstallation(host.resources);
        assert.equal(after.settings.enabled, true);
        assert.equal(after.lastGood, before.lastGood);
        assert.equal(path.relative(after.media.dir, host.wallpaperDirs[1]), '');
        const newImage = upgraded.wallpapers.find(item => item.title === 'Fixture B');
        assert.ok(newImage);
        assert.equal(upgraded.wallpapers.length, 2);
        t.diagnostic(JSON.stringify({ originalCardWasActive: previous.resourceId === oldList.activeResourceId,
            persistedIdStillActiveInSnapshot: snapshot.activeResourceId === previous.resourceId,
            imageIdChanged: previous.resourceId !== newImage.resourceId,
            effectiveSelectionEnabled: snapshot.enabled, activeCards: upgraded.wallpapers.filter(item => item.isActive).length }));
        await t.test('the original library stays active after an alias-only change', () => {
            assert.deepEqual(upgraded.wallpapers.filter(item => item.isActive).map(item => item.title), ['Fixture B']);
            assert.notEqual(previous.resourceId, newImage.resourceId);
            assert.equal(upgraded.activeResourceId, newImage.resourceId);
            assert.equal(snapshot.activeResourceId, newImage.resourceId);
            assert.equal(snapshot.operation?.resourceId, newImage.resourceId);
        });
        await t.test('active alias status revalidates with a shared asynchronous worker', async () => {
            assert.doesNotMatch(probeMarks(), /[DR]/, 'the cold status or catalogue ran a synchronous probe');
            const before = probeMarks().length;
            for (let i = 0; i < 3; i++) {
                const reply = await upgradeHub('/api/application');
                assert.equal(reply.status, 200);
                assert.equal((await reply.json()).activeResourceId, newImage.resourceId);
            }
            const warm = probeMarks().slice(before);
            t.diagnostic(JSON.stringify({ warmStatusReads: 3, probeMarks: warm }));
            assert.equal(warm, 'CCC', 'warm status should classify on the running worker without new process starts');
        });
        await t.test('new bytes at the old path do not become active automatically', async () => {
            const entry = path.join(host.wallpaperDirs[1], 'media', 'art.png');
            fs.writeFileSync(entry, fs.readFileSync(path.join(fixtureFiles, 'orange.png')));
            const status = await upgradeHub('/api/application');
            assert.equal(status.status, 200);
            assert.equal((await status.json()).activeResourceId, previous.resourceId);
            const response = await upgradeHub('/api/wallpapers?refresh=1');
            assert.equal(response.status, 200);
            const list = (await response.json()).wallpapers;
            const changed = list.find(item => item.title === 'Fixture B');
            assert.ok(changed);
            assert.notEqual(changed.resourceId, newImage.resourceId);
            assert.equal(changed.isActive, false);
        });
        await t.test('removing the original library does not activate another library', async () => {
            writeSteamLibraries(host.steam, [otherLibrary]);
            const response = await upgradeHub('/api/wallpapers?refresh=1');
            assert.equal(response.status, 200);
            const list = (await response.json()).wallpapers;
            assert.deepEqual(list.map(item => [item.title, item.id, item.isActive]), [['Fixture A', workshopId, false]]);
        });
    });

test('F02: Preview batches and cached bodies use resource identities across libraries', async t => {
    const host = await fixture(t);
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const sorted = wallpapers.sort((a, b) => a.title.localeCompare(b.title));
    assert.deepEqual(sorted.map(item => item.id), [workshopId, workshopId]);
    assert.notEqual(sorted[0].resourceId, sorted[1].resourceId);

    async function requestBatch(items) {
        const response = await hub('/api/preview-batch', { items });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'application/octet-stream');
        const bytes = Buffer.from(await response.arrayBuffer());
        const results = new Map();
        for (let offset = 0; offset < bytes.length;) {
            const index = bytes.readUInt8(offset);
            const status = bytes.readUInt16BE(offset + 1);
            const length = bytes.readUInt32BE(offset + 3);
            const hasDigest = status === 200 || status === 204;
            const header = hasDigest ? 40 : 8;
            assert.ok(offset + header + length <= bytes.length);
            assert.ok(index < items.length && !results.has(index));
            results.set(index, {
                status, digest: hasDigest ? bytes.toString('hex', offset + 8, offset + header) : null,
                body: bytes.subarray(offset + header, offset + header + length),
            });
            offset += header + length;
        }
        assert.equal(results.size, items.length);
        return items.map((_, index) => results.get(index));
    }

    const inputs = sorted.map(({ resourceId, previewRevision: revision }) => {
        assert.match(revision, /^[a-f0-9]{64}$/);
        return { resourceId, revision, content: null, reuse: false };
    });
    const cold = await requestBatch(inputs);
    for (const [index, frame] of cold.entries()) {
        const expected = fs.readFileSync(path.join(fixtureFiles, index ? 'orange.png' : 'teal.png'));
        assert.equal(frame.status, 200);
        assert.deepEqual(frame.body, expected);
        assert.equal(frame.digest, createHash('sha256').update(expected).digest('hex'));
        const query = new URLSearchParams({ revision: inputs[index].revision, content: frame.digest });
        const single = await hub('/api/preview/' + inputs[index].resourceId + '?' + query);
        assert.equal(single.status, 200);
        assert.deepEqual(Buffer.from(await single.arrayBuffer()), expected);
    }

    const reuse = inputs.map((item, index) => ({ ...item, content: cold[index].digest, reuse: true }));
    const warm = await requestBatch(reuse);
    assert.deepEqual(warm.map(frame => [frame.status, frame.digest, frame.body.length]),
        cold.map(frame => [204, frame.digest, 0]));
    const fresh = await requestBatch([{ ...reuse[0], content: cold[1].digest }, reuse[1]]);
    assert.deepEqual(fresh.map(frame => [frame.status, frame.body.length]), [[409, 0], [204, 0]]);

    const legacy = await hub('/api/preview-batch', { items: [{ ...inputs[0], resourceId: workshopId }] });
    assert.equal(legacy.status, 400);
    await legacy.json();
});

test('F02: Win32 discovers custom libraries when the Steam registry path uses a legacy code page',
    { skip: process.platform !== 'win32' && 'Win32 Steam registry encoding' }, async t => {
        const host = await fixture(t, { legacyRegistry: true });
        const hub = await openHub(host);
        const { wallpapers } = await catalog(hub);
        assert.deepEqual(wallpapers.map(item => item.title).sort(), ['Fixture A', 'Fixture B'],
            'The Hub must find both VDF libraries from a Steam registry path containing Chinese characters');
    });

test('F03: selecting the duplicate ID in library B prepares only the selected video', async t => {
    const host = await fixture(t);
    installFixture(host, true);
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const item = wallpapers.find(wallpaper => wallpaper.title === 'Fixture B');
    const { status, data } = await choose(hub, item);
    assert.equal(status, 202, applicationResult(status, data));
    const { candidate } = installation(host);
    assert.equal(candidate.resourceId, item.resourceId);
    assert.equal(candidate.media.dir, host.wallpaperDirs[1]);
    assert.equal(path.normalize(candidate.media.video), path.join('media', 'clip.mp4'));
    const argv = JSON.parse(fs.readFileSync(path.join(host.root, 'prepare-args.json'), 'utf8'));
    assert.deepEqual(argv, [host.wallpaperDirs[1], '--project-entry', path.join('media', 'clip.mp4'),
        '--preview-revision', item.resourceId], 'Preparation must pass the exact Workshop directory, entry and revision');
    const poster = 'preview_hd.' + item.resourceId + '.jpg';
    if (fs.existsSync(path.join(host.wallpaperDirs[1], poster))) {
        assert.equal(candidate.media.poster, poster, 'A generated poster must belong to the selected resource revision');
        assert.equal(fs.existsSync(path.join(host.wallpaperDirs[0], poster)), false, 'Preparation must not write to the other library');
    }
});

test('F03: an image uses its project entry and does not invoke video preparation', async t => {
    const host = await fixture(t, { secondImage: true });
    installFixture(host, true);
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const item = wallpapers.find(wallpaper => wallpaper.title === 'Fixture B');
    const { status, data } = await choose(hub, item);
    assert.equal(status, 202, applicationResult(status, data));
    const { candidate } = installation(host);
    assert.equal(candidate.resourceId, item.resourceId);
    assert.equal(candidate.media.dir, host.wallpaperDirs[1]);
    assert.equal(path.normalize(candidate.media.poster), path.join('media', 'art.png'));
    assert.equal(candidate.media.video, null);
    assert.equal(fs.existsSync(path.join(host.root, 'prepare-args.json')), false);
});

test('F05: legacy reinstallation retains only the exact last good Workshop source', async t => {
    const host = await fixture(t, { secondImage: true });
    const [previousDir, otherDir] = host.wallpaperDirs;
    const lowIds = ['91000219', '91000220', '91000222'];
    const pngChunk = (tag, data) => {
        const header = Buffer.alloc(8);
        header.writeUInt32BE(data.length);
        header.write(tag, 4);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])));
        return Buffer.concat([header, data, crc]);
    };
    const dimensions = Buffer.alloc(13);
    dimensions.writeUInt32BE(320);
    dimensions.writeUInt32BE(180, 4);
    dimensions[8] = 8;
    const low = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', dimensions),
        pngChunk('IDAT', deflateSync(Buffer.alloc(321 * 180))), pngChunk('IEND', Buffer.alloc(0))]);
    for (const id of lowIds) {
        const directory = path.join(path.dirname(otherDir), id);
        fs.mkdirSync(directory);
        fs.writeFileSync(path.join(directory, 'preview.png'), low);
        fs.writeFileSync(path.join(directory, 'project.json'), JSON.stringify({ type: 'image', file: 'preview.png' }));
    }
    installFixture(host, true);
    const stateModule = await import(pathToFileURL(path.join(host.toolkit, 'core', 'wallpaper_state.js')));
    const state = stateModule.default.createWallpaperState(host.runtime);
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const previous = wallpapers.find(item => item.title === 'Fixture A');
    const otherLibrary = wallpapers.find(item => item.title === 'Fixture B');
    const prepared = await choose(hub, previous);
    assert.equal(prepared.status, 202, applicationResult(prepared.status, prepared.data));
    const expected = state.readInstallation(host.resources).presentation;
    const attempt = randomBytes(16).toString('hex');
    assert.ok(state.claimPresentation(host.resources, expected, attempt));
    assert.ok(state.finishPresentation(host.resources, expected, 'visible', undefined, attempt));

    const reapply = id => {
        const result = spawnSync(process.execPath, ['--require', shim, path.join(host.toolkit, 'localization_engine.js'),
            '--wallpaper', '--no-kill', '--install-dir', path.dirname(host.resources),
            '--hub-config', JSON.stringify({ workshopId: id })], { cwd: host.toolkit, env: host.env, encoding: 'utf8', timeout: 20_000 });
        assert.equal(result.status, 0, result.stderr);
        return installation(host);
    };
    const recovered = reapply(lowIds[0]);
    assert.deepEqual(recovered.lastGoodResource, { id: workshopId, dir: previousDir, resourceId: previous.resourceId });
    assert.equal(recovered.lastGood, workshopId);
    assert.equal(recovered.settings.workshopId, lowIds[0]);
    assert.equal(recovered.media.selectedId, lowIds[0]);
    assert.equal(recovered.media.dir, previousDir);
    assert.equal(recovered.media.resourceId, previous.resourceId);
    assert.equal(recovered.media.video, path.join('media', 'clip.mp4'));
    assert.deepEqual((await catalog(hub)).wallpapers.filter(item => item.isActive).map(item => item.resourceId), [previous.resourceId]);

    const account = state.read();
    const [scope] = Object.keys(account.installations);
    const altered = structuredClone(account);
    altered.installations[scope].media.selectedId = '91000221';
    fs.writeFileSync(state.file, JSON.stringify(altered));
    assert.equal((await (await hub('/api/config')).json()).activeResourceId, null);
    fs.writeFileSync(state.file, JSON.stringify(account));

    fs.appendFileSync(path.join(previousDir, 'project.json'), '\n');
    const changed = reapply(lowIds[1]);
    assert.deepEqual(changed.lastGoodResource, recovered.lastGoodResource);
    assert.equal(changed.media, null);

    writeSteamLibraries(host.steam, [host.libraries[1]]);
    const missing = reapply(lowIds[2]);
    assert.deepEqual(missing.lastGoodResource, recovered.lastGoodResource);
    assert.notEqual(missing.media?.dir, otherDir);
    assert.notEqual(missing.media?.resourceId, otherLibrary.resourceId);
    assert.equal(missing.media, null);
});

test('F05: a first selection without video stays failed after polling, replay and catalog refresh', async t => {
    const host = await fixture(t, { stock: true });
    installFixture(host, true);
    fs.unlinkSync(path.join(host.wallpaperDirs[0], 'media', 'clip.mp4'));
    const beforeArchive = archiveHash(host.live);
    const before = installation(host);
    const hub = await openHub(host);
    const item = (await catalog(hub)).wallpapers[0];
    const result = await choose(hub, item);
    assert.equal(result.status, 422, applicationResult(result.status, result.data));
    assert.equal(result.data.operation?.code, 'MISSING_MEDIA');
    assert.equal(result.data.operation?.status, 'failed');
    assert.ok(!JSON.stringify(result.data).includes(JSON.stringify(host.root).slice(1, -1)),
        'The Hub must not expose the local installation or Steam path');
    const polled = await hub('/api/application?operationId=' + result.operationId);
    assert.equal(polled.status, 200);
    assert.equal((await polled.json()).operation?.code, 'MISSING_MEDIA');
    const replay = await choose(hub, item, { operationId: result.operationId });
    assert.equal(replay.data.operation?.status, 'failed');
    assert.equal(replay.data.operation?.code, 'MISSING_MEDIA');
    assert.equal(replay.data.operation?.operationId, result.operationId);
    assert.equal((await catalog(hub)).wallpapers.some(entry => entry.isActive), false);
    assert.deepEqual(installation(host), before);
    assert.equal(archiveHash(host.live), beforeArchive);
});

test('F05: unavailable Python reports a nonfatal cover warning and prepares the original video', async t => {
    const host = await fixture(t, { stock: true, noPython: true });
    installFixture(host, true);
    const hub = await openHub(host);
    const item = (await catalog(hub)).wallpapers[0];
    const result = await choose(hub, item);
    assert.equal(result.status, 202, applicationResult(result.status, result.data));
    assert.equal(result.data.operation?.status, 'prepared');
    const installed = installation(host);
    assert.equal(installed.candidate.media.dir, host.wallpaperDirs[0]);
    assert.equal(path.normalize(installed.candidate.media.video), path.join('media', 'clip.mp4'));
    assert.equal(installed.settings.enabled, false);
    assert.ok(fs.existsSync(path.join(host.root, 'prepare-args.json')), 'The fixture must exercise the failed Python call');
    assert.equal((await catalog(hub)).wallpapers.some(entry => entry.isActive), false);
    const warnings = result.data.operation?.warnings || result.data.warnings || [];
    assert.match(JSON.stringify(warnings), /封面|poster|cover|python/i,
        'The Hub must tell the user that video preparation continued after the cover tool became unavailable');
});

for (const hasPrevious of [false, true]) {
    test(`F05: presentation failure reports retention only when an effective wallpaper exists (${hasPrevious})`, async t => {
        const host = await fixture(t, { secondImage: true });
        installFixture(host, true);
        const stateModule = await import(pathToFileURL(path.join(host.toolkit, 'core', 'wallpaper_state.js')));
        const state = stateModule.default.createWallpaperState(host.runtime);
        const hub = await openHub(host);
        const initial = await catalog(hub);
        const previous = initial.wallpapers.find(item => item.type === 'video');
        const candidate = initial.wallpapers.find(item => item.type === 'image');
        assert.ok(previous && candidate);

        const settlePresentation = (id, status, code) => {
            const expected = state.readInstallation(host.resources).presentation;
            assert.equal(expected.operationId, id);
            const attempt = randomBytes(16).toString('hex');
            assert.equal(state.claimPresentation(host.resources, expected, attempt), true);
            assert.equal(state.finishPresentation(host.resources, expected, status, code, attempt), true);
        };
        if (hasPrevious) {
            const first = await choose(hub, previous);
            assert.equal(first.status, 202);
            settlePresentation(first.operationId, 'visible');
        }
        const before = state.readInstallation(host.resources);
        const next = await choose(hub, candidate);
        assert.equal(next.status, 202);
        const code = hasPrevious ? 'PRESENTATION_UNVERIFIED' : 'MEDIA_INVALID';
        settlePresentation(next.operationId, 'failed', code);
        const poll = await hub('/api/application?operationId=' + next.operationId);
        assert.equal(poll.status, 200);
        const body = await poll.json();
        assert.equal(body.operation.code, code);
        assert.equal(body.activeResourceId, hasPrevious ? previous.resourceId : null);
        assert.equal(body.enabled, hasPrevious);
        assert.equal(body.operation.error, hasPrevious
            ? '壁纸已解码，但无法确认工作台出画。已保留原壁纸。'
            : '客户端未能解码所选壁纸。');
        const after = state.readInstallation(host.resources);
        assert.deepEqual(after.settings, before.settings);
        assert.deepEqual(after.media, before.media);
        assert.equal(after.lastGood, before.lastGood);
        assert.deepEqual((await choose(hub, candidate, { operationId: next.operationId })).data.operation, body.operation);
    });
}

test('F05: Win32 automatic restart failure preserves the candidate and tells the Hub it needs a manual launch',
    { skip: process.platform !== 'win32' && 'Win32 process startup contract' }, async t => {
        const host = await fixture(t, { restartFailure: true, secondImage: true });
        installFixture(host, true);
        const hub = await openHub(host);
        const item = (await catalog(hub)).wallpapers.find(wallpaper => wallpaper.type === 'image');
        const result = await choose(hub, item, { autoRestart: true });
        assert.equal(fs.existsSync(path.join(host.root, 'restart-attempted')), true, 'The installer must reach Win32 process startup');
        assert.equal(result.status, 202, applicationResult(result.status, result.data));
        const prepared = installation(host);
        assert.equal(prepared.candidate.operationId, result.operationId);
        assert.equal(prepared.settings.enabled, false);
        assert.equal(prepared.lastGood, null);
        assert.equal((await catalog(hub)).wallpapers.some(entry => entry.isActive), false);

        const polled = await hub('/api/application?operationId=' + result.operationId);
        assert.equal(polled.status, 200);
        const refreshed = await hub('/api/application');
        assert.equal(refreshed.status, 200);
        const replay = await choose(hub, item, { operationId: result.operationId, autoRestart: true });
        assert.equal(replay.status, 202);
        for (const operation of [result.data.operation, (await polled.json()).operation, (await refreshed.json()).operation,
            replay.data.operation]) {
            assert.equal(operation?.status, 'prepared');
            assert.equal(operation?.operationId, result.operationId);
            assert.equal(operation.manualStartRequired, true,
                'The Hub must request a manual launch after automatic startup failed');
        }
        assert.deepEqual(installation(host), prepared);
    });

test('F06: first-time Scene and Web selections prepare through the original provider', async t => {
    const host = await fixture(t);
    installFixture(host, true);
    for (const [index, { type, file, contents }] of [
        { type: 'scene', file: 'scene.json', contents: '{"objects":[]}' },
        { type: 'web', file: 'index.html', contents: '<!doctype html><title>Fixture Web</title>' }
    ].entries()) {
        const directory = host.wallpaperDirs[index];
        fs.writeFileSync(path.join(directory, file), contents);
        fs.writeFileSync(path.join(directory, 'project.json'), JSON.stringify({ title: type, type, file, preview: 'preview.png' }));
    }
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    for (const type of ['scene', 'web']) {
        const item = wallpapers.find(entry => entry.type === type);
        const result = await choose(hub, item);
        assert.equal(result.status, 202, applicationResult(result.status, result.data));
        assert.equal(result.data.operation?.status, 'prepared');
        assert.equal(result.data.operation?.code, undefined);
        assert.equal(result.data.enabled, false, 'The effective enabled setting changes only after presentation');
        const prepared = installation(host).candidate;
        assert.equal(prepared.media.originalEntry, type === 'scene' ? 'scene.json' : 'index.html');
        assert.equal(prepared.media.resourceId, item.resourceId);
        assert.equal(prepared.media.poster, undefined);
    }
    assert.equal(installation(host).settings.enabled, false);
    assert.equal((await catalog(hub)).wallpapers.some(entry => entry.isActive), false);
});

function loadOriginalPresentationFixture(t, host) {
    const dist = path.join(host.root, 'original-host');
    fs.mkdirSync(dist);
    for (const name of ['agWallpaperVideo.js', 'agWallpaperOriginalProvider.js', 'agWallpaperOriginalSession.js', 'agWallpaperOriginalConfig.js', 'agWallpaperOriginalRuntime.js', 'agWallpaperOriginalNative.js',
        'agWallpaperState.js', 'agWallpaperPaths.js', 'wallpaper_deployment.js', 'install_lock.js', 'file_identity.js',
        'utils.js', 'authBootstrap.js', 'agWallpaperDeployment.json']) {
        fs.writeFileSync(path.join(dist, name), extractFile(host.live, 'dist/' + name));
    }
    const installedRequire = createRequire(path.join(dist, 'agWallpaperVideo.js'));
    const runtimePaths = installedRequire('./agWallpaperPaths');
    const origin = 'http://127.0.0.1:29034';
    const frame = { url: origin + '/workbench' };
    const sender = Object.assign(new EventEmitter(), {
        mainFrame: frame, isDestroyed: () => false, isDevToolsOpened: () => false, send() {}
    });
    const window = Object.assign(new EventEmitter(), { isVisible: () => true, isMinimized: () => false });
    const app = new EventEmitter();
    const handlers = new Map();
    const transfers = [];
    const textures = new Map();
    const sharedTexture = {
        importSharedTexture({ textureInfo, allReferencesReleased }) {
            const record = { textureInfo, localReferencesReleased: false, allReferencesReleased };
            const texture = { release() { record.localReferencesReleased = true; } };
            textures.set(texture, record);
            return texture;
        },
        async sendSharedTexture({ frame: target, importedSharedTexture }, packet) {
            const record = textures.get(importedSharedTexture);
            assert.ok(record);
            assert.equal(record.localReferencesReleased, false);
            transfers.push({ ...record, record, target, packet });
        }
    };
    const fixtures = {
        electron: { app, BaseWindow: { getAllWindows: () => [window] }, sharedTexture,
            ipcMain: { handle: (name, handler) => handlers.set(name, handler) } },
        './utils': { getLastFocusedLocalHubWindow: () => window, getHubWebContents: win => win === window ? sender : null },
        './authBootstrap': { getActiveLsBaseUrl: () => origin },
        './agWallpaperHubSession': { getPrivateRuntimeDir: () => host.runtime },
        './agWallpaperPaths': { ...runtimePaths, steamLibraryRoots: lookup => runtimePaths.steamLibraryRoots(lookup, [host.steam]) }
    };

    const runtime = fs.readFileSync(path.join(dist, 'agWallpaperVideo.js'), 'utf8');
    runInNewContext(runtime, {
        require: request => Object.hasOwn(fixtures, request) ? fixtures[request] : installedRequire(request),
        console, URL, setTimeout, clearTimeout, queueMicrotask, __dirname: dist,
        process: { resourcesPath: host.resources, pid: process.pid }
    }, { filename: 'agWallpaperVideo.js' });
    t.after(() => app.emit('will-quit'));
    const driver = installedRequire('./agWallpaperOriginalNative');
    const event = { sender, senderFrame: frame };
    return { app, window, frame, sender, driver, transfers, workbench: () => handlers.get('antigravity:wallpaper-state')(event),
        report: (operationId, nonce, status) => handlers.get('antigravity:wallpaper-presentation')(event, operationId, nonce, status) };
}

async function verifyOriginalPresentation(t, type, revokeAttempt = false) {
    const host = await fixture(t, { stock: true });
    const provider = path.join(host.toolkit, 'core', 'wallpaper_original_provider.js');
    const driver = path.join(host.toolkit, 'core', 'wallpaper_original_native.js');
    const inventory = path.join(host.toolkit, 'core', 'wallpaper_original_runtime.js');
    const nativeCapture = Buffer.from([0x4d, 0x5a, 0xff, 0x00]);
    fs.writeFileSync(path.join(host.toolkit, 'core', 'wallpaper_original_capture.node'), nativeCapture);
    const engineLibrary = path.join(host.root, 'Original Engine Steam Library');
    writeSteamLibraries(host.steam, [host.steam, engineLibrary]);
    const apps = path.join(engineLibrary, 'steamapps');
    const engineDirectory = path.join(apps, 'common', 'wallpaper_engine');
    fs.mkdirSync(path.join(engineDirectory, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(apps, 'appmanifest_431960.acf'),
        '"AppState"\n{\n"appid" "431960"\n"installdir" "wallpaper_engine"\n}\n');
    const components = { 'wallpaper64.exe': 'root-fixture', 'bin/webwallpaper64.exe': 'web-fixture',
        'version.json': '{\r\n\t"version" : "2.8.52"\r\n}\r\n' };
    const localVersion = '{"version":"2.8.52","directxlevel":120,"success":true,"incompatibleapplications":["Fixture application"]}';
    for (const [name, data] of Object.entries(components)) fs.writeFileSync(path.join(engineDirectory, name), data);
    fs.writeFileSync(path.join(engineDirectory, 'version.json'), localVersion);
    fs.writeFileSync(path.join(engineDirectory, 'bin', 'wallpaperuilog.txt'), 'Unselected engine log');
    fs.writeFileSync(path.join(engineDirectory, 'config.json'), 'Unselected engine configuration');
    fs.writeFileSync(path.join(engineDirectory, 'unselected.bin'), 'Unselected engine input');
    const componentsByHash = Object.fromEntries(Object.entries(components).map(([name, bytes]) =>
        [name, createHash('sha256').update(bytes).digest('hex')]));
    fs.writeFileSync(inventory, 'module.exports = ' + JSON.stringify(componentsByHash) + ';');
    fs.writeFileSync(driver, [
        "'use strict';",
        'const leases = [];',
        'const inspections = [];',
        'const hostWindows = [];',
        'exports.leases = leases;',
        'exports.inspections = inspections;',
        'exports.hostWindows = hostWindows;',
        'exports.createForWindow = host => { hostWindows.push(host); return module.exports; };',
        'exports.inspect = request => {',
        '    inspections.push(request);',
        '    return { account: "Fixture Account", displays: 1 };',
        '};',
        'exports.openPreview = request => {',
        '    const finished = Promise.withResolvers();',
        '    const lease = { ...request, stops: 0, released: [], fail: finished.reject };',
        '    let pending;',
        '    lease.send = frame => {',
        '        if (!pending) return false;',
        '        const reader = pending;',
        '        pending = null;',
        '        reader.resolve(frame);',
        '        return true;',
        '    };',
        '    leases.push(lease);',
        '    return {',
        '        nextFrame() { pending = Promise.withResolvers(); return pending.promise; },',
        '        releaseFrame(sequence) { lease.released.push(sequence); },',
        '        finished: finished.promise,',
        '        stop() { lease.stops++; lease.send(null); finished.resolve(); }',
        '    };',
        '};',
        ''
    ].join('\n'));
    const legacy = path.join(host.toolkit, 'wallpaper_config.json');
    const settings = JSON.parse(fs.readFileSync(legacy, 'utf8'));
    fs.writeFileSync(legacy, JSON.stringify({ ...settings, enabled: true, workshopId }));
    installFixture(host, true);
    const previous = installation(host);
    assert.equal(previous.lastGood, workshopId);
    const parent = path.dirname(host.wallpaperDirs[0]);
    const id = '91000218';
    const source = path.join(parent, id);
    fs.mkdirSync(path.join(source, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(source, 'assets', 'fixture.bin'), Buffer.alloc(512 * 1024 + 3, 9));
    const entry = type === 'scene' ? 'scene.json' : 'index.html';
    fs.writeFileSync(path.join(source, entry), type === 'scene' ? '{"objects":[]}' : '<!doctype html><title>Local Web fixture</title>');
    fs.writeFileSync(path.join(source, 'project.json'), JSON.stringify({ title: 'Original fixture', type, file: entry }));
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const item = wallpapers.find(item => item.id === id);
    const applied = await choose(hub, item);
    assert.equal(applied.status, 202, applicationResult(applied.status, applied.data));
    assert.equal(applied.data.operation.status, 'prepared');
    const prepared = installation(host);
    assert.equal(prepared.candidate.media.originalEntry, entry);
    assert.equal(prepared.candidate.media.resourceId, item.resourceId);
    assert.equal(prepared.candidate.media.poster, undefined);
    assert.equal(prepared.lastGood, workshopId);
    assert.equal(extractFile(host.live, 'dist/agWallpaperOriginalProvider.js').toString(), fs.readFileSync(provider, 'utf8'));
    const nativeName = 'agWallpaperOriginalCapture.node';
    assert.deepEqual(extractFile(host.live, 'dist/' + nativeName), nativeCapture);
    for (const name of ['wallpaper_original_gpu.js', 'wallpaper_original_windows.js']) {
        assert.deepEqual(extractFile(host.live, 'dist/' + name), fs.readFileSync(path.join(host.toolkit, 'core', name)));
    }
    if (type === 'scene' && !revokeAttempt) {
        const requireToolkit = createRequire(path.join(host.toolkit, 'package.json'));
        const { readAvailableWallpaperDeployment } = requireToolkit('./core/wallpaper_deployment');
        const { wallpaperHost } = requireToolkit('./core/wallpaper_host');
        const clean = readAvailableWallpaperDeployment(host.resources);
        assert.equal(clean?.id, prepared.deploymentId);
        assert.equal(wallpaperHost(host.resources).installed, true);
        const altered = path.join(host.root, 'altered-original-driver');
        fs.mkdirSync(altered);
        const alteredArchive = path.join(altered, 'app.asar');
        fs.copyFileSync(host.live, alteredArchive);
        const { header, headerSize } = getRawHeader(alteredArchive);
        const nativeEntry = header.files.dist.files[nativeName];
        assert.equal(nativeEntry.unpacked, undefined);
        const malformed = Buffer.from(nativeCapture);
        malformed[2] = 0xfe;
        assert.equal(malformed.toString('utf8'), nativeCapture.toString('utf8'));
        const fd = fs.openSync(alteredArchive, 'r+');
        try {
            assert.equal(fs.writeSync(fd, malformed, 0, malformed.length, 8 + headerSize + Number(nativeEntry.offset)), malformed.length);
        } finally {
            fs.closeSync(fd);
        }
        assert.deepEqual(extractFile(alteredArchive, 'dist/' + nativeName), malformed);
        assert.equal(readAvailableWallpaperDeployment(altered), null);
        assert.equal(wallpaperHost(altered).installed, false);
    }

    const runtime = loadOriginalPresentationFixture(t, host);
    const accepted = await runtime.workbench();
    assert.equal(accepted?.type, 'original');
    assert.equal(accepted.presentation.operationId, applied.operationId);
    assert.equal(runtime.driver.leases.length, 1);
    assert.equal(runtime.driver.inspections.length, 1);
    assert.equal(runtime.driver.hostWindows.length, 1);
    const [nativeHost] = runtime.driver.hostWindows;
    assert.equal(nativeHost.app, runtime.app);
    assert.equal(nativeHost.window, runtime.window);
    assert.equal(nativeHost.contents, runtime.sender);
    assert.equal(nativeHost.frame, runtime.frame);
    assert.equal(Object.isFrozen(nativeHost), true);
    const [lease] = runtime.driver.leases;
    assert.equal(runtime.driver.inspections[0].lease, lease.lease);
    assert.equal(runtime.driver.inspections[0].signal, lease.signal);
    assert.equal(path.dirname(lease.preview.directory), host.runtime);
    assert.equal(lease.preview.executable, path.join(lease.preview.directory, 'wallpaper64.exe'));
    for (const [name, data] of Object.entries(components)) assert.equal(fs.readFileSync(path.join(lease.preview.directory, name), 'utf8'), data);
    assert.equal(fs.existsSync(path.join(lease.preview.directory, 'unselected.bin')), false);
    assert.equal(fs.existsSync(path.join(lease.preview.directory, 'bin', 'wallpaperuilog.txt')), false);
    assert.equal(fs.readFileSync(path.join(engineDirectory, 'version.json'), 'utf8'), localVersion);
    assert.ok(fs.readFileSync(lease.preview.projectFile).equals(fs.readFileSync(path.join(source, 'project.json'))));
    const stage = path.dirname(lease.preview.projectFile);
    assert.ok(fs.readFileSync(path.join(stage, entry)).equals(fs.readFileSync(path.join(source, entry))));
    assert.ok(fs.readFileSync(path.join(stage, 'assets', 'fixture.bin')).equals(Buffer.alloc(512 * 1024 + 3, 9)));
    const userConfig = JSON.parse(fs.readFileSync(lease.preview.config, 'utf8'))['Fixture Account'].general;
    assert.equal(userConfig.user.hasshownwelcomedialog, true);
    assert.equal(userConfig.user.cefcommandline, undefined);
    assert.deepEqual(userConfig.wallpaperconfig.selectedwallpapers, {});
    assert.equal(userConfig.wallpaperconfigscreensaver.selectedwallpapers.MonitorPositionL0T0.file,
        lease.preview.projectFile.split(path.sep).join('/'));
    assert.equal(lease.lease.resourceId, item.resourceId);
    assert.equal(lease.lease.operationId, applied.operationId);
    assert.equal(lease.lease.deploymentId, prepared.deploymentId);
    assert.equal(Object.isFrozen(lease.lease), true);
    assert.equal('frame' in lease.lease, false);
    assert.equal(runtime.report(applied.operationId, accepted.presentation.nonce, 'visible'), false);
    assert.equal(runtime.report(applied.operationId, accepted.presentation.nonce, 'media-ready'), false);
    const { released } = lease;
    const offer = sequence => lease.send({ sequence, width: 64, height: 32,
        sourceTime: 300_000 + sequence * 10_001, handle: Buffer.alloc(8, sequence) });
    assert.equal(offer(1), true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(runtime.transfers.length, 0);
    assert.equal(runtime.report(applied.operationId, 'wrong', 'original-receiver-ready'), false);
    assert.equal(runtime.report(applied.operationId, accepted.presentation.nonce, 'original-receiver-ready'), true);
    assert.equal(offer(2), true);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(released, [1]);
    assert.equal(runtime.transfers.length, 1);
    const [transfer] = runtime.transfers;
    assert.equal(transfer.packet.operationId, applied.operationId);
    assert.equal(transfer.packet.nonce, accepted.presentation.nonce);
    assert.equal(transfer.packet.sequence, 2);
    assert.equal(transfer.target, runtime.frame);
    assert.equal(transfer.record.localReferencesReleased, true);
    assert.equal(transfer.textureInfo.timestamp, 1000);
    assert.ok(transfer.textureInfo.handle.ntHandle.equals(Buffer.alloc(8, 2)));
    const receipt = async () => (await hub('/api/application?operationId=' + applied.operationId)).json();
    const beforeClose = await receipt();
    assert.equal(beforeClose.operation.status, 'prepared');
    assert.equal(beforeClose.workshopId, workshopId);
    assert.equal(offer(3), false);
    if (revokeAttempt) {
        const requireToolkit = createRequire(path.join(host.toolkit, 'package.json'));
        const { createWallpaperState } = requireToolkit('./core/wallpaper_state');
        const privateState = createWallpaperState(host.runtime);
        const active = privateState.readInstallation(host.resources).presentation;
        assert.equal(active.phase, 'attempt-open');
        const priorArchive = archiveHash(host.live);
        privateState.releasePresentation(host.resources, active, lease.lease.attempt);
        assert.equal(privateState.readInstallation(host.resources).presentation.phase, undefined);
        assert.equal(archiveHash(host.live), priorArchive);
        for (let check = 0; check < 100 && !lease.stops; check++) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.equal(lease.stops, 1);
        assert.equal(lease.signal.aborted, true);
        assert.equal(runtime.report(applied.operationId, accepted.presentation.nonce, 'original-receiver-ready'), false);
    } else if (type === 'scene') runtime.sender.emit('did-start-navigation', {}, { isMainFrame: true, isSameDocument: false });
    else lease.fail(new Error('Fixture source exited'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(lease.signal.aborted, true);
    assert.equal(offer(4), false);
    assert.equal(lease.stops, 1);
    assert.deepEqual(released, [1]);
    assert.equal(runtime.transfers.length, 1);
    transfer.allReferencesReleased();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(released, [1, 2]);
    for (let attempt = 0; attempt < 40 && fs.existsSync(lease.preview.directory); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(fs.existsSync(lease.preview.directory), false);
    assert.ok(fs.existsSync(path.join(source, entry)));
    assert.equal(fs.readFileSync(path.join(engineDirectory, 'config.json'), 'utf8'), 'Unselected engine configuration');
    const afterClose = await receipt();
    assert.equal(afterClose.workshopId, workshopId);
    if (revokeAttempt) {
        const current = installation(host);
        assert.equal(current.candidate.operationId, applied.operationId);
        assert.equal(current.candidate.media.resourceId, item.resourceId);
        assert.equal(current.lastGood, workshopId);
        assert.equal(afterClose.operation.status, 'prepared');
        assert.equal(runtime.driver.leases.length, 1);
        return;
    }
    if (type === 'web') {
        assert.equal(afterClose.operation.status, 'failed');
        assert.equal(afterClose.operation.code, 'PRESENTATION_INTERRUPTED');
        assert.equal(installation(host).lastGood, workshopId);
        return;
    }

    fs.appendFileSync(path.join(source, entry), '\n');
    assert.equal(await runtime.workbench(), null);
    assert.equal(runtime.driver.leases.length, 1);
    const changed = await receipt();
    assert.equal(changed.operation.status, 'failed');
    assert.equal(changed.operation.code, 'RESOURCE_CHANGED');
    assert.equal(changed.workshopId, workshopId);
}

test('F06: the packed original Scene provider joins the Hub and main-process attempt', t => verifyOriginalPresentation(t, 'scene'));
test('F06: the packed original Web provider joins the Hub and main-process attempt', t => verifyOriginalPresentation(t, 'web'));
test('F06: releasing the durable original attempt stops its driver without a renderer refresh',
    t => verifyOriginalPresentation(t, 'scene', true));

test('F07: replacing one duplicate Workshop resource invalidates only its old preview and selection', async t => {
    const host = await fixture(t, { secondImage: true });
    installFixture(host, true);
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const originalA = wallpapers.find(wallpaper => wallpaper.title === 'Fixture A');
    const originalB = wallpapers.find(wallpaper => wallpaper.title === 'Fixture B');
    assert.ok(originalA && originalB);
    assert.equal(originalA.id, originalB.id);
    assert.notEqual(originalA.resourceId, originalB.resourceId);
    const originalPreview = await hub('/api/preview/' + originalB.resourceId);
    assert.equal(originalPreview.status, 200);
    const oldBytes = Buffer.from(await originalPreview.arrayBuffer());
    assert.ok(oldBytes.equals(fs.readFileSync(path.join(fixtureFiles, 'teal.png'))));

    const archiveBefore = archiveHash(host.live);
    const before = installation(host);
    const ambiguous = await hub('/api/apply', { workshopId, operationId: randomBytes(16).toString('hex'), autoRestart: false });
    assert.equal(ambiguous.status, 400, 'The application must refuse a bare duplicate Workshop ID');
    fs.copyFileSync(path.join(fixtureFiles, 'orange.png'), path.join(host.wallpaperDirs[1], 'media', 'art.png'));
    const projectFile = path.join(host.wallpaperDirs[1], 'project.json');
    const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
    fs.writeFileSync(projectFile, JSON.stringify({ ...project, title: 'Fixture B updated' }));

    const stalePreview = await hub('/api/preview/' + originalB.resourceId);
    assert.ok([404, 409].includes(stalePreview.status), 'An old resource identity cannot serve the new bytes');
    const stale = await choose(hub, originalB);
    assert.equal(stale.status, 409, applicationResult(stale.status, stale.data));
    assert.equal(stale.data.operation?.code, 'RESOURCE_CHANGED');
    assert.equal(archiveHash(host.live), archiveBefore);
    assert.deepEqual(installation(host), before);

    const refreshed = await hub('/api/wallpapers?refresh=1');
    assert.equal(refreshed.status, 200);
    const latest = (await refreshed.json()).wallpapers;
    assert.equal(latest.find(wallpaper => wallpaper.title === 'Fixture A')?.resourceId, originalA.resourceId);
    const updated = latest.find(wallpaper => wallpaper.title === 'Fixture B updated');
    assert.ok(updated);
    assert.notEqual(updated.resourceId, originalB.resourceId);
    const newPreview = await hub('/api/preview/' + updated.resourceId);
    assert.equal(newPreview.status, 200);
    assert.ok(Buffer.from(await newPreview.arrayBuffer()).equals(fs.readFileSync(path.join(fixtureFiles, 'orange.png'))));
    const applied = await choose(hub, updated);
    assert.equal(applied.status, 202, applicationResult(applied.status, applied.data));
    const { candidate } = installation(host);
    assert.equal(candidate.resourceId, updated.resourceId);
    assert.equal(candidate.media.dir, host.wallpaperDirs[1]);
    assert.equal((await catalog(hub)).wallpapers.some(wallpaper => wallpaper.isActive), false);
});
