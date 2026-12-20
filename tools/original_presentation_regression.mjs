import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const plugin = require('../plugins/wallpaper-engine/index.js');
const runtime = plugin.getPreloadRuntime({ shared: { bakedWallpaper: { type: 'image', dataUrl: 'data:image/png;base64,AAAA', config: {} } } });

// The page script is a string, so the two original-frame functions are cut out of it and run against a scripted page.
// 页面脚本是字符串，所以把两个原版帧函数切出来，放进可编排的页面替身里运行。
function cut(name, next) {
    const start = runtime.indexOf('function ' + name);
    const end = runtime.indexOf(next, start);
    assert.ok(start >= 0 && end > start, name + ' must exist in the page script');
    return runtime.slice(start, end);
}

function page({ drawable = () => true, hidden = () => false, accept = () => true } = {}) {
    let now = 0;
    let frameCallbacks = [];
    const timers = [];
    const sent = [];
    const target = { drawn: true, operationId: 'operation', nonce: 'nonce', presented: false, canvas: { width: 64, height: 32 }, host: {} };
    const scope = {
        PRESENTED_MS: 1000, PRESENTED_FRAMES: 12, PRESENTED_POLL_MS: 250,
        originalRun: undefined, originalTarget: target, currentWp: null, presentationCheck: null,
        document: { get hidden() { return hidden(); } },
        window: { innerWidth: 1280, innerHeight: 720 },
        browserHole: () => false,
        drawableMedia: () => drawable(),
        requestAnimationFrame: callback => frameCallbacks.push(callback),
        setTimeout: (callback, delay) => timers.push({ callback, delay }),
        console: { warn() {} },
        wallpaperIpc: { async invoke(...request) { sent.push(request.slice(1)); return accept(); } },
        renderOriginalFrame: () => true,
        applyWallpaperLayerStyle() {}, mountScrim() {}
    };
    runInNewContext(cut('confirmOriginalPresented', 'function rejectOriginalReceiver') +
        '\nthis.confirm = confirmOriginalPresented; this.visibility = updatePresentationVisibility;', scope);
    return {
        target, sent, timers, scope,
        start: () => scope.confirm(target),
        visibility: () => scope.visibility(),
        skip: milliseconds => { now += milliseconds; },
        // One animation frame every 16 ms; each frame may also deliver one new original frame.
        // 每 16 毫秒一个动画帧；每帧可同时送达一个原版新帧。
        async run(milliseconds, { deliver = true } = {}) {
            for (const end = now + milliseconds; now < end; now += 16) {
                const callbacks = frameCallbacks;
                frameCallbacks = [];
                for (const callback of callbacks) callback(now);
                await Promise.resolve();
            }
        },
        takeFrames() { const callbacks = frameCallbacks; frameCallbacks = []; return callbacks; },
        pending: () => frameCallbacks.length
    };
}

test('an original wallpaper is reported presented after a second of drawable frames, even when the scene is static', async () => {
    const fixture = page();
    fixture.start();
    // A static Scene delivers one frame and then nothing, so the page counts time and animation frames, not new sequences.
    // 静态 Scene 只交付一帧就不再有新帧，所以页面按时间和动画帧计数，而不是按新序号。
    await fixture.run(900, { deliver: false });
    assert.deepEqual(fixture.sent, [], 'less than a second of frames cannot confirm');
    await fixture.run(200, { deliver: false });
    assert.deepEqual(fixture.sent, [['operation', 'nonce', 'original-presented']]);
    assert.equal(fixture.target.presented, true);
    await fixture.run(500, { deliver: false });
    assert.equal(fixture.sent.length, 1, 'a confirmed target is not reported twice');
});

test('fewer than twelve animation frames cannot confirm however much time passes', async () => {
    const fixture = page();
    fixture.start();
    // Sparse frames: one animation frame every 200 ms gives only 6 frames in 1.2 s.
    // 稀疏帧：每 200 毫秒一个动画帧，1.2 秒内只有 6 帧。
    for (let at = 0; at < 1200; at += 200) {
        const callbacks = fixture.takeFrames();
        for (const callback of callbacks) callback(at);
        await Promise.resolve();
    }
    assert.deepEqual(fixture.sent, []);
});

