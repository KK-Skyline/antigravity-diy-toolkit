// Shared Three.js toolkit for the hub candidates: data, textures, canvas-drawn UI, pointer routing, editor preview.
// 各候选共用的 Three.js 工具：数据、纹理、画布绘制的界面、指针分发、编辑器预览。
import * as THREE from 'three';
import { superRes, noteLargeView, largeViewBases, forget as forgetSuperRes, createSuperResControl, setTextureSource, setHdSource, setSuperResNote, setInUseProbe, prefetch as prefetchSuperRes } from './superres.js';

export { THREE };

export const TYPE_LABEL = { scene: '场景', video: '视频', web: '网页' };

// Ranges and defaults mirror wallpaper_hub_server.js so the real hub can be wired one-to-one.
// 范围和默认值与 wallpaper_hub_server.js 一致，正式接入时一一对应。
export const PARAMS = [
  { key: 'opacity', label: '透明度', min: 15, max: 100, def: 68, unit: '%' },
  { key: 'blur', label: '模糊', min: 0, max: 25, def: 0, unit: 'px' },
  { key: 'brightness', label: '亮度', min: 50, max: 150, def: 105, unit: '%' },
  { key: 'contrast', label: '对比度', min: 50, max: 160, def: 110, unit: '%' },
  { key: 'saturate', label: '饱和度', min: 30, max: 180, def: 110, unit: '%' },
  { key: 'darken', label: '暗角', min: 0, max: 50, def: 18, unit: '%' },
];
// Frame rate for scene wallpapers on apply: Wallpaper Engine's own setting, or a fixed 30 / 60. Unlike the sliders it is a
// preference, so it is remembered across previews and pages (the same localStorage mechanism as the 超清 switch).
// 应用场景壁纸时的帧率：跟随 Wallpaper Engine 自己的设置，或固定 30 / 60。它是偏好而不是单张的外观，
// 所以跨预览、跨页面记住（与「超清」开关用同一套 localStorage）。
export const FRAME_RATES = [['native', '跟随 Wallpaper Engine'], [30, '30 帧'], [60, '60 帧']];
const FRAME_KEY = 'ag.apply.frameRate';
export function normalizeFrameRate(value) {
  const n = Number(value);
  return n === 30 || n === 60 ? n : 'native';
}
export function loadFrameRate() {
  try { return normalizeFrameRate(localStorage.getItem(FRAME_KEY)); } catch { return 'native'; }
}
export function saveFrameRate(value) {
  const rate = normalizeFrameRate(value);
  try { localStorage.setItem(FRAME_KEY, String(rate)); } catch { /* storage disabled: the choice lasts for this page only */ }
  return rate;
}
export const defaultParams = () => ({ ...Object.fromEntries(PARAMS.map(p => [p.key, p.def])), frameRate: loadFrameRate() });

export const FONT = {
  ui: '"Microsoft YaHei UI", "Segoe UI Variable Text", sans-serif',
  din: 'Bahnschrift, "Segoe UI Variable Display", sans-serif',
  serif: '"Sitka Text", Georgia, "SimSun", serif',
  kai: 'KaiTi, STKaiti, serif',
  display: '"Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif',
};

// ---------- data ----------

// Under /candidates/ the page is served by the real Hub: same-tab session, resource identities, real apply.
// 在 /candidates/ 下由正式 Hub 提供：沿用同一标签页的会话、按资源身份区分、走真实应用。
export const t = (key, prototypeText, vars) => REAL_HUB ? globalThis.HubI18n.t(key, vars) : prototypeText;
export const REAL_HUB = location.pathname.startsWith('/candidates/');
const SESSION_KEY = 'wallpaper-hub-session';
const SESSION_TOKEN = /^[0-9a-f]{64}$/;
const identities = new Map();

class HubError extends Error {
  constructor(message, code) { super(message); this.code = code; this.hubReported = true; }
}

function hubSession() {
  let value = null;
  try { value = sessionStorage.getItem(SESSION_KEY); } catch { /* storage disabled: no session to reuse */ }
  return SESSION_TOKEN.test(value || '') ? value : null;
}

// The launcher opens this page directly with a one-time launch ticket in the hash.
// 启动入口把一次性票据放在地址的 hash 里直达本页；这里换成这个标签页自己的会话。
// Super-resolution warm-up and the library fetch can start together, so they share one claim.
// 超清预热与壁纸库拉取会同时启动，所以它们共用同一次票据兑换。
let launchRedemption = null;
function redeemLaunchTicket() {
  if (launchRedemption) return launchRedemption;
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('launch')) return Promise.resolve();
  const ticket = params.get('launch') || '';
  history.replaceState(null, '', location.pathname + location.search);
  const claim = claimLaunchTicket(ticket);
  launchRedemption = claim;
  return claim;
}

async function claimLaunchTicket(ticket) {
  if (!SESSION_TOKEN.test(ticket)) throw new HubError('壁纸入口的启动票据无效：请从客户端重新点击「壁纸」。', 'HUB_SESSION_REQUIRED');
  let res;
  try {
    res = await fetch('/_hub/session', { method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
      cache: 'no-store', headers: { Authorization: 'Bearer ' + ticket } });
  } catch {
    throw new HubError('壁纸入口会话换取失败：请从客户端重新点击「壁纸」。', 'HUB_SESSION_REQUIRED');
  }
  if (!res.ok) throw new HubError('壁纸入口会话换取失败（HTTP ' + res.status + '）：请从客户端重新点击「壁纸」。', 'HUB_SESSION_REQUIRED');
  let session = null;
  try { ({ session } = await res.json()); } catch { /* invalid JSON is reported below */ }
  if (!SESSION_TOKEN.test(session || '')) throw new HubError('壁纸入口没有返回可用会话：请从客户端重新点击「壁纸」。', 'HUB_SESSION_REQUIRED');
  try { sessionStorage.setItem(SESSION_KEY, session); } catch { /* reported below */ }
  if (hubSession() !== session) throw new HubError('浏览器禁用了标签页存储，无法保持壁纸库会话：请从客户端重新点击「壁纸」。', 'HUB_SESSION_REQUIRED');
}

export async function hubFetch(route, options = {}) {
  if (!REAL_HUB) return fetch(route, options);
  await redeemLaunchTicket();
  const session = hubSession();
  if (!session) throw new HubError('还没有壁纸库会话：请先从启动入口打开壁纸库，再在同一标签页进入壁纸选关。', 'HUB_SESSION_REQUIRED');
  const res = await fetch(route, { ...options, cache: 'no-store',
    headers: { ...(options.headers || {}), Authorization: 'Bearer ' + session } });
  if (res.status === 401) throw new HubError('壁纸库会话已失效：请从启动入口重新打开壁纸库。', 'HUB_SESSION_REQUIRED');
  return res;
}

