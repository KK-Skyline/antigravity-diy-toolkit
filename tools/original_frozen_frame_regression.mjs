import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

// Exercise the actual injected renderer text with native frame objects replaced by a deterministic fixture.
// 用确定性夹具执行真正注入渲染器的文本，核对暂停时保留的最后一帧及换帧顺序。
const require = createRequire(import.meta.url);
const plugin = require('../plugins/wallpaper-engine/index.js');
const runtime = plugin.getPreloadRuntime({ isV2: true, shared: {} });
const begin = runtime.indexOf('    let originalTarget;');
const end = runtime.indexOf('    let lastAppliedWp = null;', begin);
assert.ok(begin >= 0 && end > begin, 'renderer must keep the original-frame lifecycle together');
const lifecycle = runtime.slice(begin, end).replace(
    /    const renderOriginalFrame = function renderOriginalFrame[\s\S]*?(?=\n    function rgb2hsl)/,
    '    const renderOriginalFrame = frameRenderStub;'
)
    .replace('applyWallpaperLayerStyle(target.wp, target.canvas.style.filter);', 'applyStub(target.wp, target.canvas.style.filter);')
    .replace('mountScrim();', 'mountStub();')
    .replace('confirmOriginalPresented(target);', 'confirmStub(target);');

function target(id, drawn = false) {
    return {
        wp: { type: 'original' }, operationId: `op-${id}`, nonce: `nonce-${id}`,
        canvas: { width: 640, height: 360, style: {} },
        context: {}, drawn, presented: false, sequence: 0,
        host: {
            removed: 0, attributes: {},
            remove() { this.removed++; },
            setAttribute(key, value = '') { this.attributes[key] = value; }
        }
    };
}

function harness() {
    const sandbox = {
        frameRenderStub: () => true, applyStub: () => {}, mountStub: () => {}, confirmStub: () => {},
        document: { hidden: false, body: { getAttribute: () => null } },
        setTimeout, requestAnimationFrame: () => 0, performance, console
    };
    vm.createContext(sandbox);
    vm.runInContext(`
        let pauseCount = 0;
        ${lifecycle}
        videoEl = { pause() { pauseCount++; } };
        globalThis.__rendererFixture = {
            get originalTarget() { return originalTarget; },
            setOriginalTarget(target) { originalTarget = target; },
            get pausedOriginal() { return pausedOriginal; },
            get pauseCount() { return pauseCount; },
            clearOriginalWallpaper, receiveOriginalTexture, dropPausedOriginal
        };
    `, sandbox);
    return sandbox.__rendererFixture;
}

test('revoked active frame freezes its painted canvas and keeps it connected while native playback closes', () => {
    const renderer = harness();
    const first = target('a', true);
    renderer.setOriginalTarget(first);
    renderer.clearOriginalWallpaper('op-a', 'nonce-a', { preserveDrawn: true });
    assert.equal(renderer.originalTarget, null);
    assert.equal(renderer.pausedOriginal.host, first.host);
    assert.equal(first.host.removed, 0);
    assert.equal(first.host.attributes['data-ag-wallpaper-paused'], '');
    assert.equal(first.canvas.width, 640);
    assert.equal(first.canvas.height, 360);
    assert.equal(renderer.pauseCount, 0, 'retained frame must not autoplay or switch to the video fallback');
});

test('first painted frame of the reopened source replaces the frozen frame and resumes native presentation', async () => {
    const renderer = harness();
    const first = target('a', true);
    const next = target('b');
    renderer.setOriginalTarget(first);
    renderer.clearOriginalWallpaper('op-a', 'nonce-a', { preserveDrawn: true });
    renderer.setOriginalTarget(next);
    await renderer.receiveOriginalTexture({ importedSharedTexture: {} }, { operationId: 'op-b', nonce: 'nonce-b' });
    assert.equal(next.drawn, true);
    assert.equal(next.canvas.style.visibility, 'visible');
    assert.equal(next.host.attributes['data-ag-wallpaper-drawn'], '');
    assert.equal(renderer.pausedOriginal, null);
    assert.equal(first.host.removed, 1);
    assert.equal(first.canvas.width, 0);
    assert.equal(renderer.pauseCount, 1);
});

test('closing an undrawn restarted source keeps the previous frozen frame instead of dropping both', () => {
    const renderer = harness();
    const first = target('a', true);
    const next = target('b');
    renderer.setOriginalTarget(first);
    renderer.clearOriginalWallpaper('op-a', 'nonce-a', { preserveDrawn: true });
    renderer.setOriginalTarget(next);
    renderer.clearOriginalWallpaper('op-b', 'nonce-b', { preserveDrawn: true });
    assert.equal(renderer.originalTarget, null);
    assert.equal(renderer.pausedOriginal.host, first.host);
    assert.equal(first.host.removed, 0);
    assert.equal(first.canvas.width, 640);
    assert.equal(next.host.removed, 1);
    assert.equal(renderer.pauseCount, 0);
});

test('real failures and unrelated nonces do not replace or freeze the active source', () => {
    const renderer = harness();
    const first = target('a', true);
    const next = target('b', true);
    renderer.setOriginalTarget(first);
    renderer.clearOriginalWallpaper('op-a', 'wrong-nonce', { preserveDrawn: true });
    assert.equal(renderer.originalTarget, first);
    assert.equal(renderer.pausedOriginal, undefined);
    renderer.clearOriginalWallpaper('op-a', 'nonce-a');
    assert.equal(renderer.originalTarget, null);
    assert.equal(renderer.pausedOriginal, null);
    assert.equal(first.host.removed, 1);
    renderer.setOriginalTarget(next);
    renderer.clearOriginalWallpaper('op-b', 'nonce-b', { preserveDrawn: true });
    assert.equal(renderer.pausedOriginal.host, next.host);
});