test('a layer that stops being drawable restarts the window and never reports a failure', async () => {
    let drawable = true;
    const fixture = page({ drawable: () => drawable });
    fixture.start();
    await fixture.run(800);
    drawable = false;
    await fixture.run(1500);
    assert.deepEqual(fixture.sent, []);
    drawable = true;
    await fixture.run(900);
    assert.deepEqual(fixture.sent, [], 'the window restarts from zero once the layer is drawable again');
    await fixture.run(200);
    assert.deepEqual(fixture.sent, [['operation', 'nonce', 'original-presented']]);
    assert.ok(fixture.sent.every(([, , status]) => status !== 'failed'));
});

test('a hidden or browser-hole page polls slowly and resumes counting from zero', async () => {
    let hidden = true;
    const fixture = page({ hidden: () => hidden });
    fixture.start();
    await fixture.run(2000);
    assert.deepEqual(fixture.sent, []);
    assert.ok(fixture.timers.length > 0 && fixture.timers.every(timer => timer.delay === 250), 'a suspended page waits instead of spinning');
    hidden = false;
    for (const { callback } of fixture.timers.splice(0)) callback();
    await fixture.run(900);
    assert.deepEqual(fixture.sent, []);
    await fixture.run(200);
    assert.equal(fixture.sent.length, 1);
});

test('an original restarts after a hidden interval with zero animation callbacks or new textures', async () => {
    let hidden = false;
    const fixture = page({ hidden: () => hidden });
    fixture.start();
    await fixture.run(176);
    hidden = true;
    fixture.visibility();
    fixture.skip(1500);
    hidden = false;
    fixture.visibility();
    await fixture.run(900);
    assert.deepEqual(fixture.sent, []);
    await fixture.run(200);
    assert.deepEqual(fixture.sent, [['operation', 'nonce', 'original-presented']]);
});

for (const type of ['image', 'video']) {
    test(type + ' must collect a new window of visible frames after all hidden callbacks stop', async () => {
        let hidden = false;
        let animations = [];
        let decodedFrames = [];
        const sent = [];
        const url = 'media';
        const wp = { type, dataUrl: url, videoUrl: url, presentation: {} };
        const media = {
            currentSrc: url, naturalWidth: 64, naturalHeight: 32, videoWidth: 64, videoHeight: 32, readyState: 2,
            decode: async () => {}, addEventListener() {},
            requestVideoFrameCallback: callback => decodedFrames.push(callback)
        };
        const scope = {
            PRESENTED_MS: 1000, PRESENTED_FRAMES: 12, PRESENTED_POLL_MS: 250,
            presentationCheck: null, currentWp: wp, originalTarget: null, originalRun: null,
            imageEl: media, videoEl: media, imageHost: {}, videoHost: {},
            document: { body: {}, get hidden() { return hidden; } },
            window: { innerWidth: 1280, innerHeight: 720 },
            browserHole: () => false, drawableMedia: () => true, hasDecodedPixels: () => true,
            reportPresentation: async (_wp, status) => { sent.push(status); return true; },
            requestAnimationFrame: callback => animations.push(callback),
            setTimeout: () => assert.fail('no retry should be needed')
        };
        runInNewContext(cut('checkPresentation', 'function dropPausedOriginal') +
            cut('updatePresentationVisibility', 'function rejectOriginalReceiver') +
            '\nthis.visibility = updatePresentationVisibility;', scope);
        const frames = async (start, end) => {
            for (let now = start; now < end; now += 16) {
                const ready = [...animations, ...decodedFrames];
                animations = [];
                decodedFrames = [];
                for (const callback of ready) callback(now, { presentedFrames: now });
                await Promise.resolve();
            }
        };

        scope.visibility();
        await frames(0, 256);
        assert.deepEqual(sent, ['media-ready']);
        hidden = true;
        scope.visibility();
        hidden = false;
        scope.visibility();
        await frames(1600, 2500);
        assert.deepEqual(sent, ['media-ready', 'media-ready']);

        await frames(2500, 2700);
        assert.deepEqual(sent, ['media-ready', 'media-ready', 'media-presented']);
    });
}

