// 用法: node tools/agcdp.js eval tools/check-wallpaper.js
// 一眼看清 Antigravity 当前的壁纸、主题与 2.34+ Shell/Sheet 透明状态
(async () => {
  const s = document.getElementById('antigravity-we-style');
  const acrylicStyle = document.getElementById('antigravity-acrylic-theme');
  const css = s ? s.textContent : '';
  const acrylicCss = acrylicStyle ? acrylicStyle.textContent : '';
  const i = css.indexOf('url("data:');
  const v = document.getElementById('ag-wallpaper-video');
  const rain = document.getElementById('ag-rain-canvas');
  const q = v && v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
  const safeNumber = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const videoStatus = v?.dataset?.hasSource !== undefined ? {
    hasSource: v.dataset.hasSource === 'true', paused: v.dataset.paused === 'true',
    t: +safeNumber(v.dataset.time).toFixed(1), duration: Math.round(safeNumber(v.dataset.duration)),
    size: safeNumber(v.dataset.width) + 'x' + safeNumber(v.dataset.height), frames: safeNumber(v.dataset.frames),
    dropped: safeNumber(v.dataset.dropped), error: null
  } : v?.currentSrc !== undefined ? { hasSource: Boolean(v.currentSrc), paused: v.paused, t: +v.currentTime.toFixed(1),
    duration: Math.round(v.duration || 0), size: v.videoWidth + 'x' + v.videoHeight, frames: q && q.totalVideoFrames,
    dropped: q && q.droppedVideoFrames, error: v.error && v.error.code } : null;
  const bg = sel => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).backgroundColor : 'missing';
  };
  const rootCs = getComputedStyle(document.documentElement);
  const insetEl = document.querySelector('.agy-inset-shell') || document.body || document.documentElement;
  const insetCs = getComputedStyle(insetEl);
  return JSON.stringify({
    appVersion: window.__APP_CONFIG__ && window.__APP_CONFIG__.appVersion,
    themeLoaded: acrylicCss.includes('失重亚克力') || css.includes('失重亚克力'),
    agyThemeAttr: !!document.body?.hasAttribute('data-agy-theme'),
    browserHole: document.body?.getAttribute('data-has-browser-hole') ?? null,
    shellBg: {
      agyShell: bg('.agy-shell'),
      insetShell: bg('.agy-inset-shell'),
      mainBody: bg('[data-main-content-body]'),
      composerCard: bg('.surface-composer-card')
    },
    staticWallpaper: i > 0 ? css.slice(i + 10, css.indexOf(';', i)) + ' ' + Math.round((css.indexOf('"', i + 5) - i) / 1024) + 'KB' : 'none',
    video: videoStatus,
    rain: rain ? { connected: rain.isConnected, size: rain.width + 'x' + rain.height } : null,
    windowHidden: document.hidden,
    vars: {
      ...Object.fromEntries(['--ag-accent', '--ag-glass-a', '--ag-wp-bright', '--ag-scrim'].map(p => [p, rootCs.getPropertyValue(p).trim()])),
      '--shell': insetCs.getPropertyValue('--shell').trim(),
      '--shell-canvas': insetCs.getPropertyValue('--shell-canvas').trim()
    }
  }, null, 1);
})()