export async function loadLibrary() {
  // Delay ticket redemption until the renderer exists, so fallback can still use the original fragment.
  // 等渲染器就绪再兑换票据，初始化失败时管理页仍能接手原始片段。
  startPreviewWarmup();
  const res = await hubFetch('/api/wallpapers?refresh=1');
  if (!res.ok) throw new Error(t('stage.loadFailed', '壁纸列表读取失败') + ' (HTTP ' + res.status + ')');
  let library = await res.json();
  if (REAL_HUB) {
    // The same Workshop number can exist in two libraries, so the candidate id is the resource identity.
    // 同一个 Workshop 编号可能出现在两个库里，所以候选页用资源身份作 id。
    identities.clear();
    const items = library.wallpapers.map(w => {
      const hasPreview = Boolean(w.previewRevision && w.hasPreview !== false);
      identities.set(w.resourceId, { workshopId: w.id, resourceId: w.resourceId });
      return { id: w.resourceId, workshopId: w.id, title: w.title || 'Wallpaper ' + w.id,
        type: String(w.type || 'scene').toLowerCase(), tags: [], hasAnimated: Boolean(w.hasAnimated),
        hasPreview, previewRevision: hasPreview ? w.previewRevision : null, videoRevision: null };
    });
    library = { items, activeId: library.activeResourceId || null };
  }
  revisions.clear();
  for (const item of library.items) if (item.previewRevision) revisions.set(item.id, item.previewRevision);
  return library;
}

// Textures ask the real Hub for the folder's sharpest still (as the prototype server does); thumbnails keep the cover.
// 纹理向正式 Hub 要目录里最清晰的静态图（与原型服务一致）；缩略图仍用封面。
function previewRoute(id, revision, still) {
  return (REAL_HUB ? '/api/preview/' : '/preview/') + encodeURIComponent(id) + '?revision=' + encodeURIComponent(revision) +
    (REAL_HUB && still ? '&still=1' : '');
}

async function fetchPreview(id, revision, still = false) {
  const res = await hubFetch(previewRoute(id, revision, still), { cache: 'no-store' });
  // The real Hub binds the revision in the query and answers 409 when it no longer matches.
  // 正式 Hub 在查询参数里绑定修订，不匹配时回 409。
  if (!res.ok || (!REAL_HUB && res.headers.get('X-Preview-Revision') !== revision)) {
    throw new Error('Preview changed or unavailable');
  }
  return res.blob();
}

// Thumbnails drawn as <img> cannot send the session header, so they get an object URL from an authorized fetch.
// <img> 缩略图无法携带会话头，所以先经授权请求取图，再给对象 URL。
export async function previewObjectUrl(id) {
  const revision = revisions.get(id);
  if (!revision) throw new Error('Missing preview revision');
  return URL.createObjectURL(await fetchPreview(id, revision));
}

export function shuffle(list, seed = Date.now()) {
  const a = list.slice();
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function matches(item, query) {
  if (!query) return true;
  const q = query.trim().toLowerCase();
  return item.title.toLowerCase().includes(q) || (item.workshopId || item.id).includes(q) || item.tags.some(t => t.toLowerCase().includes(q));
}

// Preview textures with a small LRU so browsing 800+ items never holds them all in GPU memory.
// 预览纹理带小型 LRU，逛 800 多张时不会全部常驻显存。
const texCache = new Map();
const revisions = new Map();
const loader = new THREE.ImageBitmapLoader();
loader.setOptions({ imageOrientation: 'flipY' });
const PENDING = new Map();
// Scenes drawn by a stage renderer (page scene and HUD), and that renderer; both are filled in by createStage.
// stage 渲染器画过的场景（页面场景和 HUD）以及该渲染器；都由 createStage 填入。
const drawnScenes = new Set();
let stageRenderer = null;
// Every texture a material in a drawn scene still references, hidden objects included (they may show again).
// Eviction must skip these: disposing one and closing its bitmap makes the next draw upload a closed bitmap.
// 已绘制场景里材质仍在引用的所有纹理，包括隐藏的物体（它们可能再显示）。淘汰时必须跳过这些：
// 释放它并关闭位图后，下一次绘制会上传一个已关闭的位图。
function texturesInUse() {
  const used = new Set(largeViewBases());
  const take = v => { if (v?.isTexture) used.add(v); };
  for (const scene of drawnScenes) scene.traverse(o => {
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) { take(m.map); if (m.uniforms) for (const k in m.uniforms) take(m.uniforms[k].value); }
  });
  return used;
}
// Three frees a compiled shader program as soon as no material uses it. Pages that rebuild a whole set of cards or
// tiles dispose every old material at once, so the program was freed and recompiled synchronously on the next frame
// (a profile of B's filter switch spent most of its long frames in getProgramInfoLog). keepProgram compiles one
// never-disposed copy of a material, which keeps its program alive for the life of the page.
// Three 在没有材质使用某个着色器程序时会立即释放它。整批重建卡片或瓦片的页面会一次释放所有旧材质，
// 程序随之被释放，下一帧再同步重新编译（B 切换类型的性能剖析里，长帧的大部分时间花在 getProgramInfoLog 上）。
// keepProgram 编译一份永不释放的材质副本，让它的程序在页面存续期间一直保留。
const keepers = new THREE.Scene();
const keeperCam = new THREE.Camera();
export function keepProgram(material) {
  keepers.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));
  if (stageRenderer) stageRenderer.compile(keepers, keeperCam);
}
let wallpaperKept = false;
export function previewTexture(id, keep = 90) {
  const revision = revisions.get(id);
  if (!revision) return Promise.reject(new Error('Missing preview revision; refresh the candidate server'));
  const key = id + '@' + revision;
  if (texCache.has(key)) {
    const t = texCache.get(key); texCache.delete(key); texCache.set(key, t);
    return Promise.resolve(t);
  }
  if (PENDING.has(key)) return PENDING.get(key);
  const p = (async () => {
    const bitmap = await createImageBitmap(await fetchPreview(id, revision, true), { imageOrientation: 'flipY' });
    if (revisions.get(id) !== revision) { bitmap.close(); throw new Error('Stale preview'); }
    const t = new THREE.Texture(bitmap);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true;
    Object.assign(t.userData, { aspect: bitmap.width / bitmap.height, previewId: id, previewRevision: revision });
    texCache.set(key, t);
    const used = texturesInUse();
    for (const [oldKey, old] of texCache) {
      if (texCache.size <= keep) break;
      if (old === t || used.has(old)) continue;
      texCache.delete(oldKey); forgetSuperRes(old); old.dispose(); old.image?.close?.();
    }
    return t;
  })().finally(() => PENDING.delete(key));
  PENDING.set(key, p); return p;
}
setTextureSource(previewTexture);
setInUseProbe(texturesInUse);
// On the real Hub, 超清 first asks for a real HD still; 404 means none exists and the bitmap is resampled instead.
// 在正式 Hub 上，「超清」先要真实高清静态图；404 表示没有，改为对原位图重采样。
if (REAL_HUB) setHdSource(async ({ previewId, previewRevision }) => {
  if (!previewId || !previewRevision || revisions.get(previewId) !== previewRevision) return null;
  const url = '/api/preview-hd/' + encodeURIComponent(previewId) + '?revision=' + encodeURIComponent(previewRevision);
  let res = await hubFetch(url);
  if (res.status === 503) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (revisions.get(previewId) !== previewRevision) return null;
    res = await hubFetch(url);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('HD still HTTP ' + res.status);
  return createImageBitmap(await res.blob(), { imageOrientation: 'flipY' });
});

