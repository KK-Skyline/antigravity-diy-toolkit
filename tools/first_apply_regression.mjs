import assert from 'node:assert/strict';
import childProcess, { fork, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as registerTest } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { createPackage, extractFile, getRawHeader } from '@electron/asar';

// Node's --test-shard splits files, so distribute this file's top-level cases in declaration order.
// Node 的 --test-shard 只划分文件，这里按声明顺序轮流分配本文件的顶层用例。
const shard = process.env.FIRST_APPLY_SHARD ?? '1/1';
assert.match(shard, /^[1-9]\d*\/[1-9]\d*$/, 'Expected FIRST_APPLY_SHARD=index/total');
const [index, total] = shard.split('/').map(Number);
assert.ok(Number.isSafeInteger(total) && index <= total, 'Invalid first-apply shard');

if (index === 1) {
    await import('./client_shutdown_regression.mjs');
    await import('./hub_selection_regression.mjs');
    await import('./original_presentation_regression.mjs');
}

let cases = 0;
function test(...args) {
    if (cases++ % total === index - 1) return registerTest(...args);
}

const repository = fileURLToPath(new URL('../', import.meta.url));
const fixtureFiles = fileURLToPath(new URL('./fixtures/first-apply/', import.meta.url));
const shim = path.join(fixtureFiles, 'host.cjs');
const workshopId = '91000217';
const archiveHash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('F01: management page application status', () => {
    const result = spawnSync(process.execPath, ['tools/wallpaper_hub_status_regression.cjs'],
        { cwd: repository, encoding: 'utf8', timeout: 20_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(JSON.parse(result.stdout).failed, 0);
});

test('F08: HD preview recovery after scene read errors', () => {
    const result = spawnSync('python', ['-B', 'tools/hd_source_regression.py'],
        { cwd: repository, encoding: 'utf8', timeout: 20_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
});

function writeSteamLibraries(steam, libraries) {
    const apps = path.join(steam, 'steamapps');
    fs.mkdirSync(apps, { recursive: true });
    const values = libraries.map((library, index) => `"${index}"\n{\n"path" "${library.replaceAll('\\', '\\\\')}"\n"apps"\n{\n"431960" "1"\n}\n}`).join('\n');
    fs.writeFileSync(path.join(apps, 'libraryfolders.vdf'), '"libraryfolders"\n{\n' + values + '\n}\n');
}

async function fixture(t, { stock = false, secondImage = false, noPython = false, restartFailure = false, legacyRegistry = false,
    omitRuntimeDeps = false, staleSteam = false, customInstall = false, direct = false } = {}) {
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
    const resources = direct ? path.join(root, 'host') : path.join(root, 'host', 'resources');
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
        'hub_i18n.js', 'hub_i18n.css', 'core', 'plugins', 'dicts', 'dicts_tw', 'design']) {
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
        '--confirm-unverified-baseline', '--no-kill', '--install-dir', path.join(host.root, 'host')];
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
    const launch = fs.readFileSync(launchFile, 'utf8').match(/location\.replace\("(http:\/\/127\.0\.0\.1:\d+\/candidates\/b-select\.html#launch=[a-f0-9]{64})"\)/);
    assert.ok(Boolean(launch), 'The official launch document must supply the session ticket');
    const url = new URL(launch[1]);
    assert.notEqual(url.port, '3210');
    assert.equal(url.pathname, '/candidates/b-select.html', 'the launcher must open the stage page directly');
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

test('F00: a clean Hub opens the stage page directly with its local scripts', async t => {
    const host = await fixture(t, { omitRuntimeDeps: true });
    const { origin } = await startHub(host);
    const root = await fetch(origin, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    assert.equal(root.status, 302);
    assert.equal(root.headers.get('location'), '/candidates/b-select.html');
    const page = await fetch(origin + '/candidates/b-select.html', { signal: AbortSignal.timeout(5000) });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /<title>壁纸选关<\/title>/);
    assert.doesNotMatch(html, /壁纸管理|hub\.js/);
    assert.match(html, /<html data-install-locale="(?:zh-CN|zh-TW|en)?"/);
    assert.match(html, /src="\/hub_i18n.js"[\s\S]*src="stage-entry.js"/);
    const dictionary = await fetch(origin + '/hub_i18n.js', { signal: AbortSignal.timeout(5000) });
    assert.equal(dictionary.status, 200);
    const script = await dictionary.text();
    for (const [locale, label] of [['zh-CN', '正在查询应用状态…'], ['zh-TW', '正在查詢套用狀態…'], ['en', 'Checking status…']]) {
        const window = { document: { documentElement: { dataset: { installLocale: locale } },
            querySelectorAll: () => [], getElementById: () => null } };
        runInNewContext(script, { window });
        assert.equal(window.HubI18n.t('stage.checking'), label);
    }
    assert.ok(html.includes('src="stage-entry.js"'), 'stage-entry.js must be referenced by the page');
    for (const asset of ['stage-entry.js', 'b-select.js', 'shared/kit.js', 'shared/superres.js', 'vendor/three/three.module.js']) {
        const response = await fetch(origin + '/candidates/' + asset, { signal: AbortSignal.timeout(5000) });
        assert.equal(response.status, 200, asset);
        assert.equal(response.headers.get('content-type')?.split(';')[0], 'text/javascript', asset);
        const body = Buffer.from(await response.arrayBuffer());
        assert.ok(body.equals(fs.readFileSync(path.join(repository, 'design', 'hub-redesign', ...asset.split('/')))), asset);
    }
});

test('F00: first installation explains missing local runtime dependencies', async t => {
    const host = await fixture(t, { omitRuntimeDeps: true });
    const result = await checkMissingRuntimeDependencies(host);
    assert.match(result.stderr, /@electron\/asar/);

    for (const missing of [null, '@electron/asar', 'minimatch', 'glob']) {
        await t.test('parent packages cannot supply ' + (missing || 'the entire installation'), async t => {
            const nested = await fixture(t, { omitRuntimeDeps: true });
            const parentModules = path.join(nested.root, 'node_modules');
            fs.cpSync(path.join(repository, 'node_modules'), parentModules, { recursive: true });
            if (missing) {
                const omitted = path.join(parentModules, missing);
                fs.cpSync(parentModules, path.join(nested.toolkit, 'node_modules'), {
                    recursive: true, filter: source => source !== omitted
                });
            }
            const name = missing || '@electron/asar';
            const fromToolkit = createRequire(path.join(nested.toolkit, 'asar_transaction.mjs'));
            assert.ok(fromToolkit.resolve(name).startsWith(path.join(parentModules, name) + path.sep));
            const result = await checkMissingRuntimeDependencies(nested);
            assert.ok(result.stderr.includes(name));
        });
    }

    await t.test('an installed package with a missing entry file also explains recovery', async t => {
        const broken = await fixture(t);
        const entry = createRequire(path.join(broken.toolkit, 'asar_transaction.mjs')).resolve('@electron/asar');
        assert.ok(entry.startsWith(path.join(broken.toolkit, 'node_modules', '@electron/asar') + path.sep));
        fs.unlinkSync(entry);
        const result = await checkMissingRuntimeDependencies(broken);
        assert.match(result.stderr, /@electron[\\/]asar/);
    });
});

async function checkMissingRuntimeDependencies(host) {
    const before = archiveHash(host.live);
    const result = spawnSync(process.execPath, ['--require', shim, path.join(host.toolkit, 'localization_engine.js'),
        '--wallpaper', '--no-kill', '--install-dir', path.dirname(host.resources)], {
        cwd: host.toolkit, env: host.env, encoding: 'utf8', timeout: 20_000
    });
    assert.equal(result.error?.code, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /\[壁纸应用\] RUNTIME_DEPENDENCIES_MISSING/);
    assert.doesNotMatch(result.stderr, /BASELINE_CONSENT_REQUIRED/);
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
    return result;
}

test('F00: a clean Hub directs users to first installation when baseline consent is missing', async t => {
    const host = await fixture(t, { stock: true });
    const original = archiveHash(host.live);
    const hub = await openHub(host);
    const { status, data } = await choose(hub, (await catalog(hub)).wallpapers[0]);
    assert.ok(status >= 400 && data.success === false, 'Apply must refuse an unconfirmed baseline');
    assert.equal(data.code, 'BASELINE_CONSENT_REQUIRED');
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

for (const direct of [false, true]) test('F01: a first paired commit is recoverable before an installation record exists, direct=' + direct, async t => {
    const host = await fixture(t, { stock: true, direct });
    installFixture(host, false);
    if (direct) fs.mkdirSync(path.join(host.resources, 'resources'));
    const hub = await openHub(host);
    const [video] = (await catalog(hub)).wallpapers;
    const { default: { createWallpaperState, installationKey } } =
        await import(pathToFileURL(path.join(host.toolkit, 'core', 'wallpaper_state.js')));
    const state = createWallpaperState(host.runtime);
    const operationId = randomBytes(16).toString('hex');
    state.writeApplication(installationKey(host.resources), { operationId, resourceId: video.resourceId,
        workshopId: video.id, status: 'requested', requestedAt: Date.now() });
    const marker = host.live + '.config.pending';
    fs.writeFileSync(marker, JSON.stringify({ version: 3, mode: 'config', id: Date.now() + '-' + randomUUID(),
        previous: archiveHash(host.live), next: 'a'.repeat(64) }));
    fs.renameSync(host.live, host.live + '.rollback');
    assert.equal(installation(host), null);
    const poll = async client => (await client('/api/application?operationId=' + operationId)).json();
    assert.equal((await poll(hub)).operation?.code, 'WALLPAPER_RECOVERY_PENDING');
    host.server.kill();
    await host.closed;
    const reopened = await openHub(host);
    assert.equal((await poll(reopened)).operation?.code, 'WALLPAPER_RECOVERY_PENDING');
    const retry = await choose(reopened, video);
    assert.equal(retry.status, 202, applicationResult(retry.status, retry.data));
    assert.equal(installation(host).candidate.operationId, retry.operationId);
    assert.ok(fs.existsSync(host.live) && !fs.existsSync(marker));
});

test('F01: a surviving Hub reports an interrupted installer until the next application', async t => {
    const host = await fixture(t, { stock: true });
    installFixture(host, false);
    host.env.ATG_FIRST_APPLY_INTERRUPT = '1';
    const hub = await openHub(host);
    const [video] = (await catalog(hub)).wallpapers;
    const interrupted = await choose(hub, video);
    assert.ok(!fs.existsSync(host.live) && fs.existsSync(host.live + '.rollback'));
    assert.equal(JSON.parse(fs.readFileSync(host.live + '.config.pending', 'utf8')).version, 3);
    assert.equal(interrupted.data.operation?.code, 'WALLPAPER_RECOVERY_PENDING');
    const poll = async client => (await client('/api/application?operationId=' + interrupted.operationId)).json();
    assert.equal((await poll(hub)).operation.code, 'WALLPAPER_RECOVERY_PENDING');
    host.server.kill();
    await host.closed;
    delete host.env.ATG_FIRST_APPLY_INTERRUPT;
    const reopened = await openHub(host);
    assert.equal((await poll(reopened)).operation.code, 'WALLPAPER_RECOVERY_PENDING');
    const retry = await choose(reopened, video);
    assert.equal(retry.status, 202, applicationResult(retry.status, retry.data));
    assert.equal(installation(host).candidate.operationId, retry.operationId);
    assert.ok(fs.existsSync(host.live) && !fs.existsSync(host.live + '.config.pending'));
});

test('F01: unreadable configuration cannot become defaults or a replaced application', async t => {
    const host = await fixture(t, { stock: true });
    installFixture(host, true);
    const hub = await openHub(host);
    const [video] = (await catalog(hub)).wallpapers;
    const first = await choose(hub, video);
    assert.equal(first.status, 202);
    const url = '/api/application?operationId=' + first.operationId;
    const file = path.join(host.runtime, 'wallpaper', 'wallpaper_config.json');
    const original = fs.readFileSync(file);
    fs.writeFileSync(file, '{');
    assert.equal((await hub('/api/config')).status, 500);
    assert.equal((await hub(url)).status, 500);
    const library = await catalog(hub);
    assert.equal(library.configurationUnavailable, true);
    assert.equal(library.wallpapers[0].resourceId, video.resourceId);
    fs.writeFileSync(file, original);
    assert.equal((await hub('/api/config')).status, 200);
    assert.equal((await (await hub(url)).json()).operation.status, 'prepared');
});

test('F01: a missing live ASAR during a paired commit keeps the target and recovers on reapply', async t => {
    const host = await fixture(t, { customInstall: true, secondImage: true });
    installFixture(host, true);
    const { default: { createWallpaperState, installationKey } } =
        await import(pathToFileURL(path.join(host.toolkit, 'core', 'wallpaper_state.js')));
    const state = createWallpaperState(host.runtime);
    const hub = await openHub(host);
    const image = (await catalog(hub)).wallpapers.find(item => item.type === 'image');
    const first = await choose(hub, image);
    assert.equal(first.status, 202);
    const expected = state.readInstallation(host.resources).presentation;
    const attempt = randomBytes(16).toString('hex');
    assert.ok(state.claimPresentation(host.resources, expected, attempt));
    assert.ok(state.finishPresentation(host.resources, expected, 'visible', undefined, attempt));
    const poll = async client => (await client('/api/application?operationId=' + first.operationId)).json();
    assert.equal((await poll(hub)).operation.status, 'visible');

    const other = path.join(host.root, 'other', 'resources');
    fs.mkdirSync(other, { recursive: true });
    fs.copyFileSync(host.live, path.join(other, 'app.asar'));
    const account = state.read();
    account.installations[installationKey(other)] = { resourcesDir: other, installDir: path.dirname(other), updated: 1 };
    fs.writeFileSync(state.file, JSON.stringify(account));
    const marker = host.live + '.config.pending';
    const id = Date.now() + '-' + randomUUID();
    const previous = archiveHash(host.live);
    fs.writeFileSync(marker, JSON.stringify({ version: 3, mode: 'config', id, previous, next: 'a'.repeat(64) }));
    fs.renameSync(host.live, host.live + '.rollback');
    const checkPending = async client => {
        const body = await poll(client);
        assert.equal(body.enabled, false);
        assert.equal(body.activeResourceId, null);
        assert.equal(body.operation?.status, 'unavailable');
        assert.equal(body.operation.code, 'WALLPAPER_RECOVERY_PENDING');
        assert.equal(body.pendingOperation, null);
    };
    await checkPending(hub);
    host.server.kill();
    await host.closed;
    const reopened = await openHub(host);
    await checkPending(reopened);
    const retry = await choose(reopened, image);
    assert.equal(retry.status, 202, applicationResult(retry.status, retry.data));
    assert.equal(retry.data.operation.status, 'prepared');
    assert.equal(state.readInstallation(host.resources).candidate.operationId, retry.operationId);
    assert.equal(fs.existsSync(marker), false);
    assert.equal(fs.existsSync(host.live + '.rollback'), false);
    assert.equal(archiveHash(path.join(other, 'app.asar')), previous);
});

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

test('F08: large views may receive the folder sharper still while the cover keeps the revision', async t => {
    const host = await fixture(t);
    // Written after the fixture media, so the still is current for the video.
    // 在夹具媒体之后写入，静态图对视频而言是最新的。
    const sharper = fs.readFileSync(path.join(fixtureFiles, 'orange.png'));
    fs.writeFileSync(path.join(host.wallpaperDirs[0], 'preview_hd.png'), sharper);
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const itemA = wallpapers.find(item => item.title === 'Fixture A');
    const itemB = wallpapers.find(item => item.title === 'Fixture B');
    const body = async response => Buffer.from(await response.arrayBuffer());
    const query = item => '/api/preview/' + item.resourceId + '?revision=' + item.previewRevision;
    const cover = await hub(query(itemA));
    assert.equal(cover.status, 200);
    assert.ok((await body(cover)).equals(fs.readFileSync(path.join(fixtureFiles, 'teal.png'))), 'Cards keep the cover');
    const still = await hub(query(itemA) + '&still=1');
    assert.equal(still.status, 200);
    assert.ok((await body(still)).equals(sharper), 'A large view receives the sharper still');
    const fallback = await hub(query(itemB) + '&still=1');
    assert.equal(fallback.status, 200);
    assert.ok((await body(fallback)).equals(fs.readFileSync(path.join(fixtureFiles, 'orange.png'))),
        'Without a sharper still the cover is served, from its own library');
    assert.equal((await hub('/api/preview/' + itemA.resourceId + '?still=1')).status, 400, 'A still request must name the revision');
    // A still older than the video it shows is not current and must not be served.
    // 比视频旧的静态图不是当前画面，不能提供。
    const video = fs.statSync(path.join(host.wallpaperDirs[0], 'media', 'clip.mp4'));
    const old = new Date(video.mtimeMs - 60_000);
    fs.utimesSync(path.join(host.wallpaperDirs[0], 'preview_hd.png'), old, old);
    const stale = await hub(query(itemA) + '&still=1');
    assert.equal(stale.status, 200);
    assert.ok((await body(stale)).equals(fs.readFileSync(path.join(fixtureFiles, 'teal.png'))), 'A stale still falls back to the cover');
});

test('F08: 超清 builds a real HD still per resource revision and remembers wallpapers without one', async t => {
    const host = await fixture(t, { secondImage: true });
    const hub = await openHub(host);
    const { wallpapers } = await catalog(hub);
    const video = wallpapers.find(item => item.type === 'video');
    const image = wallpapers.find(item => item.type === 'image');
    const route = (item, revision = item.previewRevision) => '/api/preview-hd/' + item.resourceId + '?revision=' + revision;
    const built = await hub(route(video));
    assert.equal(built.status, 200, 'The fixture video must yield a frame');
    assert.equal(built.headers.get('content-type'), 'image/jpeg');
    const jpeg = Buffer.from(await built.arrayBuffer());
    assert.deepEqual([...jpeg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    const cached = await hub(route(video));
    assert.ok(Buffer.from(await cached.arrayBuffer()).equals(jpeg), 'The second request reuses the cached still');
    const cache = path.join(host.runtime, 'preview-hd');
    assert.equal(fs.readdirSync(cache).filter(name => name.endsWith('.jpg')).length, 1);
    assert.equal((await hub(route(image))).status, 404, 'An image wallpaper has no separate HD still');
    assert.equal((await hub(route(video, 'f'.repeat(64)))).status, 409, 'A stale revision must not receive a picture');
    assert.equal((await hub('/api/preview-hd/' + video.resourceId)).status, 400);
});

test('F08: a temporary HD output error can retry the same revision', async t => {
    const host = await fixture(t, { stock: true });
    const hub = await openHub(host);
    const [video] = (await catalog(hub)).wallpapers;
    const url = '/api/preview-hd/' + video.resourceId + '?revision=' + video.previewRevision;
    const cache = path.join(host.runtime, 'preview-hd');
    const key = createHash('sha256').update(video.resourceId + '\0' + video.previewRevision).digest('hex').slice(0, 40);
    const blocked = path.join(cache, key + '.jpg.part.jpg');
    fs.mkdirSync(blocked, { recursive: true });
    fs.writeFileSync(path.join(cache, key + '.none'), '');
    const failed = await hub(url);
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).code, 'HUB_PREVIEW_HD_FAILED');
    assert.equal((await (await hub('/api/preview-hd/warm')).json()).none, 0);
    fs.rmdirSync(blocked);
    assert.equal((await hub(url)).status, 200);
    assert.equal((await (await hub('/api/preview-hd/warm')).json()).ready, 1);
});

test('F08: a definitive HD miss survives a restart', async t => {
    const host = await fixture(t, { stock: true });
    fs.writeFileSync(path.join(host.wallpaperDirs[0], 'project.json'), JSON.stringify({ title: 'Cover only' }));
    const hub = await openHub(host);
    const [item] = (await catalog(hub)).wallpapers;
    const url = '/api/preview-hd/' + item.resourceId + '?revision=' + item.previewRevision;
    assert.equal((await hub(url)).status, 404);
    host.server.kill();
    await host.closed;
    const reopened = await openHub(host);
    const status = await (await reopened('/api/preview-hd/warm')).json();
    assert.equal(status.none, 1);
    assert.equal(status.skipped, 0);
    assert.equal((await reopened(url)).status, 404);
});

test('F08: turning on 超清 pre-samples the whole library and survives a Hub restart', async t => {
    const host = await fixture(t, { secondImage: true });
    let hub = await openHub(host);
    const off = await (await hub('/api/preview-hd/warm')).json();
    assert.equal(off.enabled, false);
    assert.equal(off.total, 1, 'Only the video is eligible; the image wallpaper is its own HD picture');
    assert.equal((await hub('/api/preview-hd/warm', { enabled: 'yes' })).status, 400);
    let status = await (await hub('/api/preview-hd/warm', { enabled: true })).json();
    assert.equal(status.enabled, true);
    const deadline = Date.now() + 60_000;
    while (!status.done && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 300));
        status = await (await hub('/api/preview-hd/warm')).json();
    }
    assert.deepEqual([status.done, status.ready, status.pending], [true, 1, 0], 'The pass must finish on its own');
    const cache = path.join(host.runtime, 'preview-hd');
    const stale = path.join(cache, 'a'.repeat(40) + '.jpg');
    fs.writeFileSync(stale, '');
    status = await (await hub('/api/preview-hd/warm')).json();
    assert.equal(fs.existsSync(stale), false, 'A finished pass removes stills of wallpapers no longer in the library');
    host.server.kill();
    await host.closed;
    hub = await openHub(host);
    status = await (await hub('/api/preview-hd/warm')).json();
    assert.deepEqual([status.enabled, status.done, status.ready], [true, true, 1], 'The choice and the stills survive a restart');
    status = await (await hub('/api/preview-hd/warm', { enabled: false })).json();
    assert.equal(status.enabled, false);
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

test('F05: presented workbench frames make a decoded image the effective wallpaper', async t => {
    const host = await fixture(t, { secondImage: true });
    installFixture(host, true);
    const stateModule = await import(pathToFileURL(path.join(host.toolkit, 'core', 'wallpaper_state.js')));
    const state = stateModule.default.createWallpaperState(host.runtime);
    const hub = await openHub(host);
    const candidate = (await catalog(hub)).wallpapers.find(item => item.type === 'image');
    const applied = await choose(hub, candidate);
    assert.equal(applied.status, 202, applicationResult(applied.status, applied.data));
    assert.equal(applied.data.operation.status, 'prepared');

    const runtime = loadOriginalPresentationFixture(t, host);
    const refreshes = [];
    runtime.sender.send = name => refreshes.push(name);
    const shown = await runtime.workbench();
    assert.equal(shown?.type, 'image');
    const { nonce } = shown.presentation;
    assert.equal(runtime.report(applied.operationId, nonce, 'visible'), false);
    assert.equal(runtime.report(applied.operationId, nonce, 'media-presented'), false,
        'presented frames must follow a decoded, drawable media report');
    assert.equal(runtime.report(applied.operationId, nonce, 'original-presented'), false,
        'only an original lease can be confirmed by an original-presented report');
    assert.equal(state.readInstallation(host.resources).presentation.status, 'prepared');
    assert.equal(runtime.report(applied.operationId, nonce, 'media-ready'), true);
    assert.equal(runtime.report(applied.operationId, nonce, 'original-presented'), false,
        'a decoded image still cannot be promoted by an original-presented report');
    assert.equal(state.readInstallation(host.resources).presentation.status, 'prepared');
    assert.equal(runtime.report(applied.operationId, 'wrong', 'media-presented'), false);
    runtime.clock.advance(1100);
    runtime.window.isMinimized = () => true;
    runtime.window.emit('minimize');
    runtime.clock.advance(1500);
    runtime.window.isMinimized = () => false;
    runtime.window.emit('restore');
    assert.equal(runtime.report(applied.operationId, nonce, 'media-presented'), false, 'ignore late pre-hide reports');
    assert.equal(state.readInstallation(host.resources).presentation.status, 'prepared');
    runtime.clock.advance(1100);
    assert.equal(runtime.report(applied.operationId, nonce, 'media-presented'), true);

    const promoted = state.readInstallation(host.resources);
    assert.equal(promoted.presentation.status, 'visible');
    assert.equal(promoted.lastGood, candidate.id);
    assert.equal(promoted.media.resourceId, candidate.resourceId);
    assert.ok(refreshes.includes('antigravity:wallpaper-refresh'));
    assert.equal(runtime.report(applied.operationId, nonce, 'media-presented'), false, 'a settled attempt cannot be reported again');
    const poll = await hub('/api/application?operationId=' + applied.operationId);
    assert.equal(poll.status, 200);
    const body = await poll.json();
    assert.equal(body.operation.status, 'visible');
    assert.equal(body.activeResourceId, candidate.resourceId);
    const steady = await runtime.workbench();
    assert.equal(steady?.type, 'image');
    assert.equal(steady.presentation, undefined);
});

test('F08: only stage select is served by the real Hub with local scripts', async t => {
    const host = await fixture(t, { stock: true });
    installFixture(host, true);
    const url = await startHub(host);
    const get = route => fetch(url.origin + route, { signal: AbortSignal.timeout(10_000) });
    const kitText = await (await get('/candidates/shared/kit.js')).text();
    const kitStart = kitText.indexOf("const SESSION_KEY = 'wallpaper-hub-session'");
    const kitEnd = kitText.indexOf('export async function loadLibrary', kitStart);
    assert.ok(kitStart >= 0 && kitEnd > kitStart);
    const kitSource = kitText.slice(kitStart, kitEnd).replace(/\bexport /g, '');
    const openStage = async ({ hash = '#launch=' + 'b'.repeat(64), stored = null } = {}) => {
        const actions = [];
        const session = 'a'.repeat(64);
        const context = {
            URLSearchParams, REAL_HUB: true, console,
            location: { hash, pathname: '/candidates/b-select.html', search: '' },
            history: { replaceState: (_state, _title, value) => { actions.push(['replace', value]); context.location.hash = ''; } },
            sessionStorage: {
                getItem: () => stored,
                setItem: (_key, value) => { stored = value; actions.push(['store', value === session]); }
            },
            fetch: async (route, options = {}) => {
                actions.push(['fetch', route, options.method || 'GET', options.headers?.Authorization]);
                return { ok: true, status: 200, json: async () => ({ session }) };
            }
        };
        runInNewContext(kitSource + '\n;globalThis.kit = { hubSession, hubFetch };', context);
        return { context, actions, session };
    };
    {
        const { context, actions, session } = await openStage();
        const response = await context.kit.hubFetch('/api/wallpapers?refresh=1');
        assert.equal(response.status, 200);
        assert.deepEqual(actions, [
            ['replace', '/candidates/b-select.html'],
            ['fetch', '/_hub/session', 'POST', 'Bearer ' + 'b'.repeat(64)],
            ['store', true],
            ['fetch', '/api/wallpapers?refresh=1', 'GET', 'Bearer ' + session]
        ]);
        assert.equal(context.location.hash, '');
    }
    {
        // superRes warm-up fires while loadLibrary is still redeeming the ticket.
        // 超清预热会在 loadLibrary 还在兑换票据时发出请求。
        const { context, actions, session } = await openStage();
        const library = context.kit.hubFetch('/api/wallpapers?refresh=1');
        const warm = context.kit.hubFetch('/api/preview-hd/warm');
        const responses = await Promise.all([library, warm]);
        assert.deepEqual(responses.map(response => response.status), [200, 200]);
        assert.deepEqual(actions, [
            ['replace', '/candidates/b-select.html'],
            ['fetch', '/_hub/session', 'POST', 'Bearer ' + 'b'.repeat(64)],
            ['store', true],
            ['fetch', '/api/wallpapers?refresh=1', 'GET', 'Bearer ' + session],
            ['fetch', '/api/preview-hd/warm', 'GET', 'Bearer ' + session]
        ]);
    }
    {
        const { context, actions } = await openStage({ hash: '#launch=not-a-ticket' });
        await assert.rejects(context.kit.hubFetch('/api/wallpapers?refresh=1'), error => error.code === 'HUB_SESSION_REQUIRED');
        assert.deepEqual(actions, [['replace', '/candidates/b-select.html']]);
    }
    {
        const { context, actions } = await openStage({ hash: '', stored: null });
        await assert.rejects(context.kit.hubFetch('/api/wallpapers?refresh=1'),
            error => error.code === 'HUB_SESSION_REQUIRED' && /还没有壁纸库会话/.test(error.message));
        assert.deepEqual(actions, []);
    }
    {
        const { context, actions, session } = await openStage({ hash: '', stored: 'a'.repeat(64) });
        await context.kit.hubFetch('/api/wallpapers?refresh=1');
        assert.deepEqual(actions, [['fetch', '/api/wallpapers?refresh=1', 'GET', 'Bearer ' + session]]);
    }
    const landing = await get('/candidates/');
    assert.equal(landing.status, 200);
    assert.equal(new URL(landing.url).pathname, '/candidates/b-select.html');
    assert.match(await landing.text(), /<title>壁纸选关<\/title>/);
    {
        const library = await get('/library');
        assert.equal(library.status, 200);
        assert.equal(library.headers.get('cache-control'), 'no-store');
        assert.match(library.headers.get('content-security-policy'), /script-src 'self'/);
        const libraryHtml = await library.text();
        assert.match(libraryHtml, /<title[^>]*>壁纸选择库/);
        assert.match(libraryHtml, /src="\/hub\.js"/);
        assert.match(libraryHtml, /href="\/hub\.css"/);
        assert.match(libraryHtml, /href="\/candidates\/b-select\.html"/, 'the library page links back to stage select');
    }
    for (const page of ['a-gallery', 'b2-type', 'c-projector', 'd-obsidian']) {
        for (const ext of ['.html', '.js']) assert.equal((await get('/candidates/' + page + ext)).status, 404);
    }
    for (const file of ['stage-entry.js', 'b-select.js', 'shared/superres.js', 'vendor/three/three.module.js']) {
        assert.equal((await get('/candidates/' + file)).status, 200, file);
    }
    {
        const page = 'b-select';
        const response = await get('/candidates/' + page + '.html');
        assert.equal(response.status, 200, page);
        const html = await response.text();
        assert.doesNotMatch(html, /cdn\.jsdelivr|https?:\/\//, page + ' must not load remote code');
        const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1];
        assert.deepEqual(JSON.parse(map).imports, { three: '/candidates/vendor/three/three.module.js' });
        const csp = response.headers.get('content-security-policy');
        const hash = createHash('sha256').update(map).digest('base64');
        assert.equal(csp, "default-src 'self'; script-src 'self' 'sha256-" + hash + "'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    }
    const entry = await (await get('/candidates/stage-entry.js')).text();
    assert.ok(entry.includes("import('./b-select.js')"));
    const library = await (await get('/hub.js')).text();
    const calls = [];
    for (const mode of ['normal', 'webgl', 'storage']) {
        const redirects = [];
        const hash = '#launch=' + 'b'.repeat(64);
        const location = { pathname: '/candidates/b-select.html', hash, replace: url => redirects.push(url) };
        const storage = new Map();
        const sessionStorage = {
            getItem: key => storage.get(key),
            setItem(key, value) {
                if (mode === 'storage') throw new Error('Storage disabled');
                storage.set(key, value);
            },
            removeItem: key => storage.delete(key)
        };
        let loads = 0;
        const launch = runInNewContext(entry.slice(0, entry.indexOf('openStage(() =>')) + 'openStage', {
            location, sessionStorage, crypto: { randomUUID: () => 'probe' }, console
        });
        await launch(async () => {
            loads++;
            if (mode === 'webgl') {
                const warm = kitText.slice(kitText.indexOf('let warmStarted'), kitText.indexOf('// Pages call this'));
                const renderer = kitText.slice(kitText.indexOf('export function createStage'), kitText.indexOf('  stageRenderer = renderer;'));
                assert.match(warm, /syncWarm\(true\)/);
                assert.match(renderer, /new THREE\.WebGLRenderer/);
                const context = { REAL_HUB: true, superRes: { on: true, subscribe() {} },
                    hubFetch: () => calls.push('warm'), THREE: { WebGLRenderer: class {
                        constructor() { calls.push('renderer'); throw new Error('WebGL unavailable'); }
                    } } };
                runInNewContext(warm + renderer.replace('export ', '') + '}\ncreateStage()', context);
            }
        });
        if (mode === 'webgl') assert.deepEqual(calls, ['renderer']);
        assert.equal(loads, mode === 'storage' ? 0 : 1);
        assert.equal(storage.size, 0);
        if (mode === 'normal') {
            assert.deepEqual(redirects, []);
            continue;
        }
        assert.deepEqual(redirects, ['/library' + hash]);
        location.pathname = '/library';
        let claims = 0, catalogues = 0;
        const source = library.slice(library.indexOf('async function loadSession()'),
            library.indexOf('async function authenticatedFetch('));
        await runInNewContext(source + 'loadSession()', {
            location, sessionStorage, URLSearchParams, sessionLoad: 0, sessionStorageKey: 'session',
            history: { replaceState: () => { location.hash = ''; } }, showLocked() {},
            tokenPattern: /^[0-9a-f]{64}$/, document: { createElement: () => ({ getContext: () => ({}) }) },
            fetch: async () => { claims++; return { ok: true, json: async () => ({ session: 'a'.repeat(64) }) }; },
            saveSession(value) { if (mode !== 'storage') storage.set('session', value); },
            fetchWallpapers() { catalogues++; }
        });
        assert.deepEqual([claims, catalogues, location.hash, redirects.length], [1, 1, '', 1]);
    }
    const stage = await (await get('/candidates/b-select.js')).text();
    assert.match(stage, /进入壁纸库/, 'stage select keeps the library entry in its top-left HUD');
    assert.match(stage, /location\.href = '\/library'/);
    assert.match(stage, /if \(REAL_HUB\) \{[\s\S]{0,600}进入壁纸库/, 'the library pill belongs to the real Hub only');
    let onKey;
    let entered = 0;
    const first = stage.indexOf("addEventListener('keydown'");
    runInNewContext(stage.slice(first, stage.indexOf('let wheelAcc', first)), {
        addEventListener: (_, fn) => { onKey = fn; }, search: { open: false }, mode: 'browse',
        FILTERS: [], enter: () => { entered++; }
    });
    for (const link of [true, false]) {
        let prevented = false;
        onKey({ key: 'Enter', target: { closest: selector => link && selector.split(',').includes('a') },
            preventDefault() { prevented = true; } });
        assert.equal(prevented, !link);
        assert.equal(entered, link ? 0 : 1);
    }
    const kitResponse = await get('/candidates/shared/kit.js');
    assert.equal(kitResponse.status, 200);
    assert.match(kitResponse.headers.get('content-type'), /^text\/javascript/);
    assert.match(kitText, /export const REAL_HUB = location\.pathname\.startsWith\('\/candidates\/'\)/);
    for (const blocked of ['/candidates/proto_server.mjs', '/candidates/hd_source.py', '/candidates/README.md',
        '/candidates/%2e%2e/wallpaper_config.json', '/candidates/../wallpaper_config.json', '/candidates/index.html',
        '/candidates/shared/../../wallpaper_hub_server.js', '/candidates/vendor/three/other.js']) {
        const response = await get(blocked);
        assert.ok([403, 404].includes(response.status), blocked + ' → ' + response.status);
    }
    for (const route of ['/', '/index.html']) {
        const root = await fetch(url.origin + route, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
        assert.equal(root.status, 302, route);
        assert.equal(root.headers.get('location'), '/candidates/b-select.html', route);
    }
    const stageHtml = await (await get('/candidates/b-select.html')).text();
    assert.doesNotMatch(stageHtml, /壁纸管理|href="\/"|hub\.js/,
        'the stage HTML stays a canvas shell; the library entry is drawn in HUD code');
});

test('F05: promoting a presented video keeps its playing grant through steady range reads and revokes it when the scope changes', async t => {
    const host = await fixture(t, { stock: true });
    installFixture(host, true);
    const stateModule = await import(pathToFileURL(path.join(host.toolkit, 'core', 'wallpaper_state.js')));
    const state = stateModule.default.createWallpaperState(host.runtime);
    const hub = await openHub(host);
    const candidate = (await catalog(hub)).wallpapers.find(item => item.type === 'video');
    const applied = await choose(hub, candidate);
    assert.equal(applied.status, 202, applicationResult(applied.status, applied.data));

    const runtime = loadOriginalPresentationFixture(t, host);
    runtime.sender.send = () => {};
    // A protocol client stand-in: the grant attaches on start and detaches only when it is revoked.
    // 协议客户端替身：授权开始时附加，仅在撤销时分离。
    const protocol = { attached: false, attaches: 0, detaches: 0 };
    const requests = new Map();
    const debuggerClient = runtime.sender.debugger = Object.assign(new EventEmitter(), {
        isAttached: () => protocol.attached,
        attach() { protocol.attached = true; protocol.attaches++; },
        detach() { protocol.attached = false; protocol.detaches++; },
        async sendCommand(method, options) {
            if (method === 'Fetch.continueRequest') requests.set(options.requestId, options.headers);
            return method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main' } } } : {};
        }
    });
    const movie = path.join(host.wallpaperDirs[0], 'media', 'clip.mp4');
    const bytes = fs.readFileSync(movie);
    const origin = new URL(runtime.frame.url).origin;
    const requestRange = (url, offset, lastHeaders) => {
        const headers = { Origin: origin, Range: 'bytes=' + offset + '-' + (offset + 15) };
        const requestId = String(offset);
        debuggerClient.emit('message', {}, 'Fetch.requestPaused', {
            requestId, frameId: 'main', resourceType: 'Media',
            request: { url, method: 'GET', headers }
        });
        const headerEntries = requests.get(requestId);
        requests.delete(requestId);
        const continued = headerEntries && Object.fromEntries(headerEntries.map(({ name, value }) => [name, value]));
        const requestHeaders = continued ?? { ...lastHeaders, ...headers };
        return fetch(url, { headers: requestHeaders, signal: AbortSignal.timeout(5000) })
            .then(async response => ({ status: response.status, contentRange: response.headers.get('content-range'),
                body: Buffer.from(await response.arrayBuffer()), headers: requestHeaders }));
    };
    const shown = await runtime.workbench();
    assert.equal(shown?.type, 'video');
    assert.match(shown.videoUrl, /^http:\/\/127\.0\.0\.1:\d+\/wallpaper\/[0-9a-f]{48}$/);
    assert.equal(protocol.attaches, 1);
    const firstRange = await requestRange(shown.videoUrl, 0);
    assert.equal(firstRange.status, 206);
    assert.deepEqual(firstRange.body, bytes.subarray(0, 16));
    const { nonce } = shown.presentation;
    assert.equal(runtime.report(applied.operationId, nonce, 'media-presented'), false);
    assert.equal(runtime.report(applied.operationId, nonce, 'media-ready'), true);
    assert.equal(runtime.report(applied.operationId, nonce, 'original-presented'), false,
        'a playing video grant cannot be promoted by an original-presented report');
    assert.equal(state.readInstallation(host.resources).presentation.status, 'prepared');
    runtime.clock.advance(1100);
    runtime.window.isMinimized = () => true;
    runtime.window.emit('minimize');
    runtime.clock.advance(1500);
    runtime.window.isMinimized = () => false;
    runtime.window.emit('restore');
    assert.equal(runtime.report(applied.operationId, nonce, 'media-presented'), false, 'ignore late pre-hide reports');
    assert.equal(state.readInstallation(host.resources).presentation.status, 'prepared');
    runtime.clock.advance(1100);
    assert.equal(runtime.report(applied.operationId, nonce, 'media-presented'), true);
    assert.equal(state.readInstallation(host.resources).presentation.status, 'visible');
    assert.equal(protocol.detaches, 0, 'promotion must not revoke the video that is playing');
    assert.equal(protocol.attached, true);

    const steady = await runtime.workbench();
    assert.equal(steady?.type, 'video');
    assert.equal(steady.presentation, undefined);
    assert.equal(steady.videoUrl, shown.videoUrl);
    assert.equal(steady.videoPlaybackId, shown.videoPlaybackId);
    assert.equal((await runtime.workbench()).videoUrl, shown.videoUrl, 'repeated refreshes retain the playing URL');
    assert.equal(protocol.attaches, 1);
    assert.equal(protocol.detaches, 0);
    const nextRange = await requestRange(shown.videoUrl, 16);
    assert.equal(nextRange.status, 206);
    assert.equal(nextRange.contentRange, 'bytes 16-31/' + bytes.length);
    assert.deepEqual(nextRange.body, bytes.subarray(16, 32));

    runtime.sender.emit('did-start-navigation', {}, { isMainFrame: true, isSameDocument: false });
    assert.equal(protocol.detaches, 1);
    assert.equal((await requestRange(shown.videoUrl, 32, firstRange.headers)).status, 404);
    const afterNavigation = await runtime.workbench();
    assert.notEqual(afterNavigation.videoUrl, shown.videoUrl);
    const currentRange = await requestRange(afterNavigation.videoUrl, 32);
    assert.equal(currentRange.status, 206);

    fs.appendFileSync(movie, 'changed revision');
    assert.equal(await runtime.workbench(), null);
    assert.equal(protocol.detaches, 2);
    assert.equal((await requestRange(afterNavigation.videoUrl, 48, currentRange.headers)).status, 404);
});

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

function loadOriginalPresentationFixture(t, host, directory = 'original-host') {
    const dist = path.join(host.root, directory);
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
    const power = new EventEmitter();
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
        electron: { app, powerMonitor: power, BaseWindow: { getAllWindows: () => [window] }, sharedTexture,
            ipcMain: { handle: (name, handler) => handlers.set(name, handler) } },
        './utils': { getLastFocusedLocalHubWindow: () => window, getHubWebContents: win => win === window ? sender : null },
        './authBootstrap': { getActiveLsBaseUrl: () => origin },
        './agWallpaperHubSession': { getPrivateRuntimeDir: () => host.runtime },
        './agWallpaperPaths': { ...runtimePaths, steamLibraryRoots: lookup => runtimePaths.steamLibraryRoots(lookup, [host.steam]) }
    };

    // Long timers (the presentation deadline and the recovery retry) are tracked to prove they are disarmed on time.
    // 跟踪长计时器（呈现期限与恢复重试），以证明它们按时解除。
    const deadlines = new Map();
    const trackedTimeout = (callback, delay, ...rest) => {
        const run = () => { deadlines.delete(id); callback(...rest); };
        const id = setTimeout(run, delay);
        if (delay >= 1000) deadlines.set(id, { delay, run });
        return id;
    };
    const trackedClear = id => { deadlines.delete(id); clearTimeout(id); };
    // The runtime reads time through perf_hooks, so a test can advance it without waiting.
    // 运行时通过 perf_hooks 读取时间，测试可以直接拨快而无需等待。
    const clock = { offset: 0, advance(milliseconds) { clock.offset += milliseconds; } };
    fixtures['node:perf_hooks'] = { performance: { now: () => performance.now() + clock.offset } };
    const runtime = fs.readFileSync(path.join(dist, 'agWallpaperVideo.js'), 'utf8');
    runInNewContext(runtime, {
        require: request => Object.hasOwn(fixtures, request) ? fixtures[request] : installedRequire(request),
        console, URL, Buffer, setTimeout: trackedTimeout, clearTimeout: trackedClear, queueMicrotask, __dirname: dist,
        process: { resourcesPath: host.resources, pid: process.pid }
    }, { filename: 'agWallpaperVideo.js' });
    t.after(() => app.emit('will-quit'));
    const driver = installedRequire('./agWallpaperOriginalNative');
    const event = { sender, senderFrame: frame };
    return { app, power, window, frame, sender, driver, transfers, clock, deadlines: () => deadlines.size, deadlineDelays: () => [...deadlines.values()].map(entry => entry.delay),
        fireDeadline: delay => { for (const [id, entry] of deadlines) if (entry.delay === delay) { clearTimeout(id); entry.run(); } }, workbench: () => handlers.get('antigravity:wallpaper-state')(event),
        report: (operationId, nonce, status) => handlers.get('antigravity:wallpaper-presentation')(event, operationId, nonce, status) };
}

async function verifyOriginalPresentation(t, type, revokeAttempt = false, continuation = null, preparation = null, setup = null, beforeCatalog = null) {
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
    // The deployed trust policy names signers and categories; the stand-in native module accepts every file.
    // 部署的信任策略只列出签名者与类别；替身原生模块接受所有文件。
    fs.writeFileSync(inventory, 'module.exports = ' + JSON.stringify({
        signers: [{ subject: 'CN=Fixture Publisher', issuerOrganization: 'Fixture Authority' }],
        staged: { required: ['wallpaper64.exe'], optional: [], trees: ['bin'], excluded: ['bin/wallpaperuilog.txt'],
            limits: { files: 100, fileBytes: 1024 * 1024, totalBytes: 16 * 1024 * 1024 } }
    }) + ';');
    fs.writeFileSync(driver, [
        "'use strict';",
        'const leases = [];',
        'const inspections = [];',
        'const hostWindows = [];',
        'exports.leases = leases;',
        'exports.inspections = inspections;',
        'exports.hostWindows = hostWindows;',
        'exports.createForWindow = host => { hostWindows.push(host); return module.exports; };',
        'exports.revocationChecked = true;',
        'exports.signatureVerifier = () => ({ verifyFile: async () => ({ revocationChecked: exports.revocationChecked }) });',
        'exports.inspect = request => {',
        '    inspections.push(request);',
        '    return { account: "Fixture Account", displays: 1 };',
        '};',
        'exports.openGate = null;',
        'exports.pausable = false;',
        'exports.stopFailure = null;',
        'exports.openPreview = async request => {',
        '    if (exports.openGate) { exports.openGate.entered?.resolve(); await exports.openGate.promise; }',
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
        '        pausable: exports.pausable, finished: finished.promise,',
        '        async stop() {',
        '            lease.stops++; lease.send(null); finished.resolve();',
        '            if (exports.stopFailure) throw exports.stopFailure;',
        '        }',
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
    beforeCatalog?.(host);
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
    setup?.(runtime);
    let accepted;
    if (preparation) {
        // The engine is still being staged and verified while the test inspects the clocks.
        // 引擎仍在暂存与校验时，测试检查各个计时器。
        runtime.driver.openGate = Promise.withResolvers();
        const read = runtime.workbench();
        for (let turn = 0; turn < 8; turn++) await new Promise(resolve => setImmediate(resolve));
        const outcome = await preparation(runtime);
        runtime.driver.openGate.resolve();
        accepted = await read;
        if (outcome === 'preparation-timeout') {
            assert.notEqual(accepted?.type, 'original');
            const failed = await (await hub('/api/application?operationId=' + applied.operationId)).json();
            assert.equal(failed.operation.status, 'failed');
            assert.equal(failed.operation.code, 'PRESENTATION_PREPARE_TIMEOUT');
            assert.equal(runtime.deadlines(), 0, 'no clock outlives the failed attempt');
            for (let check = 0; check < 100 && fs.readdirSync(host.runtime).some(name => name.startsWith('original-preview-')); check++) {
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            assert.deepEqual(fs.readdirSync(host.runtime).filter(name => name.startsWith('original-preview-')), [], 'the abandoned stage is removed');
            assert.ok(runtime.driver.leases.every(lease => lease.signal.aborted && lease.stops === 1), 'no engine keeps running');
            return;
        }
    } else accepted = await runtime.workbench();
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
    assert.equal(lease.preview.revocationUnchecked, runtime.driver.revocationChecked === false,
        'the staged engine is flagged exactly when its signature had no revocation data');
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
    assert.equal(runtime.report(applied.operationId, accepted.presentation.nonce, 'media-presented'), false);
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
    if (continuation) {
        await continuation({ runtime, hub, applied, accepted, lease, offer, transfer, host, item, receipt });
        return;
    }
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
    else lease.fail(Object.assign(new Error('Fixture source exited'), { code: 'ORIGINAL_NATIVE_CHILD' }));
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
        assert.equal(afterClose.operation.code, 'ORIGINAL_NATIVE_CHILD');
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

test('F06: the packed original Scene provider joins the Hub and main-process attempt', async t => {
    if (process.platform !== 'win32') return verifyOriginalPresentation(t, 'scene');
    const sync = t.mock.method(childProcess, 'execFileSync');
    const workers = t.mock.method(childProcess, 'spawn');
    await verifyOriginalPresentation(t, 'scene');
    const probes = spy => spy.mock.calls.filter(({ arguments: [, args] }) =>
        args?.some(arg => arg.includes('[IO.DriveInfo]::GetDrives()')));
    assert.equal(probes(sync).length, 0, 'source admission must not block the main process on drive discovery');
    assert.equal(probes(workers).length, 1, 'source admission and staging must share a live drive worker');
});
test('F06: the packed original Web provider joins the Hub and main-process attempt', t => verifyOriginalPresentation(t, 'web'));
test('F06: releasing the durable original attempt stops its driver without a renderer refresh',
    t => verifyOriginalPresentation(t, 'scene', true));

const settle = async () => { for (let turn = 0; turn < 4; turn++) await new Promise(resolve => setImmediate(resolve)); };
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const refreshCount = messages => messages.filter(([channel]) => channel === 'antigravity:wallpaper-refresh').length;
const revoked = messages => messages.some(([channel]) => channel === 'antigravity:wallpaper-original-revoked');

// Drives a prepared original to the point where the page reports it presented, using the packed main-process runtime.
// 用打包后的主进程运行时，把已准备的原版壁纸推进到页面报告“已出画”的状态。
async function promoteOriginal(context) {
    const { runtime, applied, accepted, lease, offer, transfer, host } = context;
    const nonce = accepted.presentation.nonce;
    const report = status => runtime.report(applied.operationId, nonce, status);
    const messages = [];
    runtime.sender.send = (...message) => messages.push(message);
    const state = (await import(pathToFileURL(path.join(host.toolkit, 'core', 'wallpaper_state.js')))).default
        .createWallpaperState(host.runtime);
    assert.equal(runtime.deadlines(), 1, 'the presentation deadline is armed until the page confirms');
    assert.equal(state.readInstallation(host.resources).presentation.status, 'prepared');
    assert.equal(report('original-presented'), false, 'a frame that Electron still holds has not been delivered');
    transfer.allReferencesReleased();
    await settle();
    // The main process counts the second itself: a page claim right after the first delivered frame is refused.
    // 主进程自己数这一秒：首个交付帧之后立刻到达的页面声明会被拒绝。
    assert.equal(report('original-presented'), false, 'the page cannot shorten the second of delivered frames');
    runtime.clock.advance(1100);
    assert.equal(runtime.report(applied.operationId, 'wrong', 'original-presented'), false);
    assert.equal(report('media-presented'), false, 'an original lease only accepts its own presented report');
    assert.equal(report('browser-hole-open'), true);
    assert.equal(report('original-presented'), false, 'a browser hole suspends the confirmation');
    assert.equal(report('browser-hole-closed'), true);
    assert.equal(report('original-presented'), false, 'reopening the browser hole restarts the visible duration');
    runtime.clock.advance(1100);
    runtime.sender.isDevToolsOpened = () => true;
    assert.equal(report('original-presented'), false, 'open DevTools cannot confirm a presentation');
    runtime.sender.isDevToolsOpened = () => false;
    runtime.window.isMinimized = () => true;
    runtime.window.emit('minimize');
    assert.equal(report('original-presented'), false, 'a minimized window cannot confirm a presentation');
    runtime.clock.advance(1500);
    runtime.window.isMinimized = () => false;
    runtime.window.emit('restore');
    assert.equal(report('original-presented'), false, 'restoring requires a new visible duration even without a new frame');
    runtime.clock.advance(1100);
    assert.equal(report('original-presented'), true);
    assert.equal(state.readInstallation(host.resources).presentation.status, 'visible');
    assert.equal(runtime.deadlines(), 0, 'a promoted original is no longer subject to the presentation deadline');
    assert.equal(report('original-presented'), true, 'the page may repeat its confirmation for the effective original');
    assert.equal(lease.stops, 0, 'promotion must not close the playing source');
    assert.equal(lease.signal.aborted, false);
    assert.equal(messages.some(([name]) => name === 'antigravity:wallpaper-original-revoked'), false);
    assert.ok(messages.some(([name]) => name === 'antigravity:wallpaper-refresh'));
    return { nonce, report, messages, state };
}

test('F06: an engine accepted without revocation data reaches the driver flagged', async t => {
    let flagged;
    await verifyOriginalPresentation(t, 'scene', false, async ({ lease }) => { flagged = lease.preview.revocationUnchecked; },
        null, runtime => { runtime.driver.revocationChecked = false; });
    assert.equal(flagged, true);
});

test('F06: staging and verification time never spends the presentation budget', async t => {
    const PRESENTATION = 15_000;
    const PREPARATION = 120_000;
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, applied } = context;
        // The preparation clock is gone and the presentation clock runs with its whole budget, though preparation took 40 s.
        // 准备计时器已撤销，呈现计时器带着完整预算运行，尽管准备花了 40 秒。
        const delays = runtime.deadlineDelays();
        assert.equal(delays.length, 1);
        assert.ok(delays[0] > PRESENTATION - 500 && delays[0] <= PRESENTATION, String(delays[0]));
        const report = status => runtime.report(applied.operationId, context.accepted.presentation.nonce, status);
        assert.equal(report('original-receiver-ready'), true);
    }, async runtime => {
        const delays = runtime.deadlineDelays();
        assert.deepEqual(delays, [PREPARATION], 'only the preparation budget runs while the engine is staged and verified');
        runtime.clock.advance(40_000);
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(runtime.deadlineDelays(), [PREPARATION]);
    });
});

test('F06: an original that never finishes preparing fails with its own code and cleans up', async t => {
    await verifyOriginalPresentation(t, 'scene', false, null, async runtime => {
        assert.deepEqual(runtime.deadlineDelays(), [120_000]);
        runtime.fireDeadline(120_000);
        return 'preparation-timeout';
    });
});

test('F06: a confirmed original presentation becomes the effective wallpaper and keeps playing', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, applied, lease, offer } = context;
        const { nonce, report } = await promoteOriginal(context);
        assert.equal(offer(4), true);
        await settle();
        assert.equal(runtime.transfers.length, 2, 'frames keep reaching the page after promotion');
        assert.equal(runtime.transfers[1].packet.nonce, nonce);
        assert.equal(runtime.transfers[1].packet.operationId, applied.operationId);
        const steady = await runtime.workbench();
        assert.equal(steady?.type, 'original');
        assert.equal(steady.presentation.operationId, applied.operationId);
        assert.equal(steady.presentation.nonce, nonce);
        assert.equal(runtime.driver.leases.length, 1, 'the steady read reuses the playing source');
        assert.equal(lease.stops, 0);
        // The browser hole reported for the effective original still gates delivery.
        // 对已生效原版壁纸上报的 browser hole 仍会阻断帧交付。
        runtime.transfers[1].allReferencesReleased();
        await settle();
        assert.equal(report('browser-hole-open'), true);
        assert.equal(offer(5), true);
        await settle();
        assert.equal(runtime.transfers.length, 2);
        assert.equal(report('browser-hole-closed'), true);
        assert.equal(offer(6), true);
        await settle();
        assert.equal(runtime.transfers.length, 3);
        assert.equal(report('original-receiver-ready'), true);
        const receipt = await (await context.hub('/api/application?operationId=' + applied.operationId)).json();
        assert.equal(receipt.operation.status, 'visible');
        assert.equal(receipt.activeResourceId, context.item.resourceId);
    });
});

const teardowns = {
    'the frame navigates': runtime => runtime.sender.emit('did-start-navigation', {}, { isMainFrame: true, isSameDocument: false }),
    'the render process is gone': runtime => runtime.sender.emit('render-process-gone', {}, { reason: 'crashed' }),
    'the window closes': runtime => runtime.window.emit('closed'),
    'DevTools opens': runtime => runtime.sender.emit('devtools-opened'),
    'the sender is destroyed': runtime => runtime.sender.emit('destroyed'),
    'the application quits': runtime => runtime.app.emit('will-quit')
};
for (const [name, trigger] of Object.entries(teardowns)) {
    test('F06: an effective original is revoked and stopped when ' + name, async t => {
        await verifyOriginalPresentation(t, 'scene', false, async context => {
            const { runtime, applied, lease } = context;
            const { nonce, messages } = await promoteOriginal(context);
            trigger(runtime);
            await settle();
            assert.equal(lease.stops, 1);
            assert.equal(lease.signal.aborted, true);
            assert.ok(messages.some(([channel, operation, token]) => channel === 'antigravity:wallpaper-original-revoked' &&
                operation === applied.operationId && token === nonce), 'the page must be told to drop the canvas');
            assert.equal(runtime.report(applied.operationId, nonce, 'original-receiver-ready'), false);
        });
    });
}

test('F06: a later source failure ends the effective original without rewriting its visible receipt', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, applied, lease, hub } = context;
        const { nonce, messages } = await promoteOriginal(context);
        lease.fail(new Error('Fixture source exited'));
        await settle();
        assert.equal(lease.stops, 1);
        assert.ok(messages.some(([channel]) => channel === 'antigravity:wallpaper-original-revoked'));
        const receipt = await (await hub('/api/application?operationId=' + applied.operationId)).json();
        assert.equal(receipt.operation.status, 'visible', 'a visible operation is never turned into a failure afterwards');
        assert.equal(runtime.report(applied.operationId, nonce, 'original-receiver-ready'), false);
        // A terminal failure is not retried by every state read.
        // 终止性失败不会在每次读取状态时被重试。
        assert.equal(await runtime.workbench(), null);
        assert.equal(runtime.driver.leases.length, 1);
    });
});

test('F06: a new presentation replaces the effective original', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease, hub } = context;
        const { messages } = await promoteOriginal(context);
        const next = (await catalog(hub)).wallpapers.find(wallpaper => wallpaper.id === workshopId);
        const prepared = await choose(hub, next);
        assert.equal(prepared.status, 202, applicationResult(prepared.status, prepared.data));
        await runtime.workbench();
        await settle();
        assert.equal(lease.stops, 1, 'arming another presentation stops the playing original');
        assert.ok(messages.some(([channel]) => channel === 'antigravity:wallpaper-original-revoked'));
    });
});

