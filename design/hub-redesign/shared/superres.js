// Enhanced textures are cached per preview image and never mutate the thumbnail bitmaps; a large view only ever steps up.
// 增强纹理按预览图缓存，缩略图位图永不原地修改；大图只会往更清晰的方向换。
import * as THREE from 'three';
const KEY = 'ag.preview.superres';
const MAX_SIDE = 4096, MAX_PIXELS = 8 * 1024 * 1024;
const CONCURRENCY = 2, MAX_UPGRADED = 8, MAX_QUEUE = 16;
let enabled = localStorage.getItem(KEY) === '1';
let unavailable = '';
const listeners = new Set(), owners = new Set(), active = new Set(), queue = [];
// Finished enhancements by preview image, least recently used first; retired textures wait until no material binds them.
// 按预览图缓存的增强结果（最久未用在前）；退役的纹理要等没有材质再绑定它时才释放。
const results = new Map(), retired = [];
const RETIRE_GRACE_MS = 600;
let epoch = 0, sweeper = 0, inUse = () => new Set();
const emit = () => { for (const fn of listeners) fn(superRes); };
const messages = {
  waiting: '等待画面定位', sufficient: '原预览已满足显示尺寸', limited: '已达重采样尺寸或负载上限',
  alpha: '透明预览保留原图', failed: '重采样失败，保留原图', video: '视频背景保留原始播放',
  applied: '已重采样', deferred: '待处理队列已满', evicted: '增强缓存已释放', empty: '当前没有可增强的大图',
  hd: '已换成高清原画', 'hd-applied': '已换成高清原画并重采样',
};
export const superRes = {
  get on() { return enabled; },
  get busy() { return active.size > 0 || queue.length > 0 || [...owners].some(owner => owner.timer); },
  get status() {
    if (!enabled) return '';
    if (this.busy) return '正在重采样';
    if (note) return note;
    const owner = [...owners].at(-1);
    return messages[owner?.status || unavailable || 'empty'];
  },
  setUnavailable(reason) { if (reason !== unavailable) { unavailable = reason; emit(); } },
  set(on) {
    if (enabled === Boolean(on)) return;
    enabled = Boolean(on);
    epoch++;
    localStorage.setItem(KEY, enabled ? '1' : '0');
    // Turning 超清 off is the one deliberate step down: views go back to the original and the results are released.
    // 关闭超清是唯一主动「降级」：各视图回到原图，增强结果释放。
    for (const owner of owners) settle(owner);
    if (!enabled) for (const key of [...results.keys()]) dropResult(key);
    emit();
  },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  get stats() { return { active: active.size, queued: queue.length, owners: owners.size,
    enhanced: results.size, retired: retired.length,
    views: [...owners].map(({ status, target, key, shown, base }) => ({ status, target, output: results.get(key)?.output,
      shown: shown?.image ? [shown.image.width, shown.image.height] : null, original: shown === base,
      sameImage: !shown || shown.userData.previewId === base.userData.previewId })) }; },
};

export function setTextureSource() {}
// The page may supply real HD stills (scene composite or video frame); without one, the same bitmap is resampled.
// 页面可提供真实高清静态图（场景合成或视频截帧）；没有时对同一位图重采样。
let hdSource = null;
// A library-wide note (pre-sampling progress) shown in place of the per-view status.
// 全库提示（预采样进度），显示在单张状态的位置。
let note = '';
export function setSuperResNote(text) { if (text !== note) { note = text; emit(); } }
export function setHdSource(fn) { hdSource = typeof fn === 'function' ? fn : null; }
export function prefetch() {}
export function forget(tex) {
  for (const owner of [...owners]) if (owner.base === tex) owner.release();
  // A job still reading this bitmap must stop before the page closes it.
  // 仍在读取这张位图的任务必须在页面关闭它之前停下。
  for (const job of [...queue, ...active]) if (job.base === tex) job.dead = true;
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].dead) queue.splice(i, 1);
}
// Bases that views or running jobs still read; the page must not dispose them.
// 视图或运行中的任务仍在读取的原图；页面不能释放它们。
export function largeViewBases() { return [...owners, ...queue, ...active].map(item => item.base || item.owner.base); }
// The page tells us which textures its materials still bind, so retired ones are freed only once nothing draws them.
// 页面告诉我们材质还绑定着哪些纹理，退役的纹理等没人再画时才释放。
export function setInUseProbe(fn) { if (typeof fn === 'function') inUse = fn; }

