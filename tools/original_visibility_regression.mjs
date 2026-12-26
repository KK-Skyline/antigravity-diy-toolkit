import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

// Exercise the real visibility sweep from the shipped main process with a deterministic native-workbench fixture.
// 用确定性的原生工作台夹具执行主进程真实的可见性状态机。
const source = fs.readFileSync(new URL('../plugins/wallpaper-engine/main.js', import.meta.url), 'utf8');
const begin = source.indexOf('function settleEffective(record, error) {');
const end = source.indexOf('function updatePresentationOwner(owner) {', begin);
assert.ok(begin >= 0 && end > begin, 'main.js must keep the effective-original lifecycle together');
// The recovery rules are taken from the shipped file, so the tests below cannot drift from them.
// 恢复规则直接取自交付文件，使下方测试不会与其脱节。
const rules = source.slice(source.indexOf('const UNANNOUNCED_ORIGINAL ='), source.indexOf('let powerWatched = false;')) +
    source.slice(source.indexOf('function scheduleReopen('), begin);
assert.ok(rules.includes('AUTO_REOPEN_LIMIT') && rules.includes('notifyRefresh'));

function harness({ visible = true, minimized = false } = {}) {
    const view = { visible, minimized, closed: [], notified: [], torn: [], now: 0 };
    const build = new Function(
        'RECOVERABLE_ORIGINAL', 'RECOVERY_COOLDOWN_MS', 'powerMonitor', 'app', 'performance',
        'canPresent', 'notifyRefresh', 'closeOriginalPlayback', 'teardownEffective', `
        let effectiveOriginal;
        let powerWatched = false;
        ${rules}
        ${source.slice(begin, end)}
        return {
            settleEffective, watchEffective,
            install(record) { effectiveOriginal = record; watchEffective(record); },
            get current() { return effectiveOriginal; }
        };
        `
    )(
        new Set(['ORIGINAL_NATIVE_WORKBENCH', 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN',
            'ORIGINAL_ADMISSION_RESERVED_WORKBENCH_HIDDEN', 'ORIGINAL_ADMISSION_RESERVED_WORKBENCH_SMALL',
            'ORIGINAL_NATIVE_INPUT_DESKTOP', 'ORIGINAL_NATIVE_INPUT_DESKTOP_LOST']),
        2000,
        { on() {} },
        { once() {} },
        { now: () => view.now },
        () => view.visible && !view.minimized && !view.closed.includes('window-destroyed'),
        sender => view.notified.push(sender),
        record => { record.closes++; record.originalPlayback = undefined; },
        record => { view.torn.push(record); }
    );
    const window = Object.assign(new EventEmitter(), {
        isDestroyed: () => view.closed.includes('window-destroyed'),
        isVisible: () => view.visible,
        isMinimized: () => view.minimized
    });
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, send() {} });
    const record = {
        sender, window, phase: 'open', originalPlayback: {}, effectiveListeners: [], closes: 0,
        expected: { operationId: 'operation', resourceId: 'resource' }
    };
    view.install = () => build.install(record);
    view.build = build;
    view.record = record;
    return view;
}

test('ordinary blur while visible keeps native playback; minimize releases it once and restore asks for one reopen', () => {
    const fixture = harness();
    fixture.install();
    fixture.record.window.emit('blur');
    assert.equal(fixture.record.phase, 'open');
    assert.equal(fixture.record.closes, 0);
    assert.equal(fixture.record.windowWasAway, undefined);
    assert.deepEqual(fixture.notified, []);
    fixture.minimized = true;
    fixture.record.window.emit('minimize');
    assert.equal(fixture.record.phase, 'suspended');
    assert.equal(fixture.record.closes, 1, 'native playback is closed, not left running behind a hidden layer');
    assert.equal(fixture.record.originalPlayback, undefined);
    assert.equal(fixture.record.windowWasAway, true);
    assert.equal(fixture.record.suspendedByHost, true);
    fixture.record.window.emit('hide');
    fixture.record.window.emit('minimize');
    assert.equal(fixture.record.closes, 1, 'additional away events do not start duplicate cleanups');
    assert.deepEqual(fixture.notified, [], 'a hidden window is never asked to reopen a native source');
    fixture.minimized = false;
    fixture.record.window.emit('restore');
    assert.equal(fixture.record.windowWasAway, false);
    assert.deepEqual(fixture.notified, [fixture.record.sender], 'restore asks the renderer for a fresh new-nonce playback');
    assert.equal(fixture.record.phase, 'suspended', 'the dirty native source stays torn down until reopen succeeds');
});

