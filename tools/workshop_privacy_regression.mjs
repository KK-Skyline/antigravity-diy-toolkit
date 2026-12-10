import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { localFile, relativeMediaPath } = require('../core/wallpaper_paths');
const { getActiveWallpaper, getWallpaperById } = require('../wallpaper_engine_reader');

function fixture(t) {
    const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'ag-workshop-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return root;
}

test('each Windows lookup reclassifies a drive after its local mapping changes', { skip: process.platform !== 'win32' }, t => {
    const root = fixture(t);
    const drive = path.parse(root).root;
    fs.writeFileSync(path.join(root, 'cover.jpg'), 'synthetic');
    const imported = require.resolve('../core/wallpaper_paths');
    delete require.cache[imported];
    const checked = require(imported);
    let fixed = true;
    const classify = t.mock.method(childProcess, 'execFileSync', () => fixed ? drive : '');
    try {
        assert.ok(checked.localFile(root, 'cover.jpg'));
        fixed = false;
        assert.equal(checked.localFile(root, 'cover.jpg'), null);
        assert.equal(classify.mock.callCount(), 2);
    } finally { t.mock.restoreAll(); }
});

test('Windows drive probe uses extended timeout and marks failures without leaking details', { skip: process.platform !== 'win32' }, async t => {
    const root = fixture(t);
    const drive = path.parse(root).root;
    fs.writeFileSync(path.join(root, 'cover.jpg'), 'synthetic');
    const imported = require.resolve('../core/wallpaper_paths');
    delete require.cache[imported];
    const checked = require(imported);
    const warnings = [];
    let asyncTimeout = 0;
    let syncTimeout = 0;
    let shouldFailSync = true;
    t.mock.method(console, 'warn', message => warnings.push(String(message)));
    t.mock.method(childProcess, 'execFile', (_file, _args, options, callback) => {
        asyncTimeout = options?.timeout || 0;
        callback(Object.assign(new Error('sensitive detail'), { code: 'ETIMEDOUT' }), '');
    });
    t.mock.method(childProcess, 'execFileSync', (_file, _args, options) => {
        syncTimeout = options?.timeout || 0;
        if (shouldFailSync) throw Object.assign(new Error('sensitive sync detail'), { code: 'ETIMEDOUT' });
        return drive;
    });
    try {
        const dirs = await checked.prepareLocalLookup();
        assert.ok(asyncTimeout >= 15000);
        assert.equal(checked.hasDriveProbeFailed(dirs), true);
        assert.equal(checked.localFile(root, 'cover.jpg', undefined, dirs), null);
        assert.ok(warnings.some(msg => msg.includes('(ETIMEDOUT)')));
        assert.ok(warnings.every(msg => !msg.includes('sensitive detail')));

        const syncDirs = new Map();
        assert.equal(checked.localFile(root, 'cover.jpg', undefined, syncDirs), null);
        assert.ok(syncTimeout >= 15000);
        assert.equal(checked.hasDriveProbeFailed(syncDirs), true);

        shouldFailSync = false;
        const okDirs = new Map();
        assert.ok(checked.localFile(root, 'cover.jpg', undefined, okDirs));
        assert.equal(checked.hasDriveProbeFailed(okDirs), false);
    } finally { t.mock.restoreAll(); }
});

test('metadata paths are relative, portable file names before filesystem access', t => {
    const root = fixture(t);
    const probes = [
        t.mock.method(fs, 'readdirSync', () => assert.fail('invalid metadata reached directory lookup')),
        t.mock.method(fs, 'lstatSync', () => assert.fail('invalid metadata reached metadata lookup'))
    ];
    for (const value of [null, [], '', '/rooted.jpg', 'C:drive.jpg', 'C:/rooted.jpg',
        '\\\\example.invalid\\fictional\\cover.jpg', '\\\\?\\C:\\fixture.jpg',
        'child/../cover.jpg', 'child\\..\\cover.jpg', 'child/file.jpg:stream',
        'child/NUL.jpg', 'child/trailing. /leaf.jpg', 'child/control\u0000.jpg']) {
        assert.equal(relativeMediaPath(value), null);
        assert.equal(localFile(root, value), null);
    }
    assert.ok(probes.every(probe => probe.mock.callCount() === 0));
    assert.equal(relativeMediaPath('./media\\样图.jpg'), path.join('media', '样图.jpg'));
    t.mock.restoreAll();
});