test('a rejected confirmation is retried, and a superseded run stops', async () => {
    let accepted = false;
    const fixture = page({ accept: () => accepted });
    fixture.start();
    await fixture.run(1200);
    assert.equal(fixture.sent.length, 1);
    assert.equal(fixture.target.presented, false);
    const [retry] = fixture.timers.splice(0);
    assert.equal(retry.delay, 250);
    accepted = true;
    retry.callback();
    await fixture.run(1200);
    assert.equal(fixture.sent.length, 2);
    assert.equal(fixture.target.presented, true);

    const replaced = page();
    replaced.start();
    await replaced.run(400);
    replaced.scope.confirm(replaced.target);
    await replaced.run(1200);
    assert.equal(replaced.sent.length, 1, 'only the newest observation reports');
});

test('the first drawn original frame starts the confirmation once', async () => {
    const received = cut('receiveOriginalTexture', 'function confirmOriginalPresented');
    const calls = [];
    let pauses = 0;
    const markers = [];
    const target = { drawn: false, wp: {}, canvas: { style: { filter: '' } },
        host: { setAttribute: (...args) => markers.push(args) } };
    const scope = {
        originalTarget: target, pausedOriginal: null, dropPausedOriginal: () => false,
        videoEl: { pause: () => pauses++ }, renderOriginalFrame: () => true, document: { hidden: false }, browserHole: () => false,
        applyWallpaperLayerStyle() {}, mountScrim() {}, confirmOriginalPresented: value => calls.push(value),
        console: { warn() {} }
    };
    runInNewContext(received + '\nthis.receive = receiveOriginalTexture;', scope);
    await scope.receive({ importedSharedTexture: {} }, { operationId: 'o', nonce: 'n', sequence: 1 });
    await scope.receive({ importedSharedTexture: {} }, { operationId: 'o', nonce: 'n', sequence: 2 });
    assert.deepEqual(calls, [target], 'the confirmation starts once, at the first drawn frame');
    assert.equal(pauses, 1, 'the covered video is paused once');
    assert.deepEqual(markers, [['data-ag-wallpaper-drawn', '']]);
    const skipped = { drawn: false, wp: {}, canvas: { style: { filter: '' } } };
    scope.originalTarget = skipped;
    scope.renderOriginalFrame = () => false;
    await scope.receive({ importedSharedTexture: {} }, { operationId: 'o', nonce: 'n', sequence: 2 });
    assert.equal(calls.length, 1, 'a replayed or suspended frame never starts a confirmation');
});

test('the original frame canvas is opaque so a scene colour never blends with the page behind it', () => {
    const show = cut('showOriginalWallpaper', 'let lastAppliedWp');
    const contexts = [];
    const canvas = { width: 0, height: 0, style: {}, getContext: (...request) => { contexts.push(request); return {}; } };
    const scope = {
        originalTarget: null, originalTextureReceiverInstalled: true,
        document: { createElement: () => canvas }, clearOriginalWallpaper() {}, wallpaperArtFilter: () => '',
        createMediaHost: () => ({}), reportBrowserHole() {}, receiveOriginalTexture() {},
        rejectOriginalReceiver: (_operation, _nonce, error) => { throw error; },
        wallpaperIpc: { invoke: async () => true }, console: { warn() {} }
    };
    runInNewContext(show + '\nthis.show = showOriginalWallpaper;', scope);
    scope.show({ presentation: { operationId: 'o', nonce: 'n' }, config: {} }, { setSharedTextureReceiver() {} });
    // The page script runs in its own realm, so the recorded request is compared by value.
    // 页面脚本运行在独立的 realm，记录到的请求按值比较。
    assert.deepEqual(JSON.parse(JSON.stringify(contexts)), [['2d', { alpha: false }]]);
});