// Each window event that can mean "the workbench is back" must trigger the reopen; restore waits out the cooldown itself.
// 每个可能表示“工作台回来了”的窗口事件都必须触发重开；restore 自己等过冷却时间。
for (const event of ['restore', 'show', 'focus']) {
    test('F06: an effective original reopens after its workbench is back (' + event + ')', async t => {
        await verifyOriginalPresentation(t, 'scene', false, async context => {
            const { runtime, applied, lease, hub, item } = context;
            const { nonce, messages } = await promoteOriginal(context);
            // Window events while the original is playing are not recovery requests.
            // 原版壁纸正在播放时，窗口事件不是恢复请求。
            const quiet = refreshCount(messages);
            runtime.window.emit(event);
            assert.equal(refreshCount(messages), quiet);
            runtime.window.isMinimized = () => true;
            lease.fail(Object.assign(new Error('Original preview workbench window is minimized or hidden'),
                { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
            await settle();
            assert.equal(lease.stops, 1);
            assert.ok(messages.some(([channel, operation, token]) => channel === 'antigravity:wallpaper-original-revoked' &&
                operation === applied.operationId && token === nonce));
            const visible = async () => (await (await hub('/api/application?operationId=' + applied.operationId)).json());
            assert.equal((await visible()).operation.status, 'visible', 'losing the workbench never turns the operation into a failure');
            assert.equal(await runtime.workbench(), null, 'a minimized workbench does not reopen the source');
            assert.equal(runtime.driver.leases.length, 1);

            runtime.window.isMinimized = () => false;
            let seen = refreshCount(messages);
            if (event === 'restore') {
                // The cooldown keeps a failing native source from looping on every workbench event.
                // 冷却时间避免失败的原生源在每个工作台事件上循环重试。
                await sleep(2200);
                runtime.window.emit(event);
                assert.equal(refreshCount(messages), seen + 1);
            } else {
                // Inside the cooldown the read is refused once, and a single compensating refresh retries by itself.
                // 冷却期内读取会被拒绝一次，随后只补发一次刷新自行重试。
                runtime.window.emit(event);
                assert.equal(refreshCount(messages), seen + 1);
                assert.equal(await runtime.workbench(), null, 'the cooldown refuses an immediate reopen');
                assert.equal(await runtime.workbench(), null);
                assert.equal(runtime.driver.leases.length, 1);
                seen = refreshCount(messages);
                for (let wait = 0; wait < 60 && refreshCount(messages) === seen; wait++) await sleep(100);
                assert.equal(refreshCount(messages), seen + 1, 'the compensating refresh arrives once the cooldown ends');
                await sleep(300);
                assert.equal(refreshCount(messages), seen + 1, 'only one compensating refresh is scheduled');
            }
            const reopened = await runtime.workbench();
            assert.equal(reopened?.type, 'original');
            assert.equal(reopened.presentation.operationId, applied.operationId);
            assert.notEqual(reopened.presentation.nonce, nonce, 'a reopened source has its own page token');
            assert.equal(runtime.driver.leases.length, 2);
            assert.equal(runtime.driver.inspections.length, 2, 'every native admission check runs again');
            const [, second] = runtime.driver.leases;
            assert.equal(second.lease.operationId, applied.operationId);
            assert.equal(second.lease.resourceId, item.resourceId);
            assert.notEqual(second.lease.attempt, lease.lease.attempt);
            assert.equal(runtime.report(applied.operationId, nonce, 'original-receiver-ready'), false);
            assert.equal(runtime.report(applied.operationId, reopened.presentation.nonce, 'original-receiver-ready'), true);
            const before = runtime.transfers.length;
            assert.equal(second.send({ sequence: 1, width: 64, height: 32, sourceTime: 400_000, handle: Buffer.alloc(8, 1) }), true);
            await settle();
            assert.equal(runtime.transfers.length, before + 1);
            assert.equal(runtime.transfers.at(-1).packet.nonce, reopened.presentation.nonce);
            const active = await visible();
            assert.equal(active.operation.status, 'visible');
            assert.equal(active.activeResourceId, item.resourceId);
        });
    });
}

// A reopen has no presentation budget; the preparation budget is its only upper bound and is released once it comes up.
// 重开没有呈现预算；准备预算是它唯一的上界，重开成功后就释放。
test('F06: a reopen arms the preparation budget and clears it once it comes up', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease } = context;
        await promoteOriginal(context);
        runtime.window.isMinimized = () => true;
        lease.fail(Object.assign(new Error('Original preview workbench window is minimized or hidden'),
            { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
        await settle();
        runtime.window.isMinimized = () => false;
        await sleep(2200);
        const gate = Promise.withResolvers();
        runtime.driver.openGate = gate;
        const reopening = runtime.workbench();
        await settle();
        assert.ok(runtime.deadlineDelays().includes(120_000));
        runtime.driver.openGate = null;
        gate.resolve();
        const reopened = await reopening;
        assert.equal(reopened?.type, 'original');
        assert.equal(runtime.deadlines(), 0, 'a reopen that came up leaves no deadline behind');
        runtime.window.emit('restore');
        assert.equal((await runtime.workbench()).presentation.operationId, reopened.presentation.operationId);
    });
});

// Takes the playing original down the way a lost workbench does, then waits out the recovery cooldown.
// 用丢失工作台的方式让播放中的原版壁纸停下，再等过恢复冷却时间。
async function suspendOriginal(runtime, lease) {
    runtime.window.isMinimized = () => true;
    lease.fail(Object.assign(new Error('Original preview workbench window is minimized or hidden'),
        { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
    await settle();
    runtime.window.isMinimized = () => false;
    await sleep(2200);
}

test('F06: a reopen whose preparation never finishes settles as a start failure and leaves no clock behind', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease, host } = context;
        const { messages } = await promoteOriginal(context);
        await suspendOriginal(runtime, lease);
        const gate = Promise.withResolvers();
        runtime.driver.openGate = gate;
        const reopening = runtime.workbench();
        await settle();
        assert.deepEqual(runtime.deadlineDelays(), [120_000], 'the preparation budget is the reopen\'s only clock');
        assert.equal(runtime.driver.leases.length, 1, 'the staging is still pending');
        const seen = refreshCount(messages);
        runtime.fireDeadline(120_000);
        assert.equal(refreshCount(messages), seen + 1, 'the page is told to read the state again');
        assert.equal(runtime.deadlines(), 0);
        const waiting = await Promise.race([runtime.workbench(), sleep(500).then(() => 'still opening')]);
        assert.equal(waiting, null, 'the record no longer waits for a staging that never came up');
        // A start failure is terminal: later workbench events do not ask for another reopen.
        // 启动失败是终止性的：之后的工作台事件不会再请求重开。
        runtime.window.emit('restore');
        runtime.window.emit('show');
        assert.equal(refreshCount(messages), seen + 1);
        runtime.driver.openGate = null;
        gate.resolve();
        assert.equal(await reopening, null, 'a staging that arrives afterwards opens nothing');
        await settle();
        for (let check = 0; check < 100 && fs.readdirSync(host.runtime).some(name => name.startsWith('original-preview-')); check++) await sleep(20);
        assert.deepEqual(fs.readdirSync(host.runtime).filter(name => name.startsWith('original-preview-')), [],
            'the abandoned stage is removed');
        assert.equal(runtime.driver.leases.length, 1, 'no engine is started for the abandoned reopen');
        assert.equal(runtime.deadlines(), 0, 'no timer outlives the abandoned reopen');
        assert.equal(await runtime.workbench(), null);
        assert.equal(runtime.driver.leases.length, 1, 'the failed record is not reopened by a state read');
    });
});

// The staging can come up in the same turn that ends its record; nothing it brought up may play for nobody.
// The probe ends the record from inside the very last currentness check of the reopen, once the source is ready.
// 暂存可能恰好在记录结束的同一轮里就绪；它带起来的东西不能为没人的记录播放。
// 探针在重开的最后一次“是否仍有效”检查里结束记录，此时源已就绪。
test('F06: a staging that is ready after its record ended is dropped instead of playing', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease } = context;
        await promoteOriginal(context);
        const probe = { calls: 0, fireAt: Infinity };
        runtime.sender.isDevToolsOpened = () => {
            if (++probe.calls === probe.fireAt) runtime.window.emit('closed');
            return false;
        };
        // The first reopen only counts the checks a normal reopen makes; the last one is the check after the source is ready.
        // 第一次重开只统计正常重开所做的检查次数；最后一次就是源就绪之后的检查。
        await suspendOriginal(runtime, lease);
        probe.calls = 0;
        const reopened = await runtime.workbench();
        assert.equal(reopened?.type, 'original');
        assert.equal(runtime.driver.leases.length, 2);
        const checks = probe.calls;
        assert.ok(checks > 0);
        await suspendOriginal(runtime, runtime.driver.leases[1]);
        probe.calls = 0;
        probe.fireAt = checks;
        const ended = await runtime.workbench();
        assert.equal(probe.calls, checks, 'the record ended inside the last check');
        assert.equal(ended, null, 'a record that ended while loading shows no original');
        await settle();
        const [, , late] = runtime.driver.leases;
        assert.ok(late, 'the staging did come up');
        assert.equal(late.stops, 1, 'what the staging brought up is closed');
        assert.equal(late.signal.aborted, true);
        assert.equal(runtime.deadlines(), 0);
        const seen = runtime.driver.leases.length;
        runtime.window.emit('restore');
        assert.equal(runtime.driver.leases.length, seen, 'nothing is playing or reopening for the ended record');
    });
});

