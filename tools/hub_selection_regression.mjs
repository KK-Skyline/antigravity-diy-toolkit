import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import locales from '../hub_i18n.js';

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const stage = source('design/hub-redesign/b-select.js');
const kit = source('design/hub-redesign/shared/kit.js');
const hub = source('hub.js');
const noop = () => {};
const slice = (text, start, end) => {
  const a = text.indexOf(start);
  const b = text.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return text.slice(a, b).replace(/\bexport /g, '');
};
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const vmFixture = globals => {
  const table = locales.HUB_LOCALES['zh-CN'];
  const ctx = vm.createContext({ t: key => table[key], HubI18n: { has: key => Object.hasOwn(table, key) }, ...globals });
  return code => vm.runInContext(code, ctx);
};

function stageFixture(locale = 'zh-CN') {
  const scene = { id: 'A', title: 'Scene', type: 'scene' };
  const video = { id: 'B', title: 'Video', type: 'video', hasPreview: false };
  const calls = [], toasts = [], textures = [];
  const panel = { redraw: noop };
  const search = { clear() { this.onInput(''); }, show: noop };
  const run = vmFixture({
    t: key => locales.HUB_LOCALES[locale][key],
    all: [scene, video], pool: [], cards: [], mode: 'browse', filter: 'all', query: '', seed: 1,
    focus: 0, focusF: 0, rig: null, editorItem: null, activeId: null, rigT: 0,
    applicationBusy: false, applicationWatch: null, AbortController,
    params: {}, defaultParams: () => ({ opacity: 68 }), matches: (item, query) => item.title.includes(query),
    shuffle: items => items, syncCards() {
      run('cards = pool.map(item => ({ item, mat: { uniforms: { map: { value: item.hasPreview === false ? null : item.id } } } }))');
    },
    dropCard: noop, onFocusChange: noop, hint: panel, topPanel: panel, sidePanel: panel, titlePanel: panel, search,
    createEditorPreview: () => ({ mat: { dispose: noop } }), scene: { add: noop, remove: noop },
    setLook: noop, setWallpaper: (mat, id) => { mat.id = id; },
    previewTexture: async id => (textures.push(id), id), toast: { show: text => toasts.push(text) },
    async applyWallpaper(id, params) {
      calls.push([id, params.opacity]);
      return { success: true, activeId: id };
    },
  });
  run(slice(stage, 'function rebuildPool()', '// ---------- cards ----------') +
    slice(stage, 'function buildCards()', 'function syncCards()') +
    slice(stage, 'function enter()', '// ---------- HUD ----------') +
    slice(stage, '\nsearch = createCanvasSearch', '// ---------- input ----------')
      .replace('createCanvasSearch(stage,', 'Object.assign(search,'));
  return { run, calls, toasts, textures };
}

test('A5 an expired session is shown in the selected language during polling', async () => {
  for (const locale of ['zh-CN', 'zh-TW', 'en']) {
    const { run, toasts } = stageFixture(locale);
    await run(`trackApplication(async () => {
      throw Object.assign(new Error('expired'), { code: 'HUB_SESSION_REQUIRED' });
    })`);
    assert.equal(toasts.at(-1), locales.HUB_LOCALES[locale]['error.HUB_SESSION_REQUIRED']);
  }
});

test('A5 a replacement application can start while a prepared operation is watched', async () => {
  const { run, toasts } = stageFixture();
  let finishOld;
  const oldWatch = new Promise(resolve => { finishOld = resolve; });
  run('globalThis.oldWatch = undefined');
  run('value => { oldWatch = value; }')(oldWatch);
  const restore = run(`trackApplication((progress, signal) => {
    globalThis.oldSignal = signal;
    progress('手动启动', { status: 'prepared' });
    return oldWatch;
  })`);
  assert.equal(run('applicationBusy'), false);
  await run("setFilter('video'); enter(); doApply()");
  assert.equal(run('oldSignal.aborted'), true);
  assert.equal(run('activeId'), 'B');
  finishOld({ activeId: 'A', message: 'stale' });
  await restore;
  assert.equal(run('activeId'), 'B');
  assert.ok(!toasts.includes('stale'));
});