test('a playback that can pause survives minimize, hide and restore instead of starting over', () => {
    const fixture = harness();
    const playback = { pausable: true };
    fixture.record.originalPlayback = playback;
    fixture.install();
    for (const [away, back] of [['minimize', 'restore'], ['hide', 'show']]) {
        fixture.visible = away !== 'hide';
        fixture.minimized = away === 'minimize';
        fixture.record.window.emit('blur');
        fixture.record.window.emit(away);
        assert.equal(fixture.record.phase, 'open', `${away} keeps the playback`);
        fixture.visible = true;
        fixture.minimized = false;
        fixture.record.window.emit(back);
        fixture.record.window.emit('focus');
        assert.equal(fixture.record.phase, 'open');
    }
    assert.equal(fixture.record.closes, 0, 'the engine keeps its place, so nothing is torn down');
    assert.equal(fixture.record.originalPlayback, playback, 'the same playback is still in use');
    assert.deepEqual(fixture.notified, [], 'coming back asks for no fresh playback');
    // A real loss is still settled, and is not mistaken for the earlier departure.
    // 真正的丢失仍会结算，且不会被误认为之前那次离开。
    fixture.build.settleEffective(fixture.record, { code: 'ORIGINAL_NATIVE_WORKBENCH' });
    assert.equal(fixture.record.phase, 'suspended');
    assert.equal(fixture.record.closes, 1);
    assert.equal(fixture.record.suspendedByHost, false);
});

test('whether a playback can pause comes from the running native source, and ends with the session', async () => {
    const require = createRequire(import.meta.url);
    const { openOriginalSession, startOriginalTextureSource } = require('../core/wallpaper_original_session.js');
    const binding = { installation: 'i', deploymentId: 'd', operationId: 'o', resourceId: 'r', attempt: 'a' };
    for (const pausable of [true, false, undefined]) {
        const session = openOriginalSession({
            source: { resourceId: 'r' }, binding, isCurrent: () => true, sendFrame: async () => {},
            onFailure: (_binding, error) => { throw error; },
            startSource: request => startOriginalTextureSource(async () => ({ pausable, async stop() {} }), binding, request)
        });
        assert.equal(session.pausable, false, 'nothing can pause before it runs');
        assert.equal(await session.ready, true);
        assert.equal(session.pausable, pausable === true);
        await session.close();
        assert.equal(session.pausable, false);
    }
    const capture = fs.readFileSync(new URL('../core/wallpaper_original_capture.node', import.meta.url));
    assert.ok(capture.includes('pausable'), 'the shipped native module reports whether it can pause');
});

test('raw hide without blur releases once; a focus or show event cannot reopen while still hidden', () => {
    const fixture = harness();
    fixture.install();
    fixture.visible = false;
    fixture.record.window.emit('hide');
    assert.equal(fixture.record.phase, 'suspended');
    assert.equal(fixture.record.closes, 1);
    assert.equal(fixture.record.suspendedByHost, true);
    fixture.record.window.emit('hide');
    assert.equal(fixture.record.closes, 1);
    fixture.record.window.emit('focus');
    fixture.record.window.emit('show');
    assert.deepEqual(fixture.notified, []);
});

test('a blur with the window already not presentable releases but does not claim intentional-away status', () => {
    const fixture = harness({ visible: false });
    fixture.install();
    fixture.record.window.emit('blur');
    assert.equal(fixture.record.phase, 'suspended');
    assert.equal(fixture.record.closes, 1);
    assert.equal(fixture.record.suspendedByVisibility, true);
    assert.equal(fixture.record.suspendedByHost, false, 'only explicit hide/minimize skips the failure backoff');
});