// Turning 超清 on asks the Hub to pre-sample the whole library; a card shows progress until every still is ready.
// 打开「超清」时请 Hub 预采样整个壁纸库；全部就绪前用卡片显示进度。
let warmStarted = false;
function startPreviewWarmup() {
  if (!REAL_HUB || warmStarted) return;
  warmStarted = true;
  const WARM_POLL_MS = 2000;
  const DISMISS_KEY = 'ag.preview.hd-warm-dismissed';
  let lastOn = null, timer = 0, card = null, rate = null, request = 0;
  const minutes = ms => ms < 90_000 ? '不到 2 分钟' : '约 ' + Math.round(ms / 60_000) + ' 分钟';
  const dismissed = () => { try { return sessionStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; } };
  const hideCard = () => { card?.remove(); card = null; };
  function showCard(done, total, eta) {
    if (dismissed()) return hideCard();
    if (!card) {
      card = document.createElement('div');
      card.setAttribute('role', 'status');
      card.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;' +
        'background:rgba(8,9,13,0.62);font:14px "Microsoft YaHei UI","Segoe UI",sans-serif;color:#F2F5F9';
      const box = document.createElement('div');
      box.style.cssText = 'width:min(420px,86vw);padding:22px 24px;border-radius:14px;background:#11131A;border:1px solid #222634;' +
        'box-shadow:0 24px 60px rgba(0,0,0,0.5)';
      const title = document.createElement('div');
      title.textContent = '正在预采样高清画面';
      title.style.cssText = 'font-weight:600;font-size:16px;margin-bottom:8px';
      const body = document.createElement('div');
      body.textContent = '「超清」会为每张壁纸准备一张真实高清图。全部完成后，切换壁纸就不用再等了。';
      body.style.cssText = 'color:#9CA3B4;line-height:1.6;margin-bottom:16px';
      const track = document.createElement('div');
      track.style.cssText = 'height:6px;border-radius:3px;background:#222634;overflow:hidden';
      const bar = document.createElement('div');
      bar.style.cssText = 'height:100%;width:0;background:#D8A860;transition:width .4s ease';
      track.append(bar);
      const line = document.createElement('div');
      line.style.cssText = 'display:flex;justify-content:space-between;margin-top:10px;color:#9CA3B4;font-size:12px';
      const count = document.createElement('span'), left = document.createElement('span');
      line.append(count, left);
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '先逛着，后台继续';
      button.style.cssText = 'margin-top:18px;width:100%;padding:9px 0;border-radius:9px;border:1px solid #2E3344;background:#1E222E;' +
        'color:#F2F5F9;font:inherit;cursor:pointer';
      button.addEventListener('click', () => { try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* memory only */ } hideCard(); });
      box.append(title, body, track, line, button);
      card.append(box);
      card.parts = { bar, count, left };
      document.body.append(card);
      button.focus();
    }
    card.parts.bar.style.width = (total ? Math.round(done / total * 100) : 0) + '%';
    card.parts.count.textContent = done + ' / ' + total;
    card.parts.left.textContent = eta === null ? '正在估算剩余时间' : '剩余' + minutes(eta);
  }
  async function syncWarm(enable) {
    clearTimeout(timer);
    const mine = ++request;
    let status;
    try {
      const res = await hubFetch('/api/preview-hd/warm', enable === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: enable }) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      status = await res.json();
    } catch (err) {
      if (mine !== request) return;
      console.warn('[superres] pre-sampling status unavailable:', err);
      setSuperResNote(superRes.on ? '预采样状态读取失败，稍后重试' : '');
      if (superRes.on) timer = setTimeout(() => syncWarm(), WARM_POLL_MS * 3);
      return;
    }
    if (mine !== request) return;
    if (!superRes.on || !status.enabled) { hideCard(); rate = null; setSuperResNote(''); return; }
    if (status.unavailable) { hideCard(); setSuperResNote('本机缺少 Python，改为原图重采样'); return; }
    const done = status.ready + status.none + status.skipped;
    if (status.done) {
      hideCard();
      setSuperResNote(rate ? '高清预采样已完成' : '');
      if (rate) setTimeout(() => { if (superRes.on) setSuperResNote(''); }, 4000);
      rate = null;
      return;
    }
    const now = performance.now();
    if (!rate) rate = { done, at: now, eta: null };
    else if (done > rate.done && now > rate.at) rate.eta = (status.total - done) * (now - rate.at) / (done - rate.done);
    setSuperResNote('采样中 ' + done + '/' + status.total);
    showCard(done, status.total, rate.eta);
    timer = setTimeout(() => syncWarm(), WARM_POLL_MS);
  }
  superRes.subscribe(() => {
    if (superRes.on === lastOn) return;
    lastOn = superRes.on;
    if (lastOn) { try { sessionStorage.removeItem(DISMISS_KEY); } catch { /* memory only */ } }
    syncWarm(lastOn);
  });
  lastOn = superRes.on;
  if (lastOn) syncWarm(true);
}
// Pages call this when focus moves: focused id first, then neighbours (does nothing while 超清 is off).
// 焦点变化时页面调用：先传当前焦点，再传邻居（超清关闭时什么也不做）。
export { prefetchSuperRes as prefetchPreviews };

// ---------- renderer, timing ----------

export function createStage({ clear = '#000000', toneMapping = THREE.ACESFilmicToneMapping, exposure = 1 } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  stageRenderer = renderer;
  // Keepers registered before the stage existed are compiled now.
  // stage 创建之前登记的材质在这里编译。
  if (keepers.children.length) renderer.compile(keepers, keeperCam);
  const draw = renderer.render.bind(renderer);
  renderer.render = (scene, camera) => { drawnScenes.add(scene); return draw(scene, camera); };
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(clear);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = toneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.domElement.setAttribute('role', 'application');
  renderer.domElement.setAttribute('aria-label', '壁纸选择库。方向键浏览，回车选中，斜杠搜索，Esc 返回。');
  renderer.domElement.tabIndex = 0;
  // The page root is an SVG: the canvas sits in one foreignObject, and native controls that must stay
  // laid out (for typing and IME) sit in others above it, hidden with the SVG opacity attribute.
  // 页面根节点是 SVG：画布在一个 foreignObject 里；必须参与排版的原生控件（打字、输入法）放在上层的
  // 其他 foreignObject 里，用 SVG 的 opacity 属性隐藏。
  const root = document.createElementNS(SVG_NS, 'svg');
  const canvasLayer = document.createElementNS(SVG_NS, 'foreignObject');
  canvasLayer.append(renderer.domElement);
  root.append(canvasLayer);
  document.body.prepend(root);
  const size = { w: innerWidth, h: innerHeight };
  const listeners = [];
  const reserve = { bottom: 0 };
  function resize() {
    size.w = innerWidth;
    size.h = innerHeight - reserve.bottom;
    syncPixelRatio();
    renderer.setSize(size.w, size.h);
    for (const el of [root, canvasLayer]) { el.setAttribute('width', size.w); el.setAttribute('height', size.h); }
    for (const fn of listeners) fn(size);
  }
  addEventListener('resize', resize);
  function syncPixelRatio() {
    const dpr = Math.min(devicePixelRatio, 2);
    if (renderer.getPixelRatio() !== dpr) renderer.setPixelRatio(dpr);
  }
  resize();
  renderer.domElement.focus();
  return {
    renderer, size, reserve, resize, syncPixelRatio, root,
    onResize(fn) { listeners.push(fn); fn(size); },
    // An invisible, laid-out layer for a native element, placed in screen pixels.
    // 放置原生元素的不可见但参与排版的图层，坐标为屏幕像素。
    overlay(el) {
      const fo = document.createElementNS(SVG_NS, 'foreignObject');
      fo.setAttribute('opacity', '0');
      fo.setAttribute('display', 'none');
      fo.append(el);
      root.append(fo);
      return {
        place(x, y, w, h) { fo.setAttribute('x', x); fo.setAttribute('y', y); fo.setAttribute('width', w); fo.setAttribute('height', h); },
        show(on) { fo.setAttribute('display', on ? 'inline' : 'none'); },
      };
    },
  };
}
const SVG_NS = 'http://www.w3.org/2000/svg';