test('A1 mouse filter and search exit editing and never submit a different resource', async () => {
  const { run, calls, textures } = stageFixture();
  run("setFilter('scene'); enter(); params.opacity = 32");
  assert.equal(run('rig.mat.id'), 'A');
  await run('doApply()');
  run("setFilter('video')");
  assert.equal(run('mode'), 'browse');
  await run('doApply()');
  run("enter(); params.opacity = 52; search.onInput('missing')");
  assert.equal(run('cards.length'), 0);
  await run('doApply()');
  run("setFilter('scene'); enter()");
  await run('doApply()');
  run('showSearch()');
  assert.equal(run('rig'), null);
  await run('doApply()');
  run("setFilter('video'); enter()");
  assert.equal(run('rig.mat.id'), null);
  await run('doApply()');
  assert.deepEqual(calls, [['A', 32], ['A', 68], ['B', 68]]);
  assert.deepEqual(textures, ['A', 'A']);
});

test('A2 config responses, close and pending apply are scoped to the current inspector', async () => {
  const requests = [], toasts = [], elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) {
      const classes = new Set(['translate-x-full']);
      elements.set(id, { dataset: {}, value: 100,
        classList: { add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key) } });
    }
    return elements.get(id);
  };
  const run = vmFixture({
    allWallpapers: ['A', 'B'].map(id => ({ id, resourceId: id, title: id })), activeResourceId: 'A',
    selectedWp: null, inspectorRevision: 0, inspectorReady: false, submittingApplication: false,
    applicationRevision: 0, statusTimer: 0, watchedApplication: null,
    changedSources: new Set(), drawerPreview: null,
    window: { HubI18n: { apply: noop } }, document: { getElementById, querySelectorAll: () => [] },
    wallpaperTypeKey: noop, clearPreview: noop, schedulePreviews: noop, updatePreview: noop, clearTimeout: noop,
    console: { warn: noop }, showToast: text => toasts.push(text), t: key => key,
    watchOperation: payload => payload, showApplicationStatus: noop,
    acceptApplicationSnapshot: () => false, restoreApplicationStatus: noop, applicationError: noop,
    authenticatedFetch: (url, options) => new Promise(resolve => requests.push({ url, options, resolve })),
    crypto: { randomUUID: () => 'operation' },
  });
  run(slice(hub, 'function updateInspectorMedia(', 'function updatePreview()') +
    slice(hub, 'async function applyWallpaper()', 'async function openCurrentDir()'));
  const pop = url => {
    const req = requests.shift();
    assert.equal(req?.url, url);
    return req;
  };
  const op = () => getElementById('sliderOpacity').value;
  const btn = () => getElementById('btnApply');
  const open = id => run('openInspector(' + JSON.stringify(id) + ')');
  const cfg = (value, blur = 0) => response({ activeResourceId: 'A', opacity: value, blur });
  const firstA = open('A'), firstRequest = pop('/api/config');
  const b = open('B'), bRequest = pop('/api/config');
  assert.equal(btn().disabled, true);
  await run('applyWallpaper()');
  assert.equal(requests.length, 0);
  const latestA = open('A');
  pop('/api/config').resolve(cfg(0.41, 6));
  await latestA;
  bRequest.resolve(cfg(0.50));
  firstRequest.resolve(cfg(0.32, 5));
  await Promise.all([firstA, b]);
  assert.equal(op(), 41);
  assert.equal(btn().disabled, false);
  const applied = run('applyWallpaper()');
  const request = pop('/api/apply');
  const payload = JSON.parse(request.options.body);
  assert.deepEqual([payload.resourceId, payload.opacity, payload.blur], ['A', 0.41, 6]);
  const failing = open('B');
  pop('/api/config').resolve(response({}, 500));
  await failing;
  request.resolve(response({}));
  await applied;
  assert.equal(btn().disabled, true);
  assert.equal(op(), 68);
  assert.deepEqual(toasts, ['config.readFailed']);
  await run('applyWallpaper()');
  assert.equal(requests.length, 0);
  const closing = open('B'), closeRequest = pop('/api/config');
  run('closeDrawer()');
  closeRequest.resolve(cfg(0.26));
  await closing;
  assert.equal(getElementById('drawer').classList.contains('translate-x-full'), true);
  assert.equal(btn().disabled, true);
  const reopened = open('B');
  pop('/api/config').resolve(cfg(0.32, 5));
  await reopened;
  const applyB = run('applyWallpaper()');
  const last = pop('/api/apply');
  const { resourceId, opacity, blur } = JSON.parse(last.options.body);
  assert.deepEqual([resourceId, opacity, blur], ['B', 0.68, 0]);
  last.resolve(response({}));
  await applyB;
});

