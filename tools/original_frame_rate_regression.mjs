import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import paths from '../core/wallpaper_paths.js';
import stateModule from '../core/wallpaper_state.js';
import config from '../core/wallpaper_original_config.js';
import session from '../core/wallpaper_original_session.js';
import windows from '../core/wallpaper_original_windows.js';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { wallpaperSettings, FRAME_RATES, isFrameRate } = stateModule;
const { frameRatePlan, originalPreviewConfiguration, engineConfiguredFps, FRAME_RATE_CEILING } = config;

test('the frame rate setting defaults to the engine rate and accepts only native, 30 or 60', () => {
    assert.deepEqual([...FRAME_RATES], ['native', 30, 60]);
    assert.equal(wallpaperSettings().frameRate, 'native');
    assert.equal(wallpaperSettings({}).frameRate, 'native');
    for (const good of ['native', 30, 60]) assert.equal(wallpaperSettings({ frameRate: good }).frameRate, good);
    for (const bad of [45, 144, '60', '30', 'NATIVE', 'fast', null, true, 0, 30.5, [30], {}]) {
        assert.equal(isFrameRate(bad), false, String(bad));
        assert.equal(wallpaperSettings({ frameRate: bad }).frameRate, 'native', String(bad));
    }
    // The other settings keep their own values next to it.
    // 其他设置与它并存，互不影响。
    const mixed = wallpaperSettings({ frameRate: 60, opacity: 0.5, flipHorizontal: true });
    assert.deepEqual([mixed.frameRate, mixed.opacity, mixed.flipHorizontal], [60, 0.5, true]);
});

test('the rate plan follows the engine setting, forces a number, and never exceeds the pipeline ceiling', () => {
    assert.equal(FRAME_RATE_CEILING, 60);
    assert.deepEqual(frameRatePlan('native', 45), { fps: 45, pipeline: 45 });
    assert.deepEqual(frameRatePlan('native', 144), { fps: 60, pipeline: 60 });
    // An engine configuration without a rate leaves the choice to the engine, so only the ceiling bounds the stream.
    // 引擎配置没有帧率时由引擎自己决定，此时只有通路上限约束数据流。
    assert.deepEqual(frameRatePlan('native', undefined), { fps: undefined, pipeline: 60 });
    assert.deepEqual(frameRatePlan(30, 60), { fps: 30, pipeline: 30 });
    assert.deepEqual(frameRatePlan(60, 30), { fps: 60, pipeline: 60 });
    for (const bad of ['fast', 0, 1.5, -30, null, undefined]) {
        assert.throws(() => frameRatePlan(bad, 60), { code: 'ORIGINAL_STAGE_FRAME_RATE' }, String(bad));
    }
    assert.throws(() => frameRatePlan('native', 0), { code: 'ORIGINAL_STAGE_FRAME_RATE' });
});

test('the staged engine configuration names the frame rate under general.user.fps and keeps the timer precise', () => {
    const user = value => value['Fixture Account'].general.user;
    const withRate = originalPreviewConfiguration('Fixture Account', 1, 'C:\\stage\\project\\project.json', 30);
    assert.equal(user(withRate).fps, 30);
    assert.equal(user(withRate).highprecisiontimer, true);
    const without = originalPreviewConfiguration('Fixture Account', 1, 'C:\\stage\\project\\project.json');
    assert.equal(Object.hasOwn(user(without), 'fps'), false);
    assert.equal(user(without).highprecisiontimer, true);
    assert.equal(user(without).monitordetection, 'layoutrelative');
});

async function engineWith(text, account = 'Fixture Account') {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-engine-rate-'));
    if (text !== null) fs.writeFileSync(path.join(directory, 'config.json'), text);
    const lookup = paths.forkLocalLookup(await paths.prepareLocalLookup());
    const read = () => engineConfiguredFps(directory, account, paths, lookup, new AbortController().signal);
    return { directory, read, done: () => fs.rmSync(directory, { recursive: true, force: true }) };
}

test('the engine rate is read from the matching profile of the engine configuration and nothing else', async () => {
    const profile = (name, fps) => JSON.stringify({ [name]: { general: { user: { fps } } }, '?installdirectory': 'E:/engine' });
    const cases = [
        [profile('Fixture Account', 60), 60],
        ['\uFEFF' + profile('Fixture Account', 45), 45],
        // The profile name may differ from the account name in letter case.
        // 配置文件中的账户名可能大小写不同。
        [profile('fixture account', 30), 30],
        [profile('Someone Else', 60), undefined],
        [profile('Fixture Account', '60'), undefined],
        [profile('Fixture Account', 0), undefined],
        [profile('Fixture Account', 1.5), undefined],
        [profile('Fixture Account', 100000), undefined],
        [JSON.stringify({ 'Fixture Account': { general: {} } }), undefined],
        [JSON.stringify({ 'Fixture Account': null }), undefined],
        ['null', undefined],
        ['{ torn', undefined],
        [null, undefined]
    ];
    for (const [text, expected] of cases) {
        const engine = await engineWith(text);
        try {
            const before = text === null ? null : fs.readFileSync(path.join(engine.directory, 'config.json'));
            assert.equal(await engine.read(), expected, String(text).slice(0, 60));
            // The engine's own file is only read.
            // 引擎自己的文件只读，不会被改动。
            if (before) assert.deepEqual(fs.readFileSync(path.join(engine.directory, 'config.json')), before);
        } finally { engine.done(); }
    }
});