export const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- canvas-drawn UI panels ----------

// A Panel is a canvas texture on a plane; each draw() registers hit regions in panel pixels.
// Panel 是贴在平面上的画布纹理；每次 draw() 以面板像素登记可点区域。
export class Panel {
  constructor(pxW, pxH, { worldW = pxW, draw, dpr = Math.min(devicePixelRatio, 2), depthTest = true } = {}) {
    this.pxW = pxW; this.pxH = pxH; this.dpr = dpr;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(pxW * dpr); this.canvas.height = Math.round(pxH * dpr);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldW * pxH / pxW), this.material);
    this.mesh.userData.panel = this;
    this.drawFn = draw;
    this.regions = [];
    this.hover = null;
    this.state = {};
    this.redraw();
  }
  region(x, y, w, h, handlers) { this.regions.push({ x, y, w, h, ...handlers }); }
  redraw() {
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.pxW, this.pxH);
    this.regions = [];
    this.drawFn?.(ctx, this);
    this.texture.needsUpdate = true;
  }
  hit(px, py) {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return r;
    }
    return null;
  }
  uvToPx(uv) { return [uv.x * this.pxW, (1 - uv.y) * this.pxH]; }
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

export function wrapText(ctx, text, maxW, maxLines = 2) {
  const out = [];
  let line = '';
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW && line) {
      out.push(line); line = ch;
      if (out.length === maxLines) break;
    } else line += ch;
  }
  if (out.length < maxLines && line) out.push(line);
  if (out.length === maxLines && out.join('').length < text.length) out[maxLines - 1] = fitText(ctx, out[maxLines - 1] + '…', maxW);
  return out;
}

// Slider group drawn into a panel; shared by every candidate with per-theme colours.
// 画进面板的滑块组，各候选共用，按主题换色。
export function drawSliders(ctx, panel, { x, y, w, rowH = 46, params, theme, onChange }) {
  PARAMS.forEach((p, i) => {
    const top = y + i * rowH;
    const v = params[p.key];
    ctx.font = '13px ' + (theme.fontUi || FONT.ui);
    ctx.fillStyle = theme.text;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(p.label, x, top + 16);
    ctx.font = (theme.fontNum ? '15px ' + theme.fontNum : '13px ' + FONT.din);
    ctx.textAlign = 'right';
    ctx.fillStyle = v === p.def ? theme.muted : theme.text;
    ctx.fillText(v + (p.unit === '%' ? '%' : ' px'), x + w, top + 16);
    ctx.textAlign = 'left';
    const ty = top + 30, t = (v - p.min) / (p.max - p.min);
    ctx.fillStyle = theme.track;
    roundRect(ctx, x, ty - 1.5, w, 3, 1.5); ctx.fill();
    ctx.fillStyle = theme.fill;
    roundRect(ctx, x, ty - 1.5, w * t, 3, 1.5); ctx.fill();
    const dt = (p.def - p.min) / (p.max - p.min);
    ctx.fillStyle = theme.muted;
    ctx.fillRect(x + w * dt - 0.5, ty + 5, 1, 4);
    const active = panel.state.dragKey === p.key || panel.hover?.key === p.key;
    ctx.fillStyle = theme.knob;
    ctx.beginPath(); ctx.arc(x + w * t, ty, active ? 7.5 : 6, 0, Math.PI * 2); ctx.fill();
    if (panel.state.focusKey === p.key) {
      ctx.strokeStyle = theme.focus; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x + w * t, ty, 11, 0, Math.PI * 2); ctx.stroke();
    }
    const set = px => {
      const nv = Math.round(p.min + Math.max(0, Math.min(1, (px - x) / w)) * (p.max - p.min));
      if (nv !== params[p.key]) { params[p.key] = nv; onChange(); }
    };
    panel.region(x - 10, top, w + 20, rowH, {
      key: p.key,
      onDown: (px) => { panel.state.dragKey = p.key; set(px); },
      onDrag: (px) => set(px),
      onUp: () => { panel.state.dragKey = null; panel.redraw(); },
      onDouble: () => { params[p.key] = p.def; onChange(); },
    });
  });
  drawFrameRate(ctx, panel, { x, y: y + PARAMS.length * rowH, w, rowH, params, theme });
}

// The row after the sliders: three segments, the chosen one outlined in the theme's fill colour.
// 滑块后面的一行：三段选项，选中的一段用主题填充色描边。
function drawFrameRate(ctx, panel, { x, y, w, rowH, params, theme }) {
  const font = theme.fontUi || FONT.ui;
  ctx.font = '13px ' + font;
  ctx.fillStyle = theme.text;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText('帧率', x, y + 16);
  const gap = 6, segH = 24, top = y + Math.min(24, rowH - segH - 2);
  ctx.font = '12px ' + font;
  const widths = FRAME_RATES.map(([, label]) => ctx.measureText(label).width + 20);
  const fit = (w - gap * (FRAME_RATES.length - 1)) / widths.reduce((a, b) => a + b, 0);
  let sx = x;
  FRAME_RATES.forEach(([value, label], i) => {
    const sw = widths[i] * fit, key = 'fps:' + value;
    const on = params.frameRate === value, hover = panel.hover?.key === key;
    roundRect(ctx, sx + 0.5, top + 0.5, sw - 1, segH - 1, segH / 2);
    if (on) { ctx.globalAlpha = 0.18; ctx.fillStyle = theme.fill; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.strokeStyle = on ? theme.fill : theme.track; ctx.lineWidth = on ? 1.5 : 1; ctx.stroke();
    ctx.fillStyle = on || hover ? theme.text : theme.muted;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, sx + sw / 2, top + segH / 2 + 0.5);
    panel.region(sx, top, sw, segH, { key, onClick: () => { params.frameRate = saveFrameRate(value); } });
    sx += sw + gap;
  });
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
}

// ---------- pointer routing ----------