test('original frames overwrite the full backing store in a single draw after resizing', () => {
    const { renderOriginalFrame } = require('../plugins/wallpaper-engine/original_renderer');
    const calls = [];
    const context = {
        globalCompositeOperation: 'source-over',
        drawImage(_frame, x, y, width, height) {
            calls.push(['draw', this.globalCompositeOperation, x, y, width, height]);
        }
    };
    const canvas = {
        width: 0,
        set height(value) {
            this.lastHeight = value;
            context.globalCompositeOperation = 'source-over';
        },
        get height() { return this.lastHeight; }
    };
    const target = { canvas, context, operationId: 'id', nonce: 'nonce', sequence: 0 };
    for (const [sequence, width, height] of [[1, 8, 4], [2, 8, 4], [3, 10, 5]]) {
        const texture = {
            getVideoFrame: () => ({ displayWidth: width, displayHeight: height, close: () => calls.push('close') }),
            release: () => calls.push('release')
        };
        assert.equal(renderOriginalFrame(target, { operationId: 'id', nonce: 'nonce', sequence }, texture, false), true);
        assert.deepEqual(calls.splice(0), [['draw', 'copy', 0, 0, width, height], 'close', 'release']);
        assert.equal(target.sequence, sequence);
    }
});

test('a covered last-good video resumes only when its original overlay is removed', () => {
    const resumeAt = runtime.indexOf('const resumeVideo = () =>');
    const resumeEnd = runtime.indexOf('function updateVideoStatus', resumeAt);
    assert.ok(resumeAt >= 0 && resumeEnd > resumeAt);
    let plays = 0;
    let removes = 0;
    const scope = {
        originalTarget: { drawn: true, operationId: 'current', nonce: 'n', canvas: {},
            host: { remove: () => removes++ } },
        pendingVideo: null, pausedOriginal: null, originalRun: null, dropPausedOriginal: () => false,
        document: { hidden: false },
        videoEl: { paused: true, play: async () => { plays++; } }
    };
    runInNewContext(runtime.slice(resumeAt, resumeEnd) +
        cut('clearOriginalWallpaper', 'async function receiveOriginalTexture') +
        '\nthis.resume = resumeVideo; this.clear = clearOriginalWallpaper;', scope);
    scope.resume();
    scope.clear('superseded', 'n');
    assert.equal(plays, 0);
    assert.equal(removes, 0);
    scope.clear('current', 'n');
    assert.equal(removes, 1);
    assert.equal(plays, 1);
});

test('a playing candidate keeps the same player and current time through steady refresh', async () => {
    const url = 'fixture-video';
    const wp = { type: 'video', videoUrl: url, videoPlaybackId: 'fixture-id' };
    const candidate = { ...wp, presentation: { operationId: 'operation', nonce: 'nonce' } };
    const player = {
        isConnected: true, currentTime: 37.25, paused: false, style: {},
        getAttribute: () => url,
        set src(value) { this.sourceChanged = value; this.currentTime = 0; },
        pause() { this.paused = true; }
    };
    const errors = [];
    const rejectCall = () => assert.fail('steady refresh must keep the existing player and source');
    const scope = {
        currentWp: candidate, lastAppliedWp: candidate, videoEl: player, pendingVideo: null, generation: 0,
        presentationCheck: candidate, document: { body: {}, readyState: 'complete' },
        discardPendingVideo: () => false, clearOriginalWallpaper() {},
        stageVideo: rejectCall, unmountVideo: rejectCall, createVideoPlayer: rejectCall,
        reportBrowserHole() {}, mountScrim() {}, unmountImage() {}, checkPresentation() {},
        applyWallpaperLayerStyle() {}, wallpaperArtFilter: () => '', bus: { emit() {} },
        ipc: { invoke: async () => wp }, console: { warn: (...args) => errors.push(args), error: (...args) => errors.push(args) }
    };
    const refreshStart = runtime.indexOf('        const refresh = () => {');
    const refreshEnd = runtime.indexOf('        const retryVisible', refreshStart);
    runInNewContext(cut('mountVideo', 'async function reportPresentation') +
        cut('applyWallpaper(', '\n    applyWallpaper(currentWp);') +
        runtime.slice(refreshStart, refreshEnd) + '\nrefresh();', scope);
    await new Promise(setImmediate);
    assert.deepEqual(errors, []);
    assert.equal(scope.currentWp, wp);
    assert.equal(scope.videoEl, player);
    assert.equal(player.sourceChanged, undefined);
    assert.equal(player.currentTime, 37.25);
    assert.equal(player.paused, false);
});