test('the injected receiver connects the new frame before releasing the old one and observes paused hosts for browser holes', () => {
    const drawn = runtime.indexOf("target.host.setAttribute('data-ag-wallpaper-drawn', '')");
    const release = runtime.indexOf('dropPausedOriginal();', drawn);
    const pause = runtime.indexOf('videoEl?.pause();', drawn);
    assert.ok(drawn > 0 && release > drawn && pause > release, 'new canvas becomes visible before frozen fallback is released');
    assert.match(runtime, /scrimHost, originalTarget\?\.host, pausedOriginal\?\.host\]/);
    assert.match(runtime, /wallpaper-original-revoked', \(_event, operationId, nonce, preserve\)/);
    assert.match(runtime, /preserve === true \? \{ preserveDrawn: true \}/);
});

// Exercise the injected refresh path in the same lifecycle so a host-away state response cannot discard the freeze.
// 用同一份生命周期执行真正注入的 refresh，核对宿主离场挂起时的状态响应不会丢掉冻结帧。
const refreshBegin = runtime.indexOf('        const refresh = () => {');
const refreshEnd = runtime.indexOf('        const retryVisible', refreshBegin);
assert.ok(refreshBegin >= 0 && refreshEnd > refreshBegin, 'renderer must keep the wallpaper refresh handler together');
const refreshText = runtime.slice(refreshBegin, refreshEnd);

function refreshHarness() {
    const sandbox = {
        frameRenderStub: () => true, applyStub: () => {}, mountStub: () => {}, confirmStub: () => {},
        document: { readyState: 'complete', hidden: false, body: { getAttribute: () => null }, addEventListener() {} },
        setTimeout, requestAnimationFrame: () => 0, performance, console,
        clearCalls: 0, shown: []
    };
    vm.createContext(sandbox);
    vm.runInContext(`
        let pauseCount = 0;
        ${lifecycle}
        videoEl = { pause() { pauseCount++; } };
        let generation = 0;
        let currentWp = null;
        let presentationCheck = null;
        const sharedTexture = {};
        let nextResponse = null;
        const discardPendingVideo = () => false;
        const applyWallpaper = () => {};
        const ipc = { invoke: async channel => nextResponse };
        function clearWallpaper() { clearCalls++; clearOriginalWallpaper(); }
        ${refreshText}
        showOriginalWallpaper = (wp) => { shown.push(wp); };
        globalThis.__rendererFixture = {
            get originalTarget() { return originalTarget; },
            setOriginalTarget(target) { originalTarget = target; },
            get pausedOriginal() { return pausedOriginal; },
            get clearCalls() { return clearCalls; },
            get shown() { return shown; },
            clearOriginalWallpaper,
            reload() { refresh(); },
            respond(value) { nextResponse = value; }
        };
    `, sandbox);
    return sandbox.__rendererFixture;
}

const settleRefresh = () => new Promise(resolve => setTimeout(resolve, 0));

test('a host-away suspended original keeps its frozen frame through a state refresh until a real presentation arrives', async () => {
    const renderer = refreshHarness();
    const first = target('a', true);
    renderer.setOriginalTarget(first);
    renderer.clearOriginalWallpaper('op-a', 'nonce-a', { preserveDrawn: true });
    assert.equal(renderer.pausedOriginal.host, first.host);
    renderer.respond({ type: 'original', suspended: true });
    renderer.reload();
    await settleRefresh();
    assert.equal(renderer.originalTarget, null);
    assert.equal(renderer.pausedOriginal.host, first.host, 'the state refresh must not clear the frozen frame');
    assert.equal(first.host.removed, 0);
    assert.equal(first.canvas.width, 640);
    assert.equal(renderer.clearCalls, 0);
    assert.equal(renderer.shown.length, 0, 'a suspended hold carries no presentation to show yet');
    renderer.respond({ type: 'original', config: {}, presentation: { operationId: 'op-a', nonce: 'nonce-b' } });
    renderer.reload();
    await settleRefresh();
    assert.equal(renderer.shown.length, 1);
    assert.equal(renderer.shown[0].presentation.nonce, 'nonce-b');
    assert.equal(renderer.pausedOriginal.host, first.host, 'the old frame stays until the new source paints its first frame');
});

test('a state refresh without any wallpaper still clears the frozen frame', async () => {
    const renderer = refreshHarness();
    const first = target('a', true);
    renderer.setOriginalTarget(first);
    renderer.clearOriginalWallpaper('op-a', 'nonce-a', { preserveDrawn: true });
    renderer.respond(null);
    renderer.reload();
    await settleRefresh();
    assert.equal(renderer.pausedOriginal, null);
    assert.equal(first.host.removed, 1);
    assert.ok(renderer.clearCalls >= 1);
});

test('the injected refresh checks the suspended hold before it could show or clear an original', () => {
    assert.match(runtime,
        /if \(wp\?\.type === 'original'\) \{\s+(?:\/\/[^\n]*\n\s+)*if \(wp\.suspended\) return;\s+if \(discardPendingVideo\(\)\) resumeVideo\(\);\s+showOriginalWallpaper\(wp, sharedTexture\);\s+return;\s+\}\s+clearOriginalWallpaper\(\);/);
});