// Routes pointer events to Panels and plain meshes across several scene/camera layers (top layer first).
// 把指针事件分发给多层场景里的 Panel 和普通网格（上层优先）。
export class Pointer {
  constructor(renderer) {
    this.el = renderer.domElement;
    this.layers = [];
    this.handlers = new Map();
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.capture = null;
    this.hoverObj = null;
    this.lastClick = { t: 0, obj: null };
    this.el.addEventListener('pointerdown', e => this.down(e));
    addEventListener('pointermove', e => this.move(e));
    addEventListener('pointerup', e => this.up(e));
    this.el.addEventListener('wheel', e => this.onWheel?.(e), { passive: true });
  }
  addLayer(scene, camera) {
    this.layers.unshift({ scene, camera });
    const ctl = scene.userData.superResControl;
    if (ctl) { this.superResControl = ctl; this.on(ctl.panel.mesh, {}); }
  }
  on(obj, handler) { this.handlers.set(obj, handler); }
  off(obj) { this.handlers.delete(obj); }
  pick(e) {
    const r = this.el.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    for (const { scene, camera } of this.layers) {
      this.ray.setFromCamera(this.ndc, camera);
      const objs = [...this.handlers.keys()].filter(o => o.visible && isInScene(o, scene) && visibleChain(o));
      const hits = this.ray.intersectObjects(objs, false);
      for (const h of hits) {
        const panel = h.object.userData.panel;
        if (panel) {
          const [px, py] = panel.uvToPx(h.uv);
          const region = panel.hit(px, py);
          if (!region && h.object.userData.passThrough) continue;
          return { obj: h.object, panel, region, px, py, hit: h, camera };
        }
        return { obj: h.object, hit: h, camera };
      }
    }
    return null;
  }
  // Keeps slider drags working after the pointer leaves the panel by intersecting its infinite plane.
  // 指针离开面板后仍能拖动滑块：与面板所在的无限平面求交。
  panelPx(panel, e, camera) {
    const r = this.el.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, camera);
    const m = panel.mesh;
    m.updateMatrixWorld();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      new THREE.Vector3(0, 0, 1).transformDirection(m.matrixWorld), new THREE.Vector3().setFromMatrixPosition(m.matrixWorld));
    const p = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(plane, p)) return null;
    m.worldToLocal(p);
    const g = m.geometry.parameters;
    return [(p.x / g.width + 0.5) * panel.pxW, (0.5 - p.y / g.height) * panel.pxH];
  }
  down(e) {
    this.el.focus();
    const hit = this.pick(e);
    if (this.superResControl && hit?.panel !== this.superResControl.panel) this.superResControl.close();
    if (!hit) { this.onEmpty?.(e); return; }
    const h = this.handlers.get(hit.obj);
    if (hit.region?.onDown) {
      hit.region.onDown(hit.px, hit.py, e);
      this.capture = { panel: hit.panel, region: hit.region, camera: hit.camera };
      hit.panel.redraw();
      const now = performance.now();
      if (hit.region.onDouble && this.lastClick.obj === hit.region.key && now - this.lastClick.t < 320) { hit.region.onDouble(); hit.panel.redraw(); }
      this.lastClick = { t: now, obj: hit.region.key };
      return;
    }
    this.pressed = { hit, x: e.clientX, y: e.clientY };
    h?.onDown?.(hit, e);
  }
  move(e) {
    if (this.capture) {
      const pos = this.panelPx(this.capture.panel, e, this.capture.camera);
      if (pos) { this.capture.region.onDrag?.(pos[0], pos[1], e); this.capture.panel.redraw(); }
      return;
    }
    if (e.target !== this.el) return;
    const hit = this.pick(e);
    const obj = hit?.obj || null;
    const regionKey = hit?.region ? hit.region : null;
    if (obj !== this.hoverObj) {
      if (this.hoverObj) {
        this.handlers.get(this.hoverObj)?.onHover?.(false);
        const p = this.hoverObj.userData.panel;
        if (p && p.hover) { p.hover = null; p.redraw(); }
      }
      this.hoverObj = obj;
      if (obj) this.handlers.get(obj)?.onHover?.(true, hit);
    }
    if (hit?.panel && hit.panel.hover !== regionKey) { hit.panel.hover = regionKey; hit.panel.redraw(); }
    this.handlers.get(obj)?.onMove?.(hit, e);
  }
  up(e) {
    if (this.capture) {
      this.capture.region.onUp?.(e);
      this.capture.panel.redraw();
      this.capture = null;
      return;
    }
    const pr = this.pressed;
    this.pressed = null;
    if (!pr) return;
    if (Math.hypot(e.clientX - pr.x, e.clientY - pr.y) > 6) return;
    const hit = this.pick(e);
    if (!hit || hit.obj !== pr.hit.obj) return;
    if (hit.region?.onClick) { hit.region.onClick(e); hit.panel.redraw(); return; }
    this.handlers.get(hit.obj)?.onClick?.(hit, e);
  }
}
function isInScene(o, scene) { while (o) { if (o === scene) return true; o = o.parent; } return false; }
function visibleChain(o) { while (o) { if (!o.visible) return false; o = o.parent; } return true; }

// ---------- HUD (pixel-space overlay) ----------

export function createHud(stage) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -10, 10);
  stage.onResize(({ w, h }) => {
    camera.left = 0; camera.right = w; camera.top = 0; camera.bottom = -h;
    camera.updateProjectionMatrix();
  });
  // Place a Panel with its top-left at (x, y) screen pixels.
  // 以屏幕像素 (x, y) 作为面板左上角放置。
  // Snap to device pixels, not CSS pixels: at 125%/150% scaling a whole CSS pixel lands between device pixels
  // and bilinear sampling smears every glyph. No mipmaps either, since HUD text is always drawn 1:1.
  // 对齐到设备像素而不是 CSS 像素：125%/150% 缩放下整数 CSS 像素会落在设备像素之间，双线性采样会把字抹糊。
  // HUD 文字总是 1:1 绘制，所以也不用 mipmap。
  function place(panel, x, y) {
    const d = panel.dpr;
    const t = panel.texture;
    if (t.generateMipmaps) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; }
    panel.mesh.position.set(Math.round(x * d) / d + panel.pxW / 2, -Math.round(y * d) / d - panel.pxH / 2, 0);
  }
  // Same snapping for a panel positioned by its centre (used when a caller scales or animates it).
  // 以中心定位的面板用同样的对齐（调用方缩放或做动画时用）。
  function placeCenter(panel, cx, cy) {
    place(panel, cx - panel.pxW / 2, cy - panel.pxH / 2);
  }
  // The "超清" toggle sits in every HUD's bottom-right corner; Pointer.addLayer picks it up.
  // 「超清」开关固定在每个 HUD 右下角，由 Pointer.addLayer 接管点击。
  const superResControl = createSuperResControl(Panel, { roundRect, wrapText, font: FONT.ui });
  scene.add(superResControl.panel.mesh);
  scene.userData.superResControl = superResControl;
  stage.onResize(({ w, h }) => place(superResControl.panel, w - superResControl.size.w - 14, h - superResControl.size.h - 14));
  return { scene, camera, place, placeCenter, superResControl };
}

// ---------- search (the one native element) ----------

// Search drawn by the page itself: the native input lives inside the canvas as fallback content,
// so it can take focus and IME input while never being painted.
// 由页面自己绘制的搜索：原生输入框放在 canvas 的后备内容里，能获得焦点、接收输入法，但不会被绘制出来。
export function createCanvasSearch(stage, { onInput, onChange, onClose, label = '搜索壁纸名称、标签或工坊 ID' }) {
  const input = document.createElement('input');
  input.type = 'search';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', label);
  input.size = 60;
  const layer = stage.overlay(input);
  layer.place(0, 0, 600, 40);
  let open = false, composing = false, blinkT = 0;
  const api = {
    // Keep the invisible input over the drawn field so the IME candidate window opens next to it.
    // 让不可见的输入框盖在画出来的搜索框上，输入法候选窗就会出现在旁边。
    place(x, y, w, h) { layer.place(x, y, w, h); },
    get open() { return open; },
    get value() { return input.value; },
    get composing() { return composing; },
    get selection() { return [input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length]; },
    // Caret visibility for a 1 Hz blink, reset on every keystroke so typing never shows a missing caret.
    // 光标 1 Hz 闪烁；每次按键重置，打字时光标不会消失。
    caretOn(t) { return open && ((t - blinkT) % 1.06) < 0.62; },
    show() {
      open = true;
      layer.show(true);
      blinkT = performance.now() / 1000;
      input.focus({ preventScroll: true });
      input.select();
      onChange?.();
    },
    hide(commit = true) {
      open = false;
      composing = false;
      layer.show(false);
      stage.renderer.domElement.focus({ preventScroll: true });
      if (!commit) { input.value = ''; onInput(''); }
      onClose?.(input.value);
      onChange?.();
    },
    clear() { input.value = ''; onInput(''); onChange?.(); },
  };
  const touch = () => { blinkT = performance.now() / 1000; onChange?.(); };
  input.addEventListener('input', () => { onInput(input.value); touch(); });
  input.addEventListener('compositionstart', () => { composing = true; touch(); });
  input.addEventListener('compositionend', () => { composing = false; touch(); });
  input.addEventListener('keyup', touch);
  input.addEventListener('blur', () => { if (open) api.hide(true); });
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); api.hide(false); }
    else if (e.key === 'Enter') { e.preventDefault(); api.hide(true); }
    else touch();
  });
  return api;
}