test('F06: a pending compensating refresh is cancelled when the original is torn down', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease } = context;
        const { messages } = await promoteOriginal(context);
        runtime.window.isMinimized = () => true;
        lease.fail(Object.assign(new Error('Original preview workbench window is minimized or hidden'),
            { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
        await settle();
        runtime.window.isMinimized = () => false;
        runtime.window.emit('show');
        assert.equal(await runtime.workbench(), null);
        assert.equal(runtime.deadlines(), 1, 'the compensating refresh is pending');
        runtime.window.emit('closed');
        assert.equal(runtime.deadlines(), 0, 'teardown cancels the pending compensating refresh');
        const seen = refreshCount(messages);
        await sleep(2400);
        assert.equal(refreshCount(messages), seen, 'a torn-down record never schedules another refresh');
    });
});

// Only a lost workbench, input desktop or graphics device and an engine that could not be paused are retried; any other
// native failure ends the playback for good.
// 只有工作台、输入桌面或图形设备丢失，以及引擎无法暂停时才会重试；其他原生失败会让播放就此结束。
const recoverableCodes = ['ORIGINAL_NATIVE_WORKBENCH', 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN',
    'ORIGINAL_ADMISSION_RESERVED_WORKBENCH_HIDDEN', 'ORIGINAL_ADMISSION_RESERVED_WORKBENCH_SMALL',
    'ORIGINAL_NATIVE_INPUT_DESKTOP_LOST', 'ORIGINAL_NATIVE_INPUT_DESKTOP', 'ORIGINAL_NATIVE_PAUSE', 'ORIGINAL_NATIVE_DEVICE_LOST'];