function kitFixture(fetcher) {
  let clock = 0;
  const requests = [];
  const run = vmFixture({
    REAL_HUB: true, revisions: new Map(), identities: new Map(), startPreviewWarmup: noop, AbortSignal,
    HubError: class extends Error { constructor(message, code) { super(message); this.code = code; } },
    Date: { now: () => clock }, setTimeout(fn, delay) { clock += delay; fn(); },
    normalizeFrameRate: () => 30, crypto: { getRandomValues: a => a.fill(15) },
    async hubFetch(url, options) { requests.push({ url, options }); return fetcher(url, options, clock); },
  });
  run(slice(kit, 'export async function loadLibrary()', '// Textures ask') +
    slice(kit, 'const HUB_RANGES', '// ---------- toast'));
  return { run, requests };
}

const opId = '0f'.repeat(16);
const operation = (status, extra) => ({ operationId: opId, resourceId: 'B', status, ...extra });
const prepared = operation('prepared', { manualStartRequired: true });
const visible = operation('visible');
const catalog = response({ wallpapers: [{ id: '45', resourceId: 'B', title: 'Video', type: 'video', hasPreview: false,
  previewRevision: 'no-cover-revision' }] });

test('A3 a coverless-only catalog keeps the video resource selectable and applicable', async () => {
  const { run, requests } = kitFixture(url => url.startsWith('/api/wallpapers') ? catalog :
    response({ operation: visible, activeResourceId: 'B' }));
  const lib = await run('loadLibrary()');
  assert.equal(lib.items.length, 1);
  assert.equal(lib.items[0].hasPreview, false);
  assert.equal(run("revisions.has('B')"), false);
  assert.equal((await run("applyWallpaper('B', { opacity: 32 })")).activeId, 'B');
  const payload = JSON.parse(requests.at(-1).options.body);
  assert.deepEqual([payload.resourceId, payload.workshopId, payload.opacity], ['B', '45', 0.32]);
});

test('A3 moving to a coverless card or empty results clears the old backdrop and cancels video loading', () => {
  const uniform = value => ({ value });
  const uniforms = { mapA: uniform('old'), mapB: uniform('next'), hasA: uniform(1), hasB: uniform(1), uMix: uniform(0.5) };
  const calls = [];
  const run = vmFixture({
    bgMat: { uniforms }, bgSwap: 'old', bgPending: 'next', backdropBase: 'old',
    cards: [{ item: { id: 'B', title: 'Video', type: 'video', hasPreview: false }, mat: { uniforms: { map: uniform(null) } } }],
    focus: 0, titlePanel: { redraw: noop }, ghostTitle: { redraw: noop, state: {} },
    accentTo: { set: noop }, superRes: { setUnavailable: noop }, reducedMotion: false,
    clearTimeout: noop, releaseBackdrop: () => calls.push('release'),
  });
  run(slice(stage, 'function onFocusChange()', 'const accentTo') +
    slice(stage, 'let videoTimer =', '// A retired video'));
  run(`loadingVideo = { el: { pause() {}, removeAttribute() {}, load() {} } };
    onFocusChange()`);
  assert.equal(run('loadingVideo'), null);
  assert.equal(run('bgSwap'), null);
  assert.equal(run('bgPending'), null);
  assert.deepEqual(Object.values(uniforms).map(({ value }) => value), [null, null, 0, 0, 0]);
  assert.deepEqual(calls, ['release']);
  assert.doesNotThrow(() => run('cards = []; onFocusChange()'));
  assert.equal(run('ghostTitle.state.text'), '');
});

test('A5 pending, query outage and actual failure have distinct outcomes', async () => {
  for (const outcome of ['pending', 'query outage', 'confirmed failure']) {
    const { run } = kitFixture(url => {
      if (url.startsWith('/api/wallpapers')) return catalog;
      if (url === '/api/apply') return response({ operation: prepared, activeResourceId: 'A' }, 202);
      if (outcome === 'query outage') return response({ operation: visible }, 500);
      if (outcome === 'confirmed failure') return response({ operation: operation('failed', { code: 'INSTALL_FAILED' }) });
      return response({ operation: prepared, activeResourceId: 'A' });
    });
    await run('loadLibrary()');
    const result = run("applyWallpaper('B', {})");
    if (outcome === 'pending') {
      const value = await result;
      assert.equal(value.pending, true);
      assert.equal(value.activeId, 'A');
      assert.match(value.message, /手动打开/);
    } else {
      await assert.rejects(result, { code: outcome === 'query outage' ? 'APPLY_STATUS_UNAVAILABLE' : 'INSTALL_FAILED' });
    }
  }
});