// ---------- editor preview (wallpaper behind a simplified Antigravity window) ----------

const WALL_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const WALL_FRAG = `
precision highp float;
uniform sampler2D map; uniform float uContain, uHas, uImgAspect, uPlaneAspect, uOpacity, uBlur, uBright, uContrast, uSat, uDarken, uFade;
uniform vec3 uBg; uniform vec2 uTexel;
varying vec2 vUv;
vec2 cover(vec2 uv){ float r = uPlaneAspect / uImgAspect; if (r > 1.0) uv.y = (uv.y - 0.5) / r + 0.5; else uv.x = (uv.x - 0.5) * r + 0.5; return uv; }
vec3 sampleBlur(vec2 uv){
  if (uBlur < 0.01) return texture2D(map, uv).rgb;
  vec3 acc = vec3(0.0); float tot = 0.0;
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.39996; float r = sqrt(float(i) + 0.5) / 4.0;
    vec2 o = vec2(cos(a), sin(a)) * r * uBlur * uTexel;
    acc += texture2D(map, uv + o, log2(1.0 + uBlur * 0.5)).rgb; tot += 1.0;
  }
  return acc / tot;
}
void main(){
  vec2 uv = cover(vUv);
  if (uContain > 0.5) {
    float r = uPlaneAspect / uImgAspect;
    uv = vUv;
    if (r > 1.0) uv.x = (uv.x - 0.5) * r + 0.5; else uv.y = (uv.y - 0.5) / r + 0.5;
    if (min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) { gl_FragColor = vec4(uBg, 1.0); return; }
  }
  vec3 c = uHas > 0.5 ? sampleBlur(uv) : uBg;
  c *= uBright;
  c = (c - 0.5) * uContrast + 0.5;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat);
  c = mix(uBg, clamp(c, 0.0, 1.0), uOpacity * uFade);
  float d = length((vUv - 0.5) * vec2(1.0, 0.8)) * 1.35;
  c *= 1.0 - uDarken * smoothstep(0.25, 1.0, d) * 1.6;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

export function wallpaperMaterial({ bg = '#0c0b10' } = {}) {
  if (!wallpaperKept) { wallpaperKept = true; keepProgram(makeWallpaperMaterial(bg)); }
  return makeWallpaperMaterial(bg);
}
function makeWallpaperMaterial(bg) {
  return new THREE.ShaderMaterial({
    vertexShader: WALL_VERT,
    fragmentShader: WALL_FRAG,
    toneMapped: false,
    uniforms: {
      map: { value: null }, uContain: { value: 0 }, uHas: { value: 0 }, uImgAspect: { value: 16 / 9 }, uPlaneAspect: { value: 16 / 10 },
      uOpacity: { value: 0.68 }, uBlur: { value: 0 }, uBright: { value: 1.05 }, uContrast: { value: 1.1 }, uSat: { value: 1.1 },
      uDarken: { value: 0.18 }, uFade: { value: 1 }, uBg: { value: new THREE.Color(bg) }, uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    },
  });
}

export function setWallpaper(mat, tex) {
  // Setting the picture a large view already shows changes nothing; releasing and re-noting it would restart its enhancement.
  // 设置的就是大图已经在显示的那张时什么都不用做；先释放再登记会让它的增强重新来过。
  if (tex && mat.userData.superResLarge && mat.userData.largeBase === tex && mat.userData.releaseLarge) return;
  // Only large views (the editor preview) trigger 超清; thumbnails sharing this shader do not.
  // 只有大画面（编辑器预览）触发超清；用同一着色器的缩略图不触发。
  mat.userData.releaseLarge?.();
  mat.userData.releaseLarge = null;
  mat.userData.largeBase = null;
  mat.uniforms.map.value = tex;
  mat.uniforms.uHas.value = tex ? 1 : 0;
  if (tex) {
    mat.uniforms.uImgAspect.value = tex.userData.aspect || 16 / 9;
    const w = tex.image?.width || 1280, h = tex.image?.height || 720;
    // Blur radius is in "screen px at 1440 wide", independent of the preview image's resolution.
    // 模糊半径按「1440 宽屏幕上的像素」计，与预览图分辨率无关。
    mat.uniforms.uTexel.value.set(1 / 1440, (w / h) / 1440);
    // Noting the view publishes the best texture it already has, so this comes after the plain assignment above.
    // 登记大图时会立刻发布它已有的最好纹理，所以放在上面的直接赋值之后。
    if (mat.userData.superResLarge) {
      mat.userData.largeBase = tex;
      mat.userData.releaseLarge = noteLargeView(tex, value => { mat.uniforms.map.value = value; });
    }
  }
}

export function setLook(mat, v) {
  const u = mat.uniforms;
  u.uOpacity.value = v.opacity / 100;
  u.uBlur.value = v.blur;
  u.uBright.value = v.brightness / 100;
  u.uContrast.value = v.contrast / 100;
  u.uSat.value = v.saturate / 100;
  u.uDarken.value = v.darken / 100;
}

// Plain look for gallery thumbnails: same shader at neutral settings.
// 缩略图的中性外观：同一着色器的中性参数。
export const NEUTRAL = { opacity: 100, blur: 0, brightness: 100, contrast: 100, saturate: 100, darken: 0 };

let ghostTex = null;
const ghostExact = new Map();
// Simplified Antigravity window chrome; translucent so the wallpaper reads through like the acrylic skin.
// With px it is drawn at exactly that many device pixels wide, for a 1:1 screen-space preview (no mipmaps).
// 简化的 Antigravity 窗口；半透明，壁纸会像亚克力皮肤那样透出来。
// 传 px 时按恰好 px 个设备像素宽绘制，用于屏幕空间 1:1 预览（不用 mipmap）。
// sidebarScrim puts a rgba(12,11,16,0.72) rounded backing behind the sidebar list so its text survives bright wallpapers.
// sidebarScrim 在侧栏列表后面垫一块 rgba(12,11,16,0.72) 的圆角暗底，亮壁纸下侧栏文字也看得清。
export function ghostTexture(px, { sidebarScrim = false } = {}) {
  const key = px ? px + (sidebarScrim ? ':scrim' : '') : null;
  if (!px && !sidebarScrim && ghostTex) return ghostTex;
  if (px && ghostExact.has(key)) return ghostExact.get(key);
  const W = 1600, H = 1000;
  const c = document.createElement('canvas');
  c.width = px || W; c.height = px ? Math.round(px / 1.6) : H;
  const x = c.getContext('2d');
  x.scale(c.width / W, c.height / H);
  const panelFill = 'rgba(14,16,23,0.55)';
  x.fillStyle = 'rgba(10,11,16,0.62)'; x.fillRect(0, 0, W, 44);
  ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { x.fillStyle = 'rgba(255,255,255,0.22)'; x.beginPath(); x.arc(26 + i * 22, 22, 6, 0, 7); x.fill(); });
  x.font = '17px ' + FONT.ui; x.fillStyle = 'rgba(242,245,249,0.7)'; x.fillText('文件   编辑   选择   查看   窗口', 110, 28);
  x.fillStyle = 'rgba(242,245,249,0.85)';
  roundRect(x, 640, 10, 92, 24, 12); x.fillStyle = 'rgba(255,255,255,0.12)'; x.fill();
  x.fillStyle = 'rgba(242,245,249,0.8)'; x.fillText('壁纸', 668, 28);
  x.fillStyle = panelFill; x.fillRect(0, 44, 300, H - 44);
  x.fillStyle = 'rgba(255,255,255,0.06)'; x.fillRect(300, 44, 1, H - 44);
  if (sidebarScrim) {
    roundRect(x, 8, 52, 284, H - 60, 14);
    x.fillStyle = 'rgba(12,11,16,0.72)'; x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.10)'; x.lineWidth = 1.5; x.stroke();
  }
  x.font = '16px ' + FONT.ui;
  ['智能体', '  今天', '  修复壁纸缩放', '  首页改版讨论', '  汉化词库同步', '  昨天', '  Hub 搜索优化'].forEach((t, i) => {
    x.fillStyle = i === 2 ? 'rgba(255,255,255,0.09)' : 'transparent';
    if (i === 2) { roundRect(x, 12, 70 + i * 40, 276, 32, 8); x.fill(); }
    x.fillStyle = t.startsWith('  ') && (i === 1 || i === 5) ? 'rgba(242,245,249,0.38)' : 'rgba(242,245,249,0.72)';
    x.fillText(t.trim(), i === 0 ? 22 : 26, 92 + i * 40);
  });
  const lines = [[0.42, '#9CDCFE'], [0.6, '#E6E6E6'], [0.33, '#C586C0'], [0.72, '#E6E6E6'], [0.5, '#CE9178'], [0.28, '#E6E6E6'],
    [0.64, '#9CDCFE'], [0.46, '#E6E6E6'], [0.55, '#DCDCAA'], [0.38, '#E6E6E6'], [0.68, '#CE9178'], [0.3, '#9CDCFE']];
  lines.forEach(([w, col], i) => {
    x.globalAlpha = 0.5;
    x.fillStyle = col;
    roundRect(x, 380 + (i % 4 === 1 ? 32 : 0), 110 + i * 38, 900 * w, 11, 5.5); x.fill();
  });
  x.globalAlpha = 1;
  roundRect(x, 470, 780, 900, 150, 22);
  x.fillStyle = 'rgba(21,23,31,0.82)'; x.fill();
  x.strokeStyle = 'rgba(255,255,255,0.13)'; x.lineWidth = 1.5; x.stroke();
  x.font = '20px ' + FONT.ui; x.fillStyle = 'rgba(242,245,249,0.42)'; x.fillText('询问任何问题，@ 引用上下文', 500, 828);
  roundRect(x, 500, 878, 140, 30, 15); x.fillStyle = 'rgba(31,34,46,0.95)'; x.fill();
  x.font = '15px ' + FONT.ui; x.fillStyle = 'rgba(242,245,249,0.7)'; x.fillText('Gemini 3 Pro', 516, 898);
  x.fillStyle = 'rgba(242,245,249,0.92)'; x.beginPath(); x.arc(1328, 893, 17, 0, 7); x.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (!px) { t.anisotropy = 8; if (!sidebarScrim) ghostTex = t; return t; }
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  for (const [k, old] of ghostExact) { old.dispose(); ghostExact.delete(k); }
  ghostExact.set(key, t);
  return t;
}

// Editor preview group: wallpaper plane (shader) + window chrome on top. Width in world units, 16:10.
// 编辑器预览组：壁纸平面（着色器）+ 上层窗口外壳。宽度为世界单位，16:10。
// ghostPx: device-pixel width when the group is shown 1:1 in a HUD.
// ghostPx：在 HUD 中 1:1 显示时的设备像素宽度。
export function createEditorPreview(width, { bg, ghostPx, sidebarScrim = false } = {}) {
  const h = width / 1.6;
  const group = new THREE.Group();
  const mat = wallpaperMaterial({ bg });
  mat.uniforms.uPlaneAspect.value = 1.6;
  mat.userData.superResLarge = true;
  mat.addEventListener('dispose', () => { mat.userData.releaseLarge?.(); mat.userData.releaseLarge = null; mat.userData.largeBase = null; });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(width, h), mat);
  const point = new THREE.Vector3(), size = new THREE.Vector2();
  wall.onBeforeRender = (renderer, _scene, camera) => {
    const view = mat.userData.releaseLarge;
    if (!view?.update || !superRes.on) return;
    renderer.getSize(size);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const x of [-width / 2, width / 2]) for (const y of [-h / 2, h / 2]) {
      point.set(x, y, 0).applyMatrix4(wall.matrixWorld).project(camera);
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
    }
    view.update((maxX - minX) * size.x / 2, (maxY - minY) * size.y / 2, renderer.getPixelRatio(),
      mat.uniforms.uContain.value ? 'contain' : 'cover');
  };
  const ghost = new THREE.Mesh(new THREE.PlaneGeometry(width, h),
    new THREE.MeshBasicMaterial({ map: ghostTexture(ghostPx, { sidebarScrim }), transparent: true, toneMapped: false, depthWrite: false }));
  ghost.position.z = 0.001 * width;
  ghost.renderOrder = 2;
  // Antigravity draws the wallpaper cover-fitted across the whole window, so the preview starts as that fill (with the
  // window chrome on top); the button switches to the whole picture. Narrow windows have no room for the parameter
  // panel next to the chrome, so they still start on the whole picture.
  // Antigravity 把壁纸按 cover 铺满整个窗口，所以预览默认就是这种铺满（上面叠窗口外壳）；按钮可切到完整画面。
  // 窄窗里参数栏放不下，仍从完整画面开始。
  const fill = innerWidth >= 900;
  mat.uniforms.uContain.value = fill ? 0 : 1;
  ghost.visible = fill;
  group.add(wall, ghost);
  const control = document.createElement('button');
  control.textContent = fill ? '铺满模拟 · 切换完整画面' : '完整画面 · 切换铺满模拟';
  control.style.cssText = 'position:fixed;bottom:18px;left:18px;z-index:100;color:#f2f5f9;background:#15171f;border:1px solid #444;padding:9px;border-radius:8px';
  document.body.append(control);
  control.addEventListener('click', () => {
    const full = mat.uniforms.uContain.value === 0;
    mat.uniforms.uContain.value = full ? 1 : 0; ghost.visible = !full;
    control.textContent = full ? '完整画面 · 切换铺满模拟' : '铺满模拟 · 切换完整画面';
  });
  mat.addEventListener('dispose', () => control.remove());
  mat.addEventListener('dispose', () => {
    wall.geometry.dispose(); ghost.geometry.dispose(); ghost.material.dispose();
    mat.uniforms.map.value = null; mat.uniforms.uHas.value = 0;
  });
  return { group, wall, ghost, mat, width, height: h };
}

// ---------- apply (simulated in prototypes) ----------

// The Hub's own ranges; candidate sliders may be wider and percent-based, so values are mapped and clamped here.
// 正式 Hub 的取值范围；候选滑块可能更宽且以百分比计，在此换算并夹紧。
const HUB_RANGES = { opacity: [0.15, 1], blur: [0, 25], brightness: [50, 150], contrast: [50, 160], saturate: [30, 180], darken: [0, 50] };
const APPLY_POLL_MS = 1000;
const APPLY_PREPARED_POLL_MS = 5000;
const APPLY_STATUS_WAIT_MS = 120_000;

async function readApplication(operationId, signal) {
  const route = '/api/application' + (operationId ? '?operationId=' + encodeURIComponent(operationId) : '');
  const timeout = AbortSignal.timeout(10_000);
  const res = await hubFetch(route, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function hubSettings(params = {}) {
  const settings = {};
  for (const [key, [min, max]] of Object.entries(HUB_RANGES)) {
    const raw = Number(params[key]);
    if (!Number.isFinite(raw)) continue;
    const value = key === 'opacity' ? raw / 100 : raw;
    settings[key] = Math.min(max, Math.max(min, value));
  }
  return settings;
}

function operationId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

function applicationMessage(entry) {
  const key = 'error.' + entry.code;
  return globalThis.HubI18n.has(key) ? t(key) : entry.error || t('apply.failed');
}

async function watchApplication(identity, data, onProgress, signal) {
  const { operationId, resourceId } = identity;
  let lastConfirmed = null;
  const lookupUntil = Date.now() + APPLY_STATUS_WAIT_MS;
  let queryError;
  for (;;) {
    signal?.throwIfAborted();
    const current = data?.operation;
    if (current?.operationId === operationId && current.resourceId === resourceId) {
      if (current.status === 'visible') {
        return { success: true, activeId: data.activeResourceId,
          message: data.activeResourceId === resourceId ? t('apply.visible') : t('apply.historicalVisible') };
      }
      if (['failed', 'unavailable'].includes(current.status)) {
        throw new HubError(applicationMessage(current), current.code);
      }
      if (['requested', 'prepared'].includes(current.status)) {
        lastConfirmed = current;
        onProgress?.(current.manualStartRequired ? t('apply.manualStart') :
          current.phase === 'attempt-open' ? t('apply.attempt') :
          current.status === 'prepared' ? t('apply.prepared') : t('apply.preparing'), current);
      }
    } else if (queryError) {
      onProgress?.(lastConfirmed?.manualStartRequired ? t('stage.manualOffline') : t('stage.retry'));
    } else {
      onProgress?.(t('apply.checking'));
    }
    if (Date.now() >= lookupUntil) {
      if (data?.operation === lastConfirmed && lastConfirmed?.status === 'prepared') {
        return { pending: true, activeId: data.activeResourceId, message: lastConfirmed.manualStartRequired ?
          t('stage.manualRefresh') : t('stage.waiting') };
      }
      throw new HubError(lastConfirmed?.manualStartRequired ? t('stage.manualRefresh') :
        t('stage.unknown'), queryError ? 'APPLY_STATUS_UNAVAILABLE' : 'APPLY_UNCONFIRMED');
    }
    const delay = lastConfirmed?.status === 'prepared' && !queryError ? APPLY_PREPARED_POLL_MS : APPLY_POLL_MS;
    await new Promise(resolve => setTimeout(resolve, delay));
    signal?.throwIfAborted();
    try {
      data = await readApplication(operationId, signal);
      queryError = null;
    } catch (error) {
      if (error.code === 'HUB_SESSION_REQUIRED') throw error;
      data = null;
      queryError = error;
    }
  }
}

export async function restoreWallpaperApplication(onProgress, signal) {
  let data;
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      data = await readApplication(null, signal);
      break;
    } catch (error) {
      if (error.code === 'HUB_SESSION_REQUIRED' || signal?.aborted) throw error;
      if (attempt >= 2) throw new HubError(t('stage.unknown'), 'APPLY_STATUS_UNAVAILABLE');
      onProgress?.(t('stage.retry'));
      await new Promise(resolve => setTimeout(resolve, APPLY_POLL_MS));
    }
  }
  const latest = data.latestRequest;
  const failed = entry => ['failed', 'unavailable'].includes(entry?.status);
  const failure = failed(latest) ? latest : failed(data.operation) ? data.operation : null;
  const current = latest?.status === 'requested' ? latest : data.pendingOperation || data.operation;
  if (['requested', 'prepared'].includes(current?.status)) {
    const progress = failure ? (text, entry) => onProgress?.(applicationMessage(failure) + ' ' + text, entry) : onProgress;
    return watchApplication(current, { ...data, operation: current }, progress, signal);
  }
  if (failure) throw new HubError(applicationMessage(failure), failure.code);
  return { activeId: data.activeResourceId };
}

async function applyToHub(id, params, onProgress, signal) {
  const identity = identities.get(id);
  if (!identity) throw new HubError(t('error.RESOURCE_CHANGED'), 'RESOURCE_CHANGED');
  const request = { ...identity, operationId: operationId() };
  let res, data;
  try {
    res = await hubFetch('/api/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, autoRestart: true, ...hubSettings(params),
        frameRate: normalizeFrameRate(params.frameRate) }) });
    data = await res.json();
  } catch (error) {
    if (error.code === 'HUB_SESSION_REQUIRED') throw error;
    console.warn('[Wallpapers] Apply response unavailable:', error);
  }
  if (res && res.status >= 400 && res.status < 500 &&
      (data?.operation?.operationId !== request.operationId || data.operation.resourceId !== request.resourceId)) {
    throw new HubError(applicationMessage(data || {}), data?.code);
  }
  return watchApplication(request, data, onProgress, signal);
}

export async function applyWallpaper(id, params, onProgress, signal) {
  if (REAL_HUB) return applyToHub(id, params, onProgress, signal);
  // The prototype server knows nothing of the frame rate: only the real Hub receives it.
  // 原型服务不认帧率：只有正式 Hub 会收到它。
  const { frameRate, ...rest } = params;
  const res = await fetch('/api/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workshopId: id, ...rest }) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// ---------- toast in HUD ----------

export function createToast(hud, theme) {
  const p = new Panel(420, 52, {
    draw(ctx, panel) {
      const msg = panel.state.msg;
      if (!msg) return;
      ctx.font = '14px ' + FONT.ui;
      const w = Math.min(400, ctx.measureText(msg).width + 40);
      roundRect(ctx, (420 - w) / 2, 6, w, 40, 20);
      ctx.fillStyle = theme.toastBg; ctx.fill();
      ctx.fillStyle = theme.toastText; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, msg, w - 30), 210, 26.5);
    },
  });
  p.mesh.renderOrder = 50;
  hud.scene.add(p.mesh);
  let timer = 0;
  return {
    panel: p,
    show(msg, ms = 2600) {
      if (p.state.msg !== msg) { p.state.msg = msg; p.redraw(); }
      clearTimeout(timer);
      if (Number.isFinite(ms)) timer = setTimeout(() => { p.state.msg = ''; p.redraw(); }, ms);
    },
  };
}