const terminalCodes = ['ORIGINAL_NATIVE_CAPTURE', 'ORIGINAL_NATIVE_PROCESS', 'ORIGINAL_NATIVE_ADMISSION_LOST', 'ORIGINAL_NATIVE_FAILED'];
for (const code of [...recoverableCodes, ...terminalCodes]) {
    test('F06: ' + code + (recoverableCodes.includes(code) ? ' leaves the original waiting for a retry' : ' ends the original for good'),
        async t => {
            await verifyOriginalPresentation(t, 'scene', false, async context => {
                const { runtime, lease } = context;
                const { messages } = await promoteOriginal(context);
                lease.fail(Object.assign(new Error('Fixture native failure'), { code }));
                await settle();
                assert.equal(lease.stops, 1);
                const seen = refreshCount(messages);
                runtime.window.emit('restore');
                assert.equal(refreshCount(messages), seen + (recoverableCodes.includes(code) ? 1 : 0));
            });
        });
}

// Answers every refresh the way the workbench page does: read the state, then report the receiver ready for a new source.
// 像工作台页面那样响应每次刷新：读取状态，并为新的源报告接收器就绪。
function answerRefreshes(context, messages) {
    const { runtime, applied } = context;
    const seen = new Set([context.accepted.presentation.nonce]);
    const answers = [];
    runtime.sender.send = (...message) => {
        messages.push(message);
        if (message[0] !== 'antigravity:wallpaper-refresh') return;
        answers.push(runtime.workbench().then(state => {
            const nonce = state?.presentation?.nonce;
            if (nonce && !seen.has(nonce)) {
                seen.add(nonce);
                assert.equal(runtime.report(applied.operationId, nonce, 'original-receiver-ready'), true);
            }
            return state;
        }));
    };
    return { answers, nonces: seen, async settled() { await settle(); await Promise.all(answers); await settle(); } };
}
const pausableDriver = runtime => { runtime.driver.pausable = true; };
const nativeFailure = code => Object.assign(new Error('Fixture native failure'), { code });
function setAway(runtime, away) {
    runtime.window.isMinimized = () => away;
    for (const event of away ? ['minimize'] : ['restore', 'show', 'focus']) runtime.window.emit(event);
}
async function firstFrame(context, lease, nonce) {
    const { runtime } = context;
    const before = runtime.transfers.length;
    assert.equal(lease.send({ sequence: 1, width: 64, height: 32, sourceTime: 400_000, handle: Buffer.alloc(8, 1) }), true);
    await settle();
    assert.equal(runtime.transfers.length, before + 1, 'the first frame of the reopened source reaches the page');
    assert.equal(runtime.transfers.at(-1).packet.nonce, nonce);
}

