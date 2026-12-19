'use strict';

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = require(path.join(root, 'core/wallpaper_original_native.js'));
const host = require(path.join(root, 'core/wallpaper_host.js'));
const capture = path.join(root, 'core/wallpaper_original_capture.node');

const area = Object.freeze({ left: 0, top: 0, right: 2560, bottom: 1528 });

test('the reservation is the bottom-right corner of the workbench inside the work area', () => {
    const maximized = { left: -8, top: -8, right: 2568, bottom: 1536 };
    const corner = native.selectReservedArea(area, maximized);
    assert.deepEqual({ ...corner }, { left: 2048, top: 1168, right: 2560, bottom: 1528 });
    assert.equal(Object.isFrozen(corner), true);
    const windowed = { left: 300, top: 200, right: 1500, bottom: 900 };
    assert.deepEqual({ ...native.selectReservedArea(area, windowed) }, { left: 988, top: 540, right: 1500, bottom: 900 });
});

test('windows other than the workbench have no say in where the reservation goes', () => {
    // The obstacle list is gone: a second argument is the workbench frame, never a list of windows.
    // 障碍物列表已取消：第二个参数是工作台外框，不再是窗口列表。
    assert.equal(native.selectReservedArea(area, [{ left: 0, top: 0, right: 2560, bottom: 1528 }]), null);
    assert.ok(native.selectReservedArea(area, { left: 0, top: 0, right: 2560, bottom: 1528 }));
});

test('an unusable desktop or workbench never grows a reservation out of nothing', () => {
    assert.equal(native.selectReservedArea(null, area), null);
    assert.equal(native.selectReservedArea(area, null), null);
    assert.equal(native.selectReservedArea({ left: 0, top: 0, right: 511, bottom: 1528 }, area), null);
    assert.equal(native.selectReservedArea({ left: 0, top: 0, right: 2560, bottom: 359 }, area), null);
    assert.equal(native.selectReservedArea(area, { left: 0, top: 0, right: 511, bottom: 1528 }), null);
    assert.equal(native.selectReservedArea(area, { left: 0, top: 0, right: 2560, bottom: 359 }), null);
    assert.equal(native.selectReservedArea(area, {}), null);
});

test('binding a preview needs the running app and its workbench window', () => {
    assert.throws(() => native.createForWindow(), /requires the running app and window/);
    assert.throws(() => native.createForWindow({ window: {} }), /requires the running app and window/);
});

test('the shipped capture module exposes the native entry points, signature checks included', () => {
    assert.equal(fs.existsSync(capture), true);
    const addon = require(capture);
    for (const name of ['begin', 'enumerateAdapters', 'ownsWindow', 'textureAdapter', 'hostSize', 'verifyFile',
        'verifyFileAsync', 'verifyStage']) {
        assert.equal(typeof addon[name], 'function', name);
    }
    const adapters = addon.enumerateAdapters();
    assert.ok(Array.isArray(adapters) && adapters.length > 0);
    assert.ok(adapters.some(adapter => adapter.hardware === true));
    assert.ok(adapters.every(adapter => typeof adapter.hardware === 'boolean' &&
        Number.isInteger(adapter.low) && Number.isInteger(adapter.high)));
    assert.equal(addon.ownsWindow(Buffer.alloc(8)), false);
    assert.throws(() => addon.textureAdapter(Buffer.alloc(8)), /receiving texture adapter/);
});

test('installing the runtime carries the native module and its capture binary', async t => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-runtime-'));
    t.after(() => fs.rmSync(dist, { recursive: true, force: true }));
    host.copyWallpaperRuntimeFiles(dist, true);
    for (const name of ['agWallpaperOriginalNative.js', 'agWallpaperOriginalCapture.node',
        'wallpaper_original_windows.js', 'wallpaper_original_gpu.js', 'agWallpaperOriginalProvider.js']) {
        assert.equal(fs.existsSync(path.join(dist, name)), true, name);
    }
    const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(digest(path.join(dist, 'agWallpaperOriginalCapture.node')), digest(capture));
    const probe = spawnSync(process.execPath, ['-e', `
        const assert = require('node:assert/strict');
        const installedNative = require(process.argv[1]);
        const driver = installedNative.createForWindow({
            app: { getGPUInfo() {} },
            window: { isDestroyed: () => false, getNativeWindowHandle: () => Buffer.alloc(8) }
        });
        assert.equal(typeof driver.inspect, 'function');
        assert.equal(typeof driver.openPreview, 'function');
        // The engine is verified by the same native module that later launches it; without signers there is nothing to pass.
        // 引擎由之后启动它的同一个原生模块校验；没有签名者名单就没有可放行的依据。
        const verifier = installedNative.signatureVerifier();
        assert.equal(typeof verifier.verifyFile, 'function');
        assert.equal(Object.isFrozen(verifier), true);
        assert.throws(() => verifier.verifyFile(process.execPath, []));
    `, path.join(dist, 'agWallpaperOriginalNative.js')], { encoding: 'utf8' });
    assert.ifError(probe.error);
    assert.equal(probe.status, 0, probe.stderr);
    assert.equal(host.hasOriginalWallpaperProvider(), true);
});

test('the product signature check answers through a promise, never through the blocking export', async t => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-runtime-'));
    t.after(() => fs.rmSync(dist, { recursive: true, force: true }));
    host.copyWallpaperRuntimeFiles(dist, true);
    // The online revocation lookup can wait on the network, so a synchronous call here would stall the main thread.
    // 在线吊销查询可能等待网络，这里若改回同步调用就会卡住主线程。
    const source = fs.readFileSync(path.join(dist, 'agWallpaperOriginalNative.js'), 'utf8');
    assert.match(source, /addon\.verifyFileAsync\(/);
    assert.doesNotMatch(source, /addon\.verifyFile\(/);
    const probe = spawnSync(process.execPath, ['-e', `
        const assert = require('node:assert/strict');
        (async () => {
            const verifier = require(process.argv[1]).signatureVerifier();
            const signers = [{ subject: 'CN=Nobody', issuerOrganization: 'Nobody' }];
            const pending = verifier.verifyFile(process.argv[2], signers);
            assert.equal(typeof pending?.then, 'function', 'verifyFile must return a promise');
            let stage = 'pending';
            const settled = pending.then(() => { stage = 'resolved'; }, error => { stage = error.message; });
            assert.equal(stage, 'pending', 'the verdict must not be available synchronously');
            await settled;
            assert.match(stage, /^Original preview /);
        })().catch(error => { console.error(error.stack); process.exit(1); });
    `, path.join(dist, 'agWallpaperOriginalNative.js'), path.join(dist, 'no-such-engine.exe')], { encoding: 'utf8' });
    assert.ifError(probe.error);
    assert.equal(probe.status, 0, probe.stderr);
});
