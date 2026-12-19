import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import { test } from 'node:test';
import windows from '../core/wallpaper_original_windows.js';
import provider from '../core/wallpaper_original_provider.js';
import native from '../core/wallpaper_original_native.js';

const { createWindowsPreviewDriver, nativeStageError } = windows;
const handle = Buffer.alloc(8, 7);
const reserved = Object.freeze({ left: 0, top: 0, right: 512, bottom: 360 });
const gpuInfo = { gpuDevice: [{ active: true, vendorId: 0x10de, deviceId: 0x2000 }] };
const adapter = { hardware: true, vendorId: 0x10de, deviceId: 0x2000, low: 5, high: 0 };

function fixture({ owned = true, admission = { account: 'Fixture', displays: 1, reserved }, adapters = [adapter],
    observed = { low: 5, high: 0 }, witness, nativeStatus, shown = {} } = {}) {
    const addon = {
        ownsWindow: () => owned,
        enumerateAdapters: () => adapters,
        begin() {
            let cancelled = false;
            return {
                status: () => cancelled ? { phase: 'stopped', cleanupVerified: true } : nativeStatus(),
                cancel() { cancelled = true; },
                take: () => null,
                release: () => true
            };
        }
    };
    const app = { getGPUInfo: async () => gpuInfo };
    const window = { isDestroyed: () => false, getNativeWindowHandle: () => handle, ...shown };
    const observe = witness || (async () => observed);
    return createWindowsPreviewDriver(addon, app, window, async () => admission, observe);
}

const inspectCode = async (options, code) => {
    const driver = fixture(options);
    await assert.rejects(driver.inspect({ lease: {}, signal: new AbortController().signal }), error => {
        assert.equal(error.code, code);
        return true;
    });
};