for (const code of ['ORIGINAL_NATIVE_PAUSE', 'ORIGINAL_NATIVE_DEVICE_LOST', 'ORIGINAL_NATIVE_WORKBENCH']) {
    for (const late of [true, false]) {
        test(`F06: ${code} reported ${late ? 'after' : 'before'} the window is back reopens once and plays again`, async t => {
            await verifyOriginalPresentation(t, 'scene', false, async context => {
                const { runtime, lease, applied, receipt } = context;
                const { messages } = await promoteOriginal(context);
                const page = answerRefreshes(context, messages);
                setAway(runtime, true);
                await settle();
                assert.equal(lease.stops, 0, 'a source that halts itself stays open');
                if (!late) { lease.fail(nativeFailure(code)); await settle(); }
                setAway(runtime, false);
                if (late) { lease.fail(nativeFailure(code)); await settle(); }
                assert.equal(lease.stops, 1);
                await sleep(2300);
                await page.settled();
                assert.equal(runtime.driver.leases.length, 2, 'one source replaces the failed one');
                assert.equal(page.nonces.size, 2);
                await firstFrame(context, runtime.driver.leases[1], [...page.nonces][1]);
                const { operation } = await receipt();
                assert.equal(operation.operationId, applied.operationId);
                assert.equal(operation.status, 'visible');
                const quiet = refreshCount(messages);
                await sleep(2300);
                assert.equal(refreshCount(messages), quiet, 'nothing asks again while it plays');
                assert.equal(runtime.driver.leases.length, 2);
                assert.equal(runtime.driver.leases[1].stops, 0);
                assert.equal(runtime.deadlines(), 0);
            }, null, pausableDriver);
        });
    }
}

