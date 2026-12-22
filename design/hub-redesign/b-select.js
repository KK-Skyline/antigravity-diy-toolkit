// Candidate B: stage select. A carousel of slabs over the focused wallpaper; the accent colour comes from that wallpaper.
// 候选 B：游戏选关。焦点壁纸铺满背景，前面是一排卡带；强调色取自当前壁纸。
import {
  THREE, TYPE_LABEL, FONT, loadLibrary, shuffle, matches, previewTexture, createStage, damp, reducedMotion,
  Panel, roundRect, fitText, drawSliders, Pointer, createHud, createCanvasSearch, createEditorPreview, wallpaperMaterial,
  setWallpaper, setLook, defaultParams, applyWallpaper, restoreWallpaperApplication, createToast, NEUTRAL, keepProgram, REAL_HUB, t,
} from './shared/kit.js';
import { superRes, noteLargeView, prefetch } from './shared/superres.js';

// Installed-font stack chosen for this candidate: heavy serif for stage names, a narrow HUD face for numbers.
// 本方案的字体：关卡名用粗宋体，数字和按键用窄体 HUD 字。
const F = {
  title: '"Source Han Serif SC Heavy", "Noto Serif SC Black", STZhongsong, serif',
  num: '"Agency FB", "Tw Cen MT Condensed", sans-serif',
  ui: '"Noto Sans SC", "Microsoft YaHei UI", sans-serif',
};
const CARD_W = 1.6, CARD_H = 0.9;
const accent = new THREE.Color('#ffffff');
const accentCss = () => '#' + accent.getHexString();
const theme = {
  text: '#f4f4f4', muted: 'rgba(244,244,244,0.5)', track: 'rgba(255,255,255,0.2)', get fill() { return accentCss(); },
  knob: '#ffffff', get focus() { return accentCss(); }, fontUi: F.ui, fontNum: F.num, toastBg: 'rgba(10,10,12,0.9)', toastText: '#f4f4f4',
};

const stage = createStage({ clear: '#08080a', toneMapping: THREE.NoToneMapping });
const { renderer } = stage;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
camera.position.set(0, 0.15, 6.4);
const hud = createHud(stage);
const pointer = new Pointer(renderer);
pointer.addLayer(scene, camera);
pointer.addLayer(hud.scene, hud.camera);
const toast = createToast(hud, theme);