test('each admission refusal carries its own stable stage code', async () => {
    await inspectCode({ owned: false }, 'ORIGINAL_ADMISSION_WINDOW');
    await inspectCode({ admission: { account: 'Fixture', displays: 2, reserved } }, 'ORIGINAL_ADMISSION_DISPLAYS');
    await inspectCode({ admission: { account: 'Fixture', displays: 1, reserved: null, reservedReason: 'WORKBENCH_HIDDEN' } },
        'ORIGINAL_ADMISSION_RESERVED_WORKBENCH_HIDDEN');
    await inspectCode({ shown: { isVisible: () => false } }, 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN');
    await inspectCode({ shown: { isVisible: () => true, isMinimized: () => true } }, 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN');
    await inspectCode({ admission: { account: 'Fixture', displays: 1, reserved: null, reservedReason: 'not a category' } },
        'ORIGINAL_ADMISSION_RESERVED');
    await inspectCode({ adapters: [] }, 'ORIGINAL_ADMISSION_GPU');
    await inspectCode({ witness: async () => { throw new Error('witness failed'); } }, 'ORIGINAL_ADMISSION_GPU_WITNESS');
    const timeout = Object.assign(new Error('Original preview receiving GPU timed out'), { code: 'ORIGINAL_ADMISSION_GPU_WITNESS_TIMEOUT' });
    await inspectCode({ witness: async () => { throw timeout; } }, 'ORIGINAL_ADMISSION_GPU_WITNESS_TIMEOUT');

    const permit = await fixture().inspect({ lease: {}, signal: new AbortController().signal });
    assert.deepEqual({ ...permit }, { account: 'Fixture', displays: 1 });
});

test('native terminal messages map to stage codes and unknown text stays generic', async () => {
    for (const message of ['Original preview workbench window is no longer available',
        'Original preview workbench window is minimized or hidden', 'Original preview workbench window cannot cover the host']) {
        assert.equal(nativeStageError(message).code, 'ORIGINAL_NATIVE_WORKBENCH', message);
    }
    assert.equal(nativeStageError('Could not place original preview window').code, 'ORIGINAL_NATIVE_HOST_WINDOW');
    // Losing the input desktop (lock screen, UAC, sleep) has its own stage so it can be retried; generic ones stay terminal.
    // 输入桌面丢失（锁屏、UAC、睡眠）有独立阶段码以便重试；笼统的捕获失败仍是终止性的。
    assert.equal(nativeStageError('Original preview input desktop is no longer available').code, 'ORIGINAL_NATIVE_INPUT_DESKTOP_LOST');
    assert.equal(nativeStageError('Original preview requires the admitted input desktop').code, 'ORIGINAL_NATIVE_INPUT_DESKTOP');
    assert.equal(nativeStageError('Original preview capture has no admitted source').code, 'ORIGINAL_NATIVE_CAPTURE');
    assert.equal(nativeStageError('Original preview window is no longer admitted').code, 'ORIGINAL_NATIVE_ADMISSION_LOST');
    assert.equal(nativeStageError('Original preview workbench handle is invalid').code, 'ORIGINAL_NATIVE_WINDOW');
    assert.equal(nativeStageError('Original preview child did not start').code, 'ORIGINAL_NATIVE_CHILD');
    assert.equal(nativeStageError('Original preview window is no longer admitted').code, 'ORIGINAL_NATIVE_ADMISSION_LOST');
    assert.equal(nativeStageError('Original preview requires the admitted GPU').code, 'ORIGINAL_NATIVE_GPU');
    assert.equal(nativeStageError('unlisted native detail').code, 'ORIGINAL_NATIVE_FAILED');
    assert.equal(nativeStageError(undefined).code, 'ORIGINAL_NATIVE_FAILED');

    const lease = {};
    const signal = new AbortController().signal;
    const driver = fixture({ nativeStatus: () => ({ phase: 'failed', error: 'Original preview window is not admitted', cleanupVerified: true }) });
    const admission = await driver.inspect({ lease, signal });
    const stream = await driver.openPreview({ preview: {}, admission, lease, signal });
    await assert.rejects(stream.finished, { code: 'ORIGINAL_NATIVE_ADMISSION_LOST' });
    await assert.rejects(driver.openPreview({ preview: {}, admission, lease, signal }), { code: 'ORIGINAL_ADMISSION_EXPIRED' });
});

test('a native failure is reported with its stage, not masked as a generic end of stream', async () => {
    const lease = {};
    const signal = new AbortController().signal;
    const nativeFailure = Object.assign(new Error('Original preview workbench window is minimized or hidden'), { code: 'ORIGINAL_NATIVE_WORKBENCH' });
    const terminal = Promise.withResolvers();
    void terminal.promise.catch(() => {});
    const start = provider.createOriginalSource({
        inspect: () => ({ account: 'Fixture', displays: 1 }),
        openPreview: () => ({
            finished: terminal.promise,
            // The frame reader sees the stopped stream before the terminal status settles, as the polling driver does.
            // 取帧端先于结束状态看到流停止，与轮询驱动的时序一致。
            async nextFrame() {
                setTimeout(() => terminal.reject(nativeFailure), 20);
                return null;
            },
            releaseFrame() {},
            stop: async () => {}
        })
    });
    const reported = Promise.withResolvers();
    await start({ lease, signal, offer: assert.fail, fail: reported.resolve, prepare: async () => ({}) });
    const error = await reported.promise;
    assert.equal(error.code, 'ORIGINAL_NATIVE_WORKBENCH');
});

test('revoking the workbench surfaces as its own stage, and the retired foreground codes are gone', async () => {
    const lease = {};
    const signal = new AbortController().signal;
    for (const error of ['Original preview workbench window is minimized or hidden',
        'Original preview workbench window is no longer available']) {
        const driver = fixture({ nativeStatus: () => ({ phase: 'failed', error, cleanupVerified: true }) });
        const admission = await driver.inspect({ lease, signal });
        const stream = await driver.openPreview({ preview: {}, admission, lease, signal });
        await assert.rejects(stream.finished, { code: 'ORIGINAL_NATIVE_WORKBENCH' });
    }
    // The old foreground and clear-area refusals can no longer occur, so their messages must not map to a stage.
    // 前景与清空预留区这两类拒绝已不会再发生，对应文本不得再映射到阶段码。
    for (const message of ['Original preview foreground changed', 'Could not observe original preview foreground',
        'Original preview reservation is occupied']) {
        assert.equal(nativeStageError(message).code, 'ORIGINAL_NATIVE_FAILED', message);
    }
});

test('the native begin call receives the workbench handle, not a foreground handle', async () => {
    const lease = {};
    const signal = new AbortController().signal;
    let received;
    const driver = createWindowsPreviewDriver({
        ownsWindow: () => true, enumerateAdapters: () => [adapter],
        begin(options) {
            received = options;
            let cancelled = false;
            return {
                status: () => cancelled ? { phase: 'stopped', cleanupVerified: true } : { phase: 'running' },
                cancel() { cancelled = true; }, take: () => null, release: () => true
            };
        }
    }, { getGPUInfo: async () => gpuInfo }, { isDestroyed: () => false, getNativeWindowHandle: () => handle },
    async () => ({ account: 'Fixture', displays: 1, reserved }), async () => ({ low: 5, high: 0 }));
    const admission = await driver.inspect({ lease, signal });
    const stream = await driver.openPreview({ preview: {}, admission, lease, signal });
    await stream.stop();
    assert.ok(received.workbench.equals(handle));
    assert.equal('foreground' in received, false);
});

// The area is chosen from the workbench frame alone, so other windows and the foreground never reach this decision.
// 预留区只由工作台外框决定，其他窗口与前景都不参与这一判断。
const workArea = { left: 0, top: 0, right: 2560, bottom: 1368 };

test('a maximized workbench no longer refuses the reservation it used to cover', () => {
    // A maximized Windows frame extends a few pixels past the work area.
    // Windows 最大化窗口的外框会超出工作区几个像素。
    const maximized = { left: -12, top: -12, right: 2572, bottom: 1380 };
    assert.deepEqual({ ...native.selectReservedArea(workArea, maximized) }, { left: 2048, top: 1008, right: 2560, bottom: 1368 });
    assert.equal(Object.isFrozen(native.selectReservedArea(workArea, maximized)), true);
});

test('the reservation stays inside both the workbench and the work area', () => {
    const inside = { left: 800, top: 300, right: 1700, bottom: 1000 };
    assert.deepEqual({ ...native.selectReservedArea(workArea, inside) }, { left: 1188, top: 640, right: 1700, bottom: 1000 });
    const spilling = { left: 2000, top: 1000, right: 3200, bottom: 1700 };
    assert.deepEqual({ ...native.selectReservedArea(workArea, spilling) }, { left: 2048, top: 1008, right: 2560, bottom: 1368 });
    assert.equal(native.selectReservedArea(workArea, { left: 100, top: 100, right: 600, bottom: 700 }), null);
    assert.equal(native.selectReservedArea(workArea, { left: 100, top: 100, right: 700, bottom: 450 }), null);
    assert.equal(native.selectReservedArea(workArea, { left: 2500, top: 100, right: 3500, bottom: 700 }), null);
});

test('a reservation failure names the workbench or the work area, never another window', () => {
    assert.equal(native.reservedFailure({ left: 0, top: 0, right: 500, bottom: 300 }, { left: 0, top: 0, right: 500, bottom: 300 }), 'WORK_AREA');
    assert.equal(native.reservedFailure(null, null), 'WORK_AREA');
    assert.equal(native.reservedFailure(workArea, null), 'WORKBENCH_HIDDEN');
    assert.equal(native.reservedFailure(workArea, {}), 'WORKBENCH_HIDDEN');
    assert.equal(native.reservedFailure(workArea, { left: 0, top: 0, right: 400, bottom: 300 }), 'WORKBENCH_SMALL');
});

// Runs desktopAdmission against a stubbed electron module so the decision is exercised without a display.
// 用替身 electron 模块运行 desktopAdmission，无需真实显示器即可验证判断。
async function admissionWith(window, others) {
    const load = Module._load;
    const electron = {
        screen: {
            getPrimaryDisplay: () => ({ scaleFactor: 1, workArea: { x: 0, y: 0, width: 2560, height: 1368 } }),
            getAllDisplays: () => [{}]
        },
        BrowserWindow: { getAllWindows: () => others }
    };
    Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
    try { return await native.desktopAdmission({ signal: new AbortController().signal, window }); }
    finally { Module._load = load; }
}

const workbench = (bounds = { x: 0, y: 0, width: 2560, height: 1368 }, state = {}) => ({
    isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, getBounds: () => bounds, ...state
});

test('another window covering the reserved area or taking the foreground does not refuse admission', async () => {
    // Old rule: any visible window of this process over the corner made the reservation COVERED or OCCUPIED.
    // 旧规则：本进程任何可见窗口压在该角上都会使预留区 COVERED 或 OCCUPIED。
    const cover = { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false,
        getBounds: () => ({ x: 0, y: 0, width: 2560, height: 1368 }), isFocused: () => true };
    const admission = await admissionWith(workbench(undefined, { isFocused: () => false }), [cover]);
    assert.deepEqual({ ...admission.reserved }, { left: 2048, top: 1008, right: 2560, bottom: 1368 });
    assert.equal(admission.reservedReason, undefined);
    assert.equal(admission.displays, 1);
});

test('a hidden, minimized or destroyed workbench is refused with a workbench category', async () => {
    for (const state of [{ isVisible: () => false }, { isMinimized: () => true }, { isDestroyed: () => true }]) {
        const admission = await admissionWith(workbench(undefined, state), []);
        assert.equal(admission.reserved, null);
        assert.equal(admission.reservedReason, 'WORKBENCH_HIDDEN');
    }
    const missing = await admissionWith(undefined, []);
    assert.equal(missing.reservedReason, 'WORKBENCH_HIDDEN');
    const small = await admissionWith(workbench({ x: 10, y: 10, width: 400, height: 300 }), []);
    assert.equal(small.reservedReason, 'WORKBENCH_SMALL');
});

test('the original playback log line keeps only sanitized stage codes', () => {
    const main = fs.readFileSync(new URL('../plugins/wallpaper-engine/main.js', import.meta.url), 'utf8');
    const body = /function stageCode\(error\) \{[\s\S]*?\n\}\r?\n\r?\nfunction reportOriginalFailure\(error\) \{[\s\S]*?\n\}/.exec(main);
    assert.ok(body, 'main.js must define stageCode and reportOriginalFailure');
    const lines = [];
    const report = new Function('console', body[0] + '\nreturn reportOriginalFailure;')({ warn: (...args) => lines.push(args.join(' ')) });
    report(Object.assign(new Error('x'), { code: 'ORIGINAL_NATIVE_WORKBENCH' }));
    report(Object.assign(new Error('y'), { code: 'code with spaces/and slashes' }));
    report(Object.assign(new AggregateError([Object.assign(new Error('a'), { code: 'ENOENT' }), new Error('b')], 'z'),
        { code: 'ORIGINAL_STAGE_CLEANUP' }));
    assert.deepEqual(lines, [
        '[Antigravity] Original wallpaper playback failed: ORIGINAL_NATIVE_WORKBENCH',
        '[Antigravity] Original wallpaper playback failed: Error',
        '[Antigravity] Original wallpaper playback failed: ORIGINAL_STAGE_CLEANUP / ENOENT / Error'
    ]);
    assert.match(main, /onFailure\(_owner, error\) \{\r?\n\s+reportOriginalFailure\(error\);/);
});

// The warning is the only trace of a signature accepted without revocation data, so its count and content are fixed.
// 该告警是“未经吊销数据而放行的签名”的唯一痕迹，所以它的次数与内容都是固定的。
test('a signature accepted without revocation data warns once per openPreview, by stable code and without paths', async t => {
    const lines = [];
    t.mock.method(console, 'warn', (...args) => { lines.push(args); });
    const lease = {};
    const signal = new AbortController().signal;
    const stage = {
        directory: 'Z:\\fixture-stage-1', executable: 'Z:\\fixture-stage-1\\wallpaper64.exe',
        config: 'Z:\\fixture-stage-1\\config.json', projectFile: 'Z:\\fixture-stage-1\\project\\project.json'
    };
    const open = async (preview, stats) => {
        const driver = createWindowsPreviewDriver({
            ownsWindow: () => true, enumerateAdapters: () => [adapter],
            begin() {
                let cancelled = false;
                const session = {
                    status: () => cancelled ? { phase: 'stopped', cleanupVerified: true } : { phase: 'running' },
                    cancel() { cancelled = true; }, take: () => null, release: () => true
                };
                return stats === undefined ? session : { ...session, stats };
            }
        }, { getGPUInfo: async () => gpuInfo }, { isDestroyed: () => false, getNativeWindowHandle: () => handle },
        async () => ({ account: 'Fixture', displays: 1, reserved }), async () => ({ low: 5, high: 0 }));
        const admission = await driver.inspect({ lease, signal });
        const stream = await driver.openPreview({ preview: { ...stage, ...preview }, admission, lease, signal });
        // Frames keep being polled while it plays; none of that may add to the warning.
        // 播放期间持续轮询取帧，这些都不能增加告警。
        const polling = stream.nextFrame();
        await new Promise(resolve => setTimeout(resolve, 40));
        await stream.stop();
        assert.equal(await polling, null);
    };
    const counted = () => lines.splice(0).map(args => { assert.equal(args.length, 1, 'only the fixed message is logged'); return args[0]; });

    // Neither the staged flag nor the native counter reports a problem: nothing is logged.
    // 暂存标志与原生计数器都没有异常：不输出任何内容。
    await open({ revocationUnchecked: false }, () => ({ uncheckedRevocation: 0 }));
    await open({}, undefined);
    await open({ revocationUnchecked: false }, () => { throw new Error('counters unavailable'); });
    assert.deepEqual(counted(), []);

    // Either source alone is enough, and each openPreview warns exactly once however long it plays.
    // 任一来源单独就足够，每次 openPreview 无论播放多久都只告警一次。
    await open({ revocationUnchecked: true }, undefined);
    await open({ revocationUnchecked: false }, () => ({ uncheckedRevocation: 3 }));
    await open({ revocationUnchecked: true }, () => ({ uncheckedRevocation: 3 }));
    const warned = counted();
    assert.equal(warned.length, 3);
    for (const line of warned) {
        assert.match(line, /ORIGINAL_ENGINE_REVOCATION_UNCHECKED$/);
        assert.doesNotMatch(line, /fixture|stage-1|wallpaper64|[A-Za-z]:\\|\\|\//, 'the message carries no path or account name');
    }
});