// Results are keyed by preview identity, so a re-fetched copy of the same image reuses its enhancement.
// 结果按预览图身份缓存，同一张图重新取回后也能复用增强结果。
function keyOf(base) {
  const { previewId, previewRevision } = base.userData || {};
  return previewId && previewRevision ? previewId + '@' + previewRevision : base;
}
const touch = key => { const hit = results.get(key); if (hit) { results.delete(key); results.set(key, hit); } return hit; };
// Within 3% of the wanted size counts as enough: camera easing moves the target by a pixel or two, and a re-run for that
// would only swap one indistinguishable texture for another.
// 达到所需尺寸的 97% 就算够：镜头缓动会让目标尺寸差一两个像素，为此重跑只是把一张看不出区别的纹理换成另一张。
const covers = (hit, target) => { const [w, h] = fitLimits(...target); return hit.output[0] >= w * 0.97 && hit.output[1] >= h * 0.97; };

// Hands a texture to the page only when it is not already the one shown.
// 只有和当前显示的不同，才把纹理交给页面。
function show(owner, tex) {
  if (!owner.live || !tex || owner.shown === tex) return;
  owner.shown = tex;
  owner.publish(tex);
}
// A retired texture is disposed after a grace period and only while no drawn material binds it: the page may still be
// fading it out, and disposing a bound texture would upload a closed bitmap.
// 退役纹理过一段缓冲期、且没有已绘制的材质绑定它时才释放：页面可能还在淡出它，释放仍被绑定的纹理会上传已关闭的位图。
function retire(tex) {
  if (!tex || retired.some(item => item.tex === tex)) return;
  retired.push({ tex, at: performance.now() });
  sweeper ||= setTimeout(sweep, RETIRE_GRACE_MS);
}
function sweep(force = false) {
  sweeper = 0;
  const used = force ? new Set() : inUse(), now = performance.now();
  for (let i = retired.length - 1; i >= 0; i--) {
    const { tex, at } = retired[i];
    if (!force && (used.has(tex) || now - at < RETIRE_GRACE_MS)) continue;
    retired.splice(i, 1);
    tex.dispose();
    tex.image?.close?.();
  }
  if (retired.length) sweeper = setTimeout(sweep, 250);
}
function dropResult(key) {
  const hit = results.get(key);
  if (!hit) return;
  results.delete(key);
  for (const owner of owners) if (owner.key === key && owner.shown === hit.tex) { show(owner, owner.base); owner.status = 'evicted'; }
  retire(hit.tex);
}
function dequeue(owner) {
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].owner === owner) queue.splice(i, 1);
}