test('F06: a source that halts itself keeps its process and its page token across hiding and returning', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease } = context;
        const { messages } = await promoteOriginal(context);
        const page = answerRefreshes(context, messages);
        const quiet = refreshCount(messages);
        for (let round = 0; round < 3; round++) { setAway(runtime, true); await settle(); setAway(runtime, false); await settle(); }
        await sleep(2300);
        await page.settled();
        assert.equal(refreshCount(messages), quiet);
        assert.equal(lease.stops, 0);
        assert.equal(runtime.driver.leases.length, 1);
        assert.equal(revoked(messages), false);
    }, null, pausableDriver);
});

test('F06: a device that is lost again and again stops being reopened', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime } = context;
        const { messages } = await promoteOriginal(context);
        const page = answerRefreshes(context, messages);
        for (const expected of [2, 3, 3]) {
            runtime.driver.leases.at(-1).fail(nativeFailure('ORIGINAL_NATIVE_DEVICE_LOST'));
            await settle();
            await sleep(2300);
            await page.settled();
            assert.equal(runtime.driver.leases.length, expected);
        }
        assert.ok(runtime.driver.leases.every(lease => lease.stops === 1), 'every lost source is stopped');
        assert.equal(runtime.deadlines(), 0);
        assert.equal(await runtime.workbench().then(state => state?.type), 'original', 'an explicit read may still reopen it');
    }, null, pausableDriver);
});

