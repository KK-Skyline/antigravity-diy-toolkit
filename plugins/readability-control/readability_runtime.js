(function (root) {
    'use strict';

    const STORAGE_KEY = 'ag.readabilityControl.v1';
    const HOST_ID = 'ag-readability-control';
    const LIMITS = Object.freeze({
        surface: Object.freeze([70, 100]),
        veil: Object.freeze([0, 72]),
        panel: Object.freeze([85, 100])
    });
    const PRESETS = Object.freeze([
        Object.freeze({ id: 'clear', label: '通透', values: Object.freeze({ surface: 70, veil: 18, panel: 89 }) }),
        Object.freeze({ id: 'balanced', label: '均衡', values: Object.freeze({ surface: 78, veil: 42, panel: 93 }) }),
        Object.freeze({ id: 'focus', label: '专注', values: Object.freeze({ surface: 90, veil: 58, panel: 96 }) }),
        Object.freeze({ id: 'solid', label: '实色', values: Object.freeze({ surface: 100, veil: 72, panel: 100 }) })
    ]);
    const DEFAULTS = Object.freeze({ ...PRESETS[1].values, preset: 'balanced' });
    // The veil slider is intensity above a readable floor, not a raw transparent overlay.
    const SCRIM_FLOOR = 0.64;
    const SCRIM_RANGE = 0.28;
    function effectiveScrimAlpha(veil) {
        const value = clampInteger(veil, LIMITS.veil[0], LIMITS.veil[1], DEFAULTS.veil);
        return SCRIM_FLOOR + SCRIM_RANGE * (value - LIMITS.veil[0]) / (LIMITS.veil[1] - LIMITS.veil[0]);
    }
    const ROWS = Object.freeze([
        Object.freeze({ key: 'surface', label: '画布不透明度', note: '卡片、侧栏、输入区与代码区的底色浓度' }),
        Object.freeze({ key: 'veil', label: '壁纸蒙版强度', note: '在可读下限之上加深遮罩，不改壁纸本身的模糊度' }),
        Object.freeze({ key: 'panel', label: '面板不透明度', note: '只影响这个悬浮设置面板' })
    ]);

    function clampInteger(value, low, high, fallback) {
        const n = Number(value);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(high, Math.max(low, Math.round(n)));
    }

    function presetForValues(values) {
        const found = PRESETS.find(p => ROWS.every(row => p.values[row.key] === values[row.key]));
        return found ? found.id : 'custom';
    }

    function normalizeState(raw) {
        const input = raw && typeof raw === 'object' ? raw : {};
        const values = {};
        for (const row of ROWS) {
            values[row.key] = clampInteger(input[row.key], LIMITS[row.key][0], LIMITS[row.key][1], DEFAULTS[row.key]);
        }
        return { ...values, preset: presetForValues(values) };
    }

    function parseRgb(value, fallback) {
        if (Array.isArray(value) && value.length >= 3) {
            const rgb = value.slice(0, 3).map(Number);
            return rgb.every(n => Number.isFinite(n)) ? rgb.map(n => Math.min(255, Math.max(0, n))) : fallback.slice();
        }
        if (typeof value !== 'string') return fallback.slice();
        const text = value.trim();
        let hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
        if (hex) {
            const h = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1];
            return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
        }
        const triple = text.match(/^rgba?\(\s*([0-9.]+)[\s,]+([0-9.]+)[\s,]+([0-9.]+)/i);
        if (triple) return [1, 2, 3].map(i => Math.min(255, Math.max(0, Number(triple[i]))));
        const bare = text.match(/^([0-9.]+)[\s,]+([0-9.]+)[\s,]+([0-9.]+)$/);
        if (bare) return [1, 2, 3].map(i => Math.min(255, Math.max(0, Number(bare[i]))));
        return fallback.slice();
    }

    function linearChannel(channel) {
        const v = channel / 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }

    function relativeLuminance(rgb) {
        return 0.2126 * linearChannel(rgb[0]) + 0.7152 * linearChannel(rgb[1]) + 0.0722 * linearChannel(rgb[2]);
    }

    function contrastRatio(a, b) {
        const la = relativeLuminance(a);
        const lb = relativeLuminance(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }

    function alphaBlend(foreground, background, alpha) {
        return foreground.map((channel, index) => channel * alpha + background[index] * (1 - alpha));
    }

    // Worst case over pure white and pure black wallpaper, without credit for the veil.
    function worstCaseSurfaceContrast(foreground, surface, alpha) {
        const dark = [0, 0, 0];
        const light = [255, 255, 255];
        return Math.min(
            contrastRatio(foreground, alphaBlend(surface, dark, alpha)),
            contrastRatio(foreground, alphaBlend(surface, light, alpha))
        );
    }

    function initReadabilityControl(options) {
        if (typeof window === 'undefined' || typeof document === 'undefined') return null;
        const existing = root.__agReadabilityControl;
        if (existing && typeof existing.getState === 'function') return existing;
        // Electron preloads run before Chromium has created the document element or body.
        // Electron 预加载先于 Chromium 创建文档根节点和 body，等 DOM 可挂载后再初始化。
        if (!document.documentElement || !document.body) {
            const start = () => {
                document.removeEventListener('DOMContentLoaded', start);
                document.removeEventListener('readystatechange', start);
                initReadabilityControl(options);
            };
            document.addEventListener('DOMContentLoaded', start);
            document.addEventListener('readystatechange', start);
            return null;
        }
        const opts = options || {};

        function readSaved() {
            try {
                const raw = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
                return raw ? normalizeState(JSON.parse(raw)) : { ...DEFAULTS };
            } catch (error) {
                return { ...DEFAULTS };
            }
        }

        function persist() {
            try {
                if (window.localStorage) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
                return true;
            } catch (error) {
                return false;
            }
        }

        let state = readSaved();
        const docEl = document.documentElement;
        const host = document.createElement('div');
        host.id = HOST_ID;
        host.setAttribute('data-ob-owned', '');
        host.setAttribute('translate', 'no');
        const shadow = host.attachShadow({ mode: 'open' });
        shadow.innerHTML = `
<style>
:host { all: initial; display: block; position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; color-scheme: dark; font-family: "Segoe UI Variable Text", "Microsoft YaHei UI", "Segoe UI", sans-serif; }
button, input { font: inherit; }
#pill { pointer-events: auto; position: fixed; right: 22px; bottom: 88px; width: 44px; height: 44px; padding: 0; display: grid; place-items: center; border-radius: 50%; border: 1px solid rgb(255 255 255 / .2); background: rgb(16 20 27 / .82); color: #f1f5fa; font-size: 21px; line-height: 1; cursor: pointer; opacity: .62; box-shadow: 0 5px 20px rgb(0 0 0 / .32); transition: opacity 130ms ease, transform 130ms ease, background 130ms ease; -webkit-app-region: no-drag; }
#pill:hover, #pill:focus-visible, #pill[aria-expanded="true"] { opacity: 1; background: rgb(24 30 40 / .96); transform: translateY(-1px); outline: 2px solid #93c5fd; outline-offset: 2px; }
#panel { pointer-events: auto; position: fixed; right: 20px; bottom: 142px; width: min(344px, calc(100vw - 36px)); max-height: calc(100vh - 164px); overflow: auto; box-sizing: border-box; padding: 17px 17px 15px; border-radius: 18px; border: 1px solid rgb(255 255 255 / .16); background: rgb(16 20 27 / var(--ag-read-panel-a, .93)); color: #f1f5fa; box-shadow: 0 18px 54px rgb(0 0 0 / .48), inset 0 1px 0 rgb(255 255 255 / .08); -webkit-app-region: no-drag; }
#panel[hidden] { display: none; }
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 13px; }
h2 { margin: 0 0 3px; font-size: 15px; font-weight: 650; letter-spacing: .01em; }
.sub { color: #b7c1ce; font-size: 11px; line-height: 1.5; }
.icon { flex: none; width: 28px; height: 28px; border: 0; border-radius: 8px; color: #dbe4ef; background: rgb(255 255 255 / .07); font-size: 20px; line-height: 1; cursor: pointer; }
.icon:hover, .icon:focus-visible { background: rgb(255 255 255 / .14); outline: 2px solid #93c5fd; outline-offset: 1px; }
.presets { display: flex; gap: 7px; margin-bottom: 14px; }
.preset { flex: 1; min-height: 34px; padding: 6px 4px; border-radius: 10px; border: 1px solid rgb(255 255 255 / .11); color: #d7dee8; background: rgb(255 255 255 / .055); cursor: pointer; font-size: 12.5px; font-weight: 560; letter-spacing: .04em; }
.preset:hover, .preset:focus-visible { background: rgb(255 255 255 / .12); outline: 2px solid #93c5fd; outline-offset: 1px; }
.preset.active { color: #fff; border-color: rgb(147 197 253 / .68); background: rgb(59 130 246 / .25); box-shadow: inset 0 0 0 1px rgb(147 197 253 / .18); }
.row { padding: 10px 0 11px; border-top: 1px solid rgb(255 255 255 / .075); }
.row-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
.row label { font-size: 13px; font-weight: 600; color: #eef2f7; }
.row output { font-size: 12px; color: #bfdbfe; font-variant-numeric: tabular-nums; }
.row input { display: block; box-sizing: border-box; width: 100%; height: 20px; margin: 0; accent-color: #60a5fa; cursor: pointer; }
.row input:focus-visible { outline: 2px solid #93c5fd; outline-offset: 3px; border-radius: 5px; }
.note { margin: 5px 0 0; color: #b3bfce; font-size: 11px; line-height: 1.5; }
.foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px; padding-top: 12px; border-top: 1px solid rgb(255 255 255 / .075); }
.assurance { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; }
.badge { color: #a7f3d0; font-size: 12.5px; font-weight: 650; white-space: nowrap; font-variant-numeric: tabular-nums; letter-spacing: .01em; }
.badge.warn { color: #ffd08a; }
.status { color: #bdc8d6; font-size: 12px; line-height: 1.4; }
.reset { flex: none; padding: 7px 12px; border-radius: 9px; border: 1px solid rgb(255 255 255 / .13); background: rgb(255 255 255 / .06); color: #e5ecf5; font-size: 12px; font-weight: 550; cursor: pointer; }
.reset:hover, .reset:focus-visible { background: rgb(255 255 255 / .13); outline: 2px solid #93c5fd; outline-offset: 1px; }
@media (prefers-reduced-motion: reduce) { #pill { transition: none; } }
</style>
<button id="pill" type="button" aria-label="可读性与遮罩设置" aria-haspopup="dialog" aria-expanded="false" title="可读性与遮罩设置（Alt+R）">◐</button>
<section id="panel" role="dialog" aria-label="可读性与遮罩设置" aria-modal="false" hidden>
  <div class="head"><div><h2>可读性与遮罩</h2><div class="sub">只调不透明度，不改壁纸本身的模糊度</div></div><button class="icon" type="button" aria-label="关闭设置">×</button></div>
  <div class="presets" role="group" aria-label="可读性预设">${PRESETS.map(p => `<button class="preset" type="button" data-preset="${p.id}" aria-pressed="false">${p.label}</button>`).join('')}</div>
  ${ROWS.map(row => `<div class="row"><div class="row-head"><label for="ag-read-${row.key}">${row.label}</label><output for="ag-read-${row.key}"></output></div><input id="ag-read-${row.key}" data-key="${row.key}" type="range" min="${LIMITS[row.key][0]}" max="${LIMITS[row.key][1]}" step="1"><p class="note">${row.note}</p></div>`).join('')}
  <div class="foot"><div class="assurance"><span class="badge" title="按当前主题前景色与各抬升表面底色，对纯白与纯黑背景取较差值；不把蒙版计入保底。">表面保底 —</span><span class="status" role="status">设定仅在当前窗口保存</span></div><button class="reset" type="button">恢复默认</button></div>
</section>`;
        const parent = document.body || docEl;
        if (parent) parent.appendChild(host);
        const pill = shadow.getElementById('pill');
        const panel = shadow.getElementById('panel');
        const closeButton = shadow.querySelector('.icon');
        const resetButton = shadow.querySelector('.reset');
        const badge = shadow.querySelector('.badge');
        const status = shadow.querySelector('.status');
        const presetButtons = Array.from(shadow.querySelectorAll('.preset'));
        const controls = {};
        let isOpen = false;

        function applyToDocument() {
            const scrimAlpha = effectiveScrimAlpha(state.veil);
            docEl.setAttribute('data-ag-readability', 'on');
            docEl.style.setProperty('--ag-read-surface-a', (state.surface / 100).toFixed(2));
            docEl.style.setProperty('--ag-read-surface-pct', state.surface + '%');
            docEl.style.setProperty('--ag-read-scrim-a', scrimAlpha.toFixed(2));
            docEl.style.setProperty('--ag-read-scrim-pct', Math.round(scrimAlpha * 100) + '%');
            docEl.style.setProperty('--ag-read-panel-a', (state.panel / 100).toFixed(2));
        }

        function updateContrastBadge() {
            let fg = [242, 245, 248];
            let surfaces = [[17, 22, 29], [23, 30, 40]];
            try {
                const cs = window.getComputedStyle(docEl);
                fg = parseRgb(cs.getPropertyValue('--ag-fg'), fg);
                const ground = cs.getPropertyValue('--ag-ground');
                surfaces = [
                    parseRgb(cs.getPropertyValue('--ag-surface') || ground, surfaces[0]),
                    parseRgb(cs.getPropertyValue('--ag-surface-hi') || cs.getPropertyValue('--ag-surface') || ground, surfaces[1])
                ];
            } catch (error) {}
            const value = Math.min(...surfaces.map(surface => worstCaseSurfaceContrast(fg, surface, state.surface / 100)));
            badge.textContent = '表面保底 ' + value.toFixed(1) + ':1';
            badge.classList.toggle('warn', value < 4.5);
            badge.title = value < 4.5
                ? '当前主题在部分壁纸颜色或交互表面上可能低于 4.5:1，请提高画布不透明度。'
                : '按当前主题前景色与各抬升表面底色，对纯白与纯黑背景取较差值；不把蒙版计入保底。';
        }

        function updateValuesView() {
            for (const row of ROWS) {
                const control = controls[row.key];
                control.input.value = String(state[row.key]);
                control.output.textContent = state[row.key] + '%';
                control.input.setAttribute('aria-valuetext', state[row.key] + '%');
            }
            for (const button of presetButtons) {
                const active = button.dataset.preset === state.preset;
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', active ? 'true' : 'false');
            }
            updateContrastBadge();
        }

        function commit(next) {
            state = normalizeState(next);
            const saved = persist();
            applyToDocument();
            updateValuesView();
            status.textContent = saved ? '已应用（当前窗口）' : '已应用，仅本次有效';
            return { ...state };
        }

        function setOpen(open, moveFocus) {
            isOpen = Boolean(open);
            panel.hidden = !isOpen;
            pill.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            if (isOpen && moveFocus) {
                const target = presetButtons.find(button => button.classList.contains('active')) || presetButtons[0];
                if (target) target.focus({ preventScroll: true });
            } else if (!isOpen && moveFocus) {
                pill.focus({ preventScroll: true });
            }
        }

        for (const row of ROWS) {
            const input = shadow.getElementById('ag-read-' + row.key);
            controls[row.key] = { input, output: input.parentElement.querySelector('output') };
            input.addEventListener('input', () => {
                commit({ ...state, [row.key]: input.value });
            });
        }
        pill.addEventListener('click', () => setOpen(!isOpen, true));
        closeButton.addEventListener('click', () => setOpen(false, true));
        for (const button of presetButtons) {
            button.addEventListener('click', () => {
                const preset = PRESETS.find(item => item.id === button.dataset.preset);
                if (preset) commit({ ...preset.values, preset: preset.id });
            });
        }
        resetButton.addEventListener('click', () => commit({ ...DEFAULTS }));

        function onPointerDown(event) {
            if (!isOpen) return;
            const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
            if (!path.includes(host)) setOpen(false, false);
        }
        function onKeyDown(event) {
            if (event.key === 'Escape' && isOpen) {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false, true);
                return;
            }
            if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.code === 'KeyR' || String(event.key).toLowerCase() === 'r')) {
                if (event.repeat) return;
                event.preventDefault();
                event.stopPropagation();
                setOpen(!isOpen, true);
            }
        }
        function onStorage(event) {
            if (event.key !== STORAGE_KEY) return;
            state = readSaved();
            applyToDocument();
            updateValuesView();
        }
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('storage', onStorage);

        let observer = null;
        let disposed = false;
        let onWallpaperFrame = null;
        if (typeof MutationObserver !== 'undefined') {
            observer = new MutationObserver(updateContrastBadge);
            observer.observe(docEl, { attributes: true, attributeFilter: ['data-ag-style', 'data-ag-appearance', 'data-ag-material'] });
        }

        applyToDocument();
        updateValuesView();
        status.textContent = '设定仅在当前窗口保存';

        const api = {
            getState: () => ({ ...state }),
            applyPreset(id) {
                const preset = PRESETS.find(item => item.id === id);
                return preset ? commit({ ...preset.values, preset: id }) : { ...state };
            },
            setValues(patch) {
                return commit({ ...state, ...(patch || {}) });
            },
            setOpen(open) { setOpen(Boolean(open), true); },
            getWorstCaseContrast() {
                const cs = window.getComputedStyle(docEl);
                const fg = parseRgb(cs.getPropertyValue('--ag-fg'), [242, 245, 248]);
                const ground = cs.getPropertyValue('--ag-ground');
                const surfaces = [
                    parseRgb(cs.getPropertyValue('--ag-surface') || ground, [17, 22, 29]),
                    parseRgb(cs.getPropertyValue('--ag-surface-hi') || cs.getPropertyValue('--ag-surface') || ground, [23, 30, 40])
                ];
                return Math.min(...surfaces.map(surface => worstCaseSurfaceContrast(fg, surface, state.surface / 100)));
            },
            dispose() {
                disposed = true;
                document.removeEventListener('pointerdown', onPointerDown, true);
                document.removeEventListener('keydown', onKeyDown, true);
                window.removeEventListener('storage', onStorage);
                if (observer) observer.disconnect();
                if (onWallpaperFrame && typeof opts.bus?.off === 'function') opts.bus.off('wallpaper:frame', onWallpaperFrame);
                onWallpaperFrame = null;
                host.remove();
                docEl.removeAttribute('data-ag-readability');
                for (const name of ['--ag-read-surface-a', '--ag-read-surface-pct', '--ag-read-scrim-a', '--ag-read-scrim-pct', '--ag-read-panel-a']) docEl.style.removeProperty(name);
                if (root.__agReadabilityControl === api) root.__agReadabilityControl = null;
            }
        };
        root.__agReadabilityControl = api;
        if (opts.bus && typeof opts.bus.on === 'function') {
            onWallpaperFrame = () => { if (!disposed) updateContrastBadge(); };
            opts.bus.on('wallpaper:frame', onWallpaperFrame);
        }
        return api;
    }

    const exported = {
        initReadabilityControl, normalizeState, parseRgb, contrastRatio, effectiveScrimAlpha,
        worstCaseSurfaceContrast, PRESETS, DEFAULTS, LIMITS, ROWS, STORAGE_KEY
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = exported;
    else if (root) root.__agReadabilityRuntime = exported;
})(typeof globalThis !== 'undefined' ? globalThis : window);