test('A5 reopening reports a failed request even with an older active wallpaper', async () => {
  const failure = operation('failed', { code: 'APPLY_FAILED' });
  for (const snapshot of [
    { operation: failure, activeResourceId: null },
    { operation: operation('visible', { operationId: 'old', resourceId: 'A' }), latestRequest: failure, activeResourceId: 'A' },
  ]) {
    const { run } = kitFixture(() => response(snapshot));
    await assert.rejects(run('restoreWallpaperApplication()'), { code: 'APPLY_FAILED' });
  }
});

test('A5 reopening resumes the pending operation through a transient HTTP 500 and verifies late visibility', async () => {
  const messages = [];
  let transient = true, firstLookup = true;
  const { run, requests } = kitFixture((url, _options, clock) => {
    if (firstLookup) { firstLookup = false; return response({}, 500); }
    if (url === '/api/application') return response({ operation: null, pendingOperation: prepared, activeResourceId: 'A' });
    assert.equal(url, '/api/application?operationId=' + opId);
    if (transient) { transient = false; return response({}, 500); }
    return clock < 65_000 ? response({ operation: prepared, activeResourceId: 'A' }) :
      response({ operation: visible, activeResourceId: 'B' });
  });
  const restore = run('restoreWallpaperApplication');
  const result = await restore(message => messages.push(message));
  assert.equal(result.activeId, 'B');
  assert.equal(result.success, true);
  assert.match(messages[0], /正在重试/);
  assert.match(messages[1], /手动打开/);
  assert.ok(messages.some(message => message.includes('查询暂断')));
  assert.ok(requests.length > 3);
  assert.ok(requests.every(({ url }) => url.startsWith('/api/application')));
});

test('A4 retries a temporary HD failure once, only for the same revision', async () => {
  for (const status of [404, 503, 200, 'changed']) {
    let read, calls = 0;
    const revisions = new Map([['B', 'v1']]);
    const run = vmFixture({
      REAL_HUB: true, setHdSource: callback => { read = callback; }, revisions,
      hubFetch: async () => {
        calls++;
        if (status === 404) return response({}, 404);
        if (calls === 1 || status === 503) return response({}, 503);
        return { ok: true, status: 200, blob: async () => 'image' };
      },
      setTimeout: fn => { if (status === 'changed') revisions.set('B', 'v2'); fn(); },
      createImageBitmap: image => image,
    });
    run(slice(kit, 'if (REAL_HUB) setHdSource(', '// Turning'));
    const result = read({ previewId: 'B', previewRevision: 'v1' });
    if (status === 503) await assert.rejects(result, /HTTP 503/);
    else assert.equal(await result, status === 200 ? 'image' : null);
    assert.equal(calls, status === 404 || status === 'changed' ? 1 : 2);
  }
});

test('Stage preview keeps Apply and Esc together above the footer across resize', () => {
  const labels = [], regions = [];
  const run = vmFixture({
    Panel: class { constructor(w, h, opts) { this.draw = opts.draw; } },
    roundRect: noop, drawSliders: noop, keycap: (_, x, y, label) => labels.push(label),
    applicationBusy: false, F: {}, editorItem: { id: 'B' }, activeId: 'A', params: {}, theme: {},
    accentCss: () => '#fff', doApply: noop, leave: noop,
    ctx: { fill: noop, fillText: noop },
    panel: { region: (x, y, w, h, { key }) => regions.push({ x, y, w, h, key }) },
  });
  run(slice(stage, 'const SIDE_H =', 'const hint = new Panel') + 'sidePanel.draw(ctx, panel);');
  assert.deepEqual(labels, ['Esc']);
  assert.deepEqual(regions.map(r => r.key), ['apply', 'back']);
  for (const [w, h] of [[1280, 550], [1024, 480], [750, 485], [390, 780], [1280, 720], [1920, 1080]]) {
    const { scale, x, y } = run('previewLayout(' + w + ',' + h + ')');
    const top = y - run('SIDE_H') * scale / 2;
    for (const r of regions) {
      assert.ok(x + (r.x - 180) * scale >= 0 && x + (r.x + r.w - 180) * scale <= w);
      assert.ok(top + r.y * scale >= 64 && top + (r.y + r.h) * scale < h - 54);
    }
  }
});