// Whatever ends or replaces the wallpaper before the pending reopen must win over it.
// 在待执行的重开之前结束或替换壁纸的任何操作都必须优先。
const beforeReopen = {
    'the window closes': ({ runtime }) => { runtime.window.emit('closed'); },
    'the page navigates': ({ runtime }) => {
        runtime.sender.emit('did-start-navigation', {}, { isMainFrame: true, isSameDocument: false });
    },
    'the wallpaper is disabled': ({ host }) => editVisibleCandidate(host, candidate => { candidate.settings.enabled = false; }),
    'another resource replaces it': ({ host }) => editVisibleCandidate(host, candidate => {
        candidate.resourceId = 'f'.repeat(64);
        candidate.media.resourceId = candidate.resourceId;
    }),
    'the engine was not proven to be gone': null
};
for (const [name, act] of Object.entries(beforeReopen)) {
    test('F06: a pending reopen starts no engine once ' + name, async t => {
        await verifyOriginalPresentation(t, 'scene', false, async context => {
            const { runtime, lease } = context;
            const { messages } = await promoteOriginal(context);
            const page = answerRefreshes(context, messages);
            if (!act) runtime.driver.stopFailure = nativeFailure('ORIGINAL_NATIVE_CLEANUP');
            lease.fail(nativeFailure('ORIGINAL_NATIVE_DEVICE_LOST'));
            await settle();
            assert.equal(runtime.deadlines(), 1, 'the reopen is pending');
            act?.(context);
            await sleep(2300);
            await page.settled();
            assert.equal(runtime.driver.leases.length, 1);
            const quiet = refreshCount(messages);
            setAway(runtime, false);
            await sleep(2300);
            await page.settled();
            assert.equal(refreshCount(messages), quiet, 'its record no longer listens to the window');
            assert.equal(runtime.driver.leases.length, 1);
            assert.equal(runtime.deadlines(), 0);
        }, null, pausableDriver);
    });
}