export function noteLargeView(base, publish) {
  if (!base || typeof publish !== 'function') return () => {};
  const owner = { base, publish, key: keyOf(base), live: true, revision: 0, timer: 0, status: 'waiting', shown: null, target: null };
  const release = () => {
    if (!owner.live) return;
    // Leaving a view keeps what it showed: the page may still be fading that image out. A job already running still
    // finishes into the cache, so coming back to this image finds it enhanced.
    // 离开大图时保留它正在显示的图：页面可能还在淡出它。已在跑的任务仍会把结果存进缓存，回到这张图时已是增强版。
    owner.live = false;
    clearTimeout(owner.timer); owner.timer = 0;
    dequeue(owner);
    owners.delete(owner);
    emit();
  };
  release.update = (width, height, dpr, fit = 'contain', zoom = 1) => {
    const image = base.image;
    if (!owner.live || !image?.width || !image?.height || ![width, height, dpr, zoom].every(n => n > 0 && Number.isFinite(n))) return;
    const ratio = (fit === 'contain' ? Math.min : Math.max)(width / image.width, height / image.height) * dpr * zoom;
    const scale = Math.max(1, ratio);
    const target = [Math.ceil(image.width * scale - 1e-8), Math.ceil(image.height * scale - 1e-8)];
    if (target[0] === owner.target?.[0] && target[1] === owner.target?.[1]) return;
    owner.target = target;
    settle(owner);
  };
  owner.release = release;
  owners.add(owner);
  // The first frame already shows the best texture this image has.
  // 第一帧就显示这张图现有的最好纹理。
  const hit = enabled ? touch(owner.key) : null;
  if (hit) owner.status = hit.status;
  show(owner, hit?.tex || base);
  emit();
  return release;
}
// Re-evaluates a view after its target size or the toggle changed. What is on screen stays until something better is
// ready, so a view never flashes back to the original.
// 目标尺寸或开关变化后重新评估视图。屏幕上的画面保留到更好的就绪为止，大图不会闪回原图。
function settle(owner) {
  clearTimeout(owner.timer); owner.timer = 0;
  owner.revision++;
  dequeue(owner);
  const hit = enabled ? touch(owner.key) : null;
  show(owner, hit ? hit.tex : enabled ? owner.shown : owner.base);
  const image = owner.base.image;
  const [width, height] = owner.target || [];
  if (!enabled) owner.status = 'waiting';
  else if (!width) owner.status = hit?.status || 'waiting';
  else if (hit && covers(hit, owner.target)) owner.status = hit.status;
  else if (width === image.width && height === image.height) owner.status = 'sufficient';
  else if (!hdSource && (width > image.width * 8 || height > image.height * 8)) owner.status = 'limited';
  else {
    owner.status = hit?.status || 'waiting';
    // Geometry changes during camera animations; wait for the sampled size to settle.
    // 镜头动画会改变取样尺寸，等画面稳定后再启动重采样。
    owner.timer = setTimeout(() => {
      owner.timer = 0;
      if (queue.length >= MAX_QUEUE) queue.shift().owner.status = 'deferred';
      queue.push({ owner, base: owner.base, key: owner.key, target: owner.target, revision: owner.revision, epoch, dead: false });
      pump();
    }, 130);
  }
  emit();
}
function pump() {
  while (active.size < CONCURRENCY && queue.length) {
    const job = queue.pop();
    active.add(job); emit();
    run(job).catch(err => {
      if (job.owner.live && job.revision === job.owner.revision) job.owner.status = 'failed';
      console.warn('[superres] original preview retained:', err);
    }).finally(() => { active.delete(job); emit(); pump(); });
  }
}
// Stores a finished enhancement and gives it to every view of that image; the one it replaces is retired, not cut out
// from under a page that may still show it.
// 存下完成的增强结果并交给该图的所有视图；被取代的旧结果只退役，不会在页面还在显示时被抽走。
function keep(job, image, status) {
  const tex = job.base.clone();
  tex.source = new THREE.Source(image);
  tex.needsUpdate = true;
  const old = results.get(job.key);
  results.delete(job.key);
  results.set(job.key, { tex, output: [image.width, image.height], status });
  for (const owner of owners) if (owner.key === job.key) { owner.status = status; show(owner, tex); }
  if (old) retire(old.tex);
  while (results.size > MAX_UPGRADED) {
    const onScreen = key => [...owners].some(owner => owner.key === key && owner.shown === results.get(key).tex);
    const victim = [...results.keys()].find(key => key !== job.key && !onScreen(key)) ?? [...results.keys()].find(key => key !== job.key);
    if (victim === undefined) break;
    dropResult(victim);
  }
}
async function run(job) {
  const { owner, base } = job;
  const valid = () => enabled && !job.dead && job.epoch === epoch && job.revision === owner.revision;
  if (!valid()) return;
  const src = base.image;
  let hd = null;
  if (hdSource) {
    try { hd = await hdSource(base.userData); }
    catch (err) { console.warn('[superres] HD still unavailable:', err); }
    if (!valid()) { hd?.close?.(); return; }
  }
  // Crop the HD still to the cover's shape so the page's layout and UVs stay the same; keep it only if larger.
  // 把高清图裁成封面的比例，页面布局和 UV 不变；只有比原图大时才用。
  const aspect = src.width / src.height;
  let crop = null;
  if (hd) {
    const cw = Math.min(hd.width, Math.round(hd.height * aspect)), ch = Math.min(hd.height, Math.round(hd.width / aspect));
    if (cw > src.width && ch > src.height) crop = { x: (hd.width - cw) / 2, y: (hd.height - ch) / 2, w: cw, h: ch };
  }
  const [targetW, targetH] = fitLimits(...job.target);
  const baseW = crop ? crop.w : src.width, baseH = crop ? crop.h : src.height;
  const canvas = document.createElement('canvas'); canvas.width = baseW; canvas.height = baseH;
  let image;
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (crop) context.drawImage(hd, crop.x, crop.y, crop.w, crop.h, 0, 0, baseW, baseH);
    else context.drawImage(src, 0, 0);
    if (!crop) {
      const pixels = context.getImageData(0, 0, baseW, baseH).data;
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] !== 255) { if (valid()) owner.status = 'alpha'; return; }
      }
    }
    if (crop && baseW >= targetW && baseH >= targetH) image = await createImageBitmap(canvas);
    else if (targetW > baseW || targetH > baseH) image = await enhance(canvas, Math.max(targetW, baseW), Math.max(targetH, baseH));
    else { if (valid()) owner.status = 'sufficient'; return; }
  } finally {
    canvas.width = canvas.height = 0;
    hd?.close?.();
  }
  if (!valid()) { image.close(); return; }
  keep(job, image, !crop ? 'applied' : image.width > crop.w ? 'hd-applied' : 'hd');
}
addEventListener('pagehide', () => {
  for (const o of [...owners]) o.release();
  for (const key of [...results.keys()]) dropResult(key);
  sweep(true);
});