test('the prepared preview carries the effective rate to the native driver, which validates it', async () => {
    const received = [];
    const start = async request => {
        const prepared = await request.prepare({ account: 'Fixture', displays: 1 });
        received.push(prepared.frameRate);
        return { stop: async () => {} };
    };
    const binding = { installation: 'i', deploymentId: 'd', operationId: 'o', resourceId: 'r', attempt: 'a' };
    for (const rate of [30, 60, undefined]) {
        const handle = await session.startOriginalTextureSource(start, binding, {
            source: {}, signal: new AbortController().signal, offer() {}, fail() {},
            stage: async () => ({ directory: 'd', config: 'c', projectFile: 'p', executable: 'e', frameRate: rate, remove: async () => {} })
        });
        await handle.stop();
    }
    assert.deepEqual(received, [30, 60, undefined]);

    const handle = Buffer.alloc(8, 7);
    const begins = [];
    const driver = windows.createWindowsPreviewDriver({
        ownsWindow: () => true,
        enumerateAdapters: () => [{ hardware: true, vendorId: 0x10de, deviceId: 0x2000, low: 5, high: 0 }],
        begin(options) {
            begins.push(options.frameRate);
            let cancelled = false;
            return { status: () => cancelled ? { phase: 'stopped', cleanupVerified: true } : { phase: 'running' },
                cancel() { cancelled = true; }, take: () => null, release: () => true };
        }
    }, { getGPUInfo: async () => ({ gpuDevice: [{ active: true, vendorId: 0x10de, deviceId: 0x2000 }] }) },
    { isDestroyed: () => false, getNativeWindowHandle: () => handle },
    async () => ({ account: 'Fixture', displays: 1, reserved: { left: 0, top: 0, right: 512, bottom: 360 } }),
    async () => ({ low: 5, high: 0 }));
    const signal = new AbortController().signal;
    for (const [rate, expected] of [[30, 30], [60, 60], [undefined, 60]]) {
        const lease = {};
        const admission = await driver.inspect({ lease, signal });
        const stream = await driver.openPreview({ preview: { frameRate: rate }, admission, lease, signal });
        await stream.stop();
        assert.equal(begins.at(-1), expected);
    }
    for (const bad of [0, 241, 1.5, '60']) {
        const lease = {};
        const admission = await driver.inspect({ lease, signal });
        await assert.rejects(driver.openPreview({ preview: { frameRate: bad }, admission, lease, signal }),
            { code: 'ORIGINAL_STAGE_FRAME_RATE' }, String(bad));
    }
});

test('the shipped capture sizes the host from the workbench client area in physical pixels', () => {
    const addon = require(path.join(root, 'core/wallpaper_original_capture.node'));
    assert.equal(typeof addon.hostSize, 'function');
    const inset = 16;
    const longest = ({ width, height }) => Math.max(width, height);
    // The client area handed over is already physical, so a scaled display needs no further conversion here.
    // 传入的客户区已是物理像素，缩放显示器在这里不需要再换算。
    for (const [width, height] of [[1650, 1052], [2561, 1494], [1280, 720], [1000, 300], [560, 400]]) {
        const size = addon.hostSize(width, height);
        assert.ok(size.width <= width - 2 * inset + 1 && size.height <= height - 2 * inset + 1, `${width}x${height} fits the inset`);
        assert.ok(Math.abs(size.width / size.height - width / height) < 0.01, `${width}x${height} keeps its aspect`);
    }
    assert.deepEqual({ ...addon.hostSize(1650, 1052) }, { width: 1600, height: 1020 });
    assert.ok(addon.hostSize(2561, 1494).width > addon.hostSize(1650, 1052).width);
    // The longest side is capped, with the aspect kept.
    // 最长边设有上限，宽高比保持不变。
    const huge = addon.hostSize(7680, 4320);
    assert.equal(longest(huge), 3840);
    assert.ok(Math.abs(huge.width / huge.height - 7680 / 4320) < 0.001);
    const capped = addon.hostSize(5120, 1440);
    assert.equal(longest(capped), 3840);
    assert.ok(Math.abs(capped.width / capped.height - 5120 / 1440) < 0.01);
    // A client area too small for a usable host never grows one, and the failure maps to the workbench stage.
    // 过小的客户区不会凭空得到宿主，失败映射到工作台阶段。
    for (const [width, height] of [[300, 200], [0, 0], [-5, 800], [1000, 190], [31, 31]]) {
        assert.throws(() => addon.hostSize(width, height), error => {
            assert.equal(windows.nativeStageError(error.message).code, 'ORIGINAL_NATIVE_WORKBENCH');
            return true;
        }, `${width}x${height}`);
    }
    assert.throws(() => addon.hostSize(1000), /invalid arguments/);
    assert.throws(() => addon.hostSize(1000.5, 800), /integer is invalid/);
});

test('a rejected frame rate maps to the stage inputs code', () => {
    assert.equal(windows.nativeStageError('Original preview frame rate is not valid').code, 'ORIGINAL_NATIVE_STAGE');
});