test('F06: unlocking or resuming the machine retries a lost input desktop within the cooldown', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease, applied } = context;
        const { messages } = await promoteOriginal(context);
        const quiet = refreshCount(messages);
        runtime.power.emit('unlock-screen');
        runtime.power.emit('resume');
        assert.equal(refreshCount(messages), quiet, 'a playing original ignores power events');
        lease.fail(Object.assign(new Error('Original preview input desktop is no longer available'),
            { code: 'ORIGINAL_NATIVE_INPUT_DESKTOP_LOST' }));
        await settle();
        runtime.power.emit('unlock-screen');
        assert.equal(refreshCount(messages), quiet + 1);
        runtime.power.emit('resume');
        assert.equal(refreshCount(messages), quiet + 2);
        assert.equal(await runtime.workbench(), null, 'the cooldown still bounds the retry');
        assert.equal(runtime.driver.leases.length, 1);
        for (let wait = 0; wait < 60 && refreshCount(messages) === quiet + 2; wait++) await sleep(100);
        const reopened = await runtime.workbench();
        assert.equal(reopened?.type, 'original');
        assert.equal(reopened.presentation.operationId, applied.operationId);
        assert.equal(runtime.driver.leases.length, 2);
    });
});

test('F06: deployment invalidation stops the effective original', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease, host } = context;
        const { messages } = await promoteOriginal(context);
        fs.writeFileSync(path.join(host.resources, 'app.asar.restore.pending'), '');
        assert.equal(await runtime.workbench(), null);
        for (let wait = 0; wait < 50 && !lease.stops; wait++) await sleep(20);
        assert.equal(lease.stops, 1);
        assert.equal(revoked(messages), true);
    });
});

// The persisted installation is the source of truth: an edit that disables or replaces the visible operation ends playback.
// 已保存的安装记录才是事实来源：禁用或替换可见操作的编辑会终止播放。
function editVisibleCandidate(host, edit) {
    const file = path.join(host.runtime, 'wallpaper', 'wallpaper_config.json');
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    const [record] = Object.values(value.installations);
    edit(record.candidate);
    fs.writeFileSync(file, JSON.stringify(value));
}

const selectionChanges = {
    'the wallpaper is disabled': candidate => { candidate.settings.enabled = false; },
    'another resource replaces the operation': candidate => {
        candidate.resourceId = 'f'.repeat(64);
        candidate.media.resourceId = candidate.resourceId;
    }
};
for (const [name, edit] of Object.entries(selectionChanges)) {
    test('F06: the steady read stops a playing original when ' + name, async t => {
        await verifyOriginalPresentation(t, 'scene', false, async context => {
            const { runtime, lease, host } = context;
            const { messages } = await promoteOriginal(context);
            editVisibleCandidate(host, edit);
            const loaded = await runtime.workbench();
            assert.notEqual(loaded?.type, 'original');
            await settle();
            assert.equal(lease.stops, 1);
            assert.equal(revoked(messages), true);
        });
    });
}

test('F06: a suspended original is kept while selected and dropped once the selection changes', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease, host } = context;
        const { messages } = await promoteOriginal(context);
        runtime.window.isMinimized = () => true;
        lease.fail(Object.assign(new Error('Original preview workbench window is minimized or hidden'),
            { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
        await settle();
        assert.equal(await runtime.workbench(), null);
        const seen = refreshCount(messages);
        runtime.window.emit('restore');
        assert.equal(refreshCount(messages), seen, 'an early event cannot resume a still-minimized window');
        runtime.window.isMinimized = () => false;
        runtime.window.emit('restore');
        assert.equal(refreshCount(messages), seen + 1, 'an unchanged selection keeps waiting for its workbench');
        editVisibleCandidate(host, candidate => { candidate.settings.enabled = false; });
        assert.equal(await runtime.workbench(), null);
        runtime.window.emit('restore');
        assert.equal(refreshCount(messages), seen + 1, 'a disabled selection is no longer waited for');
    });
});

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

test('F06: a failed Web receiver reopens the previous original Scene', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, hub, host, item, applied } = context;
        await promoteOriginal(context);
        const web = (await catalog(hub)).wallpapers.find(wallpaper => wallpaper.type === 'web');
        const prepared = await choose(hub, web);
        assert.equal(prepared.status, 202, applicationResult(prepared.status, prepared.data));
        runtime.app.emit('will-quit');
        const current = loadOriginalPresentationFixture(t, host, 'web-host');
        const candidate = await current.workbench();
        assert.equal(candidate?.type, 'original');
        assert.equal(candidate.presentation.operationId, prepared.operationId);
        current.report(prepared.operationId, candidate.presentation.nonce, 'failed');
        await settle();
        const status = await (await hub('/api/application?operationId=' + prepared.operationId)).json();
        assert.equal(status.operation.status, 'failed');
        const fallback = await current.workbench();
        assert.equal(fallback?.type, 'original', 'the retained Scene actually reopens after the Web candidate fails');
        assert.equal(fallback.presentation.operationId, applied.operationId);
        assert.equal(current.driver.leases.at(-1).lease.resourceId, item.resourceId);
        assert.equal(status.operation.code, 'ORIGINAL_RECEIVER_FAILED');
    }, null, null, host => {
        const directory = path.join(path.dirname(host.wallpaperDirs[0]), '91000219');
        fs.mkdirSync(directory);
        fs.writeFileSync(path.join(directory, 'index.html'), '<!doctype html><title>Web</title>');
        fs.writeFileSync(path.join(directory, 'project.json'), JSON.stringify({ title: 'Web', type: 'web', file: 'index.html' }));
    });
});

test('F06: a graceful quit waits for the original texture and private stage to be released', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease, offer } = context;
        await promoteOriginal(context);
        assert.equal(offer(3), true);
        await settle();
        const held = runtime.transfers.at(-1);
        assert.equal(held.packet.sequence, 3);
        let prevented = 0;
        let retried = 0;
        const quitEvent = { preventDefault() { prevented++; } };
        runtime.app.quit = () => {
            retried++;
            runtime.app.emit('will-quit', quitEvent);
        };
        runtime.app.emit('will-quit', quitEvent);
        runtime.app.emit('will-quit', quitEvent);
        await settle();
        assert.equal(prevented, 2);
        assert.equal(retried, 0);
        assert.equal(lease.stops, 1);
        assert.equal(fs.existsSync(lease.preview.directory), true);
        held.allReferencesReleased();
        for (let turn = 0; turn < 80 && !retried; turn++) await sleep(20);
        assert.equal(retried, 1);
        assert.equal(prevented, 2);
        assert.equal(fs.existsSync(lease.preview.directory), false);
        assert.equal(runtime.deadlines(), 0);
    });
});

test('F06: focus before a native workbench failure recovers once after the stale source stops', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease, applied, offer } = context;
        const { messages } = await promoteOriginal(context);
        const initial = refreshCount(messages);
        runtime.window.emit('blur');
        runtime.window.emit('focus');
        assert.equal(refreshCount(messages), initial, 'returning focus should not restart a still-running source');
        assert.equal(offer(3), true);
        await settle();
        const held = runtime.transfers.at(-1);
        lease.fail(Object.assign(Error('Late workbench failure'), { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
        await settle();
        assert.equal(refreshCount(messages), initial + 1, 'the prior return triggers exactly one refresh');
        assert.equal(lease.stops, 1);
        await sleep(2300);
        const reopen = runtime.workbench();
        await settle();
        assert.equal(runtime.driver.leases.length, 1, 'the old texture still prevents a new source');
        held.allReferencesReleased();
        const opened = await reopen;
        assert.equal(opened?.type, 'original');
        assert.equal(opened.presentation.operationId, applied.operationId);
        assert.equal(runtime.driver.leases.length, 2);
        const beforeSecondFailure = refreshCount(messages);
        runtime.driver.leases[1].fail(Object.assign(Error('Persistent failure'), { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
        await settle();
        assert.equal(refreshCount(messages), beforeSecondFailure, 'the same return event cannot retrigger recovery');
        assert.equal(runtime.deadlines(), 0);
    });
});

test('F06: late workbench failure does not restart a hidden window', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease } = context;
        const { messages } = await promoteOriginal(context);
        const initial = refreshCount(messages);
        runtime.window.emit('blur');
        runtime.window.emit('focus');
        runtime.window.isMinimized = () => true;
        runtime.window.emit('minimize');
        lease.fail(Object.assign(Error('Hidden workbench'), { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
        await settle();
        assert.equal(refreshCount(messages), initial);
        runtime.window.isMinimized = () => false;
        runtime.window.emit('restore');
        assert.equal(refreshCount(messages), initial + 1, 'a real later return still follows the established recovery path');
    });
});

test('F06: a quick restore while the source is opening recovers from a late workbench rejection', async t => {
    await verifyOriginalPresentation(t, 'scene', false, async context => {
        const { runtime, lease, applied } = context;
        const { messages } = await promoteOriginal(context);
        await suspendOriginal(runtime, lease);
        const gate = Promise.withResolvers();
        gate.entered = Promise.withResolvers();
        runtime.driver.openGate = gate;
        const reopening = runtime.workbench();
        await gate.entered.promise;
        assert.deepEqual(runtime.deadlineDelays(), [120_000]);
        const seen = refreshCount(messages);
        runtime.window.isMinimized = () => true;
        runtime.window.emit('minimize');
        runtime.window.isMinimized = () => false;
        runtime.window.emit('restore');
        assert.equal(refreshCount(messages), seen, 'a pending source should not reopen before it has failed');
        runtime.driver.openGate = null;
        gate.reject(Object.assign(Error('Late workbench failure during startup'), { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
        const held = await reopening;
        assert.deepEqual({ ...held }, { type: 'original', suspended: true },
            'an interrupted restore keeps the frozen frame without granting another presentation');
        await settle();
        assert.equal(refreshCount(messages), seen + 1, 'a quick restore must still request recovery after startup rejects');
        await sleep(2300);
        const recovered = await runtime.workbench();
        assert.equal(recovered?.presentation.operationId, applied.operationId);
        assert.equal(runtime.driver.leases.length, 2);
    });
});

assert.ok(cases >= total, 'Every first-apply shard must have at least one case');