test('local file lookup accepts regular nested media and stops at a linked ancestor', t => {
    const root = fixture(t);
    const item = path.join(root, 'item');
    const sibling = path.join(root, 'ordinary-sibling');
    fs.mkdirSync(path.join(item, 'nested'), { recursive: true });
    fs.mkdirSync(sibling);
    const regular = path.join(item, 'nested', 'cover.jpg');
    fs.writeFileSync(regular, 'synthetic cover');
    fs.writeFileSync(path.join(sibling, 'cover.jpg'), 'another synthetic cover');
    fs.symlinkSync(sibling, path.join(item, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');

    assert.equal(localFile(item, 'nested/cover.jpg')?.path, regular);
    assert.equal(localFile(item, 'nested'), null);
    const methods = ['readdirSync', 'lstatSync'];
    const original = Object.fromEntries(methods.map(name => [name, fs[name]]));
    for (const name of methods) {
        t.mock.method(fs, name, (target, ...args) => {
            const checked = String(target);
            assert.ok(!checked.startsWith(path.join(item, 'linked') + path.sep));
            assert.ok(!checked.startsWith(sibling));
            return original[name](target, ...args);
        });
    }
    assert.equal(localFile(item, 'linked/cover.jpg'), null);
    t.mock.restoreAll();
});

test('Workshop reader preserves nested video, safe preview and configured local fallback', t => {
    const root = fixture(t);
    const item = path.join(root, 'steamapps', 'workshop', 'content', '431960', '123');
    const configDir = path.join(root, 'steamapps', 'common', 'wallpaper_engine');
    const selectedLocal = path.join(root, 'selected-local');
    fs.mkdirSync(path.join(item, 'nested'), { recursive: true });
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(selectedLocal);
    fs.writeFileSync(path.join(item, 'project.json'), JSON.stringify({ file: 'nested/movie.mp4', preview: 'nested/poster.jpg' }));
    fs.writeFileSync(path.join(item, 'nested', 'movie.mp4'), 'synthetic movie');
    fs.writeFileSync(path.join(item, 'nested', 'poster.jpg'), 'synthetic poster');
    fs.writeFileSync(path.join(selectedLocal, 'preview.jpg'), 'synthetic local poster');
    fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify({
        fixture: { general: { wallpaperconfig: { selectedwallpapers: {
            Monitor0: { file: path.join(selectedLocal, 'scene.pkg') }
        } } } }
    }));
    t.mock.method(childProcess, 'execSync', () => 'SteamPath REG_SZ ' + root);

    assert.equal(path.normalize(getWallpaperById('123').videoPath), path.join(item, 'nested', 'movie.mp4'));
    assert.equal(path.normalize(getWallpaperById('123').mediaPath), path.join(item, 'nested', 'poster.jpg'));
    assert.equal(path.normalize(getActiveWallpaper('Monitor0').mediaPath), path.join(selectedLocal, 'preview.jpg'));

    fs.mkdirSync(path.join(item, 'nested', 'directory.webp'));
    fs.writeFileSync(path.join(item, 'project.json'), JSON.stringify({ preview: 'nested/directory.webp' }));
    fs.writeFileSync(path.join(item, 'preview.jpg'), 'synthetic fallback');
    assert.equal(path.normalize(getWallpaperById('123').mediaPath), path.join(item, 'preview.jpg'));

    fs.writeFileSync(path.join(item, 'project.json'), JSON.stringify({ file: 'nested/movie.mp4', title: 'fixture-private-title' }));
    fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify({ fixture: { general: { wallpaperconfig: {
        selectedwallpapers: { Monitor0: { file: path.join(item, 'scene.pkg') } }
    } } } }));
    const reader = new URL('../wallpaper_engine_reader.js', import.meta.url);
    const module = { exports: {} };
    const runRequire = createRequire(reader);
    runRequire.main = module;
    let report;
    vm.runInNewContext(fs.readFileSync(reader, 'utf8'), { require: runRequire, module,
        console: { log: value => { report = value; } } });
    assert.equal(JSON.parse(report).hasVideo, true);
    assert.doesNotMatch(report, /movie\.mp4|fixture-private-title|preview\.jpg|config\.json/);
});

