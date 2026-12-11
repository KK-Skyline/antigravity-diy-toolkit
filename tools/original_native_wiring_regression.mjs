'use strict';

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

test('the reservation takes the first free 512x360 corner of the work area', () => {
    const corner = native.selectReservedArea(area, []);
    assert.deepEqual({ ...corner }, { left: 2048, top: 1168, right: 2560, bottom: 1528 });
    assert.equal(Object.isFrozen(corner), true);
    const blocked = { left: 2000, top: 1100, right: 2560, bottom: 1528 };
    assert.deepEqual({ ...native.selectReservedArea(area, [blocked]) }, { left: 0, top: 1168, right: 512, bottom: 1528 });
    assert.deepEqual({ ...native.selectReservedArea(area, [blocked, { ...blocked, left: 0, top: 1100, right: 512 }]) },
        { left: 2048, top: 0, right: 2560, bottom: 360 });
    assert.equal(native.selectReservedArea(area, [{ left: 0, top: 0, right: 2560, bottom: 1528 }]), null);
});

test('a window that only touches the corner keeps the reservation usable', () => {
    const touching = { left: 2048, top: 0, right: 2100, bottom: 1168 };
    assert.equal(native.selectReservedArea(area, [touching]).top, 1168);
});

test('an unusable desktop never grows a reservation out of nothing', () => {
    assert.equal(native.selectReservedArea(null, []), null);
    assert.equal(native.selectReservedArea({ left: 0, top: 0, right: 511, bottom: 1528 }, []), null);
    assert.equal(native.selectReservedArea({ left: 0, top: 0, right: 2560, bottom: 359 }, []), null);
    assert.equal(native.selectReservedArea({ left: 0, top: 0, right: 2560, bottom: 1528 }, [null, undefined, {}]), null);
});

test('binding a preview needs the running app and its workbench window', () => {
    assert.throws(() => native.createForWindow(), /requires the running app and window/);
    assert.throws(() => native.createForWindow({ window: {} }), /requires the running app and window/);
    const driver = native.createForWindow({
        app: { getGPUInfo() {} },
        window: { isDestroyed: () => false, getNativeWindowHandle: () => Buffer.alloc(8) }
    });
    assert.equal(typeof driver.inspect, 'function');
    assert.equal(typeof driver.openPreview, 'function');
});

test('the shipped capture module exposes the four native entry points', () => {
    assert.equal(fs.existsSync(capture), true);
    const addon = require(capture);
    for (const name of ['begin', 'enumerateAdapters', 'ownsWindow', 'textureAdapter']) {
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
    assert.equal(host.hasOriginalWallpaperProvider(), true);
});