// Full-screen backdrop: the focused wallpaper, blurred and dimmed by the same shader the preview uses.
// 全屏背景：焦点壁纸，用与预览相同的着色器模糊压暗。
const bgScene = new THREE.Scene();
const bgCam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, -1, 1);
// Key-art backdrop: sharp wallpaper on the right, diagonal dark cut on the left, duotone grade,
// halftone in the shadows, slow push-in, and a noisy diagonal wipe with a lit edge between wallpapers.
// 主视觉背景：右侧清晰壁纸、左侧斜切暗部、双色调调色、暗部半调网点、缓慢推镜，换图时斜向噪声溶解并带亮边。
const BG_FRAG = `
precision highp float;
uniform sampler2D mapA, mapB; uniform float hasA, hasB, aspA, aspB, uAspect, uMix, uTime;
uniform vec3 uAccent;
varying vec2 vUv;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
// The image owns the right 70% of the screen, cover-fitted and slowly pushed in. Videos play here full-bleed too;
// low-resolution stills are upgraded in place by the "超清" toggle rather than shrunk into a card.
// 图片占屏幕右侧 70%，铺满并缓慢推近。视频也在这里铺满播放；低分辨率静态图交给「超清」原地升级，不再缩成小卡片。
vec3 art(sampler2D m, float has, float asp, vec2 uv){
  if (has < 0.5) return vec3(0.03);
  vec2 box = vec2((uv.x - 0.30) / 0.70, uv.y);
  float boxAsp = uAspect * 0.70;
  float r = boxAsp / asp;
  vec2 t = box - 0.5;
  if (r > 1.0) t.y /= r; else t.x *= r;
  float z = 1.06 + 0.03 * sin(uTime * 0.07);
  vec2 cuv = clamp(t / z + vec2(0.012 * sin(uTime * 0.05), 0.008 * cos(uTime * 0.04)) + 0.5, 0.001, 0.999);
  return texture2D(m, cuv).rgb;
}
void main(){
  vec2 uv = vUv;
  vec3 a = art(mapA, hasA, aspA, uv);
  vec3 b = art(mapB, hasB, aspB, uv);
  float n = noise(uv * vec2(uAspect, 1.0) * 6.0) * 0.35 + noise(uv * 40.0) * 0.08;
  float front = uMix * 1.6 - (1.0 - uv.x) * 0.9 - uv.y * 0.25 - n + 0.25;
  float m = smoothstep(0.0, 0.04, front);
  vec3 c = mix(a, b, m);
  float edge = smoothstep(0.0, 0.03, front) * (1.0 - smoothstep(0.03, 0.09, front)) * step(0.001, uMix) * step(uMix, 0.999);

  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 deep = uAccent * 0.16;
  vec3 duo = mix(deep, mix(uAccent, vec3(1.0), 0.55), smoothstep(0.05, 0.95, l));
  c = mix(c, duo, 0.42);

  // Diagonal cut: the left third falls into shadow so the title can sit there.
  // 斜切：左侧三分之一落入暗部，留给标题。
  float cut = smoothstep(0.10, 0.66, uv.x + (uv.y - 0.5) * 0.22);
  float bottom = smoothstep(0.0, 0.38, uv.y);
  float top = 1.0 - smoothstep(0.55, 0.92, uv.y) * (1.0 - smoothstep(0.35, 0.8, uv.x)) * 0.55;
  float lit = cut * mix(0.45, 1.0, bottom) * top;
  vec3 shadow = deep * 0.6 + vec3(0.012);
  c = mix(shadow, c, lit);

  // Halftone only where the image is in shadow, scaled by what the image would have been there.
  // 半调网点只出现在暗部，点的大小取决于原图在该处的亮度。
  vec2 g = uv * vec2(uAspect, 1.0) * 120.0;
  mat2 rot = mat2(0.7071, -0.7071, 0.7071, 0.7071);
  vec2 cell = fract(rot * g) - 0.5;
  float dotR = sqrt(l) * 0.42 * (1.0 - lit);
  float dotMask = 1.0 - smoothstep(dotR - 0.08, dotR, length(cell));
  c += uAccent * dotMask * 0.16;

  c += uAccent * edge * 1.4;
  float v = length((uv - vec2(0.62, 0.55)) * vec2(1.1, 1.3));
  c *= 1.0 - smoothstep(0.55, 1.15, v) * 0.55;
  c += (hash(uv * 900.0 + uTime) - 0.5) * 0.025;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const bgMat = new THREE.ShaderMaterial({
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: BG_FRAG,
  toneMapped: false,
  uniforms: {
    mapA: { value: null }, mapB: { value: null }, hasA: { value: 0 }, hasB: { value: 0 }, aspA: { value: 1 }, aspB: { value: 1 },
    uAspect: { value: 1.6 }, uMix: { value: 0 }, uTime: { value: 0 }, uAccent: { value: new THREE.Color('#8a8a90') },
  },
});
const bg = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), bgMat);
bgScene.add(bg);

// Giant outline of the stage name behind the cards: depth without another picture.
// 卡片后方超大的空心关卡名：不再加图也能有纵深。
const ghostTitle = new Panel(2400, 420, {
  worldW: 1.25,
  draw(ctx, p) {
    const t = p.state.text || '';
    ctx.font = '330px ' + F.title;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.textBaseline = 'middle';
    ctx.strokeText(t, 0, 210);
  },
});
ghostTitle.mesh.position.set(-0.08, -0.06, 0.1);
bgScene.add(ghostTitle.mesh);

// Dust motes drifting through the key art, tinted by the accent.
// 在主视觉里漂浮的微尘，颜色跟随强调色。
const DUST = 260;
const dustGeo = new THREE.BufferGeometry();
const dustPos = new Float32Array(DUST * 3), dustSeed = new Float32Array(DUST);
for (let i = 0; i < DUST; i++) {
  dustPos[i * 3] = (Math.random() - 0.5) * 12; dustPos[i * 3 + 1] = (Math.random() - 0.5) * 6; dustPos[i * 3 + 2] = -3 + Math.random() * 5;
  dustSeed[i] = Math.random();
}
dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
const dustMat = new THREE.PointsMaterial({ size: 0.035, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, color: '#ffffff' });
const dust = new THREE.Points(dustGeo, dustMat);
scene.add(dust);
stage.onResize(({ w, h }) => {
  camera.aspect = w / h; camera.updateProjectionMatrix();
  bgMat.uniforms.uAspect.value = w / h;
  bgCam.left = -w / h / 2; bgCam.right = w / h / 2; bgCam.updateProjectionMatrix();
  bg.scale.x = w / h;
  ghostTitle.mesh.position.set(-w / h / 2 + 0.625 + 0.03, -0.08, 0.1);
});

// ---------- state ----------

let all = [], activeId = null, filter = 'all', query = '', seed = Date.now();
let libraryState = 'loading', applicationBusy = false, applicationWatch = null;
let pool = [], focus = 0, focusF = 0, mode = 'browse';
// cards is sparse and indexed by pool position: only the cards within WINDOW of the focus exist.
// cards 是按列表位置索引的稀疏数组：只有焦点前后 WINDOW 张以内的卡片存在。
let cards = [];
let search = null;
const params = defaultParams();
let rig = null, rigT = 0;
let editorItem = null;
const FILTERS = [['all', '全部'], ['scene', '场景'], ['video', '视频'], ['web', '网页']];
const typeCount = {};

function rebuildPool() {
  const list = all.filter(w => (filter === 'all' || w.type === filter) && matches(w, query));
  pool = query ? list : shuffle(list, seed);
}

// ---------- cards ----------

const slabGeo = new THREE.BoxGeometry(CARD_W + 0.04, CARD_H + 0.04, 0.06);
// Card backs come and go with the strip; keep their shader compiled (see keepProgram in kit.js).
// 卡片背板随卡片带不断创建和释放；让它的着色器保持编译状态（见 kit.js 的 keepProgram）。
keepProgram(new THREE.MeshBasicMaterial({ color: '#16161a' }));
const faceGeo = new THREE.PlaneGeometry(CARD_W, CARD_H);
// The strip is a window onto the whole list: stepping creates the cards coming into view and disposes the ones far
// behind, so ← → runs from the first wallpaper to the last with no batches.
// 卡片带是整列壁纸上的一扇窗：翻动时创建即将进入视野的卡片、释放远远落在后面的卡片，
// 所以 ← → 能从第一张一直翻到最后一张，不再分批。
const WINDOW = 7;
function cardX(o) { const ao = Math.abs(o); return Math.sign(o) * (ao < 1 ? ao * 1.95 : 1.95 + (ao - 1) * 1.18); }
function dropCard(i) {
  const c = cards[i];
  scene.remove(c.group); pointer.off(c.face); c.face.material.dispose(); c.slab.material.dispose();
  delete cards[i];
}
function buildCards() {
  if (editorItem) leave();
  cards.forEach((c, i) => dropCard(i));
  cards = [];
  focus = 0; focusF = 0;
  syncCards();
  onFocusChange();
}
function syncCards() {
  cards.forEach((c, i) => { if (Math.abs(i - focus) > WINDOW + 2) dropCard(i); });
  for (let i = Math.max(0, focus - WINDOW); i <= Math.min(pool.length - 1, focus + WINDOW); i++) if (!cards[i]) makeCard(i);
}
function makeCard(i) {
    const item = pool[i];
    const group = new THREE.Group();
    const slab = new THREE.Mesh(slabGeo, new THREE.MeshBasicMaterial({ color: '#16161a' }));
    const mat = wallpaperMaterial({ bg: '#16161a' });
    mat.uniforms.uPlaneAspect.value = CARD_W / CARD_H;
    setLook(mat, NEUTRAL);
    const face = new THREE.Mesh(faceGeo, mat);
    face.position.z = 0.031;
    group.add(slab, face);
    // Start a new card where the strip already puts it, so it slides in with its neighbours instead of flying from the centre.
    // 新卡片直接放在卡片带给它的位置，跟着邻居一起滑入，而不是从中间飞出来。
    group.position.set(cardX(i - focusF), -0.75, -Math.abs(i - focusF) * 0.55);
    group.rotation.y = -Math.max(-1, Math.min(1, i - focusF)) * 0.42;
    scene.add(group);
    const card = { item, group, slab, face, mat, hover: 0 };
    pointer.on(face, {
      onClick: () => { if (mode !== 'browse') return; if (focus === i) enter(); else setFocus(i); },
      onHover: on => { card.hovered = on; },
    });
    cards[i] = card;
    if (item.hasPreview !== false) previewTexture(item.id).then(t => {
      if (cards[i] !== card) return;
      setWallpaper(card.mat, t);
      if (i === focus) onFocusChange();
    }).catch(error => console.warn('[preview] Card preview unavailable:', error));
}

function setFocus(i) {
  const n = Math.max(0, Math.min(pool.length - 1, i));
  if (n === focus) return;
  focus = n;
  // A long jump (Home/End) lands without sliding past hundreds of cards.
  // 远距离跳转（Home/End）直接落位，不从几百张卡片前滑过。
  if (Math.abs(focus - focusF) > WINDOW) focusF = focus - Math.sign(focus - focusF) * 2;
  syncCards();
  onFocusChange();
}

// Average the focused image into an accent: keep its hue, push it bright enough to read on dark.
// 把焦点图平均成强调色：保留色相，提亮到在深色上可读。
const sampler = document.createElement('canvas');
sampler.width = sampler.height = 6;
const sctx = sampler.getContext('2d', { willReadFrequently: true });
let bgSwap = null, releaseBackdrop = null, backdropBase = null;
function enhanceBackdrop(tex) {
  if (backdropBase === tex) return;
  releaseBackdrop?.(); backdropBase = tex;
  let published = tex;
  superRes.setUnavailable('');
  releaseBackdrop = noteLargeView(tex, next => {
    const u = bgMat.uniforms;
    for (const key of ['mapA', 'mapB']) if (u[key].value === published) u[key].value = next;
    if (bgSwap === published) bgSwap = next;
    if (bgPending === published) bgPending = next;
    published = next;
  });
}
function onFocusChange() {
  const card = cards[focus];
  titlePanel.redraw();
  if (liveVideo && liveVideo.userData.card !== card) retireVideo();
  if (!liveVideo) queueVideo(card);
  ghostTitle.state.text = card?.item.title || '';
  ghostTitle.redraw();
  if (!card || card.item.hasPreview === false) {
    const u = bgMat.uniforms;
    releaseBackdrop?.(); releaseBackdrop = null; backdropBase = null;
    bgSwap = null; bgPending = null;
    u.mapA.value = null; u.mapB.value = null;
    u.hasA.value = 0; u.hasB.value = 0; u.uMix.value = 0;
    superRes.setUnavailable('');
    accentTo.set('#ffffff');
  }
  if (!card) return;
  const tex = card.mat.uniforms.map.value;
  if (tex?.image) {
    sctx.drawImage(tex.image, 0, 0, 6, 6);
    const d = sctx.getImageData(0, 0, 6, 6).data;
    let best = null, bestS = -1;
    for (let i = 0; i < d.length; i += 4) {
      const c = new THREE.Color(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255);
      const hsl = c.getHSL({});
      if (hsl.s * (1 - Math.abs(hsl.l - 0.5)) > bestS) { bestS = hsl.s * (1 - Math.abs(hsl.l - 0.5)); best = hsl; }
    }
    const target = new THREE.Color().setHSL(best.h, Math.min(0.85, best.s * 1.3 + 0.15), 0.66);
    accentTo.copy(target);
    // Focus can be re-announced for the same card (its preview just arrived): keep its video if one is already up.
    // 同一张卡可能被再次通知焦点（它的预览刚到）：如果它的视频已经在放，就保留视频。
    if (liveVideo?.userData.card !== card) bgSwap = tex;
    // The backdrop shows this card's texture full-screen: upgrade it, and warm the neighbours (current first).
    // 背景把这张卡的纹理铺成全屏：给它升级，并预热左右邻居（当前在前）。
    if (liveVideo?.userData.card !== card) enhanceBackdrop(tex);
    prefetch([0, 1, -1, 2, -2, 3, -3].map(d => pool[focus + d]).filter(item => item && item.hasPreview !== false).map(item => item.id));
  }
}
const accentTo = new THREE.Color('#ffffff');

// Video wallpapers: once focus rests on one for 450 ms, its real video replaces the still as the backdrop.
// 视频壁纸：焦点停留 450ms 后，用真实视频替换静态图作为背景。
// At most one video is loading at a time: moving focus aborts the one still loading, so stepping through video
// wallpapers no longer leaves a trail of downloads running until each reaches its first frame.
// 同一时间最多加载一个视频：焦点移开时中止还在加载的那个，连续翻视频壁纸时不会留下一串下载、各自跑到首帧才停。
// videoCard is the card whose video is queued, loading, or failed to load (so it is not retried on every notice).
// videoCard 是视频正在排队、加载中或加载失败的那张卡（失败后不会在每次通知时重试）。
let videoTimer = 0, liveVideo = null, loadingVideo = null, videoCard = null;
function stopVideo(el) { el.pause(); el.removeAttribute('src'); el.load(); }
function queueVideo(card) {
  if (videoCard === card) return;
  clearTimeout(videoTimer);
  if (loadingVideo) { stopVideo(loadingVideo.el); loadingVideo = null; }
  videoCard = null;
  if (reducedMotion || card?.item.type !== 'video' || !card.item.videoRevision) return;
  videoCard = card;
  videoTimer = setTimeout(() => {
    const el = document.createElement('video');
    el.muted = true; el.loop = true; el.playsInline = true; el.preload = 'auto';
    el.src = '/video/' + card.item.id + '?revision=' + encodeURIComponent(card.item.videoRevision);
    loadingVideo = { el, card };
    el.addEventListener('loadeddata', () => {
      const ownsLoad = loadingVideo?.el === el;
      if (ownsLoad) loadingVideo = null;
      if (!ownsLoad || cards[focus] !== card) { stopVideo(el); return; }
      if (videoCard === card) videoCard = null;
      const vt = new THREE.VideoTexture(el);
      vt.colorSpace = THREE.SRGBColorSpace;
      vt.userData.aspect = el.videoWidth / el.videoHeight;
      vt.userData.video = el;
      vt.userData.card = card;
      el.play().catch(() => {});
      retireVideo();
      liveVideo = vt;
      releaseBackdrop?.(); releaseBackdrop = null; backdropBase = null;
      superRes.setUnavailable('video');
      bgSwap = vt;
    }, { once: true });
    // No video on the server (404) or an unsupported codec: the still stays.
    // 服务端没有视频（404）或编码不支持：保留静态图。
    el.addEventListener('error', () => {
      if (loadingVideo?.el === el) loadingVideo = null;
      // An aborted load (src removed) also fires error; only report a real failure.
      // 中止加载（移除 src）也会触发 error；只报告真正的失败。
      if (el.getAttribute('src')) console.info('[B] video backdrop unavailable for ' + card.item.id);
    }, { once: true });
  }, 450);
}
// A retired video keeps playing until neither half of the backdrop wipe shows it any more; a fixed delay was too short
// when quick steps queue wipes back to back, and stopping it while still bound logged "texImage2D: no video".
// 退役的视频会一直播放，直到背景溶解的两半都不再显示它；固定延时在快速翻动、溶解排队时不够长，
// 仍在绑定时停掉会报「texImage2D: no video」。
const retired = [];
function retireVideo() {
  const old = liveVideo;
  liveVideo = null;
  // Paused at once (a frozen frame is invisible in a 0.7 s wipe), released once the wipe no longer shows it.
  // 立即暂停（0.7 秒的溶解里看不出定格），等溶解不再显示它时再释放。
  if (old) { old.userData.video.pause(); retired.push(old); }
}
function stopRetired(U) {
  for (let i = retired.length - 1; i >= 0; i--) {
    const vt = retired[i];
    if (U.mapA.value === vt || U.mapB.value === vt || bgSwap === vt || bgPending === vt) continue;
    stopVideo(vt.userData.video); vt.dispose();
    retired.splice(i, 1);
  }
}

// ---------- enter / preview ----------

function enter() {
  const card = cards[focus];
  if (!card) return;
  mode = 'preview';
  editorItem = card.item;
  Object.assign(params, defaultParams());
  rig = createEditorPreview(3.6, { bg: '#0c0b10' });
  setLook(rig.mat, params);
  setWallpaper(rig.mat, card.mat.uniforms.map.value);
  const targetRig = rig;
  if (editorItem.hasPreview !== false) previewTexture(editorItem.id).then(t => {
    if (rig === targetRig) setWallpaper(targetRig.mat, t);
  }).catch(err => console.warn('[preview] original retained:', err));
  scene.add(rig.group);
  rigT = 0;
  sidePanel.redraw();
  hint.redraw();
  titlePanel.redraw();
}
function leave() {
  if (rig) { scene.remove(rig.group); rig.mat.dispose(); }
  rig = null;
  editorItem = null;
  mode = 'browse';
  hint.redraw();
  titlePanel.redraw();
}

async function doApply() {
  const item = editorItem;
  if (!item || applicationBusy) return;
  await trackApplication((onProgress, signal) => applyWallpaper(item.id, { ...params }, onProgress, signal),
    t('stage.submitting', '正在换上「' + fitTitle(item.title) + '」…', { title: fitTitle(item.title) }), item);
}

function stageError(error) {
  return error.code === 'HUB_SESSION_REQUIRED' ? t('error.HUB_SESSION_REQUIRED') : error.message;
}

function showApplicationProgress(text) { toast.show(text, Infinity); }

async function trackApplication(run, initial, item) {
  applicationWatch?.abort();
  const watch = new AbortController();
  applicationWatch = watch;
  applicationBusy = true;
  sidePanel.redraw();
  if (initial) showApplicationProgress(initial);
  try {
    const r = await run((text, current) => {
      if (watch.signal.aborted) return;
      if (applicationBusy && current?.status === 'prepared') {
        applicationBusy = false;
        sidePanel.redraw();
      }
      showApplicationProgress(text);
    }, watch.signal);
    if (watch.signal.aborted) return;
    if (Object.hasOwn(r, 'activeId')) activeId = r.activeId;
    else if (r.simulated) activeId = item?.id;
    if (r.pending) showApplicationProgress(r.message);
    else if (r.message) toast.show(r.message, 5000);
    else if (r.simulated) toast.show('已换上（原型演示，未真正应用）');
  } catch (e) {
    if (watch.signal.aborted) return;
    if (['APPLY_STATUS_UNAVAILABLE', 'APPLY_UNCONFIRMED', 'HUB_SESSION_REQUIRED', 'WALLPAPER_RECOVERY_PENDING'].includes(e.code)) {
      showApplicationProgress(stageError(e));
    } else {
      toast.show(e.message, 5000);
    }
  } finally {
    if (applicationWatch === watch) {
      applicationWatch = null;
      applicationBusy = false;
      sidePanel.redraw(); titlePanel.redraw();
    }
  }
}
const fitTitle = t => t.length > 18 ? t.slice(0, 17) + '…' : t;

// ---------- HUD ----------

// Largest size (in 4 px steps, not below min) at which text fits maxW: one measurement instead of a shrink loop,
// since this runs on every focus change.
// 文本能放进 maxW 的最大字号（按 4px 取整，不低于 min）：只量一次，不再逐级缩小重量，因为每次换焦点都会调用。
function fitSize(ctx, text, maxW, size, min, face) {
  ctx.font = size + 'px ' + face;
  const w = ctx.measureText(text).width;
  if (w > maxW) size = Math.max(min, Math.floor(size * maxW / w / 4) * 4);
  ctx.font = size + 'px ' + face;
  return size;
}

function keycap(ctx, x, y, label) {
  ctx.font = '15px ' + F.num;
  const w = Math.max(22, ctx.measureText(label).width + 12);
  roundRect(ctx, x, y - 11, w, 22, 5);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + 0.5);
  ctx.textAlign = 'left';
  return w;
}

const topPanel = new Panel(860, 64, {
  draw(ctx, p) {
    ctx.textBaseline = 'middle';
    let x = 28;
    // The original library exists only on the real Hub; prototype previews keep their original top-left layout.
    // 只有正式 Hub 有最初的壁纸库路由，原型预览保持原来的左上角布局。
    if (REAL_HUB) {
      const label = '← 进入壁纸库';
      ctx.font = '600 15px ' + F.ui;
      const w = ctx.measureText(label).width;
      roundRect(ctx, x, 12, w + 26, 40, 20);
      ctx.fillStyle = p.hover?.key === 'library' ? 'rgba(255,255,255,0.18)' : 'rgba(12,12,15,0.55)';
      ctx.fill();
      ctx.strokeStyle = p.hover?.key === 'library' ? accentCss() : 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = p.hover?.key === 'library' ? '#fff' : 'rgba(255,255,255,0.82)';
      ctx.fillText(label, x + 13, 32);
      p.region(x, 12, w + 26, 40, { key: 'library', onClick: () => { location.href = '/library'; } });
      x += w + 26 + 20;
    }
    x += keycap(ctx, x, 32, 'Q') + 18;
    ctx.font = '18px ' + F.num;
    for (const [k, name] of FILTERS) {
      const n = typeCount[k] ?? 0;
      const label = name + '  ' + n;
      ctx.font = (filter === k ? '700 ' : '400 ') + '16px ' + F.ui;
      const w = ctx.measureText(label).width;
      ctx.fillStyle = filter === k ? '#fff' : p.hover?.key === k ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.5)';
      ctx.fillText(label, x, 32);
      if (filter === k) { ctx.fillStyle = accentCss(); ctx.fillRect(x, 46, w, 3); }
      p.region(x - 8, 10, w + 16, 44, { key: k, onClick: () => setFilter(k) });
      x += w + 28;
    }
    keycap(ctx, x - 6, 32, 'E');
  },
});
const topRight = new Panel(420, 64, {
  draw(ctx, p) {
    ctx.textBaseline = 'middle';
    ctx.font = '15px ' + F.ui;
    const items = [['search', query ? '搜索：' + fitText(ctx, query, 110) : '搜索', '/', showSearch]];
    let x = 420 - 28;
    for (const [k, label, key, fn] of items.reverse()) {
      const w = ctx.measureText(label).width;
      x -= w;
      ctx.fillStyle = p.hover?.key === k ? '#fff' : 'rgba(255,255,255,0.78)';
      ctx.fillText(label, x, 32);
      const kw = 26;
      keycap(ctx, x - kw - 6, 32, key);
      p.region(x - kw - 12, 10, w + kw + 20, 44, { key: k, onClick: fn });
      x -= kw + 34;
    }
  },
});

// Search takes over the stage-name slot: the query is typeset like a stage name, with a heavy accent caret.
// 搜索占用关卡名的位置：输入的字按关卡名排版，配一根粗的强调色光标。
function drawSearch(ctx) {
  const q = search.value;
  const maxW = Math.min(960, layout.w - 100);
  ctx.textBaseline = 'alphabetic';
  ctx.font = '15px ' + F.ui;
  ctx.fillStyle = accentCss();
  ctx.fillText('搜索', 4, 40);
  ctx.font = '24px ' + F.num;
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  const hit = q ? pool.length + ' / ' + all.length : all.length + '';
  ctx.fillText(hit, 52, 40);
  ctx.font = '15px ' + F.ui;
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillText(q ? (pool.length ? '张命中' : '张命中，换个关键词试试') : '张可搜', 60 + ctx.measureText(hit).width * 1.5, 40);
  const size = fitSize(ctx, q, maxW - 20, 76, 36, F.title);
  const base = 64 + size;
  const [s0, s1] = search.selection;
  const wTo = i => ctx.measureText(q.slice(0, i)).width;
  if (!q) {
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillText(fitText(ctx, '名称、标签或工坊 ID', maxW), 0, base);
  } else {
    if (s1 > s0) {
      ctx.fillStyle = accentCss() + '55';
      ctx.fillRect(wTo(s0), base - size * 0.86, wTo(s1) - wTo(s0), size * 1.04);
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillText(q, 0, base);
    if (search.composing) {
      ctx.setLineDash([6, 5]); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, base + 10); ctx.lineTo(wTo(q.length), base + 10); ctx.stroke(); ctx.setLineDash([]);
    }
  }
  if (search.caretOn(performance.now() / 1000) && s0 === s1) {
    ctx.fillStyle = accentCss();
    ctx.fillRect(wTo(s1) + (q ? 4 : 0), base - size * 0.82, Math.max(5, size * 0.075), size * 0.98);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(0, base + 22, maxW, 2);
  ctx.fillStyle = accentCss();
  ctx.fillRect(0, base + 22, Math.min(maxW, Math.max(q ? wTo(q.length) + 10 : 0, 0)), 2);
}
let caretShown = false;

// Stage name: the big type moment of this candidate.
// 关卡名：这个方案里最大的字。
const titlePanel = new Panel(980, 230, {
  draw(ctx) {
    if (search?.open) return drawSearch(ctx);
    const card = cards[focus];
    if (!card) {
      ctx.font = '36px ' + F.title; ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText(libraryState === 'loading' ? t('stage.loading', '正在读取壁纸库…') : libraryState === 'failed' ? t('stage.loadFailed', '无法读取壁纸库') :
        all.length === 0 ? t('stage.empty', '壁纸库为空') : query ? t('stage.noMatch', '没有匹配的壁纸。换个关键词，或按 Esc 清空搜索。') :
        t('stage.category', '这个分类没有壁纸。'), 0, 120);
      return;
    }
    const { item } = card;
    const pos = focus + 1;
    ctx.textBaseline = 'alphabetic';
    ctx.font = '24px ' + F.num;
    ctx.fillStyle = accentCss();
    ctx.fillText(String(pos).padStart(3, '0') + ' / ' + pool.length, 4, 40);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '15px ' + F.ui;
    const meta = (TYPE_LABEL[item.type] || item.type) + (item.hasPreview === false ? t('stage.noCover', '，无封面预览') :
      item.hasAnimated ? t('stage.animated', '，带动态预览') : '') + (item.id === activeId ? t('stage.active', '，正在使用') : '');
    ctx.fillText(meta, 150, 40);
    ctx.fillStyle = '#ffffff';
    const maxW = Math.min(960, layout.w - 100);
    const size = fitSize(ctx, item.title, maxW, 92, 40, F.title);
    ctx.fillText(fitText(ctx, item.title, maxW), 0, 70 + size);
    if (item.tags.length) {
      ctx.font = '15px ' + F.ui; ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillText(item.tags.slice(0, 4).join('　'), 4, 70 + size + 40);
    }
  },
});

const SIDE_H = 536;
function previewLayout(w, h) {
  // Reserve the header and both bottom controls before fitting the preview and its buttons.
  // 先为顶部导航和底部两个控件留位，再安放预览和操作面板。
  const stacked = w < 600;
  const room = Math.max(1, h - 72 - 64);
  const previewH = stacked ? Math.min(w / 1.6, Math.max(room * 0.23, room - SIDE_H), room * 0.36) : 0;
  const scale = Math.min(1, (room - previewH) / SIDE_H, Math.max(1, w - 24) / 360);
  const x = stacked ? w / 2 : w - Math.min(40, w * 0.035) - 180 * scale;
  const y = 72 + previewH + (room - previewH) / 2;
  return { scale, x, y, stacked, previewH, previewW: stacked ? w : x - 180 * scale };
}
const sidePanel = new Panel(360, SIDE_H, {
  draw(ctx, p) {
    roundRect(ctx, 0, 0, 360, SIDE_H, 18);
    ctx.fillStyle = 'rgba(12,12,15,0.82)'; ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '24px ' + F.title;
    ctx.fillText('放进 Antigravity 试试', 28, 40);
    ctx.font = '13px ' + F.ui; ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText(editorItem?.hasPreview === false ? t('stage.noPreview', '暂无封面预览，可以直接应用。') :
      t('stage.hint', '左边就是编辑器里的样子。双击滑块恢复默认。'), 28, 67, 304);
    drawSliders(ctx, p, { x: 28, y: 90, w: 304, rowH: 45, params, theme, onChange: () => rig && setLook(rig.mat, params) });
    const by = 420;
    roundRect(ctx, 28, by, 304, 50, 25);
    ctx.fillStyle = applicationBusy ? '#76767d' : accentCss(); ctx.fill();
    ctx.fillStyle = '#101014'; ctx.font = '700 17px ' + F.ui; ctx.textAlign = 'center';
    ctx.fillText(applicationBusy ? t('stage.checking', '正在查询应用状态…') : editorItem?.id === activeId ? t('stage.again', '重新应用这张') : t('stage.use', '就用这张'), 180, by + 31);
    if (!applicationBusy) p.region(28, by, 304, 50, { key: 'apply', onClick: doApply });
    ctx.fillStyle = p.hover?.key === 'back' ? '#fff' : 'rgba(255,255,255,0.6)'; ctx.font = '15px ' + F.ui;
    keycap(ctx, 124, by + 80, 'Esc');
    ctx.font = '15px ' + F.ui;
    ctx.fillText('返回选关', 172, by + 80);
    p.region(120, by + 60, 120, 40, { key: 'back', onClick: leave });
    ctx.textAlign = 'left';
  },
});

const hint = new Panel(760, 40, {
  draw(ctx) {
    let x = 0;
    const items = search?.open ? [['Enter', '选定'], ['Esc', '取消搜索']]
      : [['← →', '选择'], ['Home End', '首尾'], ['Enter', '进入'], ['/', '搜索']];
    ctx.textBaseline = 'middle';
    for (const [k, label] of items) {
      x += keycap(ctx, x, 20, k) + 8;
      ctx.font = '14px ' + F.ui; ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText(label, x, 20);
      x += ctx.measureText(label).width + 26;
    }
  },
});
for (const p of [topPanel, topRight, titlePanel, sidePanel, hint]) { hud.scene.add(p.mesh); pointer.on(p.mesh, {}); p.mesh.userData.passThrough = true; }

let layout = { w: 1, h: 1 };
stage.onResize(({ w, h }) => {
  const preview = previewLayout(w, h);
  layout = { w, h, preview };
  const headerScale = Math.min(1, w / 900);
  topPanel.mesh.scale.setScalar(headerScale);
  hud.placeCenter(topPanel, Math.min(100, Math.max(0, w - 900)) + 430 * headerScale, 32);
  topRight.mesh.scale.setScalar(headerScale);
  hud.placeCenter(topRight, w - 210 * headerScale, 32);
  hud.place(hint, 28, h - 52);
  const toastW = Math.min(420, (preview.stacked ? w : preview.previewW) - 16);
  toast.panel.mesh.scale.setScalar(Math.max(1, toastW) / 420);
  hud.placeCenter(toast.panel, preview.previewW / 2, preview.stacked ? 72 + preview.previewH / 2 : h - 92);
  sidePanel.mesh.scale.setScalar(preview.scale);
  hud.placeCenter(sidePanel, preview.x, preview.y);
});

search = createCanvasSearch(stage, {
  onInput(v) { query = v; rebuildPool(); buildCards(); },
  onChange() { titlePanel.redraw(); topRight.redraw(); hint.redraw(); },
});

function setFilter(k) { filter = k; search.clear(); topPanel.redraw(); }
function showSearch() { if (editorItem) leave(); search.show(); }

// ---------- input ----------

addEventListener('keydown', e => {
  if (search.open || e.defaultPrevented) return;
  if (e.key === 'Escape' && mode === 'preview') { leave(); return; }
  if (e.target?.closest?.('a,button,input,textarea,select,[contenteditable]')) return;
  if (e.key === 'Escape') { if (query) search.clear(); return; }
  if (mode === 'preview') return;
  const fi = FILTERS.findIndex(f => f[0] === filter);
  if (e.key === 'ArrowRight') setFocus(focus + 1);
  else if (e.key === 'ArrowLeft') setFocus(focus - 1);
  else if (e.key === 'Home') setFocus(0);
  else if (e.key === 'End') setFocus(pool.length - 1);
  else if (e.key === 'Enter') enter();
  else if (e.key === 'q' || e.key === 'Q') setFilter(FILTERS[(fi + 3) % 4][0]);
  else if (e.key === 'e' || e.key === 'E') setFilter(FILTERS[(fi + 1) % 4][0]);
  else if (e.key === '/') showSearch();
  else return;
  e.preventDefault();
});
let wheelAcc = 0;
pointer.onWheel = e => {
  if (mode !== 'browse') return;
  wheelAcc += e.deltaY + e.deltaX;
  if (Math.abs(wheelAcc) > 90) { setFocus(focus + Math.sign(wheelAcc)); wheelAcc = 0; }
};

// ---------- loop ----------

const clock = new THREE.Clock();
let bgPending = null, accentDrawn = 0, accentDirty = false;
const accentTarget = () => '#' + accentTo.getHexString();
function frame() {
  stage.syncPixelRatio();
  const dt = Math.min(clock.getDelta(), 0.05);
  const k = reducedMotion ? 60 : 7;
  focusF = damp(focusF, focus, k, dt);
  const prev = accentCss();
  accent.lerp(accentTo, 1 - Math.exp(-5 * dt));
  // The accent fades for about a second after each focus change; redrawing the panels on every frame of that fade
  // was most of the main-thread time while scrolling, so it redraws at most 12 times a second (and once at the end).
  // 每次换焦点后强调色要渐变约一秒；渐变的每一帧都重画面板，曾占滚动时主线程的大部分时间，
  // 所以最多每秒重画 12 次（渐变结束时再画一次）。
  if (accentCss() !== prev) {
    accentDirty = true;
    const now = performance.now();
    if (now - accentDrawn > 83 || accentCss() === accentTarget()) {
      accentDrawn = now; accentDirty = false;
      if (mode === 'preview') sidePanel.redraw();
      topPanel.redraw(); titlePanel.redraw();
    }
  } else if (accentDirty) {
    accentDirty = false; accentDrawn = performance.now();
    if (mode === 'preview') sidePanel.redraw();
    topPanel.redraw(); titlePanel.redraw();
  }
  if (search.open) {
    const on = search.caretOn(performance.now() / 1000);
    if (on !== caretShown) { caretShown = on; titlePanel.redraw(); }
  }

  // Backdrop crossfade: dip to dark, swap texture, come back up.
  // 背景切换：先压暗、换图、再亮起。
  // Wipe: B is the incoming image; once it covers the screen it becomes A.
  // 溶解：B 是新图；盖满屏幕后变成 A。
  const U = bgMat.uniforms;
  U.uTime.value += dt;
  U.uAccent.value.copy(accent);
  if (bgSwap && bgSwap !== U.mapB.value && !bgPending) {
    bgPending = bgSwap; bgSwap = null;
    U.mapB.value = bgPending; U.hasB.value = 1; U.aspB.value = bgPending.userData.aspect || 1; U.uMix.value = 0;
  }
  if (bgPending) {
    U.uMix.value = reducedMotion ? 1 : Math.min(1, U.uMix.value + dt * 1.5);
    if (U.uMix.value >= 1) {
      U.mapA.value = U.mapB.value; U.hasA.value = 1; U.aspA.value = U.aspB.value; U.uMix.value = 0; bgPending = null;
    }
  }
  if (retired.length) stopRetired(U);
  dustMat.color.copy(accent);
  const dp = dustGeo.attributes.position;
  if (!reducedMotion) {
    for (let i = 0; i < DUST; i++) {
      dp.array[i * 3] += (0.05 + dustSeed[i] * 0.08) * dt;
      dp.array[i * 3 + 1] += Math.sin(U.uTime.value * 0.4 + dustSeed[i] * 20) * 0.02 * dt;
      if (dp.array[i * 3] > 6) dp.array[i * 3] = -6;
    }
    dp.needsUpdate = true;
  }

  const inPrev = mode === 'preview';
  cards.forEach((c, i) => {
    const o = i - focusF;
    const ao = Math.abs(o);
    const x = cardX(o);
    c.hover = damp(c.hover, c.hovered && i !== focus ? 1 : 0, 10, dt);
    const s = i === focus ? 1.32 : 1 + c.hover * 0.06;
    c.group.position.x = damp(c.group.position.x, x, k * 1.4, dt);
    c.group.position.y = damp(c.group.position.y, (inPrev ? -2.8 : -0.75) + c.hover * 0.06, k, dt);
    c.group.position.z = damp(c.group.position.z, -ao * 0.55 + (i === focus ? 0.3 : 0), k, dt);
    c.group.rotation.y = damp(c.group.rotation.y, -Math.max(-1, Math.min(1, o)) * 0.42, k, dt);
    const cs = damp(c.group.scale.x, s, k, dt);
    c.group.scale.setScalar(cs);
    c.slab.material.color.set(i === focus ? accent : '#16161a');
    c.group.visible = ao < 7;
  });

  if (rig) {
    rigT = damp(rigT, 1, reducedMotion ? 60 : 6, dt);
    const vh = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), vw = vh * camera.aspect;
    const margin = Math.min(0.35, vw * 0.04);
    const { previewW, previewH, stacked } = layout.preview;
    const available = vw * previewW / layout.w - 2 * margin;
    const maxH = stacked ? vh * previewH / layout.h : vh * 0.72;
    const rw = Math.max(0.01, Math.min(available, maxH * 1.6));
    const sc = (rw / 3.6) * (0.6 + 0.4 * rigT);
    rig.group.scale.setScalar(sc);
    const py = stacked ? camera.position.y + vh * (0.5 - (72 + previewH / 2) / layout.h) : 0.02;
    rig.group.position.set(stacked ? 0 : -vw / 2 + margin + rw / 2, py - (1 - rigT) * 0.6, 0);
  }
  sidePanel.mesh.visible = inPrev;
  hint.mesh.visible = !inPrev || search.open;
  titlePanel.mesh.visible = !inPrev || search.open;
  hud.place(titlePanel, 44, Math.max(70, layout.h * 0.14));
  if (search.open) search.place(44, Math.max(70, layout.h * 0.14) + 60, Math.min(960, layout.w - 100), 100);

  renderer.autoClear = true;
  if (superRes.on) releaseBackdrop?.update?.(stage.size.w * 0.70, stage.size.h, renderer.getPixelRatio(), 'cover', 1.09);
  renderer.render(bgScene, bgCam);
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.render(scene, camera);
  renderer.clearDepth();
  renderer.render(hud.scene, hud.camera);
  requestAnimationFrame(frame);
}

loadLibrary().then(lib => {
  libraryState = 'ready';
  all = lib.items; activeId = lib.activeId;
  for (const [k] of FILTERS) typeCount[k] = k === 'all' ? all.length : all.filter(w => w.type === k).length;
  rebuildPool(); buildCards(); topPanel.redraw(); hint.redraw();
  if (REAL_HUB) trackApplication(restoreWallpaperApplication);
}).catch(e => {
  libraryState = 'failed';
  titlePanel.redraw();
  toast.show(REAL_HUB ? stageError(e) : e.message + '。确认原型服务已启动。', 8000);
});
frame();