test('Hub lists and serves only regular previews from the synthetic Workshop', async t => {
    const root = fixture(t);
    const workshop = path.join(root, 'workshop');
    const regularId = path.join(workshop, '101');
    const fallbackId = path.join(workshop, '102');
    fs.mkdirSync(path.join(regularId, 'images'), { recursive: true });
    fs.mkdirSync(path.join(fallbackId, 'directory.jpg'), { recursive: true });
    fs.writeFileSync(path.join(regularId, 'project.json'), JSON.stringify({ preview: 'images/cover.png' }));
    fs.writeFileSync(path.join(regularId, 'images', 'cover.png'), 'synthetic PNG');
    fs.writeFileSync(path.join(fallbackId, 'project.json'), JSON.stringify({ preview: 'directory.jpg' }));
    const probeLog = path.join(root, 'drive-probes');
    const releaseProbe = path.join(root, 'drive-probe-continue');
    const failProbe = path.join(root, 'drive-probe-fail');
    const remapped = path.join(root, 'drive-remapped');
    const preload = [];
    const previewIds = Array.from({ length: 12 }, (_, i) => 201 + i);
    if (process.platform === 'win32') {
        for (const id of previewIds) {
            fs.mkdirSync(path.join(workshop, String(id)));
            fs.writeFileSync(path.join(workshop, String(id), 'preview.jpg'), 'synthetic JPEG ' + id);
        }
        fs.writeFileSync(releaseProbe, '');
        const shim = path.join(root, 'probe.cjs');
        fs.writeFileSync(shim, `const fs = require('node:fs');
const cp = require('node:child_process');
const http = require('node:http');
const log = value => fs.appendFileSync(${JSON.stringify(probeLog)}, value + '\\n');
const classify = () => fs.existsSync(${JSON.stringify(remapped)}) ? '' : ${JSON.stringify(path.parse(root).root)};
const isProbe = args => args.some(arg => arg.includes('[IO.DriveInfo]::GetDrives()'));
const sync = cp.execFileSync;
cp.execFileSync = (file, args, options) => {
    if (!isProbe(args)) return sync(file, args, options);
    log('sync');
    return classify();
};
const exec = cp.execFile;
cp.execFile = (file, args, options, callback) => {
    if (!isProbe(args)) return exec(file, args, options, callback);
    log('async');
    const ready = setInterval(() => {
        if (!fs.existsSync(${JSON.stringify(releaseProbe)})) return;
        clearInterval(ready);
        if (fs.existsSync(${JSON.stringify(failProbe)})) {
            callback(Object.assign(new Error('probe timeout'), { code: 'ETIMEDOUT' }), '');
            return;
        }
        callback(null, classify());
    }, 15);
};
const create = http.createServer;
http.createServer = (...args) => {
    const server = create(...args);
    server.on('request', req => { if (/^\\/api\\/preview\\/2\\d\\d$/.test(req.url)) log('preview'); });
    return server;
};\n`);
        preload.push('--require', shim);
    }
    fs.writeFileSync(path.join(root, 'wallpaper_engine_reader.js'), 'module.exports = {};');
    fs.mkdirSync(path.join(root, 'core'));
    for (const file of ['wallpaper_paths.js', 'hub_session.js', 'wallpaper_state.js', 'file_identity.js']) {
        fs.copyFileSync(new URL('../core/' + file, import.meta.url), path.join(root, 'core', file));
    }
    fs.writeFileSync(path.join(root, 'core', 'host_env.js'),
        'exports.probeInstallationDir = () => null; exports.resolveResourcesDir = () => null;\n');

    const source = fs.readFileSync(new URL('../wallpaper_hub_server.js', import.meta.url), 'utf8');
    assert.match(source, /const PORT = 3210;/);
    assert.match(source, /const candidateDirs = \[[\s\S]*?\n    \];/);
    const serverPath = path.join(root, 'wallpaper_hub_server.js');
    fs.writeFileSync(serverPath, source
        .replace('const PORT = 3210;', 'let PORT = 0;')
        .replace('server.listen(PORT, HOST, () => {', 'server.listen(PORT, HOST, () => { PORT = server.address().port;')
        .replace(/const candidateDirs = \[[\s\S]*?\n    \];/, 'const candidateDirs = ' + JSON.stringify([workshop]) + ';'));
    const server = childProcess.spawn(process.execPath, [...preload, serverPath], {
        stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: root, LOCALAPPDATA: root, USERPROFILE: root }
    });
    t.after(() => {
        if (server.exitCode !== null) return;
        return new Promise(resolve => {
            server.once('close', resolve);
            server.kill();
        });
    });

    const port = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Synthetic Hub failed to start')), 5000);
        t.after(() => clearTimeout(timer));
        let output = '';
        server.stdout.on('data', chunk => {
            output += chunk;
            const address = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
            if (address) {
                clearTimeout(timer);
                resolve(Number(address[1]));
            }
        });
        server.on('error', reject);
        server.on('exit', code => reject(new Error('Synthetic Hub exited with code ' + code)));
    });
    const base = 'http://127.0.0.1:' + port;
    const keyBase = process.platform === 'win32' ? root
        : process.platform === 'darwin' ? path.join(root, 'Library', 'Application Support')
            : path.join(root, '.local', 'state');
    const key = fs.readFileSync(path.join(keyBase, 'antigravity2-cn', 'hub', 'identity.key'));
    const { requestHubTicket } = await import('../core/hub_session.js');
    const grant = await requestHubTicket(base, key);
    assert.equal(grant.status, 'ready');
    const sessionResponse = await fetch(base + '/_hub/session', {
        method: 'POST', headers: { Origin: base, Authorization: 'Bearer ' + grant.ticket }
    });
    assert.equal(sessionResponse.status, 200);
    const { session } = await sessionResponse.json();
    const headers = { Authorization: 'Bearer ' + session };
    if (process.platform === 'win32') {
        fs.writeFileSync(failProbe, '');
        assert.equal((await fetch(base + '/api/preview/101', { headers })).status, 404);
        fs.unlinkSync(failProbe);
    }
    const response = await fetch(base + '/api/wallpapers', { headers });
    assert.equal(response.status, 200);
    const { wallpapers } = await response.json();
    const invalidPreview = wallpapers.find(item => item.id === '102');
    assert.equal(invalidPreview.hasPreview, false);
    const preview = await fetch(base + '/api/preview/101', { headers });
    assert.equal(preview.status, 200);
    assert.equal(await preview.text(), 'synthetic PNG');
    assert.equal((await fetch(base + '/api/preview/102', { headers })).status, 404);
    if (process.platform === 'win32') {
        const count = key => fs.readFileSync(probeLog, 'utf8').split('\n').filter(line => line === key).length;
        const baseline = { sync: count('sync'), async: count('async') };
        fs.unlinkSync(releaseProbe);
        const burst = Promise.all(previewIds.map(async id => {
            const result = await fetch(base + '/api/preview/' + id, { headers, signal: AbortSignal.timeout(8000) });
            return [result.status, await result.text()];
        }));
        burst.catch(() => {});
        try {
            const deadline = Date.now() + 5000;
            while (count('preview') < previewIds.length && Date.now() < deadline) await delay(15);
            assert.equal(count('preview'), previewIds.length);
            assert.equal(count('sync'), baseline.sync, 'authenticated previews must not launch a synchronous drive probe');
            assert.equal(count('async'), baseline.async + 1, 'concurrent lookups share only their in-flight probe');
            const page = await fetch(base + '/', { signal: AbortSignal.timeout(5000) });
            assert.equal(page.status, 200, 'the Hub responds while drive classification is pending');
            await page.text();
        } finally {
            fs.writeFileSync(releaseProbe, '');
        }
        assert.deepEqual(await burst, previewIds.map(id => [200, 'synthetic JPEG ' + id]));
        fs.writeFileSync(remapped, '');
        assert.equal((await fetch(base + '/api/preview/201', { headers })).status, 404);
        assert.equal(count('sync'), baseline.sync);
        assert.equal(count('async'), baseline.async + 2, 'a later request rechecks a remapped drive');
    }
});