// ---------- shader upscaler (standalone WebGL2, independent of the page renderer) ----------

const VERT = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

// One 2x step. Output pixel centre maps to source position p; rows keep their order (no flips).
// 一次 2× 放大；输出像素中心映射到源坐标 p，行顺序不变（不翻转）。
const STEP = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uInputPerOutput;
out vec4 o;
vec3 T(ivec2 q) { return texelFetch(uTex, clamp(q, ivec2(0), textureSize(uTex, 0) - 1), 0).rgb; }
float Lu(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void edge(inout vec2 dir, inout float len, float w, float lA, float lB, float lC, float lD, float lE) {
  float lenX = abs(lC - lA) / max(max(abs(lC - lB), abs(lB - lA)), 1e-5);
  lenX = clamp(lenX, 0.0, 1.0); lenX *= lenX;
  float lenY = abs(lE - lD) / max(max(abs(lE - lB), abs(lB - lD)), 1e-5);
  lenY = clamp(lenY, 0.0, 1.0); lenY *= lenY;
  dir += vec2(lC - lA, lE - lD) * w;
  len += (lenX + lenY) * w;
}
void acc(inout vec3 s, inout float ws, vec3 c, vec2 d, vec2 dir, vec2 len2, float lob, float clp) {
  vec2 v = vec2(dot(d, dir), dot(d, vec2(-dir.y, dir.x))) * len2;
  float d2 = min(dot(v, v), clp);
  float wB = 0.4 * d2 - 1.0, wA = lob * d2 - 1.0;
  wB *= wB; wA *= wA; wB = 1.5625 * wB - 0.5625;
  float w = wB * wA; s += c * w; ws += w;
}
void main() {
  vec2 p = gl_FragCoord.xy * uInputPerOutput;
  vec2 f = floor(p - 0.5); vec2 t = p - 0.5 - f; ivec2 b = ivec2(f);
  vec3 cb = T(b + ivec2(0, -1)), cc = T(b + ivec2(1, -1));
  vec3 ce = T(b + ivec2(-1, 0)), cf = T(b), cg = T(b + ivec2(1, 0)), ch = T(b + ivec2(2, 0));
  vec3 ci = T(b + ivec2(-1, 1)), cj = T(b + ivec2(0, 1)), ck = T(b + ivec2(1, 1)), cl = T(b + ivec2(2, 1));
  vec3 cn = T(b + ivec2(0, 2)), co = T(b + ivec2(1, 2));
  float lb = Lu(cb), lc = Lu(cc), le = Lu(ce), lf = Lu(cf), lg = Lu(cg), lh = Lu(ch);
  float li = Lu(ci), lj = Lu(cj), lk = Lu(ck), ll = Lu(cl), ln = Lu(cn), lo = Lu(co);
  vec2 dir = vec2(0.0); float len = 0.0;
  edge(dir, len, (1.0 - t.x) * (1.0 - t.y), le, lf, lg, lb, lj);
  edge(dir, len, t.x * (1.0 - t.y), lf, lg, lh, lc, lk);
  edge(dir, len, (1.0 - t.x) * t.y, li, lj, lk, lf, ln);
  edge(dir, len, t.x * t.y, lj, lk, ll, lg, lo);
  float dir2 = dot(dir, dir);
  dir = dir2 < 1.0 / 32768.0 ? vec2(1.0, 0.0) : dir * inversesqrt(dir2);
  len = len * 0.5; len *= len;
  float stretch = 1.0 / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;
  float clp = 1.0 / lob;
  vec3 s = vec3(0.0); float ws = 0.0;
  acc(s, ws, cb, vec2(0.0, -1.0) - t, dir, len2, lob, clp);
  acc(s, ws, cc, vec2(1.0, -1.0) - t, dir, len2, lob, clp);
  acc(s, ws, ce, vec2(-1.0, 0.0) - t, dir, len2, lob, clp);
  acc(s, ws, cf, vec2(0.0, 0.0) - t, dir, len2, lob, clp);
  acc(s, ws, cg, vec2(1.0, 0.0) - t, dir, len2, lob, clp);
  acc(s, ws, ch, vec2(2.0, 0.0) - t, dir, len2, lob, clp);
  acc(s, ws, ci, vec2(-1.0, 1.0) - t, dir, len2, lob, clp);
  acc(s, ws, cj, vec2(0.0, 1.0) - t, dir, len2, lob, clp);
  acc(s, ws, ck, vec2(1.0, 1.0) - t, dir, len2, lob, clp);
  acc(s, ws, cl, vec2(2.0, 1.0) - t, dir, len2, lob, clp);
  acc(s, ws, cn, vec2(0.0, 2.0) - t, dir, len2, lob, clp);
  acc(s, ws, co, vec2(1.0, 2.0) - t, dir, len2, lob, clp);
  vec3 c = s / max(ws, 1e-5);
  vec3 bounded = clamp(c, min(min(cf, cg), min(cj, ck)), max(max(cf, cg), max(cj, ck)));
  vec3 linear = mix(mix(cf, cg, t.x), mix(cj, ck, t.x), t.y);
  o = vec4(mix(linear, bounded, 0.35), 1.0);
}`;

let glKit = null;
function gpu() {
  if (glKit) return glKit;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false });
  if (!gl) throw new Error('WebGL2 unavailable');
  const prog = fs => {
    const mk = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  };
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  glKit = { gl, step: prog(STEP) };
  return glKit;
}

function texture(gl, w, h, source) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (source) {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
  } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return t;
}

function pass(gl, program, input, w, h, sampling) {
  const out = texture(gl, w, h);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0);
  gl.viewport(0, 0, w, h);
  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, input);
  gl.uniform1i(gl.getUniformLocation(program, 'uTex'), 0);
  gl.uniform2f(gl.getUniformLocation(program, 'uInputPerOutput'), ...sampling);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return { out, fb };
}

// Keeps the resampled size inside the GPU read-back budget without changing its shape.
// 保持比例，把重采样尺寸限制在 GPU 回读预算内。
function fitLimits(width, height) {
  const k = Math.min(1, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
  return [Math.max(1, Math.floor(width * k)), Math.max(1, Math.floor(height * k))];
}

async function enhance(src, width, height) {
  const { gl, step } = gpu();
  const made = [];
  let cur = texture(gl, src.width, src.height, src);
  made.push({ out: cur });
  try {
    let w = src.width, h = src.height;
    while (w < width || h < height) {
      const nextW = Math.min(w * 2, width), nextH = Math.min(h * 2, height);
      const result = pass(gl, step, cur, nextW, nextH, [w / nextW, h / nextH]);
      made.push(result);
      cur = result.out;
      w = nextW; h = nextH;
    }
    const pixels = new Uint8ClampedArray(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Could not read the resampled preview');
    return createImageBitmap(new ImageData(pixels, width, height));
  } finally {
    for (const { out, fb } of made) {
      gl.deleteTexture(out);
      if (fb) gl.deleteFramebuffer(fb);
    }
  }
}

// ---------- HUD control ----------

const COPY = {
  label: '超清',
  title: '超清重采样',
  body: '低清预览放大时，按边缘方向重新采样；保持同一张预览的构图，不替换视频帧或场景素材。',
  pros: ['边缘更清楚，马赛克和锯齿更少', '只影响显示，不改动壁纸文件'],
  cons: ['首次要等一会儿，正在超分重采样', '会多占用一点显卡和内存'],
};
const PW = 270, PH = 200, PILL_H = 28;
// Badge tokens from the D comfort spec (superres-badge): #15171F capsule, #222634 hairline, 12px/500 label in amber
// #D8A860 while on; the amber also marks the details card's bullets.
// 取自 D 舒适度规范的徽章令牌（superres-badge）：#15171F 胶囊、#222634 细线，开启时 12px/500 琥珀色 #D8A860 文字；
// 详情卡片的条目圆点也用这个琥珀色。
const T = {
  surface: '#15171F', border: '#222634', borderHover: '#2E3344', amber: '#D8A860', text: '#F2F5F9', muted: '#9CA3B4',
  card: '#11131A',
};

// Draws the pill at the panel's bottom-right and the details card above it when open.
// 在面板右下角画开关胶囊，展开时在上方画详情卡片。
export function createSuperResControl(Panel, { roundRect, wrapText, font }) {
  let pinned = false;
  let spin = 0;
  let pillX = 0;
  const panel = new Panel(PW, PH, {
    depthTest: false,
    draw(ctx, p) {
      const hoverKey = p.hover?.key;
      const open = pinned || hoverKey === 'info' || hoverKey === 'pop';
      const active = open || hoverKey === 'switch' || superRes.busy;
      ctx.font = '500 12px ' + font;
      const label = superRes.on ? '超清 · ' + superRes.status : COPY.label;
      const pillW = 12 + 22 + 8 + (superRes.busy ? 15 : 0) + ctx.measureText(label).width + 8 + 14 + 10;
      pillX = PW - pillW;
      const y = PH - PILL_H;
      roundRect(ctx, pillX + 0.5, y + 0.5, pillW - 1, PILL_H - 1, PILL_H / 2);
      ctx.fillStyle = T.surface; ctx.fill();
      ctx.strokeStyle = active ? T.borderHover : T.border; ctx.lineWidth = 1; ctx.stroke();
      // Switch: an amber track with a light knob when on, a dim track when off.
      // 开关：开启时琥珀色轨道加浅色圆钮，关闭时是暗轨道。
      let x = pillX + 12;
      const cy = y + PILL_H / 2;
      roundRect(ctx, x, cy - 6, 22, 12, 6);
      ctx.fillStyle = superRes.on ? T.amber : 'rgba(255,255,255,0.14)'; ctx.fill();
      ctx.beginPath(); ctx.arc(x + (superRes.on ? 16 : 6), cy, 4, 0, Math.PI * 2);
      ctx.fillStyle = superRes.on ? T.surface : T.muted; ctx.fill();
      x += 30;
      if (superRes.busy) {
        ctx.beginPath(); ctx.arc(x + 4.5, cy, 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(216,168,96,0.3)'; ctx.lineWidth = 1.3; ctx.stroke();
        ctx.beginPath(); ctx.arc(x + 4.5, cy, 4.5, spin, spin + 1.6);
        ctx.strokeStyle = T.amber; ctx.stroke();
        x += 15;
      }
      // The label is amber while 超清 is on or working, muted grey while off, brighter on hover.
      // 超清开启或处理中时文字是琥珀色，关闭时是灰色，悬停时更亮。
      ctx.fillStyle = superRes.on || superRes.busy ? T.amber : active ? T.text : T.muted;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillText(label, x, cy + 0.5);
      const switchEnd = x + ctx.measureText(label).width + 4;
      p.region(pillX, y, switchEnd - pillX, PILL_H, { key: 'switch', onDown: () => superRes.set(!superRes.on) });
      // The details glyph is a ring around a square pixel dot over a smooth stem.
      // 详情图标是一个圆环，内含方形像素点和平滑竖线。
      const ix = PW - 17, iy = cy;
      if (open || hoverKey === 'info') { ctx.beginPath(); ctx.arc(ix, iy, 9, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill(); }
      ctx.strokeStyle = open ? T.text : T.muted; ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(ix, iy, 6.1, 0, Math.PI * 2); ctx.stroke();
      roundRect(ctx, ix - 0.95, iy - 3.9, 1.9, 1.9, 0.35); ctx.fill();
      ctx.lineWidth = 1.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(ix, iy - 0.6); ctx.lineTo(ix, iy + 3.1); ctx.stroke();
      p.region(ix - 11, y, 22, PILL_H, { key: 'info', onDown: () => { pinned = !pinned; } });
      if (!open) return;
      // Details card.
      // 详情卡片。
      const cw = 250, ch = PH - PILL_H - 8, cx = PW - cw;
      roundRect(ctx, cx + 0.5, 0.5, cw - 1, ch - 1, 10);
      ctx.fillStyle = T.card; ctx.fill();
      ctx.strokeStyle = T.border; ctx.lineWidth = 1; ctx.stroke();
      ctx.textBaseline = 'alphabetic';
      ctx.font = '600 13px ' + font; ctx.fillStyle = T.text;
      ctx.fillText(COPY.title, cx + 13, 22);
      ctx.font = '12px ' + font; ctx.fillStyle = T.muted;
      let ty = 42;
      for (const line of wrapText(ctx, COPY.body, cw - 26, 3)) { ctx.fillText(line, cx + 13, ty); ty += 18; }
      ty += 4;
      // Gains keep a green square; costs take the amber dot.
      // 优点保留绿色方块；代价用琥珀色圆点。
      for (const [list, color, round] of [[COPY.pros, '#7fc8a0', false], [COPY.cons, T.amber, true]]) {
        for (const line of list) {
          ctx.fillStyle = color;
          if (round) { ctx.beginPath(); ctx.arc(cx + 16, ty - 4, 3, 0, Math.PI * 2); ctx.fill(); }
          else { roundRect(ctx, cx + 13, ty - 7, 6, 6, 1.5); ctx.fill(); }
          ctx.fillStyle = T.text; ctx.fillText(line, cx + 27, ty); ty += 18;
        }
      }
      p.region(cx, 0, cw, ch, { key: 'pop', onDown: () => {} });
    },
  });
  panel.mesh.renderOrder = 60;
  // Empty parts of the panel let clicks through to the page below.
  // 面板空白处不拦截点击，交给下面的页面。
  panel.mesh.userData.passThrough = true;
  let timer = 0;
  superRes.subscribe(() => {
    panel.redraw();
    if (superRes.busy && !timer) timer = setInterval(() => { spin += 0.35; panel.redraw(); }, 50);
    if (!superRes.busy && timer) { clearInterval(timer); timer = 0; }
  });
  const close = () => { if (pinned) { pinned = false; panel.redraw(); } };
  addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  return { panel, close, size: { w: PW, h: PH } };
}