test('an interrupted opening waits for cleanup; restored focus fires one pending reopen', () => {
    const fixture = harness();
    fixture.record.phase = 'opening';
    fixture.record.originalPlayback = undefined;
    fixture.install();
    fixture.minimized = true;
    fixture.record.window.emit('minimize');
    assert.equal(fixture.record.phase, 'opening', 'startup that has not returned its playback is not abandoned twice');
    assert.equal(fixture.record.windowWasAway, true);
    fixture.record.window.emit('focus');
    assert.deepEqual(fixture.notified, [], 'focus during startup only records the pending reopen');
    fixture.minimized = false;
    fixture.record.window.emit('restore');
    assert.equal(fixture.record.resumeAfterSuspend, true);
    fixture.build.settleEffective(fixture.record, { code: 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN' });
    assert.equal(fixture.record.phase, 'suspended');
    assert.equal(fixture.record.closes, 1);
    assert.equal(fixture.record.resumeAfterSuspend, false);
    assert.deepEqual(fixture.notified, [fixture.record.sender], 'the pending reopen fires once after cleanup settles');
    assert.equal(fixture.record.suspendedByHost, true, 'intentional-away origin survives the delayed startup settlement');
});

test('a startup interrupted while still hidden waits for restore instead of refreshing in the background', () => {
    const fixture = harness({ minimized: true });
    fixture.record.phase = 'opening';
    fixture.record.originalPlayback = undefined;
    fixture.install();
    fixture.record.window.emit('minimize');
    fixture.build.settleEffective(fixture.record, { code: 'ORIGINAL_NATIVE_WORKBENCH' });
    assert.equal(fixture.record.phase, 'suspended');
    assert.deepEqual(fixture.notified, []);
    fixture.minimized = false;
    fixture.record.window.emit('restore');
    assert.deepEqual(fixture.notified, [fixture.record.sender]);
});

function reopenHarness({ now = 100000, visible = true } = {}) {
    const loadBegin = source.indexOf('async function loadEffectiveOriginal(');
    const loadEnd = source.indexOf('function reconcileEffective(', loadBegin);
    assert.ok(loadBegin >= 0 && loadEnd > loadBegin);
    const observed = { closes: 0, closeOptions: [], pending: [], notified: [], teardowns: [], visible, now, timers: new Set() };
    const advance = milliseconds => {
        const until = observed.now + milliseconds;
        for (;;) {
            const next = [...observed.timers].filter(timer => timer.at <= until).sort((left, right) => left.at - right.at)[0];
            if (!next) break;
            observed.timers.delete(next);
            observed.now = next.at;
            next.run();
        }
        observed.now = until;
    };
    const window = Object.assign(new EventEmitter(), {
        isDestroyed: () => false, isVisible: () => observed.visible, isMinimized: () => !observed.visible
    });
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, send() {} });
    const owner = { window, sender };
    const build = new Function(
        'RECOVERABLE_ORIGINAL', 'RECOVERY_COOLDOWN_MS', 'powerMonitor', 'app', 'performance',
        'canPresent', 'notifyRefresh', 'closeOriginalPlayback', 'teardownEffective', 'openOriginalPlayback',
        'presentationOwner', 'activeHubOrigin', 'reportOriginalFailure', 'Date', 'crypto', 'sameAttempt', 'setTimeout', 'clearTimeout', `
        let effectiveOriginal;
        let powerWatched = false;
        ${rules}
        ${source.slice(begin, end)}
        ${source.slice(loadBegin, loadEnd)}
        return {
            settleEffective, loadEffectiveOriginal,
            get current() { return effectiveOriginal; }
        };
        `
    )(
        new Set(['ORIGINAL_NATIVE_WORKBENCH', 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN', 'ORIGINAL_NATIVE_PAUSE', 'ORIGINAL_NATIVE_DEVICE_LOST']),
            2000,
        { on() {} },
        { once() {} },
        { now: () => observed.now },
        () => observed.visible,
        sender => observed.notified.push(sender),
        (record, options = {}) => { observed.closes++; observed.closeOptions.push(options); record.originalPlayback = undefined; },
        record => { observed.teardowns.push(record); },
        (view, selected, deployment, record, config, available) => {
            const deferred = Promise.withResolvers();
            observed.pending.push({ owner: record, deferred });
            return deferred.promise;
        },
        () => owner,
        () => 'http://fixture-origin',
        () => {},
        { now: () => observed.now },
        crypto,
        (left, right) => left.operationId === right.operationId && left.resourceId === right.resourceId &&
            left.transaction === right.transaction && left.deploymentId === right.deploymentId,
        (run, delay) => { const timer = { run, at: observed.now + delay, unref() {} }; observed.timers.add(timer); return timer; },
        timer => observed.timers.delete(timer)
    );
    const view = { sender, frame: {}, origin: 'http://fixture-origin' };
    const operation = { operationId: 'operation', resourceId: 'resource', transaction: 't', deploymentId: 'd' };
    const args = [view, {}, {}, { frameRate: 30 }, () => true, operation];
    return {
        observed, window, sender, build, args, advance,
        load: () => build.loadEffectiveOriginal(...args),
        get current() { return build.current; }
    };
}

test('an interrupted opening reopens immediately on restore; a stale completion leaves the new generation open', async () => {
    const fixture = reopenHarness();
    const { observed, window, build, load } = fixture;
    const first = load();
    const record = fixture.current;
    assert.equal(record.phase, 'opening');
    assert.equal(observed.pending.length, 1);
    window.emit('blur');
    assert.equal(record.windowWasAway, false, 'an ordinary blur during opening asks for no suspension');
    observed.visible = false;
    window.emit('minimize');
    window.emit('focus');
    assert.equal(record.resumeAfterSuspend, undefined, 'focus while minimized is not a restore');
    observed.visible = true;
    window.emit('restore');
    assert.equal(record.resumeAfterSuspend, true);
    build.settleEffective(record, { code: 'ORIGINAL_NATIVE_WORKBENCH' });
    assert.equal(record.phase, 'suspended');
    assert.equal(observed.closes, 1);
    assert.equal(record.suspendedByHost, true);
    assert.equal(observed.closeOptions[0].preserveFreeze, true);
    assert.deepEqual(observed.notified, [fixture.sender]);
    // The clock has not moved: an intentional-away reopen must not wait for the failure cooldown.
    // 时钟没有推进：主动离场后的恢复重开不应等待故障冷却；旧一代的迟到结果绝不能关闭新一代。
    const second = load();
    assert.equal(record.phase, 'opening');
    assert.equal(record.openingGeneration, 2);
    assert.equal(observed.pending.length, 2);
    assert.equal(record.windowWasAway, false);
    observed.pending[0].deferred.resolve(true);
    assert.equal(await first, null);
    assert.equal(record.phase, 'opening');
    assert.equal(record.openingGeneration, 2);
    assert.equal(observed.closes, 1, 'the stale generation leaves the newer playback handle open');
    observed.pending[1].deferred.resolve(true);
    const shown = await second;
    assert.equal(shown.type, 'original');
    assert.equal(shown.presentation.operationId, 'operation');
    assert.equal(record.phase, 'open');
    assert.equal(observed.closes, 1);
});

test('repeated minimize/restore while opening keeps one transport and accepts its restored ready handle', async () => {
    const fixture = reopenHarness();
    const { observed, window, load } = fixture;
    const first = load();
    const record = fixture.current;
    for (let cycle = 0; cycle < 6; cycle++) {
        observed.visible = false;
        window.emit('minimize');
        window.emit('hide');
        assert.equal(record.phase, 'opening');
        assert.equal(record.windowWasAway, true);
        assert.equal(observed.closes, 0);
        observed.visible = true;
        window.emit('restore');
        window.emit('show');
        window.emit('focus');
        assert.equal(record.windowWasAway, false, 'an observed restore clears the temporary away flag');
        assert.equal(record.phase, 'opening', 'opening is not forcibly settled by a prior minimize');
        assert.equal(record.resumeAfterSuspend, true);
        assert.equal(observed.closes, 0);
        assert.deepEqual(observed.notified, [], 'no extra renderer refresh is requested for an in-flight attempt');
    }
    observed.pending[0].deferred.resolve(true);
    const shown = await first;
    assert.equal(shown.type, 'original');
    assert.equal(shown.presentation.nonce, record.nonce);
    assert.equal(record.phase, 'open');
    assert.equal(record.openingGeneration, 1);
    assert.equal(observed.pending.length, 1, 'the original native attempt is reused, not started twice');
    assert.equal(observed.closes, 0);
    assert.equal(record.intentionalAway, false);
    assert.equal(record.visibilityLossRequested, false);
    assert.equal(record.resumeAfterSuspend, false);
    assert.equal(record.returnBeforeFailureAt, undefined);
});

test('a delayed host failure after restoring during opening still preserves the freeze and reopens promptly', async () => {
    const fixture = reopenHarness();
    const { observed, window, build, load } = fixture;
    const first = load();
    const record = fixture.current;
    observed.visible = false;
    window.emit('minimize');
    observed.visible = true;
    window.emit('restore');
    assert.equal(record.windowWasAway, false);
    build.settleEffective(record, { code: 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN' });
    assert.equal(record.phase, 'suspended');
    assert.equal(record.suspendedByHost, true);
    assert.equal(record.suspendedByVisibility, false);
    assert.equal(observed.closeOptions[0].preserveFreeze, true);
    assert.deepEqual(observed.notified, [fixture.sender]);
    const second = load();
    assert.equal(record.openingGeneration, 2);
    assert.equal(observed.pending.length, 2, 'the restored host may reopen without the failure cooldown');
    observed.pending[0].deferred.resolve(true);
    assert.equal(await first, null, 'the old completion cannot adopt the replacement attempt');
    observed.pending[1].deferred.resolve(true);
    assert.equal((await second).presentation.nonce, record.nonce);
});

test('a terminal startup failure after a visible restore neither refreshes nor retries', async () => {
    const fixture = reopenHarness();
    const { observed, window, build, load } = fixture;
    const first = load();
    const record = fixture.current;
    observed.visible = false;
    window.emit('minimize');
    observed.visible = true;
    window.emit('restore');
    assert.equal(record.resumeAfterSuspend, true);
    build.settleEffective(record, { code: 'ORIGINAL_SOURCE_START' });
    assert.equal(record.phase, 'failed');
    assert.equal(record.resumeAfterSuspend, false);
    assert.equal(record.suspendedByHost, false);
    assert.equal(record.suspendedByVisibility, false);
    assert.equal(record.retryTimer, undefined);
    assert.deepEqual(observed.notified, [], 'only recoverable suspensions may request a retry');
    assert.equal(observed.closeOptions[0].preserveFreeze, false);
    assert.equal(await load(), null);
    assert.equal(record.openingGeneration, 1);
    assert.equal(observed.pending.length, 1);
    observed.pending[0].deferred.resolve(false);
    assert.equal(await first, null);
});

test('a real native failure keeps the two-second recovery cooldown and never preserves a frozen frame', async () => {
    const fixture = reopenHarness();
    const { observed, build, load } = fixture;
    const first = load();
    const record = fixture.current;
    build.settleEffective(record, { code: 'ORIGINAL_NATIVE_WORKBENCH' });
    assert.equal(record.suspendedByHost, false);
    assert.equal(record.suspendedByVisibility, false);
    assert.equal(observed.closeOptions[0].preserveFreeze, false);
    observed.now += 100;
    assert.equal(await load(), null);
    assert.equal(record.phase, 'suspended');
    assert.equal(record.openingGeneration, 1);
    assert.equal(observed.pending.length, 1, 'the failure retry is gated, not opened');
    assert.ok(record.retryTimer, 'a compensating refresh is scheduled for the remaining cooldown');
    clearTimeout(record.retryTimer);
    record.retryTimer = undefined;
    observed.pending[0].deferred.resolve(true);
    assert.equal(await first, null);
});

test('blur with a not-presentable window waits out backoff until an explicit hide upgrades it to intentional', async () => {
    const fixture = reopenHarness();
    const { observed, window, build, load } = fixture;
    const first = load();
    const record = fixture.current;
    observed.pending[0].deferred.resolve(true);
    assert.equal((await first).type, 'original');
    observed.visible = false;
    window.emit('blur');
    assert.equal(record.phase, 'suspended');
    assert.equal(record.suspendedByVisibility, true);
    assert.equal(record.suspendedByHost, false);
    assert.equal(observed.closeOptions[0].preserveFreeze, true, 'a visibility-loss revocation keeps the frozen frame');
    observed.visible = true;
    assert.equal(await load(), null);
    assert.equal(record.openingGeneration, 1);
    assert.ok(record.retryTimer);
    // Electron can report visibility loss to a blur listener just before emitting the explicit hide.
    // Electron 可能在显式 hide 之前先让 blur 看到窗口不可呈现；这一次挂起仍属宿主离场，不应用故障退避。
    observed.visible = false;
    window.emit('hide');
    assert.equal(record.suspendedByHost, true);
    assert.equal(record.retryTimer, undefined);
    observed.visible = true;
    window.emit('show');
    const second = load();
    assert.equal(record.openingGeneration, 2, 'the explicit hide removes the cooldown for this pause');
    assert.equal(observed.pending.length, 2);
    observed.pending[1].deferred.resolve(true);
    assert.equal((await second).type, 'original');
});

function originalAttemptHarness({
    prepareLocalLookup = async () => new Map(),
    checkedOriginalSource = (_selected, directories) => {
        assert.ok(directories instanceof Map, 'source validation receives the prepared drive lookup');
        return { resourceId: 'resource', projectType: 'original' };
    }
} = {}) {
    const closeBegin = source.indexOf('function closeOriginalPlayback(');
    const closeEnd = source.indexOf('// A promoted original', closeBegin);
    const startBegin = source.indexOf('async function startOriginalPlayback(');
    const startEnd = source.indexOf('async function loadOriginalMedia(', startBegin);
    assert.ok(closeBegin >= 0 && closeEnd > closeBegin && startBegin > closeEnd && startEnd > startBegin);
    const calls = { settled: [], sent: [], failures: [], persistErrors: [], revocations: [] };
    const sessions = [];
    const ownerRef = { current: undefined };
    let watcherClosed = 0;
    const build = new Function(
        'RECOVERABLE_ORIGINAL', 'RECOVERY_COOLDOWN_MS', 'powerMonitor', 'app', 'performance', 'canPresent',
        'notifyRefresh', 'teardownEffective', 'settleEffective', 'presentationOwner', 'activeHubOrigin',
        'reportOriginalFailure', 'reportPersistenceError', 'revokeOriginalPage', 'effectiveGrantHeld', 'state',
        'process', 'fs', 'path', '__dirname', 'sharedTexture', 'checkedOriginalSource', 'require',
        'createOriginalSource', 'getPrivateRuntimeDir', 'wallpaperPaths', 'runtimeFiles', 'crypto', 'stageCode',
        `let effectiveOriginal;
        let originalShutdown;
        let presentation;
        ${source.slice(closeBegin, closeEnd)}
        ${source.slice(startBegin, startEnd)}
        return {
            startOriginalPlayback,
            closeOriginalPlayback,
            select(owner) { effectiveOriginal = owner; },
            get shutdown() { return originalShutdown; }
        };`
    )(
        new Set(['ORIGINAL_NATIVE_WORKBENCH', 'ORIGINAL_ADMISSION_WORKBENCH_HIDDEN']),
        2000, { on() {} }, {}, { now: () => 1000 }, () => true, () => {}, () => {},
        (owner, error) => calls.settled.push({ owner, error }),
        () => ownerRef.current, () => ownerRef.current.origin,
        error => calls.failures.push(error), error => calls.persistErrors.push(error),
        (...args) => calls.revocations.push(args), () => true,
        { holdsPresentationAttempt: () => true, watchPresentationAttempt: () => ({ on() {}, close() { watcherClosed++; } }) },
        { resourcesPath: '/fixture/resources' }, { existsSync: () => true }, { join: (...parts) => parts.join('/') },
        '/fixture/plugin', { importSharedTexture() {}, sendSharedTexture() {} },
        checkedOriginalSource,
        name => {
            if (name === './agWallpaperOriginalSession') return {
                openOriginalSession(options) {
                    const ready = Promise.withResolvers();
                    const closing = Promise.withResolvers();
                    const playback = { ready: ready.promise, close: () => closing.promise };
                    sessions.push({ options, ready, closing, playback });
                    return playback;
                },
                sendOriginalTexture(...args) { calls.sent.push(args); return Promise.resolve(true); },
                startOriginalTextureSource() {}
            };
            if (name === './agWallpaperOriginalNative') return {
                createForWindow: () => ({}), signatureVerifier: () => ({})
            };
            if (name === './agWallpaperOriginalProvider') return { createOriginalSource: () => async () => {} };
            if (name === './agWallpaperOriginalConfig') return { stageOriginalPreview: async () => ({}) };
            if (name === './agWallpaperOriginalRuntime') return {};
            throw new Error('Unexpected fixture require: ' + name);
        },
        () => async () => {}, () => '/fixture/runtime', { prepareLocalLookup }, {}, crypto, error => error?.code || 'Error'
    );
    const owner = {
        effective: true, sender: { isDevToolsOpened: () => false, isDestroyed: () => false }, frame: {},
        window: {}, origin: 'http://fixture', expected: { operationId: 'operation', resourceId: 'resource' },
        phase: 'opening', nonce: 'nonce-1', attempt: 'attempt-one'
    };
    ownerRef.current = owner;
    build.select(owner);
    const args = [{ sender: owner.sender }, {}, { id: 'deployment' }, owner, { frameRate: 30 }, () => true];
    return { ...calls, owner, build, sessions, start: () => build.startOriginalPlayback(...args), watcherClosed: () => watcherClosed };
}

async function flushMicrotasks() {
    for (let turn = 0; turn < 8; turn++) await Promise.resolve();
}

test('a drive lookup that finishes after the owner changes cannot open a playback session', async () => {
    const started = Promise.withResolvers();
    const lookup = Promise.withResolvers();
    const fixture = originalAttemptHarness({
        prepareLocalLookup() {
            started.resolve();
            return lookup.promise;
        },
        checkedOriginalSource() {
            assert.fail('a stale owner must not validate the source after the drive lookup');
        }
    });
    const opening = fixture.start();
    await started.promise;
    fixture.build.select(undefined);
    lookup.resolve(new Map());
    assert.equal(await opening, false);
    assert.equal(fixture.sessions.length, 0);
    assert.equal(fixture.owner.originalPlayback, undefined);
});

test('old transport callbacks and ready results cannot mutate or settle a replacement attempt', async () => {
    const fixture = originalAttemptHarness();
    const { owner, build, sessions } = fixture;
    const first = fixture.start();
    await flushMicrotasks();
    assert.equal(sessions.length, 1);
    const oldSession = sessions[0];
    const oldHandle = owner.originalPlayback;
    assert.ok(oldHandle, 'the first attempt owns its handle');
    build.closeOriginalPlayback(owner, { preserveFreeze: true });
    assert.equal(owner.originalPlayback, undefined);
    assert.equal(owner.originalAttempt, undefined, 'detaching a handle revokes its callback authority');
    assert.equal(fixture.watcherClosed(), 1);
    assert.equal(fixture.revocations[0][1], true);

    // Start the replacement while the previous transport's close is still outstanding.
    owner.nonce = 'nonce-2';
    owner.attempt = 'attempt-two';
    const second = fixture.start();
    assert.notEqual(owner.originalAttempt, undefined);
    owner.originalReceiverReady = true;
    const staleFrame = { operationId: 'operation', frame: { identity: 'old' }, sequence: 1 };
    await oldSession.options.sendFrame(staleFrame, { sequence: 1 }, { aborted: true });
    assert.equal(fixture.sent.length, 0, 'a detached worker cannot deliver a frame with the new nonce');
    assert.equal(owner.mediaReady, false);
    assert.equal(owner.firstDeliveredAt, undefined);
    const staleFailure = Object.assign(new Error('late old failure'), { code: 'ORIGINAL_TRANSFER' });
    oldSession.options.onFailure(owner, staleFailure);
    assert.equal(fixture.failures.at(-1), staleFailure, 'late failures stay visible in diagnostics');
    assert.equal(fixture.settled.length, 0, 'late failures cannot settle the replacement');
    oldSession.ready.resolve(true);
    assert.equal(await first, false, 'a stale ready result is not accepted as current');
    oldSession.closing.resolve();
    await flushMicrotasks();
    assert.equal(sessions.length, 2);
    const newSession = sessions[1];
    const newHandle = owner.originalPlayback;
    assert.ok(newHandle && newHandle !== oldHandle && newHandle !== oldSession.playback);

    // New frames carry the nonce captured for this attempt and can advance only this attempt's metrics.
    owner.originalReceiverReady = true;
    const frame = { operationId: 'operation', frame: { identity: 'new' }, sequence: 7 };
    await newSession.options.sendFrame(frame, { sequence: 7 }, { aborted: false });
    assert.equal(fixture.sent.length, 1);
    assert.equal(fixture.sent[0][4].nonce, 'nonce-2');
    assert.equal(fixture.sent[0][4].sequence, 7);
    assert.equal(owner.mediaReady, true);
    assert.equal(owner.firstDeliveredAt, 1000);
    await oldSession.options.sendFrame(staleFrame, { sequence: 2 }, { aborted: false });
    oldSession.options.onFailure(owner, staleFailure);
    assert.equal(fixture.sent.length, 1, 'an already detached old attempt never regains authority');
    assert.equal(fixture.settled.length, 0);
    const currentFailure = Object.assign(new Error('current native failure'), { code: 'ORIGINAL_NATIVE_WORKBENCH' });
    newSession.options.onFailure(owner, currentFailure);
    assert.deepEqual(fixture.settled, [{ owner, error: currentFailure }]);

    build.closeOriginalPlayback(owner);
    assert.equal(owner.originalAttempt, undefined);
    assert.equal(owner.originalPlayback, undefined);
    assert.equal(owner.originalReceiverReady, false);
    assert.equal(owner.mediaReady, false);
    assert.equal(owner.firstDeliveredAt, undefined);
    // Even cleanup errors reported by an old transport remain observable without reopening or closing another.
    const cleanupFailure = Object.assign(new Error('late cleanup proof'), { code: 'ORIGINAL_PREVIEW_CLEANUP_UNVERIFIED' });
    newSession.options.onFailure(owner, cleanupFailure);
    assert.equal(fixture.failures.at(-1), cleanupFailure);
    assert.equal(fixture.settled.length, 1);
    newSession.ready.resolve(true);
    assert.equal(await second, false);
    newSession.closing.resolve();
    await flushMicrotasks();
    assert.equal(fixture.sent.length, 1);
});

test('a startup deadline armed for an older generation cannot settle a replacement opening', () => {
    const begin = source.indexOf('function armReopenDeadline(');
    const end = source.indexOf('async function startOriginalPlayback(', begin);
    assert.ok(begin >= 0 && end > begin);
    const deadlines = [];
    const settled = [];
    const notified = [];
    const cleared = [];
    const build = new Function(
        'PREPARATION_TIMEOUT_MS', 'setTimeout', 'clearTimeout', 'settleEffective', 'notifyRefresh', `
        let effectiveOriginal;
        ${source.slice(begin, end)}
        return { armReopenDeadline, select(owner) { effectiveOriginal = owner; } };`
    )(
        30000,
        (callback, ms) => {
            const timer = { callback, ms, unref() { timer.unreferenced = true; } };
            deadlines.push(timer);
            return timer;
        },
        timer => cleared.push(timer),
        (owner, error) => settled.push({ owner, error }),
        sender => notified.push(sender)
    );
    const sender = {};
    const owner = { phase: 'opening', openingGeneration: 4, sender };
    build.select(owner);
    const releaseOld = build.armReopenDeadline(owner, 4);
    assert.equal(deadlines.length, 1);
    assert.equal(deadlines[0].ms, 30000);
    assert.equal(deadlines[0].unreferenced, true);
    owner.openingGeneration = 5;
    deadlines[0].callback();
    assert.equal(settled.length, 0, 'an expired timer from attempt four cannot fail attempt five');
    assert.equal(notified.length, 0);
    owner.openingGeneration = 4;
    deadlines[0].callback();
    assert.equal(settled.length, 1);
    assert.equal(settled[0].owner, owner);
    assert.equal(settled[0].error.code, 'ORIGINAL_SOURCE_START');
    assert.equal(notified.length, 1);
    assert.equal(notified[0], sender);
    releaseOld();
    assert.deepEqual(cleared, [deadlines[0]]);
});

// The page clears its frozen frame on a no-wallpaper state answer; a host-away suspension must report its hold
// instead so the state read that follows a reopened-then-minimized attempt cannot wipe the freeze.
// 页面读到“没有壁纸”的状态响应会清掉冻结帧；宿主离场挂起必须报告这层挂起，恢复后又被最小化的状态读取才不会抹掉冻结帧。
test('a suspended effective original answers a state read with a held original instead of no wallpaper', () => {
    const held = source.match(/function suspendedOriginalState\(view, loaded\) \{[\s\S]*?\r?\n\}/);
    assert.ok(held, 'main.js must expose suspendedOriginalState to the state handler');
    const build = new Function(`let effectiveOriginal; ${held[0]} return { suspendedOriginalState, select(record) { effectiveOriginal = record; } };`);
    const fixture = build();
    const view = { sender: {} };
    const suspended = { sender: view.sender, phase: 'suspended', suspendedByHost: true };
    fixture.select(suspended);
    assert.deepEqual(fixture.suspendedOriginalState(view, null), { type: 'original', suspended: true });
    fixture.select({ ...suspended, suspendedByHost: false, suspendedByVisibility: true });
    assert.deepEqual(fixture.suspendedOriginalState(view, null), { type: 'original', suspended: true });
    const loaded = { type: 'original', config: {} };
    fixture.select(suspended);
    assert.equal(fixture.suspendedOriginalState(view, loaded), loaded, 'a real presentation always passes through');
    fixture.select({ sender: view.sender, phase: 'failed', suspendedByHost: true });
    assert.equal(fixture.suspendedOriginalState(view, null), null);
    fixture.select({ sender: view.sender, phase: 'suspended', suspendedByHost: false, suspendedByVisibility: false });
    assert.equal(fixture.suspendedOriginalState(view, null), null, 'a real native failure must still clear the page');
    fixture.select({ sender: {}, phase: 'suspended', suspendedByHost: true });
    assert.equal(fixture.suspendedOriginalState(view, null), null, 'another page never inherits the hold');
    fixture.select(undefined);
    assert.equal(fixture.suspendedOriginalState(view, null), null);
    assert.match(source, /reconcileEffective\(sender, loaded, installation, account\);\s+return suspendedOriginalState\(view, loaded\);/);
});

// Opens an original that halts itself, the way the native source does once it is running.
// 打开一个能自行暂停的原版壁纸，与原生源运行后的行为一致。
async function playing(fixture, load = fixture.load) {
    const reading = load();
    const record = fixture.current;
    record.originalPlayback = { pausable: true };
    fixture.observed.pending.at(-1).deferred.resolve(true);
    assert.equal((await reading)?.type, 'original');
    assert.equal(record.phase, 'open');
    return record;
}
function leave(fixture) {
    fixture.observed.visible = false;
    fixture.window.emit('minimize');
}
function comeBack(fixture) {
    fixture.observed.visible = true;
    for (const event of ['restore', 'show', 'focus']) fixture.window.emit(event);
}

for (const code of ['ORIGINAL_NATIVE_PAUSE', 'ORIGINAL_NATIVE_DEVICE_LOST', 'ORIGINAL_NATIVE_WORKBENCH']) {
    test(code + ' reported after the window is back asks for exactly one reopen once the cooldown is over', async () => {
        for (const played of [0, 60_000]) {
            const fixture = reopenHarness();
            const { observed, build, load, advance } = fixture;
            const record = await playing(fixture);
            advance(played);
            leave(fixture);
            comeBack(fixture);
            assert.equal(record.phase, 'open', 'a normal departure keeps the playback');
            assert.deepEqual(observed.notified, []);
            build.settleEffective(record, { code });
            assert.equal(record.phase, 'suspended');
            assert.equal(observed.closeOptions[0].preserveFreeze, false, 'a failure is not treated as a normal departure');
            advance(1900);
            assert.deepEqual(observed.notified, [], 'nothing is asked for inside the cooldown');
            advance(200);
            assert.equal(observed.notified.length, 1);
            void load();
            assert.equal(record.openingGeneration, 2, 'the refresh is accepted at once');
            advance(600_000);
            assert.equal(observed.notified.length, 1, 'only one refresh is sent');
            assert.equal(observed.timers.size, 0);
        }
    });
}

test('a device lost without any window event is reopened too', async () => {
    const fixture = reopenHarness();
    const record = await playing(fixture);
    fixture.build.settleEffective(record, { code: 'ORIGINAL_NATIVE_DEVICE_LOST' });
    fixture.advance(2100);
    assert.equal(fixture.observed.notified.length, 1);
});

test('a window that is hidden, or hidden again, is left to its own return event', async () => {
    for (const again of [false, true]) {
        const fixture = reopenHarness();
        const { observed, build, load, advance } = fixture;
        const record = await playing(fixture);
        leave(fixture);
        if (again) comeBack(fixture);
        build.settleEffective(record, { code: 'ORIGINAL_NATIVE_PAUSE' });
        assert.equal(observed.timers.size, again ? 1 : 0);
        if (again) leave(fixture);
        advance(600_000);
        assert.deepEqual(observed.notified, [], 'nothing is asked for while the window is hidden');
        assert.equal(await load(), null);
        assert.equal(record.openingGeneration, 1);
        comeBack(fixture);
        assert.equal(observed.notified.length, 3, 'its return is enough on its own');
        void load();
        void load();
        assert.equal(record.openingGeneration, 2, 'repeated refreshes share one reopen');
        assert.equal(observed.pending.length, 2);
    }
});

test('a window event ahead of the pending reopen replaces it', async () => {
    const fixture = reopenHarness();
    const { observed, window, build, load, advance } = fixture;
    const record = await playing(fixture);
    advance(10_000);
    build.settleEffective(record, { code: 'ORIGINAL_NATIVE_DEVICE_LOST' });
    window.emit('focus');
    assert.equal(observed.notified.length, 1);
    void load();
    assert.equal(record.openingGeneration, 2);
    assert.equal(observed.timers.size, 0, 'the pending reopen is dropped');
    advance(600_000);
    assert.equal(observed.notified.length, 1);
});

test('a source that keeps failing stops after two attempts of its own until one has played for a while', async () => {
    const fixture = reopenHarness();
    const { observed, window, build, advance } = fixture;
    const lose = async played => {
        const record = await playing(fixture);
        advance(played);
        build.settleEffective(record, { code: 'ORIGINAL_NATIVE_DEVICE_LOST' });
        const before = observed.notified.length;
        advance(3000);
        return observed.notified.length - before;
    };
    assert.equal(await lose(10_000), 1);
    assert.equal(await lose(60_000), 1);
    assert.equal(await lose(60_000), 0, 'the third loss in a row is left alone');
    advance(24 * 3600_000);
    assert.equal(observed.notified.length, 2, 'time alone never starts another attempt');
    window.emit('focus');
    assert.equal(observed.notified.length, 3, 'a real window event may still ask for one');
    assert.equal(await lose(60_000), 0, 'which does not refill the attempts');
    window.emit('focus');
    assert.equal(await lose(5 * 60_000), 1, 'a source that played for a while starts afresh');
});

test('a reopen that fails while starting spends the same attempts', async () => {
    const fixture = reopenHarness();
    const { observed, build, load, advance } = fixture;
    const record = await playing(fixture);
    build.settleEffective(record, { code: 'ORIGINAL_NATIVE_DEVICE_LOST' });
    for (const attempt of [1, 2]) {
        advance(3000);
        assert.equal(observed.notified.length, attempt);
        void load();
        assert.equal(record.phase, 'opening');
        advance(500);
        build.settleEffective(record, { code: 'ORIGINAL_NATIVE_DEVICE_LOST' });
    }
    advance(600_000);
    assert.equal(observed.notified.length, 2);
    assert.equal(observed.pending.length, 3);
    assert.equal(record.phase, 'suspended');
});

test('a process that could not be resumed is final, also after a pending reopen', async () => {
    const fixture = reopenHarness();
    const { observed, build, load, advance } = fixture;
    const record = await playing(fixture);
    build.settleEffective(record, { code: 'ORIGINAL_NATIVE_DEVICE_LOST' });
    build.settleEffective(record, { code: 'ORIGINAL_NATIVE_PROCESS' });
    advance(600_000);
    comeBack(fixture);
    assert.deepEqual(observed.notified, []);
    assert.equal(record.phase, 'failed');
    assert.equal(await load(), null);
    assert.equal(record.openingGeneration, 1);
});
