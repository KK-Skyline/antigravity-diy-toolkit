(function (root) {
    'use strict';

    const STORAGE_KEY = 'ag.modernUiStudio.v1';
    const HOST_ID = 'ag-ui-studio-host';

    const STYLES = [
        { id: 'liquid-glass', label: '灵动玻璃', sub: 'Apple', dot: '#2997FF' },
        { id: 'linear-graphite', label: '极客石墨', sub: 'Linear', dot: '#5E6AD2' },
        { id: 'nordic-paper', label: '北欧冷杉', sub: 'Editorial', dot: '#2A9D8F' },
        { id: 'aurora-pulse', label: '极光流光', sub: 'Kinetic', dot: '#38BDF8' },
        { id: 'monolith-oled', label: '纯黑钛金', sub: 'OLED', dot: '#F59E0B' },
        { id: 'prism-clay', label: '精密键帽', sub: 'Tactile', dot: '#FF5A36' },
        { id: 'native-baseline', label: '原版对照', sub: 'Native', dot: '#6B7280' }
    ];

    const MOTIONS = [
        { id: 'fluid', label: 'Fluid' },
        { id: 'snappy', label: 'Snappy' },
        { id: 'playful', label: 'Playful' },
        { id: 'calm', label: 'Calm' }
    ];

    const MATERIALS = [
        { id: 'auto', label: '自动' },
        { id: 'glass', label: '玻璃' },
        { id: 'solid', label: '实色' }
    ];

    const APPEARANCES = [
        { id: 'system', label: '跟随' },
        { id: 'dark', label: '深色' },
        { id: 'light', label: '浅色' }
    ];

    function initModernUiStudio(options) {
        const opts = options || {};
        if (typeof window !== 'undefined' && window.top !== window) return null;

        const DEFAULTS = {
            style: opts.defaultStyle || 'liquid-glass',
            motion: opts.defaultMotion || 'fluid',
            material: 'auto',
            appearance: 'system',
            radiusScale: 1,
            glassIntensity: 1,
            panelOpen: false,
            pillHidden: false
        };

        function loadState() {
            try {
                const raw = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
                if (!raw) return { ...DEFAULTS };
                const parsed = JSON.parse(raw);
                return {
                    style: STYLES.some(s => s.id === parsed.style) ? parsed.style : DEFAULTS.style,
                    motion: MOTIONS.some(m => m.id === parsed.motion) ? parsed.motion : DEFAULTS.motion,
                    material: MATERIALS.some(m => m.id === parsed.material) ? parsed.material : DEFAULTS.material,
                    appearance: APPEARANCES.some(a => a.id === parsed.appearance) ? parsed.appearance : DEFAULTS.appearance,
                    radiusScale: typeof parsed.radiusScale === 'number' ? Math.min(1.4, Math.max(0.5, parsed.radiusScale)) : 1,
                    glassIntensity: typeof parsed.glassIntensity === 'number' ? Math.min(1.6, Math.max(0.4, parsed.glassIntensity)) : 1,
                    panelOpen: Boolean(parsed.panelOpen),
                    pillHidden: Boolean(parsed.pillHidden)
                };
            } catch (e) {
                return { ...DEFAULTS };
            }
        }

        function saveState(st) {
            try {
                if (window.localStorage) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
            } catch (e) {}
        }

        let state = loadState();
        let wallpaperDetected = Boolean(opts.initialWallpaper);

        function detectAppearance() {
            if (state.appearance === 'dark' || state.appearance === 'light') return state.appearance;
            const body = document.body;
            const html = document.documentElement;
            if (body) {
                const agy = body.getAttribute('data-agy-theme');
                if (agy === 'light') return 'light';
                if (agy === 'dark') return 'dark';
                if (body.classList.contains('light') || body.classList.contains('vscode-light')) return 'light';
                if (body.classList.contains('dark') || body.classList.contains('vscode-dark')) return 'dark';
            }
            if (html && html.classList.contains('light')) return 'light';
            if (html && html.classList.contains('dark')) return 'dark';
            try {
                if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) return 'light';
            } catch (e) {}
            return 'dark';
        }

        function detectWallpaperActive() {
            if (wallpaperDetected) return true;
            if (document.getElementById('ag-wallpaper-video')) return true;
            if (document.body && document.body.dataset && document.body.dataset.agWallpaperActive === 'true') return true;
            try {
                if (document.body && window.getComputedStyle) {
                    const bg = window.getComputedStyle(document.body, '::before').backgroundImage;
                    if (bg && bg !== 'none') return true;
                }
            } catch (e) {}
            return false;
        }

        function applyStateToDom() {
            const html = document.documentElement;
            if (!html) return;
            const resolvedAppearance = detectAppearance();
            const resolvedMaterial = state.material === 'auto'
                ? (detectWallpaperActive() ? 'glass' : 'solid')
                : state.material;

            html.setAttribute('data-ag-style', state.style);
            html.setAttribute('data-ag-motion', state.motion);
            html.setAttribute('data-ag-material', resolvedMaterial);
            html.setAttribute('data-ag-appearance', resolvedAppearance);
            html.style.setProperty('--ag-radius-scale', String(state.radiusScale));
            html.style.setProperty('--ag-glass-intensity', String(state.glassIntensity));
        }

        function renderSwitcher(shadow) {
            const curStyle = STYLES.find(s => s.id === state.style) || STYLES[0];
            const isLight = detectAppearance() === 'light';
            shadow.innerHTML = `
<style>
  :host { all: initial; font-family: "Segoe UI Variable Text", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif; }
  * { box-sizing: border-box; }
  .wrap { position: fixed; right: 14px; bottom: 14px; z-index: 2147483000; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
  .wrap.hidden { display: none; }
  .pill {
    display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 11px;
    border-radius: 999px; border: 1px solid ${isLight ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.14)'};
    background: ${isLight ? 'rgba(255,255,255,0.86)' : 'rgba(17,22,29,0.82)'};
    color: ${isLight ? '#1d1d1f' : '#eef2f6'};
    backdrop-filter: blur(16px) saturate(160%); -webkit-backdrop-filter: blur(16px) saturate(160%);
    font-size: 12px; font-weight: 500; cursor: pointer;
    box-shadow: 0 8px 24px rgba(0,0,0,0.22);
    transition: transform 120ms ease, background-color 160ms ease;
  }
  .pill:active { transform: scale(0.96); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: ${curStyle.dot}; flex: none; }
  .panel {
    width: 288px; padding: 12px; border-radius: 16px;
    border: 1px solid ${isLight ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.12)'};
    background: ${isLight ? 'rgba(255,255,255,0.92)' : 'rgba(15,19,26,0.92)'};
    color: ${isLight ? '#1d1d1f' : '#eef2f6'};
    backdrop-filter: blur(22px) saturate(180%); -webkit-backdrop-filter: blur(22px) saturate(180%);
    box-shadow: 0 20px 52px rgba(0,0,0,0.36);
    display: ${state.panelOpen ? 'flex' : 'none'}; flex-direction: column; gap: 10px;
  }
  .hdr { display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600; }
  .kbd { font-size: 10px; opacity: 0.6; padding: 1px 6px; border-radius: 5px; border: 1px solid currentColor; }
  .sec-lbl { font-size: 10.5px; opacity: 0.62; margin-bottom: 4px; letter-spacing: 0.03em; }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 5px; }
  .card-btn {
    display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: 8px;
    border: 1px solid ${isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)'};
    background: transparent; color: inherit; font-size: 11.5px; cursor: pointer; text-align: left;
  }
  .card-btn:hover { background: ${isLight ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.06)'}; }
  .card-btn.active { border-color: ${curStyle.dot}; background: ${isLight ? 'rgba(0,113,227,0.09)' : 'rgba(255,255,255,0.11)'}; font-weight: 600; }
  .card-sub { margin-left: auto; font-size: 10px; opacity: 0.55; }
  .seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 4px; padding: 3px; border-radius: 9px; background: ${isLight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.05)'}; }
  .seg-btn { border: 0; border-radius: 6px; padding: 4px 0; font-size: 11px; background: transparent; color: inherit; cursor: pointer; opacity: 0.72; }
  .seg-btn.active { opacity: 1; font-weight: 600; background: ${isLight ? '#fff' : 'rgba(255,255,255,0.14)'}; box-shadow: 0 1px 3px rgba(0,0,0,0.16); }
  .row { display: flex; align-items: center; gap: 8px; font-size: 11px; }
  .row label { width: 64px; opacity: 0.75; flex: none; }
  .row input[type="range"] { flex: 1; accent-color: ${curStyle.dot}; cursor: pointer; }
  .row span { width: 34px; text-align: right; font-variant-numeric: tabular-nums; opacity: 0.75; }
  .foot { display: flex; justify-content: space-between; align-items: center; padding-top: 2px; }
  .link-btn { border: 0; background: none; color: inherit; font-size: 11px; opacity: 0.65; cursor: pointer; padding: 2px 4px; }
  .link-btn:hover { opacity: 1; text-decoration: underline; }
</style>
<div class="wrap ${state.pillHidden ? 'hidden' : ''}">
  <div class="panel" role="dialog" aria-label="Modern UI Studio">
    <div class="hdr">
      <span>Modern UI Studio</span>
      <span class="kbd">Ctrl+Alt+U</span>
    </div>
    <div>
      <div class="sec-lbl">视觉风格候选 (6+1)</div>
      <div class="grid">
        ${STYLES.map(s => `<button class="card-btn ${state.style === s.id ? 'active' : ''}" data-action="style" data-val="${s.id}"><span class="dot" style="background:${s.dot}"></span><span>${s.label}</span><span class="card-sub">${s.sub}</span></button>`).join('')}
      </div>
    </div>
    <div>
      <div class="sec-lbl">弹簧动效曲线 (Motion)</div>
      <div class="seg">
        ${MOTIONS.map(m => `<button class="seg-btn ${state.motion === m.id ? 'active' : ''}" data-action="motion" data-val="${m.id}">${m.label}</button>`).join('')}
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
      <div>
        <div class="sec-lbl">材质模式</div>
        <div class="seg">
          ${MATERIALS.map(m => `<button class="seg-btn ${state.material === m.id ? 'active' : ''}" data-action="material" data-val="${m.id}">${m.label}</button>`).join('')}
        </div>
      </div>
      <div>
        <div class="sec-lbl">明暗外观</div>
        <div class="seg">
          ${APPEARANCES.map(a => `<button class="seg-btn ${state.appearance === a.id ? 'active' : ''}" data-action="appearance" data-val="${a.id}">${a.label}</button>`).join('')}
        </div>
      </div>
    </div>
    <div class="row">
      <label>圆角倍率</label>
      <input type="range" min="0.5" max="1.4" step="0.05" value="${state.radiusScale}" data-action="radiusScale">
      <span>${state.radiusScale.toFixed(2)}x</span>
    </div>
    <div class="row">
      <label>玻璃强度</label>
      <input type="range" min="0.4" max="1.6" step="0.05" value="${state.glassIntensity}" data-action="glassIntensity">
      <span>${state.glassIntensity.toFixed(2)}x</span>
    </div>
    <div class="foot">
      <button class="link-btn" data-action="reset">恢复默认</button>
      <button class="link-btn" data-action="collapse">收起面板</button>
    </div>
  </div>
  <button class="pill" data-action="toggle" title="Modern UI Studio (Ctrl/Cmd+Alt+U)">
    <span class="dot"></span>
    <span>${curStyle.label}</span>
  </button>
</div>`;
        }

        function bindShadowEvents(shadow) {
            if (shadow.__agBound) return;
            shadow.__agBound = true;
            shadow.addEventListener('click', (e) => {
                const btn = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
                if (!btn) return;
                const action = btn.getAttribute('data-action');
                const val = btn.getAttribute('data-val');
                if (action === 'toggle') state.panelOpen = !state.panelOpen;
                else if (action === 'collapse') state.panelOpen = false;
                else if (action === 'style' && val) state.style = val;
                else if (action === 'motion' && val) state.motion = val;
                else if (action === 'material' && val) state.material = val;
                else if (action === 'appearance' && val) state.appearance = val;
                else if (action === 'reset') state = { ...DEFAULTS, panelOpen: true };
                else return;
                saveState(state);
                applyStateToDom();
                renderSwitcher(shadow);
            });
            shadow.addEventListener('input', (e) => {
                const inp = e.target;
                if (!inp || !inp.getAttribute) return;
                const action = inp.getAttribute('data-action');
                if (action === 'radiusScale' || action === 'glassIntensity') {
                    state[action] = parseFloat(inp.value) || 1;
                    saveState(state);
                    applyStateToDom();
                    const labelSpan = inp.parentElement && inp.parentElement.querySelector('span');
                    if (labelSpan) labelSpan.textContent = state[action].toFixed(2) + 'x';
                }
            });
        }

        function ensureSwitcherMounted() {
            if (opts.showSwitcher === false) return;
            const parent = document.body || document.documentElement;
            if (!parent) return;
            let host = document.getElementById(HOST_ID);
            if (!host || !host.isConnected) {
                if (host) host.remove();
                host = document.createElement('div');
                host.id = HOST_ID;
                host.setAttribute('translate', 'no');
                host.className = 'notranslate';
                parent.appendChild(host);
            }
            const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
            bindShadowEvents(shadow);
            renderSwitcher(shadow);
        }

        applyStateToDom();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => {
                applyStateToDom();
                ensureSwitcherMounted();
            });
        } else {
            ensureSwitcherMounted();
        }
        window.addEventListener('load', () => {
            applyStateToDom();
            ensureSwitcherMounted();
        });

        window.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.altKey && (e.key === 'u' || e.key === 'U')) {
                e.preventDefault();
                state.pillHidden = false;
                state.panelOpen = !state.panelOpen;
                saveState(state);
                ensureSwitcherMounted();
            } else if (e.key === 'Escape' && state.panelOpen) {
                state.panelOpen = false;
                saveState(state);
                ensureSwitcherMounted();
            }
        });

        const updateInactive = () => {
            const inactive = document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus());
            document.documentElement.setAttribute('data-ag-window-inactive', inactive ? 'true' : 'false');
        };
        window.addEventListener('blur', updateInactive);
        window.addEventListener('focus', updateInactive);
        document.addEventListener('visibilitychange', updateInactive);

        if (opts.bus && typeof opts.bus.on === 'function') {
            opts.bus.on('wallpaper:frame', () => {
                wallpaperDetected = true;
                applyStateToDom();
            });
        }

        const healTimer = setInterval(() => {
            applyStateToDom();
            if (opts.showSwitcher !== false) {
                const host = document.getElementById(HOST_ID);
                if (!host || !host.isConnected) ensureSwitcherMounted();
            }
        }, 2500);
        if (healTimer && typeof healTimer.unref === 'function') healTimer.unref();

        return {
            getState: () => ({ ...state }),
            setState: (patch) => {
                state = { ...state, ...(patch || {}) };
                saveState(state);
                applyStateToDom();
                const host = document.getElementById(HOST_ID);
                if (host && host.shadowRoot) renderSwitcher(host.shadowRoot);
            }
        };
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = initModernUiStudio;
    } else if (root) {
        root.initModernUiStudio = initModernUiStudio;
    }
})(typeof globalThis !== 'undefined' ? globalThis : window);
