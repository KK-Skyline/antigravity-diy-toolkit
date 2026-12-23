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

    const SFX_THEMES = [
        { id: 'off', label: '静音' },
        { id: 'glass', label: '清音' },
        { id: 'mech', label: '机械' },
        { id: 'scifi', label: '科幻' }
    ];

    const COMPOSER_WEATHERS = [
        { id: 'frost-storm', label: '冰花雷雨' },
        { id: 'snow', label: '冬雪' },
        { id: 'off', label: '关闭' }
    ];
    const isValidWeather = (v) => COMPOSER_WEATHERS.some(w => w.id === v);

    const WEATHER_I18N = {
        'zh-CN': {
            rowLabel: '微气候',
            title: '输入舱微气候',
            ariaOpen: '切换输入舱微气候',
            items: {
                'frost-storm': { label: '冰花雷雨', desc: '细雨、六角冰花与克制微闪电' },
                snow: { label: '冬雪', desc: '原版飘雪与顶部积雪' },
                off: { label: '关闭', desc: '隐藏输入舱上方天气画布' }
            }
        },
        'zh-TW': {
            rowLabel: '微氣候',
            title: '輸入艙微氣候',
            ariaOpen: '切換輸入艙微氣候',
            items: {
                'frost-storm': { label: '冰花雷雨', desc: '細雨、六角冰花與克制微閃電' },
                snow: { label: '冬雪', desc: '原版飄雪與頂部積雪' },
                off: { label: '關閉', desc: '隱藏輸入艙上方天氣畫布' }
            }
        },
        en: {
            rowLabel: 'Weather',
            title: 'Composer Weather',
            ariaOpen: 'Switch composer weather',
            items: {
                'frost-storm': { label: 'Frost Storm', desc: 'Rain, ice flowers & micro-arcs' },
                snow: { label: 'Snow', desc: 'Original snowfall & drift ridge' },
                off: { label: 'Off', desc: 'Hide composer weather overlay' }
            }
        }
    };

/* BEGIN SHARED OBSIDIAN OPTICS */
function composerOrbitPoint(width, height, progress) {
    const radius = Math.min(16, width / 2, height / 2);
    const horizontal = width - radius * 2;
    const vertical = height - radius * 2;
    const corner = Math.PI * radius / 2;
    const halfPerimeter = horizontal + vertical + corner * 2;
    let distance = (progress * 2 * halfPerimeter + horizontal / 2) % (2 * halfPerimeter);
    const opposite = distance >= halfPerimeter;
    if (opposite) distance -= halfPerimeter;

    let x;
    let y;
    if (distance < horizontal) {
        x = radius + distance;
        y = 0;
    } else if (distance < horizontal + corner) {
        const angle = (distance - horizontal) / radius;
        x = width - radius + radius * Math.sin(angle);
        y = radius * (1 - Math.cos(angle));
    } else if (distance < horizontal + corner + vertical) {
        x = width;
        y = radius + distance - horizontal - corner;
    } else {
        const angle = (distance - horizontal - corner - vertical) / radius;
        x = width - radius + radius * Math.cos(angle);
        y = height - radius + radius * Math.sin(angle);
    }
    return opposite ? { x: width - x, y: height - y } : { x, y };
}

function createObsidianOptics(win, doc, configuration) {
    const excluded = '.monaco-editor, .cm-editor, .terminal, .xterm, pre, code, [data-browser-hole], webview';
    const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
    const locations = new WeakMap();
    const lastWritten = new WeakMap();
    const orbitDuration = 8000;
    let orbitStart = null;
    let pointer = null;
    let opticsFrame = null;

    function queueOptics() {
        const { active, brightness } = configuration();
        if (opticsFrame === null && active && brightness > 0 && !doc.hidden && !reduced.matches) {
            opticsFrame = win.requestAnimationFrame(updateOptics);
        }
    }

    function updateOptics(now) {
        opticsFrame = null;
        const { active, brightness, vessels } = configuration();
        if (!active || brightness <= 0 || doc.hidden || reduced.matches) return;
        // Phase 1: batch all DOM geometry reads before any style writes to avoid mid-frame layout thrashing.
        // 第一阶段：在写入任何样式前批量读取几何尺寸，避免同帧内读写交错触发强制重排。
        const snapshots = [];
        for (const vessel of vessels()) {
            if (!vessel.isConnected || !vessel.getClientRects().length || vessel.closest(excluded)) continue;
            const { left, top, width, height } = vessel.getBoundingClientRect();
            if (!width || !height) continue;
            snapshots.push({ vessel, left, top, width, height, primary: vessel.hasAttribute('data-ob-primary') });
        }
        // Phase 2: compute coordinates and skip redundant CSSOM writes when values are unchanged.
        // 第二阶段：计算坐标并跳过未变化的 CSSOM 写入。
        let primaryVisible = false;
        let settling = false;
        for (const { vessel, left, top, width, height, primary } of snapshots) {
            let current;
            if (primary) {
                orbitStart ??= now;
                const progress = ((now - orbitStart) % orbitDuration) / orbitDuration;
                current = composerOrbitPoint(width, height, progress);
                primaryVisible = true;
            } else {
                const x = pointer ? pointer.x - left : width * 0.35;
                const y = pointer ? pointer.y - top : 0;
                const distance = Math.hypot(Math.max(-x, x - width, 0), Math.max(-y, y - height, 0));
                const following = pointer && now - pointer.time <= 3000 && distance <= 105;
                const targetX = following ? x : width * 0.35;
                const targetY = following ? y : 0;
                current = locations.get(vessel) || { x: width * 0.35, y: 0 };
                if (Math.abs(targetX - current.x) + Math.abs(targetY - current.y) > 0.1) {
                    current.x += (targetX - current.x) * 0.24;
                    current.y += (targetY - current.y) * 0.24;
                    settling = true;
                }
                locations.set(vessel, current);
            }
            const lx = current.x.toFixed(2) + 'px';
            const ly = current.y.toFixed(2) + 'px';
            const phase = ((current.x * 0.35 + current.y * 0.2) % 360).toFixed(2) + 'deg';
            const prev = lastWritten.get(vessel);
            const inlineMatches = typeof vessel.style.getPropertyValue !== 'function'
                || vessel.style.getPropertyValue('--ob-lx') === lx;
            if (!prev || !inlineMatches || prev.lx !== lx || prev.ly !== ly || prev.phase !== phase) {
                vessel.style.setProperty('--ob-lx', lx);
                vessel.style.setProperty('--ob-ly', ly);
                vessel.style.setProperty('--ob-sparkle-phase', phase);
                lastWritten.set(vessel, { lx, ly, phase });
            }
        }
        if (primaryVisible || settling) queueOptics();
    }

    function onMove(event) {
        const target = event.target;
        if (!configuration().active || target?.closest?.(excluded)) return;
        // A shadow-DOM hit retargets to the host, so closest() alone cannot see an excluded inner editor.
        // composedPath() allocates, so it is only paid when the hit target actually is a shadow host.
        // 命中 Shadow DOM 时事件目标会被重定向到宿主，仅靠 closest() 看不到内部的排除区；
        // composedPath() 会产生分配，因此只在真正命中 Shadow Host 时才调用。
        if (target?.shadowRoot && typeof event.composedPath === 'function') {
            const path = event.composedPath();
            for (const node of path) if (node?.closest?.(excluded)) return;
        }
        pointer = { x: event.clientX, y: event.clientY, time: win.performance.now() };
        queueOptics();
    }

    function refresh() {
        const { active, brightness } = configuration();
        if (!active || brightness <= 0 || doc.hidden || reduced.matches) {
            if (opticsFrame !== null) win.cancelAnimationFrame(opticsFrame);
            opticsFrame = null;
        } else {
            queueOptics();
        }
    }

    function forget(node) {
        locations.delete(node);
        lastWritten.delete(node);
    }

    win.addEventListener('pointermove', onMove, { passive: true });
    doc.addEventListener('visibilitychange', refresh);
    reduced.addEventListener?.('change', refresh);
    return { refresh, forget };
}
/* END SHARED OBSIDIAN OPTICS */

    const COMPOSER_INPUT = '[id="antigravity.agentSidePanelInputBox"], .surface-composer:not(.agy-floating-composer-pill):not([data-mode="collapsed"])';
    const COMPOSER_CARD = ':scope > .surface-composer-card, .surface-composer-card:not([role="listbox"]):not([role="menu"]):not([role="dialog"]):not([data-mention-menu]):not([data-chat-mention-menu]), :scope > .bg-card:not([role="listbox"]):not([role="menu"]):not([role="dialog"]):not([data-mention-menu]):not([data-chat-mention-menu])';
    const COMPOSER_EDITOR = 'textarea, [contenteditable="true"]';
    const COMPOSER_CONTROLS = {
        attachment: '[data-testid="add-attachment-button"], [data-testid="attachment-button"], button[aria-label="Add attachment"], button[aria-label="添加附件"]',
        model: '[data-testid="model-picker"], [data-testid="model-selector"], [data-testid="model-select-trigger"], [data-testid="model-dropdown-trigger"], button[aria-label="Select model"], button[aria-label="选择模型"]',
        mode: '[data-testid="permission-mode-selector"], [data-testid="execution-mode-selector"], button[aria-label="Execution mode"], button[aria-label="执行模式"]',
        voice: '[data-testid="voice-input-button"], [data-testid="microphone-button"], button[aria-label="Voice input"], button[aria-label="语音输入"]',
        send: '[data-testid="send-button"], button[aria-label="Send"], button[aria-label="发送"]',
        stop: '[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="停止生成"]'
    };
    const COMPOSER_COMMAND = '[cmdk-root], .lexical-typeahead-menu, [data-testid="slash-command-menu"], [data-testid="mention-menu"], [role="listbox"][data-mention-menu], [data-chat-mention-menu], [data-testid="chat-mention-menu"]';
    const COMPOSER_LAYER = [
        '[role="menu"]', '[role="listbox"]', '[role="dialog"]', '[data-radix-popper-content-wrapper] > *',
        '[data-radix-menu-content]', '[data-radix-select-content]', '[data-radix-popover-content]',
        '[cmdk-root]', '.lexical-typeahead-menu', '[data-testid="slash-command-menu"]', '[data-testid="mention-menu"]',
        '[role="listbox"][data-mention-menu]', '[data-chat-mention-menu]', '[data-testid="chat-mention-menu"]', '[data-select-popup]',
        '[data-testid="model-dropdown"]', '[data-testid="attachment-menu"]', '[data-testid="permission-mode-menu"]'
    ].join(', ');
    const COMPOSER_EXCLUDED = '.monaco-editor, .cm-editor, .terminal, .xterm, pre, code, [data-browser-hole], webview';

    function mountObsidianComposer(settings, composerOpts = {}) {
        const showPlaceholderTelemetry = composerOpts.showPlaceholderTelemetry === true;
        const q = (selector, root = document) => root?.querySelector?.(selector) || null;
        const qa = (selector, root = document) => Array.from(root?.querySelectorAll?.(selector) || []);
        const eligible = node => node && !node.closest?.(COMPOSER_EXCLUDED);
        const visible = node => eligible(node) && !node.closest('[hidden], [aria-hidden="true"], [data-state="closed"]') &&
            node.getClientRects().length;
        const findComposerScope = node => {
            const match = node?.closest?.(COMPOSER_INPUT) || null;
            if (!match || match.matches?.('.agy-floating-composer-pill, [data-mode="collapsed"]') ||
                match.closest?.('.agy-floating-composer-pill, [data-mode="collapsed"]')) return null;
            return match;
        };
        const changes = new Map();
        const layers = new Set();
        let bodyObserver, scopeObserver, layerObserver, editorObserver;
        // Declared before unmark() so the optics cache can be invalidated without depending on declaration order.
        // 先于 unmark() 声明，反标记时才能安全地作废 optics 缓存，不再依赖声明顺序。
        let optics = null;
        let scope, composer, editor, observedEditor, telemetry, panel, trigger, activeScope = null;
        // Attributes that can hide an already-open layer; hover relighting never uses them.
        // 能让已打开浮层隐藏的属性；悬停高亮不会使用这些属性。
        const LAYER_VISIBILITY_ATTRS = new Set(['hidden', 'style', 'data-state', 'aria-hidden']);
        let snapshots = null;
        let expiry = 0;
        let keyboardTrigger = false;
        let enabled = false;
        let pending = false;

        function mark(node, attr, value = '') {
            if (!changes.has(node)) changes.set(node, new Map());
            const attrs = changes.get(node);
            if (attr === 'ob-optical-vessel') {
                if (!attrs.has(attr)) attrs.set(attr, node.classList.contains(attr));
                node.classList.add(attr);
                return;
            }
            if (!attrs.has(attr)) attrs.set(attr, node.getAttribute(attr));
            if (node.getAttribute(attr) !== value) node.setAttribute(attr, value);
        }

        function unmark(node) {
            for (const [attr, previous] of changes.get(node) || []) {
                if (attr === 'ob-optical-vessel') node.classList.toggle(attr, previous);
                else if (previous === null) node.removeAttribute(attr);
                else node.setAttribute(attr, previous);
            }
            for (const property of ['--ob-lx', '--ob-ly', '--ob-sparkle-phase', '--ob-enter-y']) node.style.removeProperty(property);
            optics?.forget?.(node);
            changes.delete(node);
        }

        function hasLayerContent(node) {
            if (!node) return false;
            const childCount = typeof node.childElementCount === 'number'
                ? node.childElementCount
                : (node.children ? node.children.length : 0);
            if (childCount > 0) return true;
            return Boolean((node.textContent || '').trim());
        }

        function isOpenLayer(node) {
            return visible(node) && hasLayerContent(node) && !node.closest('[data-ob-owned]') && !node.matches('[role="dialog"][aria-modal="true"]');
        }

        optics = createObsidianOptics(window, document, () => ({
            active: enabled,
            brightness: 1,
            vessels: () => {
                const allowSecondary = Boolean(settings().cursorGlow);
                return [...changes.keys()].filter(node =>
                    node.classList.contains('ob-optical-vessel') &&
                    !node.hasAttribute('data-ob-composer-layer') &&
                    (node.hasAttribute('data-ob-primary') || allowSecondary)
                );
            }
        }));

        function createHolidaySnowController() {
            const reduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
            const clamp01 = (v) => Math.max(0, Math.min(1, v));
            let overlay, canvas, ctx, resizeObs, interObs;
            let hostScope = null, hostCard = null;
            let rafId = null, lastTick = 0, lastDraw = 0, startTime = 0;
            let inView = true, lastW = 0, lastDpr = 0;
            let currentWeather = null;
            let g = { x: 11, y: 96, w: 510 };
            let flakes = [], puffs = [], h = new Float32Array(0), baseH = new Float32Array(0), k = new Float32Array(0);
            let rain = [], crystals = [], splashes = [], shards = [], ripples = [], bolts = [];
            let lastPuffAt = 0, prevTextLen = 0;
            let nextBoltIn = 7.5, lastBoltAt = -10000;
            let seed = 0x41475749;

            function activeWeather() {
                const raw = settings().composerWeather;
                return isValidWeather(raw) ? raw : 'frost-storm';
            }

            function rng() {
                seed = (seed + 1831565813) | 0;
                let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
                t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            }

            function getSnowPalette() {
                const isLight = document.documentElement?.getAttribute?.('data-ag-appearance') === 'light';
                return isLight ? {
                    flakeRgb: '110,162,218', flakeAlphaScale: 0.85,
                    puffRgb: '92,152,216', puffAlphaScale: 0.78,
                    driftTopRgba: 'rgba(235,245,255,0.98)', driftBottomRgba: 'rgba(168,204,240,0.92)',
                    driftStrokeRgba: 'rgba(92,152,216,0.38)'
                } : {
                    flakeRgb: '255,255,255', flakeAlphaScale: 1,
                    puffRgb: '255,255,255', puffAlphaScale: 0.85,
                    driftTopRgba: 'rgba(255,255,255,0.98)', driftBottomRgba: 'rgba(206,224,246,0.95)',
                    driftStrokeRgba: null
                };
            }

            function getStormPalette() {
                const isLight = document.documentElement?.getAttribute?.('data-ag-appearance') === 'light';
                return isLight ? {
                    rainRgb: '29,78,216', rainAlphaScale: 0.72,
                    crystalRgb: '37,99,235', crystalCoreRgb: '224,242,254', crystalAlphaScale: 0.92,
                    splashRgb: '59,130,246', shardRgb: '29,78,216', rippleRgb: '59,130,246',
                    ridgeTopRgba: 'rgba(224,242,254,0.86)', ridgeBottomRgba: 'rgba(147,197,253,0.45)',
                    ridgeStrokeRgba: 'rgba(37,99,235,0.58)', facetRgb: '255,255,255',
                    boltOuterRgb: '59,130,246', boltMidRgb: '29,78,216', boltCoreRgb: '240,249,255',
                    glowInnerRgba: 'rgba(59,130,246,0.34)'
                } : {
                    rainRgb: '186,230,253', rainAlphaScale: 0.85,
                    crystalRgb: '186,230,253', crystalCoreRgb: '240,249,255', crystalAlphaScale: 0.96,
                    splashRgb: '186,230,253', shardRgb: '224,242,254', rippleRgb: '186,230,253',
                    ridgeTopRgba: 'rgba(224,242,254,0.82)', ridgeBottomRgba: 'rgba(96,165,250,0.28)',
                    ridgeStrokeRgba: 'rgba(186,230,253,0.68)', facetRgb: '240,249,255',
                    boltOuterRgb: '96,165,250', boltMidRgb: '186,230,253', boltCoreRgb: '255,255,255',
                    glowInnerRgba: 'rgba(147,210,253,0.44)'
                };
            }

            function initGeometry(W) {
                const canvasW = W + 32;
                g = { x: 11, y: 96, w: W + 10 };
                h = new Float32Array(g.w);
                baseH = new Float32Array(g.w);
                k = new Float32Array(g.w);
                for (let i = 0; i < g.w; i++) {
                    const edge = Math.min(i, g.w - 1 - i);
                    if (edge < 26) {
                        const d = 26 - edge;
                        k[i] = 26 - Math.sqrt(Math.max(0, 676 - d * d));
                    } else {
                        k[i] = 0;
                    }
                    const fade = clamp01((edge - 16) / 22);
                    const val = Math.max(0.3, 1.6 + 1.1 * Math.sin(i * 0.045 + 1) + 0.7 * Math.sin(i * 0.13 + 4) + 0.4 * Math.sin(i * 0.31)) * fade;
                    baseH[i] = val;
                    h[i] = val;
                }
                if (!flakes.length) {
                    for (let i = 0; i < 34; i++) {
                        flakes.push({
                            x: rng() * canvasW,
                            y: rng() * (g.y + 4),
                            vy: 13 + rng() * 16,
                            r: 0.6 + rng(),
                            a: 0.35 + rng() * 0.5,
                            sw: 0.6 + rng() * 1.2,
                            ph: rng() * 6.28
                        });
                    }
                } else {
                    for (const f of flakes) {
                        if (f.x > canvasW) f.x = rng() * canvasW;
                    }
                }
                if (!rain.length) {
                    for (let i = 0; i < 26; i++) {
                        rain.push({
                            x: rng() * canvasW,
                            y: rng() * g.y,
                            vy: 240 + rng() * 150,
                            len: 9 + rng() * 9,
                            a: 0.22 + rng() * 0.30,
                            w: 0.65 + rng() * 0.45
                        });
                    }
                } else {
                    for (const r of rain) {
                        if (r.x > canvasW) r.x = rng() * canvasW;
                    }
                }
                if (!crystals.length) {
                    for (let i = 0; i < 14; i++) {
                        crystals.push({
                            x: rng() * canvasW,
                            y: rng() * (g.y - 4),
                            vy: 14 + rng() * 14,
                            size: 2.6 + rng() * 2.6,
                            a: 0.45 + rng() * 0.42,
                            angle: rng() * Math.PI * 2,
                            vRot: (rng() - 0.5) * 1.1,
                            sw: 0.7 + rng() * 1.1,
                            ph: rng() * 6.28
                        });
                    }
                } else {
                    for (const c of crystals) {
                        if (c.x > canvasW) c.x = rng() * canvasW;
                    }
                }
            }

            function syncCanvasSize() {
                if (!overlay || !canvas || !hostScope) return false;
                const W = Math.max(120, Math.round(overlay.clientWidth || hostScope.clientWidth || hostCard?.offsetWidth || 500));
                const dpr = Math.min(2, window.devicePixelRatio || 1);
                if (W === lastW && dpr === lastDpr) return true;
                lastW = W;
                lastDpr = dpr;
                const canvasW = W + 32;
                const canvasH = 124;
                canvas.style.width = `${canvasW}px`;
                canvas.style.height = `${canvasH}px`;
                canvas.width = Math.round(canvasW * dpr);
                canvas.height = Math.round(canvasH * dpr);
                initGeometry(W);
                return true;
            }

            function drawRidgeAndPuffs(palette, canvasW, canvasH, dt, tSec) {
                // Snowflakes
                for (let i = 0; i < flakes.length; i++) {
                    const f = flakes[i];
                    const prevY = f.y;
                    f.x += Math.sin(tSec * f.sw + f.ph) * 7 * dt;
                    f.y += f.vy * dt;
                    if (f.x < -4) f.x = canvasW + 4;
                    else if (f.x > canvasW + 4) f.x = -4;

                    const C = Math.round(f.x - g.x);
                    if (dt > 0 && C > 8 && C < g.w - 8) {
                        const ridgeY = g.y + k[C] - h[C];
                        if (prevY < ridgeY && f.y >= ridgeY) {
                            for (let D = -5; D <= 5; D++) {
                                const E = C + D;
                                if (E >= 0 && E < g.w) {
                                    const edge = Math.min(E, g.w - 1 - E);
                                    const maxH = 5.5 * clamp01((edge - 16) / 22);
                                    h[E] = Math.min(maxH, h[E] + 0.3 * f.r * Math.exp(-(D * D) / 8));
                                }
                            }
                            f.y = -4;
                            f.x = rng() * canvasW;
                            continue;
                        }
                    }
                    if (f.y > canvasH + 4) {
                        f.y = -4;
                        f.x = rng() * canvasW;
                    }
                    const alpha = f.a * palette.flakeAlphaScale * clamp01(f.y / 22) * clamp01(1 - (f.y - (g.y + 4)) / 18);
                    if (alpha > 0.01) {
                        ctx.fillStyle = `rgba(${palette.flakeRgb},${alpha.toFixed(3)})`;
                        ctx.beginPath();
                        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }

                // Accumulating snow ridge
                if (g.w > 32 && typeof ctx.beginPath === 'function') {
                    ctx.beginPath();
                    ctx.moveTo(g.x + 16, g.y + k[16] - h[16]);
                    for (let i = 17; i <= g.w - 16; i++) {
                        ctx.lineTo(g.x + i, g.y + k[i] - h[i]);
                    }
                    for (let i = g.w - 16; i >= 16; i--) {
                        ctx.lineTo(g.x + i, g.y + k[i] + 0.6);
                    }
                    ctx.closePath();
                    if (typeof ctx.createLinearGradient === 'function') {
                        const grad = ctx.createLinearGradient(0, g.y - 6, 0, g.y + 8);
                        grad.addColorStop(0, palette.driftTopRgba);
                        grad.addColorStop(1, palette.driftBottomRgba);
                        ctx.fillStyle = grad;
                    } else {
                        ctx.fillStyle = palette.driftTopRgba;
                    }
                    ctx.fill();
                    if (palette.driftStrokeRgba) {
                        ctx.strokeStyle = palette.driftStrokeRgba;
                        ctx.lineWidth = 0.75;
                        ctx.stroke();
                    }
                }

                // Typing puffs
                for (let i = puffs.length - 1; i >= 0; i--) {
                    const p = puffs[i];
                    p.age += dt;
                    if (p.age >= p.max) {
                        puffs.splice(i, 1);
                        continue;
                    }
                    p.vy += 70 * dt;
                    p.x += p.vx * dt;
                    p.y += p.vy * dt;
                    const alpha = (1 - p.age / p.max) * palette.puffAlphaScale;
                    if (alpha > 0.01) {
                        ctx.fillStyle = `rgba(${palette.puffRgb},${alpha.toFixed(3)})`;
                        ctx.beginPath();
                        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
            }

            function drawCrystal(cx, cy, size, angle, alpha, palette) {
                if (typeof ctx.beginPath !== 'function' || typeof ctx.moveTo !== 'function' || typeof ctx.lineTo !== 'function') return;
                ctx.beginPath();
                const barbAt = size * 0.58;
                const barbLen = size * 0.36;
                for (let arm = 0; arm < 6; arm++) {
                    const a = angle + arm * (Math.PI / 3);
                    const cosA = Math.cos(a);
                    const sinA = Math.sin(a);
                    ctx.moveTo(cx, cy);
                    ctx.lineTo(cx + cosA * size, cy + sinA * size);
                    const bx = cx + cosA * barbAt;
                    const by = cy + sinA * barbAt;
                    const aL = a + 0.62;
                    const aR = a - 0.62;
                    ctx.moveTo(bx, by);
                    ctx.lineTo(bx + Math.cos(aL) * barbLen, by + Math.sin(aL) * barbLen);
                    ctx.moveTo(bx, by);
                    ctx.lineTo(bx + Math.cos(aR) * barbLen, by + Math.sin(aR) * barbLen);
                }
                ctx.strokeStyle = `rgba(${palette.crystalRgb},${alpha.toFixed(3)})`;
                ctx.lineWidth = size >= 4 ? 0.95 : 0.78;
                ctx.stroke?.();
                if (typeof ctx.arc === 'function') {
                    ctx.fillStyle = `rgba(${palette.crystalCoreRgb},${Math.min(1, alpha * 1.1).toFixed(3)})`;
                    ctx.beginPath();
                    ctx.arc(cx, cy, Math.max(0.65, size * 0.16), 0, Math.PI * 2);
                    ctx.fill();
                }
            }

            function buildBolt(preferCenter) {
                if (g.w <= 64) return null;
                const margin = 38;
                const span = Math.max(20, g.w - margin * 2);
                const targetIdx = preferCenter
                    ? Math.round(margin + (0.2 + rng() * 0.6) * span)
                    : Math.round(margin + rng() * span);
                const endX = g.x + targetIdx;
                const endY = g.y + (k[targetIdx] || 0) - (h[targetIdx] || 0);
                const minStartX = 24;
                const maxStartX = Math.max(minStartX, lastW + 8);
                const startX = Math.min(maxStartX, Math.max(minStartX, endX + (rng() - 0.5) * 44));
                const startY = 14 + rng() * 10;
                const segs = 8 + Math.floor(rng() * 3);
                const pts = [{ x: startX, y: startY }];
                for (let s = 1; s < segs; s++) {
                    const u = s / segs;
                    const spread = (1 - Math.abs(u - 0.5) * 1.25) * 14;
                    pts.push({
                        x: startX + (endX - startX) * u + (rng() - 0.5) * spread,
                        y: startY + (endY - startY) * u + (rng() - 0.5) * 3
                    });
                }
                pts.push({ x: endX, y: endY });
                const branches = [];
                const branchCount = 1 + (rng() < 0.5 ? 1 : 0);
                for (let b = 0; b < branchCount; b++) {
                    const originIdx = 2 + Math.floor(rng() * Math.max(1, segs - 4));
                    const origin = pts[originIdx];
                    const dir = rng() < 0.5 ? -1 : 1;
                    const bSegs = 3 + (rng() < 0.5 ? 1 : 0);
                    const bPts = [{ x: origin.x, y: origin.y }];
                    let bx = origin.x;
                    let by = origin.y;
                    for (let s = 1; s <= bSegs; s++) {
                        bx += dir * (7 + rng() * 8);
                        by += 7 + rng() * 8;
                        if (by > endY - 2) by = endY - 2;
                        bPts.push({ x: bx, y: by });
                    }
                    branches.push({ pts: bPts, originFrac: originIdx / segs });
                }
                return {
                    pts,
                    branches,
                    endX,
                    endY,
                    targetIdx,
                    age: 0,
                    max: 0.36 + rng() * 0.10
                };
            }

            function boltEnvelope(u) {
                if (u < 0.18) return 0.96;
                if (u < 0.30) return 0.32;
                if (u < 0.46) return 0.78;
                return Math.max(0, (1 - u) / 0.54) * 0.56;
            }

            function slicePolyline(pts, frac) {
                if (pts.length < 2 || frac <= 0) return [];
                if (frac >= 1) return pts;
                const total = pts.length - 1;
                const exact = frac * total;
                const full = Math.floor(exact);
                const rem = exact - full;
                const out = pts.slice(0, full + 1);
                if (full < total && rem > 0.01) {
                    const a = pts[full];
                    const b = pts[full + 1];
                    out.push({ x: a.x + (b.x - a.x) * rem, y: a.y + (b.y - a.y) * rem });
                }
                return out;
            }

            function strokePartialTapered(pts, baseWidth, frac, fadeTop) {
                const sub = slicePolyline(pts, frac);
                if (sub.length < 2 || typeof ctx.beginPath !== 'function' || typeof ctx.moveTo !== 'function' || typeof ctx.lineTo !== 'function') return;
                const prevCap = ctx.lineCap;
                const prevJoin = ctx.lineJoin;
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';
                if (fadeTop && sub.length >= 3) {
                    ctx.lineWidth = Math.max(0.5, baseWidth * 0.65);
                    ctx.beginPath();
                    ctx.moveTo(sub[0].x, sub[0].y);
                    ctx.lineTo(sub[1].x, sub[1].y);
                    ctx.stroke?.();
                    ctx.lineWidth = Math.max(0.5, baseWidth);
                    ctx.beginPath();
                    ctx.moveTo(sub[1].x, sub[1].y);
                    for (let i = 2; i < sub.length; i++) ctx.lineTo(sub[i].x, sub[i].y);
                    ctx.stroke?.();
                } else {
                    ctx.lineWidth = Math.max(0.5, baseWidth);
                    ctx.beginPath();
                    ctx.moveTo(sub[0].x, sub[0].y);
                    for (let i = 1; i < sub.length; i++) ctx.lineTo(sub[i].x, sub[i].y);
                    ctx.stroke?.();
                }
                if (prevCap !== undefined) ctx.lineCap = prevCap;
                if (prevJoin !== undefined) ctx.lineJoin = prevJoin;
            }

            function triggerBolt(force, preferCenter) {
                if (!enabled || !overlay?.isConnected || reduced.matches || activeWeather() !== 'frost-storm') return false;
                const now = window.performance?.now?.() ?? Date.now();
                // Share a 1200ms cooldown so clicking send (which also clears editor) never double-flashes.
                // 共享 1200ms 冷却时间，避免点击发送同时清空编辑区时连续闪两次。
                if (!force && now - lastBoltAt < 1200) return false;
                const bolt = buildBolt(preferCenter);
                if (!bolt) return false;
                lastBoltAt = now;
                nextBoltIn = 6 + rng() * 8;
                bolts.push(bolt);
                const sparkCount = 5 + Math.floor(rng() * 3);
                for (let i = 0; i < sparkCount; i++) {
                    shards.push({
                        x: bolt.endX + (rng() - 0.5) * 6,
                        y: bolt.endY - 1,
                        vx: (rng() - 0.5) * 64,
                        vy: -(18 + rng() * 36),
                        age: 0,
                        max: 0.42 + rng() * 0.30,
                        r: 0.7 + rng() * 0.6,
                        electric: true
                    });
                }
                scheduleLoop();
                return true;
            }

            function burstShards(count, retainFactor) {
                if (!enabled || !overlay?.isConnected || reduced.matches || g.w <= 24) return;
                for (let i = 0; i < h.length; i++) {
                    h[i] = Math.max(baseH[i] * 0.5, h[i] * retainFactor);
                }
                for (let i = 0; i < count; i++) {
                    const idx = 12 + Math.floor(rng() * (g.w - 24));
                    shards.push({
                        x: g.x + idx,
                        y: g.y + (k[idx] || 0) - 2,
                        vx: (rng() - 0.5) * 50,
                        vy: -(12 + rng() * 32),
                        age: 0,
                        max: 0.65 + rng() * 0.55,
                        r: 0.7 + rng() * 0.9,
                        electric: false
                    });
                }
                scheduleLoop();
            }

            function stepAndDrawFrostStorm(dt, tSec, palette, isReduced) {
                const canvasW = lastW + 32;
                const canvasH = 124;
                const slant = 0.16;

                // Ambient restrained micro-lightning timer (disabled under prefers-reduced-motion)
                let boltGlow = 0;
                if (!isReduced && dt > 0) {
                    nextBoltIn -= dt;
                    if (nextBoltIn <= 0) triggerBolt(false, false);
                }
                for (let i = bolts.length - 1; i >= 0; i--) {
                    const b = bolts[i];
                    b.age += dt;
                    if (b.age >= b.max) {
                        bolts.splice(i, 1);
                        continue;
                    }
                    const env = boltEnvelope(b.age / b.max);
                    if (env > boltGlow) boltGlow = env;
                }

                // Slanted fine rain streaks
                if (typeof ctx.beginPath === 'function' && typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function') {
                    for (let i = 0; i < rain.length; i++) {
                        const r = rain[i];
                        const prevY = r.y;
                        if (dt > 0) {
                            const dy = r.vy * dt;
                            r.y += dy;
                            r.x += dy * slant;
                            if (r.x > canvasW + 18) r.x -= canvasW + 24;
                            const C = Math.round(r.x - g.x);
                            if (C > 10 && C < g.w - 10) {
                                const ridgeY = g.y + k[C] - h[C];
                                if (prevY < ridgeY && r.y >= ridgeY) {
                                    const drops = 1 + (rng() < 0.45 ? 1 : 0);
                                    for (let s = 0; s < drops; s++) {
                                        if (splashes.length < 36) {
                                            splashes.push({
                                                x: r.x,
                                                y: ridgeY - 0.5,
                                                vx: (rng() - 0.5) * 44,
                                                vy: -(16 + rng() * 24),
                                                age: 0,
                                                max: 0.28 + rng() * 0.22,
                                                r: 0.65 + rng() * 0.45
                                            });
                                        }
                                    }
                                    if (ripples.length < 18) {
                                        ripples.push({ x: r.x, y: ridgeY, age: 0, max: 0.30, w: 3 + rng() * 4 });
                                    }
                                    r.y = -r.len - rng() * 24;
                                    r.x = rng() * canvasW - 12;
                                    continue;
                                }
                            }
                            if (r.y - r.len > canvasH + 6) {
                                r.y = -r.len - rng() * 20;
                                r.x = rng() * canvasW - 12;
                            }
                        }
                        const fade = clamp01(r.y / 24) * clamp01(1 - (r.y - (g.y + 4)) / 18);
                        const alpha = Math.min(0.85, (r.a + boltGlow * 0.14) * palette.rainAlphaScale * fade);
                        if (alpha > 0.01) {
                            ctx.strokeStyle = `rgba(${palette.rainRgb},${alpha.toFixed(3)})`;
                            ctx.lineWidth = r.w;
                            ctx.beginPath();
                            ctx.moveTo(r.x, r.y);
                            ctx.lineTo(r.x - r.len * slant, r.y - r.len);
                            ctx.stroke?.();
                        }
                    }
                }

                // Rotating 6-point crystalline ice-flowers
                for (let i = 0; i < crystals.length; i++) {
                    const c = crystals[i];
                    const prevY = c.y;
                    if (dt > 0) {
                        c.x += Math.sin(tSec * c.sw + c.ph) * 8 * dt;
                        c.y += c.vy * dt;
                        c.angle += c.vRot * dt;
                        if (c.x < -8) c.x = canvasW + 8;
                        else if (c.x > canvasW + 8) c.x = -8;
                        const C = Math.round(c.x - g.x);
                        if (C > 10 && C < g.w - 10) {
                            const ridgeY = g.y + k[C] - h[C];
                            if (prevY < ridgeY && c.y >= ridgeY) {
                                for (let D = -5; D <= 5; D++) {
                                    const E = C + D;
                                    if (E >= 0 && E < g.w) {
                                        const edge = Math.min(E, g.w - 1 - E);
                                        const maxH = 5.2 * clamp01((edge - 16) / 22);
                                        h[E] = Math.min(maxH, h[E] + 0.16 * c.size * Math.exp(-(D * D) / 9));
                                    }
                                }
                                for (let s = 0; s < 2; s++) {
                                    if (shards.length < 48) {
                                        shards.push({
                                            x: c.x,
                                            y: ridgeY - 1,
                                            vx: (rng() - 0.5) * 32,
                                            vy: -(10 + rng() * 18),
                                            age: 0,
                                            max: 0.40 + rng() * 0.25,
                                            r: 0.65 + rng() * 0.55,
                                            electric: false
                                        });
                                    }
                                }
                                c.y = -8 - rng() * 12;
                                c.x = rng() * canvasW;
                                continue;
                            }
                        }
                        if (c.y > canvasH + 8) {
                            c.y = -8 - rng() * 12;
                            c.x = rng() * canvasW;
                        }
                    }
                    const twinkle = 0.78 + 0.22 * Math.sin(tSec * 2.2 + c.ph);
                    const fade = clamp01(c.y / 22) * clamp01(1 - (c.y - (g.y + 4)) / 18);
                    const alpha = Math.min(1, (c.a * twinkle + boltGlow * 0.18) * palette.crystalAlphaScale * fade);
                    if (alpha > 0.02) drawCrystal(c.x, c.y, c.size, c.angle, alpha, palette);
                }

                // Frosted crystal ridge following composer rounded top
                if (g.w > 32 && typeof ctx.beginPath === 'function' && typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function') {
                    ctx.beginPath();
                    ctx.moveTo(g.x + 16, g.y + k[16] - h[16]);
                    for (let i = 17; i <= g.w - 16; i++) {
                        ctx.lineTo(g.x + i, g.y + k[i] - h[i]);
                    }
                    for (let i = g.w - 16; i >= 16; i--) {
                        ctx.lineTo(g.x + i, g.y + k[i] + 0.8);
                    }
                    ctx.closePath?.();
                    if (typeof ctx.createLinearGradient === 'function') {
                        const grad = ctx.createLinearGradient(0, g.y - 6, 0, g.y + 8);
                        grad.addColorStop(0, palette.ridgeTopRgba);
                        grad.addColorStop(1, palette.ridgeBottomRgba);
                        ctx.fillStyle = grad;
                    } else {
                        ctx.fillStyle = palette.ridgeTopRgba;
                    }
                    ctx.fill?.();
                    ctx.strokeStyle = boltGlow > 0.05
                        ? `rgba(${palette.boltMidRgb},${Math.min(1, 0.58 + boltGlow * 0.42).toFixed(3)})`
                        : palette.ridgeStrokeRgba;
                    ctx.lineWidth = 0.85 + boltGlow * 0.4;
                    ctx.stroke?.();

                    // Subtle prism glint facets along ridge top
                    for (let i = 28; i < g.w - 28; i += 44) {
                        const rx = g.x + i;
                        const ry = g.y + k[i] - h[i];
                        const glint = 0.25 + 0.25 * Math.sin(tSec * 1.9 + i * 0.13) + boltGlow * 0.45;
                        ctx.strokeStyle = `rgba(${palette.facetRgb},${Math.min(0.95, glint).toFixed(3)})`;
                        ctx.lineWidth = 0.8;
                        ctx.beginPath();
                        ctx.moveTo(rx - 4, ry + 0.4);
                        ctx.lineTo(rx + 4, ry - 0.6);
                        ctx.stroke?.();
                    }
                }

                // Impact ripples
                if (typeof ctx.beginPath === 'function' && typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function') {
                    for (let i = ripples.length - 1; i >= 0; i--) {
                        const rp = ripples[i];
                        rp.age += dt;
                        if (rp.age >= rp.max) { ripples.splice(i, 1); continue; }
                        const u = rp.age / rp.max;
                        const halfW = rp.w * (0.4 + u * 1.4);
                        ctx.strokeStyle = `rgba(${palette.rippleRgb},${((1 - u) * 0.55).toFixed(3)})`;
                        ctx.lineWidth = 0.7;
                        ctx.beginPath();
                        ctx.moveTo(rp.x - halfW, rp.y);
                        ctx.lineTo(rp.x + halfW, rp.y);
                        ctx.stroke?.();
                    }
                }

                // Rain splashes
                for (let i = splashes.length - 1; i >= 0; i--) {
                    const s = splashes[i];
                    s.age += dt;
                    if (s.age >= s.max) { splashes.splice(i, 1); continue; }
                    s.vy += 120 * dt;
                    s.x += s.vx * dt;
                    s.y += s.vy * dt;
                    const alpha = (1 - s.age / s.max) * 0.72;
                    if (alpha > 0.01 && typeof ctx.arc === 'function') {
                        ctx.fillStyle = `rgba(${palette.splashRgb},${alpha.toFixed(3)})`;
                        ctx.beginPath();
                        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
                        ctx.fill?.();
                    }
                }

                // Ice-shards & delicate electric strike spark trails
                for (let i = shards.length - 1; i >= 0; i--) {
                    const p = shards[i];
                    p.age += dt;
                    if (p.age >= p.max) { shards.splice(i, 1); continue; }
                    p.vy += (p.electric ? 52 : 76) * dt;
                    p.x += p.vx * dt;
                    p.y += p.vy * dt;
                    const alpha = (1 - p.age / p.max) * (p.electric ? 0.92 : 0.82);
                    if (alpha <= 0.01) continue;
                    if (p.electric && typeof ctx.beginPath === 'function' && typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function') {
                        const prevCap = ctx.lineCap;
                        ctx.lineCap = 'round';
                        ctx.strokeStyle = `rgba(${palette.boltCoreRgb},${alpha.toFixed(3)})`;
                        ctx.lineWidth = 0.85;
                        ctx.beginPath();
                        ctx.moveTo(p.x, p.y);
                        ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045);
                        ctx.stroke?.();
                        if (prevCap !== undefined) ctx.lineCap = prevCap;
                    } else if (typeof ctx.arc === 'function') {
                        ctx.fillStyle = `rgba(${palette.shardRgb},${alpha.toFixed(3)})`;
                        ctx.beginPath();
                        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                        ctx.fill?.();
                    }
                }

                // Clean slender micro-lightning with downward zip leader & expanding ridge sheen wave
                for (let i = 0; i < bolts.length; i++) {
                    const b = bolts[i];
                    const u = b.age / b.max;
                    const env = boltEnvelope(u);
                    if (env <= 0.02) continue;
                    const progress = clamp01(u / 0.16);

                    if (progress >= 0.92 && typeof ctx.createRadialGradient === 'function' && typeof ctx.arc === 'function') {
                        ctx.save?.();
                        ctx.globalAlpha = env;
                        if (typeof ctx.translate === 'function' && typeof ctx.scale === 'function') {
                            ctx.translate(b.endX, b.endY);
                            ctx.scale(1.65, 0.58);
                            const rad = ctx.createRadialGradient(0, 0, 1, 0, 0, 36);
                            rad.addColorStop(0, palette.glowInnerRgba);
                            rad.addColorStop(1, 'rgba(96,165,250,0)');
                            ctx.fillStyle = rad;
                            ctx.beginPath();
                            ctx.arc(0, 0, 36, 0, Math.PI * 2);
                            ctx.fill?.();
                        } else {
                            const rad = ctx.createRadialGradient(b.endX, b.endY, 1, b.endX, b.endY, 36);
                            rad.addColorStop(0, palette.glowInnerRgba);
                            rad.addColorStop(1, 'rgba(96,165,250,0)');
                            ctx.fillStyle = rad;
                            ctx.beginPath();
                            ctx.arc(b.endX, b.endY, 36, 0, Math.PI * 2);
                            ctx.fill?.();
                        }
                        ctx.restore?.();
                    }

                    // Expanding luminous sheen crest gliding outward along the frosted ridge
                    if (u >= 0.14 && g.w > 32 && typeof ctx.beginPath === 'function' && typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function') {
                        const waveU = clamp01((u - 0.14) / 0.76);
                        const waveAlpha = (1 - waveU) * 0.72;
                        if (waveAlpha > 0.02) {
                            const reach = 8 + waveU * 38;
                            const lo = Math.max(16, Math.round(b.targetIdx - reach));
                            const hi = Math.min(g.w - 16, Math.round(b.targetIdx + reach));
                            if (hi > lo) {
                                const prevCap = ctx.lineCap;
                                ctx.lineCap = 'round';
                                ctx.strokeStyle = `rgba(${palette.boltMidRgb},${waveAlpha.toFixed(3)})`;
                                ctx.lineWidth = 1.4;
                                ctx.beginPath();
                                ctx.moveTo(g.x + lo, g.y + (k[lo] || 0) - (h[lo] || 0));
                                for (let idx = lo + 1; idx <= hi; idx++) {
                                    ctx.lineTo(g.x + idx, g.y + (k[idx] || 0) - (h[idx] || 0));
                                }
                                ctx.stroke?.();
                                if (prevCap !== undefined) ctx.lineCap = prevCap;
                            }
                        }
                    }

                    const passes = [
                        { w: 6.4, rgb: palette.boltOuterRgb, a: env * 0.26 },
                        { w: 2.5, rgb: palette.boltMidRgb, a: env * 0.68 },
                        { w: 1.05, rgb: palette.boltCoreRgb, a: Math.min(1, env * 0.96) }
                    ];
                    for (const pass of passes) {
                        ctx.strokeStyle = `rgba(${pass.rgb},${pass.a.toFixed(3)})`;
                        strokePartialTapered(b.pts, pass.w, progress, true);
                        for (let j = 0; j < b.branches.length; j++) {
                            const br = b.branches[j];
                            if (progress > br.originFrac) {
                                const brFrac = clamp01((progress - br.originFrac) / Math.max(0.08, 1 - br.originFrac));
                                strokePartialTapered(br.pts, pass.w * 0.62, brFrac, false);
                            }
                        }
                    }
                }
            }

            function stepAndDraw(dt, tSec) {
                if (!ctx || !canvas || !g.w) return;
                const dpr = lastDpr || 1;
                const canvasW = lastW + 32;
                const canvasH = 124;
                const weather = activeWeather();
                if (weather === 'off') return;
                ctx.save();
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                ctx.clearRect(0, 0, canvasW, canvasH);
                if (weather === 'snow') {
                    drawRidgeAndPuffs(getSnowPalette(), canvasW, canvasH, dt, tSec);
                } else {
                    stepAndDrawFrostStorm(dt, tSec, getStormPalette(), reduced.matches);
                }
                ctx.restore();
            }

            let inTick = false;
            function tick(now) {
                rafId = null;
                if (inTick || !enabled || activeWeather() === 'off' || !overlay?.isConnected || document.hidden || !inView || reduced.matches) return;
                const ts = typeof now === 'number' ? now : (window.performance?.now?.() ?? Date.now());
                inTick = true;
                try {
                    syncCanvasSize();
                    // Exclude ambient rain splashes/ripples so idle frost-storm keeps the ~30fps budget.
                    // 排除常驻细雨溅水/涟漪，确保空闲态 frost-storm 维持约 30fps 帧率上限。
                    const activeBurst = puffs.length || shards.length || bolts.length;
                    const minStep = activeBurst ? 16 : 33;
                    if (activeBurst || !lastDraw || ts - lastDraw >= minStep) {
                        if (!startTime) startTime = ts;
                        const dt = lastTick ? Math.min(0.05, Math.max(0, (ts - lastTick) / 1000)) : 0.016;
                        lastTick = ts;
                        lastDraw = ts;
                        stepAndDraw(dt, (ts - startTime) / 1000);
                    }
                } finally {
                    inTick = false;
                }
                let syncReentered = false;
                inTick = true;
                const id = window.requestAnimationFrame((t) => { syncReentered = true; tick(t); });
                inTick = false;
                rafId = syncReentered ? null : id;
            }

            function scheduleLoop() {
                if (!enabled || activeWeather() === 'off' || !overlay?.isConnected || document.hidden || !inView) {
                    if (rafId !== null) { window.cancelAnimationFrame(rafId); rafId = null; }
                    return;
                }
                syncCanvasSize();
                if (reduced.matches) {
                    if (rafId !== null) { window.cancelAnimationFrame(rafId); rafId = null; }
                    bolts = [];
                    stepAndDraw(0, 0);
                    return;
                }
                if (rafId === null) {
                    lastTick = 0;
                    let syncReentered = false;
                    const id = window.requestAnimationFrame((t) => { syncReentered = true; tick(t); });
                    rafId = syncReentered ? null : id;
                }
            }

            function puff(count, retainFactor) {
                if (!enabled || !overlay?.isConnected || reduced.matches || g.w <= 24) return;
                for (let i = 0; i < h.length; i++) {
                    h[i] = Math.max(baseH[i] * 0.5, h[i] * retainFactor);
                }
                for (let i = 0; i < count; i++) {
                    const idx = 12 + Math.floor(rng() * (g.w - 24));
                    puffs.push({
                        x: g.x + idx,
                        y: g.y + (k[idx] || 0) - 2,
                        vx: (rng() - 0.5) * 46,
                        vy: -(8 + rng() * 30),
                        age: 0,
                        max: 0.7 + rng() * 0.6,
                        r: 0.7 + rng() * 0.9
                    });
                }
                scheduleLoop();
            }

            function onEditorInput(textLen) {
                if (textLen === prevTextLen) return;
                const weather = activeWeather();
                const now = window.performance?.now?.() ?? Date.now();
                if (weather === 'snow') {
                    if (textLen > 0) {
                        if (now - lastPuffAt >= 90) {
                            lastPuffAt = now;
                            puff(5, 0.74);
                        }
                    } else if (prevTextLen >= 2) {
                        puff(22, 0.04);
                    }
                } else if (weather === 'frost-storm') {
                    if (textLen > 0) {
                        if (now - lastPuffAt >= 90) {
                            lastPuffAt = now;
                            burstShards(5, 0.78);
                        }
                    } else if (prevTextLen >= 2) {
                        burstShards(18, 0.25);
                        triggerBolt(false, true);
                    }
                }
                prevTextLen = textLen;
            }

            function onSend() {
                if (activeWeather() !== 'frost-storm') return;
                burstShards(14, 0.45);
                triggerBolt(false, true);
            }

            function sync(nextScope, nextCard) {
                const weather = activeWeather();
                if (!enabled || weather === 'off' || !nextScope || !nextCard) {
                    unmount();
                    return;
                }
                if (nextScope.querySelector?.('[data-testid="holiday-snow-overlay"]:not([data-ob-owned])')) {
                    unmount();
                    return;
                }
                if (hostScope !== nextScope || hostCard !== nextCard || !overlay?.isConnected) {
                    unmount();
                    hostScope = nextScope;
                    hostCard = nextCard;
                    mark(hostScope, 'data-ob-winter-scope', '');
                    overlay = document.createElement('div');
                    overlay.setAttribute('data-testid', 'holiday-snow-overlay');
                    overlay.setAttribute('data-ob-owned', '');
                    overlay.setAttribute('data-ob-weather-mode', weather);
                    overlay.setAttribute('translate', 'no');
                    overlay.className = 'pointer-events-none absolute inset-0 z-[2]';
                    overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:2;contain:layout;overflow:visible;';
                    canvas = document.createElement('canvas');
                    canvas.setAttribute('aria-hidden', 'true');
                    canvas.setAttribute('data-ob-owned', '');
                    canvas.className = 'pointer-events-none absolute block';
                    canvas.style.cssText = 'position:absolute;display:block;pointer-events:none;left:-16px;top:-101px;';
                    overlay.appendChild(canvas);
                    hostScope.insertBefore(overlay, hostCard);
                    ctx = canvas.getContext ? canvas.getContext('2d') : null;
                    lastW = 0;
                    lastDpr = 0;
                    if (typeof ResizeObserver === 'function') {
                        resizeObs = new ResizeObserver(() => scheduleLoop());
                        resizeObs.observe(hostScope);
                    }
                    if (typeof IntersectionObserver === 'function') {
                        interObs = new IntersectionObserver((entries) => {
                            inView = !entries.length || entries.some(e => e.isIntersecting);
                            scheduleLoop();
                        }, { rootMargin: '120px' });
                        interObs.observe(hostScope);
                    } else {
                        inView = true;
                    }
                } else if (currentWeather !== weather) {
                    puffs = [];
                    splashes = [];
                    shards = [];
                    ripples = [];
                    bolts = [];
                    nextBoltIn = 6 + rng() * 8;
                    overlay.setAttribute('data-ob-weather-mode', weather);
                }
                currentWeather = weather;
                scheduleLoop();
            }

            function unmount() {
                if (rafId !== null) { window.cancelAnimationFrame(rafId); rafId = null; }
                resizeObs?.disconnect();
                interObs?.disconnect();
                resizeObs = interObs = null;
                overlay?.remove();
                overlay = canvas = ctx = hostScope = hostCard = null;
                puffs = [];
                splashes = [];
                shards = [];
                ripples = [];
                bolts = [];
                lastW = 0;
                lastDpr = 0;
                prevTextLen = 0;
                currentWeather = null;
            }

            document.addEventListener('visibilitychange', scheduleLoop);
            reduced.addEventListener?.('change', scheduleLoop);
            return { sync, unmount, onEditorInput, onSend, refresh: scheduleLoop };
        }
        const winterSnow = createHolidaySnowController();

        function nativeLayers() {
            return qa(COMPOSER_LAYER).filter(isOpenLayer);
        }

        function trackInteraction(node, fromKeyboard = false) {
            if (!enabled || !eligible(node)) return;
            trigger = node;
            snapshots = new Set(nativeLayers());
            expiry = performance.now() + 420;
            keyboardTrigger = fromKeyboard;
            queue();
        }

        function controlledIds(control) {
            return [control?.getAttribute('aria-controls'), control?.getAttribute('aria-owns')]
                .filter(Boolean).join(' ').split(/\s+/).filter(Boolean);
        }

        function connectedTo(node, control) {
            if (!control) return false;
            const nativeIds = controlledIds(control);
            const labelIds = (node.getAttribute('aria-labelledby') || '').split(/\s+/);
            return (node.id && nativeIds.includes(node.id)) || (control.id && labelIds.includes(control.id));
        }

        function matchesTrigger(node) {
            if (composer?.contains(node) || (scope?.contains(node) && node !== composer)) return true;
            if (!trigger?.isConnected || !composer?.contains(trigger)) return false;
            if (connectedTo(node, trigger)) return true;
            if (performance.now() > expiry || snapshots?.has(node) || node.getAttribute('role') === 'dialog') return false;
            const menu = node.matches('[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper] > *, [data-radix-menu-content], [data-radix-select-content], [data-radix-popover-content], [data-select-popup]');
            const typeahead = node.matches(COMPOSER_COMMAND);
            return keyboardTrigger ? typeahead || (menu && trigger === editor) : menu;
        }

        function composerLayerKind(node) {
            const kind = trigger?.getAttribute('data-ob-composer-control');
            if (kind) return kind;
            if (keyboardTrigger || node.matches(COMPOSER_COMMAND) || q(COMPOSER_COMMAND, node)) return 'command';
            return '';
        }

        function syncLayers() {
            for (const node of layers) {
                if (!node.isConnected || !isOpenLayer(node)) {
                    unmark(node);
                    layers.delete(node);
                }
            }
            if (!composer) return;
            const natives = qa(COMPOSER_LAYER);
            // A caret anchor holding only whitespace text nodes does not satisfy CSS :empty, so the runtime marks it
            // explicitly and the stylesheet can drop the fake opaque panel for those anchors too.
            // 仅含空白文本的锚点不满足 CSS :empty，由运行时显式标记，样式表才能一并去掉这些锚点的空实色面板。
            for (const node of natives) {
                const empty = !hasLayerContent(node);
                if (empty && !node.hasAttribute('data-ob-layer-empty')) node.setAttribute('data-ob-layer-empty', '1');
                else if (!empty && node.hasAttribute('data-ob-layer-empty')) node.removeAttribute('data-ob-layer-empty');
            }
            const candidates = natives.filter(node => isOpenLayer(node) && !layers.has(node) && matchesTrigger(node) &&
                !node.parentElement?.closest('[data-ob-composer-layer]'));
            const linked = candidates.filter(node => composer.contains(node) || (scope?.contains(node) && node !== composer) || connectedTo(node, trigger));
            const roots = (linked.length ? linked : candidates).filter((node, _, group) =>
                !group.some(parent => parent !== node && parent.contains(node)));
            // A new unlinked portal can be attributed only when it is the sole candidate.
            // 只有新出现的未关联浮层唯一时，才能将其归属输入舱。
            for (const node of linked.length || roots.length === 1 ? roots : []) {
                mark(node, 'ob-optical-vessel');
                mark(node, 'data-ob-composer-layer', composerLayerKind(node));
                if (window.getComputedStyle(node).position === 'static') mark(node, 'data-ob-layer-static');
                const side = node.getAttribute('data-side') || node.closest('[data-side]')?.getAttribute('data-side');
                const top = side === 'top' ||
                    (!side && node.getBoundingClientRect().bottom <= (trigger || composer).getBoundingClientRect().bottom);
                node.style.setProperty('--ob-enter-y', top ? '5px' : '-5px');
                mark(node, 'data-ob-composer-layer-from', top ? 'top' : 'bottom');
                layers.add(node);
            }
            layerObserver?.disconnect();
            const watch = new Set(layers);
            for (const id of controlledIds(trigger)) {
                const node = document.getElementById(id);
                if (eligible(node)) watch.add(node);
            }
            for (const node of watch) {
                layerObserver?.observe(node, { childList: true, attributes: true, attributeFilter: ['data-state', 'aria-hidden', 'hidden'] });
            }
        }

        function queue() {
            if (!enabled || pending || document.hidden) return;
            pending = true;
            window.requestAnimationFrame(() => { pending = false; sync(); });
        }

        function readEditorTextLength(node) {
            if (!node) return 0;
            if (typeof node.value === 'string') return node.value.length;
            const raw = (node.textContent || '').replace(/\u200B/g, '');
            return raw === '\n' ? 0 : raw.length;
        }

        function readEditorText(node) {
            if (!node) return '';
            if (typeof node.value === 'string') return node.value;
            return (node.textContent || '').replace(/\u200B/g, '');
        }

        function sync() {
            if (!enabled || document.hidden || !document.body) return;
            for (const node of changes.keys()) if (!node.isConnected) unmark(node);
            if (activeScope && !activeScope.isConnected) activeScope = null;
            const candidates = qa(COMPOSER_INPUT).filter(node =>
                visible(node) &&
                !node.matches?.('.agy-floating-composer-pill, [data-mode="collapsed"]') &&
                !node.closest?.('.agy-floating-composer-pill, [data-mode="collapsed"]') &&
                eligible(q(COMPOSER_CARD, node))
            );
            const focused = document.activeElement
                ? candidates.find(node => node === document.activeElement || node.contains?.(document.activeElement))
                : null;
            if (focused) activeScope = focused;
            const next = focused
                || (activeScope && candidates.includes(activeScope) ? activeScope : null)
                || candidates.find(node => node.id === 'antigravity.agentSidePanelInputBox')
                || candidates[0];
            const card = next && q(COMPOSER_CARD, next);
            if (card !== composer) {
                close();
                for (const node of changes.keys()) unmark(node);
                layers.clear();
                telemetry?.remove();
                scopeObserver?.disconnect();
                layerObserver?.disconnect();
                editorObserver?.disconnect();
                observedEditor = null;
                trigger = null;
                scope = next;
                composer = card;
                if (composer) {
                    mark(composer, 'ob-optical-vessel');
                    mark(composer, 'data-ob-primary');
                    scopeObserver?.observe(scope, { childList: true, subtree: true, attributes: true,
                        attributeFilter: ['data-state', 'aria-hidden', 'hidden', 'style', 'aria-label', 'aria-disabled', 'disabled'] });
                }
            }
            if (!composer) return;
            const activeSecondary = new Set();
            for (const otherScope of candidates) {
                if (otherScope === scope) continue;
                const otherCard = q(COMPOSER_CARD, otherScope);
                if (otherCard && otherCard !== composer && eligible(otherCard)) {
                    mark(otherCard, 'data-ob-secondary-composer', '');
                    activeSecondary.add(otherCard);
                }
            }
            for (const [node, attrs] of changes) {
                if (attrs.has('data-ob-secondary-composer') && !activeSecondary.has(node)) unmark(node);
            }
            editor = qa(COMPOSER_EDITOR, composer).find(eligible);
            if (editor) {
                mark(editor, 'data-ob-composer-editor');
                if (editor !== observedEditor && editorObserver) {
                    editorObserver.disconnect();
                    observedEditor = editor;
                    editorObserver.observe(editor, { childList: true, subtree: true, characterData: true });
                }
            } else if (observedEditor) {
                editorObserver?.disconnect();
                observedEditor = null;
            }
            const controls = {};
            for (const [kind, selector] of Object.entries(COMPOSER_CONTROLS)) {
                const control = qa(selector, composer).find(node =>
                    visible(node) && !(kind === 'voice' && node.closest?.('[data-testid="voice-live-pill"]'))
                );
                if (!control) continue;
                mark(control, 'data-ob-composer-control', kind);
                if (kind === 'model') mark(control, 'ob-optical-vessel');
                controls[kind] = control;
            }
            const activeControls = new Set(Object.values(controls));
            for (const [node, attrs] of changes) {
                if (attrs.has('data-ob-composer-control') && !activeControls.has(node)) unmark(node);
            }
            syncLayers();
            ensureTelemetry(controls.mode || controls.send || controls.stop);
            winterSnow.sync(scope, composer);
            optics.refresh();
        }

        function ensureTelemetry(entry) {
            if (!showPlaceholderTelemetry) {
                close();
                telemetry?.remove();
                telemetry = null;
                return;
            }
            const bar = entry?.parentElement || q('[data-testid="composer-toolbar"], [role="toolbar"]', composer);
            if (!eligible(bar)) return;
            if (!telemetry) {
                telemetry = document.createElement('button');
                telemetry.type = 'button';
                telemetry.setAttribute('data-ob-telemetry', '');
                telemetry.setAttribute('data-ob-owned', '');
                telemetry.setAttribute('translate', 'no');
                telemetry.setAttribute('aria-label', '遥测 · 数据待接入');
                telemetry.setAttribute('aria-controls', 'ob-composer-telemetry');
                telemetry.setAttribute('aria-haspopup', 'dialog');
                telemetry.setAttribute('aria-expanded', 'false');
                telemetry.innerHTML = '<strong data-ob-rate>—</strong><small data-ob-telemetry-detail>tok/s</small>' +
                    '<small data-ob-telemetry-detail>缓存</small><strong data-ob-cache data-ob-telemetry-detail>—</strong>' +
                    '<svg aria-hidden="true" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.8" stroke="#ffffff24" stroke-width="1.5" fill="none"/>' +
                    '<circle cx="7" cy="7" r="5.8" pathLength="100" stroke="#3b82f6" stroke-width="1.5" fill="none" transform="rotate(-90 7 7)" stroke-dasharray="0 100" data-ob-arc/></svg><strong data-ob-context>—</strong><small>待接入</small>';
                telemetry.addEventListener('click', open);
            }
            if (telemetry.parentElement !== bar || (entry && telemetry.nextElementSibling !== entry)) {
                bar.insertBefore(telemetry, entry || null);
            }
        }

        function place() {
            if (!panel || panel.hidden || !telemetry?.isConnected) return;
            const rect = telemetry.getBoundingClientRect();
            const gap = 8;
            const above = rect.top - gap;
            const below = window.innerHeight - rect.bottom - gap;
            const opensDown = above < panel.offsetHeight + gap && below > above;
            const preferredTop = opensDown ? rect.bottom + gap : above - panel.offsetHeight;
            const latestTop = window.innerHeight - panel.offsetHeight - gap;
            const right = Math.min(rect.right, window.innerWidth - gap);
            panel.style.left = Math.max(gap, right - panel.offsetWidth) + 'px';
            panel.style.top = Math.max(gap, Math.min(preferredTop, latestTop)) + 'px';
            panel.style.transformOrigin = opensDown ? 'top right' : 'bottom right';
            panel.style.setProperty('--ob-enter-y', opensDown ? '-5px' : '5px');
        }

        function close(restore = false) {
            if (!panel || panel.hidden) return;
            panel.hidden = true;
            panel.removeAttribute('data-ob-enter');
            telemetry?.setAttribute('aria-expanded', 'false');
            if (restore) telemetry?.focus();
        }

        function open() {
            if (panel && !panel.hidden) { close(true); return; }
            if (!panel?.isConnected) {
                panel = document.createElement('section');
                panel.id = 'ob-composer-telemetry';
                panel.className = 'ob-composer-panel ob-popover ob-optical-vessel';
                panel.setAttribute('data-ob-owned', '');
                panel.setAttribute('role', 'dialog');
                panel.setAttribute('aria-label', '遥测 · 数据待接入');
                panel.setAttribute('translate', 'no');
                panel.tabIndex = -1;
                panel.innerHTML = '<div class="ob-composer-panel-body"><h2>遥测 · 数据待接入</h2>' +
                    '<svg viewBox="0 0 276 44" aria-hidden="true"></svg>' +
                    '<dl><div><dd>—</dd><dt>峰值 tok/s</dt></div><div><dd>—</dd><dt>缓存命中</dt></div>' +
                    '<div><dd>—</dd><dt>已用/总 Token</dt></div></dl></div>';
                document.body.append(panel);
            }
            panel.hidden = false;
            panel.setAttribute('data-ob-enter', '');
            telemetry.setAttribute('aria-expanded', 'true');
            place();
            panel.focus();
            optics.refresh();
        }

        function refresh() {
            enabled = settings().style !== 'native-baseline';
            if (!enabled) {
                observerStop();
                optics.refresh();
                return;
            }
            if (!bodyObserver && document.body && typeof MutationObserver === 'function') {
                bodyObserver = new MutationObserver(records => {
                    if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 &&
                        !node.matches('[data-ob-owned]')))) queue();
                });
                bodyObserver.observe(document.body, { childList: true });
                scopeObserver = new MutationObserver(records => {
                    if (!records?.length) { queue(); return; }
                    const relevant = records.some(record => {
                        const target = record.target;
                        if (target?.nodeType === 1 && target.closest?.('[data-ob-owned]')) return false;
                        const layer = target?.nodeType === 1
                            ? target.closest?.('[data-ob-composer-layer]')
                            : target?.parentElement?.closest?.('[data-ob-composer-layer]');
                        if (!layer) return true;
                        // Hover relighting inside an open layer must not rescan the document; only a visibility switch can
                        // hide a layer that is still marked open. A layer's own style writes are ignored while it stays
                        // visible, so the inline --ob-enter-y never feeds back into a rescan loop.
                        // 层内悬停高亮不得触发全文档重扫；只有可见性开关能让仍带打开标记的浮层隐藏。
                        // 浮层可见时忽略它自身的 style 写入，inline --ob-enter-y 才不会回灌成重扫循环。
                        if (record.type !== 'attributes') return false;
                        if (record.attributeName === 'style') return target !== layer || !visible(layer);
                        return target === layer || LAYER_VISIBILITY_ATTRS.has(record.attributeName);
                    });
                    if (relevant) queue();
                });
                layerObserver = new MutationObserver(queue);
                editorObserver = new MutationObserver(() => {
                    if (enabled && editor?.isConnected) {
                        winterSnow.onEditorInput(readEditorTextLength(editor));
                    }
                });
            }
            optics.refresh();
            winterSnow.refresh();
            queue();
        }

        function observerStop() {
            close();
            winterSnow.unmount();
            for (const node of changes.keys()) unmark(node);
            layers.clear();
            bodyObserver?.disconnect();
            scopeObserver?.disconnect();
            layerObserver?.disconnect();
            editorObserver?.disconnect();
            bodyObserver = scopeObserver = layerObserver = editorObserver = null;
            panel?.remove();
            telemetry?.remove();
            panel = telemetry = composer = editor = observedEditor = scope = activeScope = null;
            trigger = snapshots = null;
        }

        document.addEventListener('visibilitychange', queue);
        window.addEventListener('resize', place, { passive: true });
        document.addEventListener('focusin', event => {
            if (!enabled) return;
            const focusedScope = findComposerScope(event.target);
            if (focusedScope && focusedScope !== scope) {
                activeScope = focusedScope;
                queue();
            }
        }, true);
        document.addEventListener('pointerdown', event => {
            if (!enabled) return;
            const clickedScope = findComposerScope(event.target);
            if (clickedScope && clickedScope !== scope) {
                activeScope = clickedScope;
                queue();
            }
            if (!composer) return;
            if (panel && !panel.hidden && !panel.contains(event.target) && !telemetry?.contains(event.target)) close();
            if (!composer.contains(event.target)) {
                if (!event.composedPath().some(node => node === panel || layers.has(node))) trigger = null;
                return;
            }
            const node = event.target?.closest?.('button, [role="button"], [role="combobox"]');
            if (node && node !== telemetry) trackInteraction(node);
        }, true);
        document.addEventListener('click', event => {
            if (!enabled) return;
            if (!composer?.isConnected) {
                queue();
            } else if (!event.target?.closest?.('#ag-weather-sidebar-btn, #ag-weather-popover-host') &&
                event.target?.closest?.('[data-testid="conversation-row-sidebar"], .agy-sidebar-row, [data-testid="new-conversation-button"], [data-testid="sidebar-navigation-items"]')) {
                setTimeout(queue, 80);
            }
            if (!composer?.contains(event.target)) return;
            const node = event.target?.closest?.('button, [role="button"], [role="combobox"]');
            if (node?.matches?.('[data-testid="send-button"], button[aria-label="Send"], button[aria-label="发送"], button[aria-label="傳送"], button[aria-label="發送"]') &&
                !node.disabled && node.getAttribute?.('aria-disabled') !== 'true' &&
                !node.classList?.contains?.('cursor-not-allowed')) {
                winterSnow.onSend();
            }
            if (node && node !== telemetry && (node !== trigger || performance.now() > expiry)) trackInteraction(node);
            else queue();
        }, true);
        document.addEventListener('contextmenu', event => {
            if (composer?.contains(event.target)) trackInteraction(event.target);
        }, true);
        document.addEventListener('keydown', event => {
            if (!enabled) return;
            if (event.key === 'Escape') {
                close(panel?.contains(event.target));
                queue();
                return;
            }
            if (!composer?.contains(event.target) || event.isComposing) return;
            if (isEditorEvent(event) && (event.key === '/' || event.key === '@')) trackInteraction(editor, true);
            else if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
                const node = event.target?.closest?.('button, [role="button"], [role="combobox"]');
                if (node && node !== telemetry) trackInteraction(node);
            }
        }, true);
        function isEditorEvent(event) {
            return Boolean(editor && (event.target === editor || editor.contains?.(event.target)));
        }
        document.addEventListener('beforeinput', event => {
            if (!enabled || !isEditorEvent(event)) return;
            const scheduleMicrotask = typeof queueMicrotask === 'function' ? queueMicrotask : (fn) => Promise.resolve().then(fn);
            scheduleMicrotask(() => {
                if (!enabled || !editor?.isConnected) return;
                const text = readEditorText(editor);
                winterSnow.onEditorInput(readEditorTextLength(editor));
                if (/(?:^|\s)[/@][^\s/@]*$/.test(text)) trackInteraction(editor, true);
            });
        }, true);
        document.addEventListener('keyup', event => {
            if (!enabled || event.isComposing || !isEditorEvent(event)) return;
            winterSnow.onEditorInput(readEditorTextLength(editor));
        }, true);
        document.addEventListener('input', event => {
            if (!enabled || !isEditorEvent(event)) return;
            const text = readEditorText(editor);
            winterSnow.onEditorInput(readEditorTextLength(editor));
            if (/(?:^|\s)[/@][^\s/@]*$/.test(text)) trackInteraction(editor, true);
            else queue();
        }, true);
        function refreshWeather() {
            if (enabled && scope?.isConnected && composer?.isConnected) {
                winterSnow.sync(scope, composer);
                return;
            }
            refresh();
        }
        return { refresh, refreshWeather };
    }

    function initModernUiStudio(options) {
        const opts = options || {};
        if (typeof window !== 'undefined' && window.top !== window) return null;
        const showSwitcher = opts.showSwitcher === true;
        const showPlaceholderTelemetry = opts.showPlaceholderTelemetry === true;

        const DEFAULTS = {
            style: opts.defaultStyle || 'liquid-glass',
            motion: opts.defaultMotion || 'fluid',
            composerWeather: isValidWeather(opts.composerWeather) ? opts.composerWeather : 'frost-storm',
            material: 'auto',
            appearance: 'system',
            radiusScale: 1,
            glassIntensity: 1,
            reactiveAura: true,
            cursorGlow: true,
            sfxTheme: 'off',
            panelOpen: false,
            pillHidden: true
        };

        function loadState() {
            try {
                const raw = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
                if (!raw) return { ...DEFAULTS };
                const parsed = JSON.parse(raw);
                return {
                    style: STYLES.some(s => s.id === parsed.style) ? parsed.style : DEFAULTS.style,
                    motion: MOTIONS.some(m => m.id === parsed.motion) ? parsed.motion : DEFAULTS.motion,
                    composerWeather: isValidWeather(parsed.composerWeather) ? parsed.composerWeather : DEFAULTS.composerWeather,
                    material: MATERIALS.some(m => m.id === parsed.material) ? parsed.material : DEFAULTS.material,
                    appearance: APPEARANCES.some(a => a.id === parsed.appearance) ? parsed.appearance : DEFAULTS.appearance,
                    radiusScale: typeof parsed.radiusScale === 'number' ? Math.min(1.4, Math.max(0.5, parsed.radiusScale)) : 1,
                    glassIntensity: typeof parsed.glassIntensity === 'number' ? Math.min(1.6, Math.max(0.4, parsed.glassIntensity)) : 1,
                    reactiveAura: parsed.reactiveAura !== undefined ? Boolean(parsed.reactiveAura) : DEFAULTS.reactiveAura,
                    cursorGlow: parsed.cursorGlow !== undefined ? Boolean(parsed.cursorGlow) : DEFAULTS.cursorGlow,
                    sfxTheme: SFX_THEMES.some(s => s.id === parsed.sfxTheme) ? parsed.sfxTheme : DEFAULTS.sfxTheme,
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
        let wallpaperDetected = opts.initialWallpaper ? true : null;
        let agentState = 'idle';
        let completeResetTimer = null;
        let audioCtx = null;

        function getAudioContext() {
            if (state.sfxTheme === 'off') return null;
            try {
                if (!audioCtx) {
                    const Ctx = window.AudioContext || window.webkitAudioContext;
                    if (!Ctx) return null;
                    audioCtx = new Ctx();
                }
                if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
                    audioCtx.resume().catch(() => {});
                }
                return audioCtx;
            } catch (e) {
                return null;
            }
        }

        function playSfx(kind) {
            if (state.sfxTheme === 'off') return;
            const ctx = getAudioContext();
            if (!ctx || typeof ctx.createOscillator !== 'function') return;
            try {
                const now = ctx.currentTime || 0;
                const osc = ctx.createOscillator();
                const filter = ctx.createBiquadFilter();
                const gain = ctx.createGain();
                const theme = state.sfxTheme;

                let dur = 0.045;
                let freqStart = 540;
                let freqEnd = 420;
                let peak = 0.035;
                let type = 'sine';
                let filterType = 'lowpass';
                let cutoff = 2200;

                if (theme === 'glass') {
                    type = 'sine';
                    filterType = 'bandpass';
                    cutoff = 1800;
                    if (kind === 'send') { dur = 0.095; freqStart = 620; freqEnd = 880; peak = 0.045; }
                    else if (kind === 'approval') { dur = 0.14; freqStart = 520; freqEnd = 660; peak = 0.045; }
                    else if (kind === 'complete') { dur = 0.16; freqStart = 587; freqEnd = 880; peak = 0.05; }
                    else { dur = 0.036; freqStart = 760; freqEnd = 620; peak = 0.03; }
                } else if (theme === 'mech') {
                    type = 'triangle';
                    filterType = 'lowpass';
                    cutoff = 1400;
                    if (kind === 'send') { dur = 0.055; freqStart = 320; freqEnd = 190; peak = 0.05; }
                    else if (kind === 'approval') { dur = 0.11; freqStart = 420; freqEnd = 360; peak = 0.045; }
                    else if (kind === 'complete') { dur = 0.12; freqStart = 380; freqEnd = 520; peak = 0.05; }
                    else { dur = 0.024; freqStart = 280; freqEnd = 140; peak = 0.04; }
                } else if (theme === 'scifi') {
                    type = 'triangle';
                    filterType = 'bandpass';
                    cutoff = 2400;
                    if (kind === 'send') { dur = 0.13; freqStart = 440; freqEnd = 960; peak = 0.045; }
                    else if (kind === 'approval') { dur = 0.16; freqStart = 640; freqEnd = 480; peak = 0.05; }
                    else if (kind === 'complete') { dur = 0.175; freqStart = 520; freqEnd = 1040; peak = 0.055; }
                    else { dur = 0.048; freqStart = 880; freqEnd = 660; peak = 0.032; }
                }

                osc.type = type;
                osc.frequency.setValueAtTime(freqStart, now);
                osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + dur);

                filter.type = filterType;
                filter.frequency.setValueAtTime(cutoff, now);

                gain.gain.setValueAtTime(0.0001, now);
                gain.gain.linearRampToValueAtTime(Math.min(0.06, peak), now + Math.min(0.008, dur * 0.2));
                gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

                osc.connect(filter);
                filter.connect(gain);
                gain.connect(ctx.destination);

                osc.onended = () => {
                    try {
                        osc.disconnect();
                        filter.disconnect();
                        gain.disconnect();
                    } catch (e) {}
                };
                osc.start(now);
                osc.stop(now + dur + 0.005);
            } catch (e) {}
        }

        function runWithViewTransition(ev, fn) {
            let reduced = false;
            try {
                reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            } catch (e) {}
            if (reduced || typeof document.startViewTransition !== 'function') {
                fn();
                return;
            }
            try {
                const w = window.innerWidth || 1280;
                const h = window.innerHeight || 800;
                const x = (ev && typeof ev.clientX === 'number' && ev.clientX > 0) ? ev.clientX : w / 2;
                const y = (ev && typeof ev.clientY === 'number' && ev.clientY > 0) ? ev.clientY : h / 2;
                const maxR = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
                const html = document.documentElement;
                if (html) {
                    html.style.setProperty('--ag-vt-x', `${Math.round(x)}px`);
                    html.style.setProperty('--ag-vt-y', `${Math.round(y)}px`);
                    html.style.setProperty('--ag-vt-r', `${Math.ceil(maxR)}px`);
                }
                document.startViewTransition(() => { fn(); });
            } catch (e) {
                fn();
            }
        }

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
            // After a lifecycle frame, old wallpaper DOM can outlive the source.
            // 收到生命周期事件后，旧壁纸 DOM 可能比壁纸源保留得更久。
            if (wallpaperDetected !== null) return wallpaperDetected;
            if (document.getElementById('ag-wallpaper-video')
                || document.getElementById('ag-wallpaper-original')
                || document.getElementById('ag-wallpaper-image')) return true;
            if (document.body && document.body.dataset && document.body.dataset.agWallpaperActive === 'true') return true;
            try {
                if (document.body && window.getComputedStyle) {
                    const bg = window.getComputedStyle(document.body, '::before').backgroundImage;
                    if (bg && bg !== 'none') return true;
                }
            } catch (e) {}
            return false;
        }

        const obsidian = mountObsidianComposer(() => state, { showPlaceholderTelemetry });

        function createProjectRowTracker() {
            const LIST = '[data-testid="conversation-list-sidebar"]';
            const MARK = 'data-ag-project-row';
            const SECTION = 'data-ag-project-section';
            // Native namespaces which can never be project group ids.
            // 原生保留命名空间，它们不可能是项目组 ID。
            const reserved = id => id === 'main-section-header' || id === 'section-coordinator' || id === 'pinned' || id === 'standalone' || id === 'all' || id.startsWith('convgroup:') || id.startsWith('status-') || id.startsWith('inbox-') || id.startsWith('location-');
            const entries = new Map();
            let discovery = null;

            function reconcile(root) {
                const entry = entries.get(root);
                if (!entry) return;
                let confirmed = false;
                let foreign = false;
                let canonical = null;
                for (const header of root.querySelectorAll('div[data-index][data-sidebar-section-drop-id]')) {
                    const id = header.getAttribute('data-sidebar-section-drop-id');
                    if (id === 'main-section-header') {
                        if (header.querySelector(':scope > [data-testid="section-header"]')) {
                            if (!canonical) canonical = header;
                        }
                        continue;
                    }
                    if (id === 'standalone') continue;
                    // These header namespaces identify native non-project lists.
                    // 这些原生标题命名空间表示非项目列表。
                    if (id && (id.startsWith('status-') || id.startsWith('inbox-') || id.startsWith('location-'))) {
                        foreign = true;
                        continue;
                    }
                    // Only a mounted native project header may confirm its own id for this list.
                    // 只有已挂载的原生项目组头能为这个列表确认它自己的 ID。
                    if (!header.querySelector(':scope > [data-testid="project-header-container"]')) continue;
                    if (id && !reserved(id)) {
                        entry.projects.add(id);
                        confirmed = true;
                    }
                }
                for (const row of root.querySelectorAll('div[data-index][data-sidebar-section-id]')) {
                    const id = row.getAttribute('data-sidebar-section-id');
                    if (id && (id === 'all' || id.startsWith('status-') || id.startsWith('inbox-') || id.startsWith('location-'))) foreign = true;
                }
                if (foreign) {
                    entry.projectMode = false;
                    entry.projects.clear();
                } else if (confirmed || (canonical && canonical.getAttribute('data-sidebar-section-collapsed') === 'true' && !foreign)) {
                    // A fresh collapsed project list mounts only its collapsed canonical title.
                    // 新开的项目列表处于收起状态时只挂载收起的主标题，结合非原生列表标记缺失识别项目模式。
                    entry.projectMode = true;
                }
                // Remember only the canonical native title mounted with project evidence.
                // 只记住与真实项目证据同时挂载的原生标题节点。
                if (entry.canonical && entry.canonical !== canonical) {
                    entry.canonical.removeAttribute(SECTION);
                    entry.canonical = null;
                }
                if (entry.projectMode && canonical && !foreign) entry.canonical = canonical;
                if (entry.canonical && entry.projectMode && root.contains(entry.canonical)) {
                    entry.canonical.setAttribute(SECTION, '');
                } else if (entry.canonical) {
                    entry.canonical.removeAttribute(SECTION);
                    entry.canonical = null;
                }
                if (!entry.projectMode) {
                    for (const section of root.querySelectorAll(`[${SECTION}]`)) section.removeAttribute(SECTION);
                }
                for (const row of root.querySelectorAll('div[data-index][data-sidebar-section-id]')) {
                    const id = row.getAttribute('data-sidebar-section-id');
                    if (id && entry.projectMode && entry.projects.has(id) && !reserved(id)) {
                        if (!row.hasAttribute(MARK)) row.setAttribute(MARK, '');
                    } else if (row.hasAttribute(MARK)) {
                        row.removeAttribute(MARK);
                    }
                }
            }

            function attach(root) {
                if (entries.has(root)) return;
                const observer = new MutationObserver(() => reconcile(root));
                entries.set(root, { projects: new Set(), observer, projectMode: false, canonical: null });
                observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-sidebar-section-id', 'data-sidebar-section-drop-id'] });
                reconcile(root);
            }

            function scan() {
                for (const [root, entry] of entries) {
                    if (root.isConnected) continue;
                    entry.observer.disconnect();
                    entries.delete(root);
                }
                for (const root of document.querySelectorAll(LIST)) attach(root);
                if (entries.size) {
                    if (discovery) discovery.disconnect();
                    discovery = null;
                    return;
                }
                if (!discovery && document.documentElement) {
                    discovery = new MutationObserver(scan);
                    discovery.observe(document.documentElement, { childList: true, subtree: true });
                }
            }

            return {
                refresh(active) {
                    if (typeof MutationObserver !== 'function' || typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
                    if (active) { scan(); return; }
                    for (const [root, entry] of entries) {
                        entry.observer.disconnect();
                        for (const row of root.querySelectorAll(`[${MARK}]`)) row.removeAttribute(MARK);
                        for (const section of root.querySelectorAll(`[${SECTION}]`)) section.removeAttribute(SECTION);
                        if (entry.canonical) entry.canonical.removeAttribute(SECTION);
                    }
                    entries.clear();
                    if (discovery) discovery.disconnect();
                    discovery = null;
                }
            };
        }
        const projectRows = createProjectRowTracker();
        const weatherLocale = WEATHER_I18N[opts.locale] ? opts.locale : 'zh-CN';

        function createSidebarWeatherControl() {
            const BTN_ID = 'ag-weather-sidebar-btn';
            const POPOVER_HOST_ID = 'ag-weather-popover-host';
            const HUB_BTN_ID = 'ag-hub-launcher-btn';
            const SIDEBAR_NAV_SELECTOR = '[data-testid="sidebar-navigation-items"]';
            const PLUGINS_RE = /^(?:插件|外掛|Plugins?)$/i;
            const AUTOMATIONS_RE = /^(?:自动化|自動化|Automations?)$/i;
            const NEW_CHAT_RE = /^(?:新建会话|新建对话|新對話|New Conversation|New Session|New Chat)$/i;
            const loc = WEATHER_I18N[weatherLocale];

            let button = null;
            let popoverHost = null;
            let popoverOpen = false;
            let observedNav = null;
            let lastStyleRef = null;
            let lastPopoverKey = '';
            let lastBtnKey = '';
            let resyncRaf = 0;

            function weatherIconSvg(mode, size) {
                const sz = size || 16;
                const common = `width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
                if (mode === 'frost-storm') {
                    return `<svg ${common}><path d="M12 3v8M8.5 5l3.5 3 3.5-3M6 12h12M7.5 10l2.5 2-2.5 2M16.5 10L14 12l2.5 2"/><path d="M13 13l-2.5 4h3L11 21"/></svg>`;
                }
                if (mode === 'snow') {
                    return `<svg ${common}><path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07"/><path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/></svg>`;
                }
                return `<svg ${common}><path d="M4 15.5a4.5 4.5 0 0 1 1.7-8.7A6 6 0 0 1 16.5 6.3 4.2 4.2 0 0 1 19.5 14"/><path d="M3 3l18 18"/></svg>`;
            }

            function normText(str) {
                return (str || '').replace(/\(&[a-z]\)|&/gi, '').replace(/\s+/g, ' ').trim();
            }

            function isVisibleBox(el) {
                if (!el || el === button || (button && typeof button.contains === 'function' && button.contains(el))) return false;
                if (typeof el.getBoundingClientRect !== 'function') return false;
                const r = el.getBoundingClientRect();
                return Boolean(r && r.width > 0 && r.height > 0);
            }

            function directChildContaining(container, descendant) {
                let cur = descendant;
                while (cur && cur.parentElement && cur.parentElement !== container) {
                    cur = cur.parentElement;
                }
                return cur && cur.parentElement === container ? cur : null;
            }

            function findSidebarTarget() {
                if (typeof document.querySelector !== 'function') return null;
                let nav = document.querySelector(SIDEBAR_NAV_SELECTOR);
                if (!nav || !isVisibleBox(nav)) {
                    const sidebar = document.querySelector('.bg-sidebar');
                    if (!sidebar || typeof sidebar.querySelectorAll !== 'function') return null;
                    const candidates = Array.from(sidebar.querySelectorAll('button, [role="button"], a') || []);
                    const anchorBtn = candidates.find(el => {
                        if (!isVisibleBox(el)) return false;
                        if (el.id === HUB_BTN_ID) return true;
                        const tid = typeof el.getAttribute === 'function' ? (el.getAttribute('data-testid') || '') : '';
                        if (tid === 'plugins-button' || tid === 'automations-button') return true;
                        const txt = normText(el.textContent);
                        return PLUGINS_RE.test(txt) || AUTOMATIONS_RE.test(txt);
                    });
                    if (!anchorBtn) return null;
                    let container = anchorBtn.parentElement;
                    if (container && container !== sidebar && typeof container.querySelectorAll === 'function') {
                        const siblingBtns = Array.from(container.querySelectorAll('button, [role="button"], a') || [])
                            .filter(el => el !== button && isVisibleBox(el));
                        if (siblingBtns.length <= 1 && container.parentElement && container.parentElement !== sidebar) {
                            container = container.parentElement;
                        }
                    }
                    if (!container || container === document.body) return null;
                    nav = container;
                }
                if (typeof nav.querySelectorAll !== 'function') return null;

                const navBtns = Array.from(nav.querySelectorAll('button, [role="button"], a') || [])
                    .filter(el => el !== button && !el?.hasAttribute?.('data-ob-owned') && isVisibleBox(el));
                if (!navBtns.length) return null;

                const matchBy = (re, tid) => navBtns.find(el => {
                    const id = typeof el.getAttribute === 'function' ? (el.getAttribute('data-testid') || '') : '';
                    return (tid && id === tid) || re.test(normText(el.textContent));
                });

                const hubBtn = navBtns.find(el => el.id === HUB_BTN_ID);
                const pluginsBtn = matchBy(PLUGINS_RE, 'plugins-button');
                const automationsBtn = matchBy(AUTOMATIONS_RE, 'automations-button');
                const neutralBtn = navBtns.find(el => {
                    const id = typeof el.getAttribute === 'function' ? (el.getAttribute('data-testid') || '') : '';
                    return id !== 'new-conversation-button' && !NEW_CHAT_RE.test(normText(el.textContent));
                });

                const styleRef = pluginsBtn || automationsBtn || hubBtn || neutralBtn || navBtns[0];
                const anchorForOrder = hubBtn || pluginsBtn || automationsBtn || navBtns[navBtns.length - 1];
                const insertAfter = directChildContaining(nav, anchorForOrder);
                if (!insertAfter) return null;
                const stableAnchor = Boolean(hubBtn || pluginsBtn || automationsBtn);
                return { nav, styleRef, insertAfter, stableAnchor };
            }

            function syncMetrics(btn, styleRef) {
                if (!btn || !btn.style || !styleRef) return;
                const rect = typeof styleRef.getBoundingClientRect === 'function' ? styleRef.getBoundingClientRect() : null;
                if (rect && rect.height >= 24 && rect.height <= 44 && typeof btn.style.setProperty === 'function') {
                    btn.style.setProperty('--ag-wx-height', Math.round(rect.height) + 'px');
                }
                const cs = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(styleRef) : null;
                if (cs && typeof btn.style.setProperty === 'function') {
                    if (cs.paddingLeft && cs.paddingLeft !== '0px') btn.style.setProperty('--ag-wx-px-l', cs.paddingLeft);
                    if (cs.paddingRight && cs.paddingRight !== '0px') btn.style.setProperty('--ag-wx-px-r', cs.paddingRight);
                    if (cs.columnGap && cs.columnGap !== 'normal') btn.style.setProperty('--ag-wx-gap', cs.columnGap);
                    else if (cs.gap && cs.gap !== 'normal') btn.style.setProperty('--ag-wx-gap', cs.gap);
                    if (cs.fontSize) btn.style.setProperty('--ag-wx-font-size', cs.fontSize);
                    if (cs.fontWeight) btn.style.setProperty('--ag-wx-font-weight', cs.fontWeight);
                    if (cs.borderRadius && cs.borderRadius !== '0px') btn.style.setProperty('--ag-wx-radius', cs.borderRadius);
                }
                const refIcon = typeof styleRef.querySelector === 'function' ? styleRef.querySelector('svg') : null;
                const iconRect = refIcon && typeof refIcon.getBoundingClientRect === 'function' ? refIcon.getBoundingClientRect() : null;
                if (iconRect && iconRect.width >= 12 && iconRect.width <= 20 && typeof btn.style.setProperty === 'function') {
                    btn.style.setProperty('--ag-wx-icon-size', Math.round(iconRect.width) + 'px');
                }
            }

            function updateButtonView() {
                if (!button) return;
                const mode = isValidWeather(state.composerWeather) ? state.composerWeather : 'frost-storm';
                const btnKey = `${mode}:${popoverOpen ? 1 : 0}`;
                if (btnKey === lastBtnKey) return;
                lastBtnKey = btnKey;
                const item = loc.items[mode] || loc.items['frost-storm'];
                button.setAttribute('data-ag-weather-mode', mode);
                button.setAttribute('aria-expanded', popoverOpen ? 'true' : 'false');
                button.setAttribute('aria-label', `${loc.ariaOpen}: ${item.label}`);
                button.title = `${loc.title} · ${item.label}`;
                if (button.__agIcon) button.__agIcon.innerHTML = weatherIconSvg(mode, 16);
                if (button.__agLabel) button.__agLabel.textContent = loc.rowLabel;
                if (button.__agBadge) button.__agBadge.textContent = item.label;
            }

            function onOutsidePointerDown(ev) {
                if (!popoverOpen) return;
                const path = ev && typeof ev.composedPath === 'function' ? ev.composedPath() : (ev && ev.target ? [ev.target] : []);
                if (button && path.includes(button)) return;
                if (popoverHost && path.includes(popoverHost)) return;
                closePopover(false);
            }

            function onGlobalKeyDown(ev) {
                if (!popoverOpen || !ev) return;
                if (ev.key === 'Escape') {
                    if (typeof ev.preventDefault === 'function') ev.preventDefault();
                    if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
                    closePopover(true);
                }
            }

            function onWindowDismiss() {
                if (popoverOpen) closePopover(false);
            }

            function detachDismissListeners() {
                if (typeof document.removeEventListener === 'function') {
                    document.removeEventListener('pointerdown', onOutsidePointerDown, true);
                    document.removeEventListener('keydown', onGlobalKeyDown, true);
                }
                if (typeof window.removeEventListener === 'function') {
                    window.removeEventListener('resize', onWindowDismiss);
                    window.removeEventListener('blur', onWindowDismiss);
                }
            }

            function closePopover(restoreFocus) {
                const wasOpen = popoverOpen;
                popoverOpen = false;
                lastPopoverKey = '';
                detachDismissListeners();
                if (popoverHost) {
                    if (typeof popoverHost.remove === 'function') popoverHost.remove();
                    else if (popoverHost.parentElement && typeof popoverHost.parentElement.removeChild === 'function') {
                        popoverHost.parentElement.removeChild(popoverHost);
                    }
                    popoverHost = null;
                }
                updateButtonView();
                if (wasOpen && restoreFocus && button && button.isConnected && typeof button.focus === 'function') {
                    button.focus();
                }
            }

            function renderPopover() {
                if (!popoverHost) return;
                const shadow = popoverHost.shadowRoot || popoverHost.attachShadow({ mode: 'open' });
                const isLight = detectAppearance() === 'light';
                const popKey = `${isLight ? 'l' : 'd'}:${state.composerWeather}`;
                if (shadow.__agWeatherBound && lastPopoverKey === popKey) return;
                const hadMenuFocus = Boolean(shadow.activeElement && shadow.activeElement !== document.body);
                lastPopoverKey = popKey;
                const rect = button && typeof button.getBoundingClientRect === 'function'
                    ? button.getBoundingClientRect()
                    : { left: 16, right: 220, top: 200, bottom: 232 };
                const vw = window.innerWidth || 1280;
                const vh = window.innerHeight || 720;
                const popW = 256;
                const popH = 188;
                let left;
                let top;
                if (rect.right + popW + 14 <= vw) {
                    left = Math.round(rect.right + 10);
                    top = Math.min(Math.max(8, Math.round(rect.top - 6)), Math.max(8, vh - popH - 8));
                } else {
                    left = Math.min(Math.max(8, Math.round(rect.left)), Math.max(8, vw - popW - 8));
                    top = Math.min(Math.round(rect.bottom + 6), Math.max(8, vh - popH - 8));
                }

                // Opaque-leaning surface avoids stacking an extra GPU backdrop-filter pass over animated wallpapers.
                // 采用近实色高对比面板，避免在动态壁纸上叠加额外的 GPU 模糊采样导致开合卡顿。
                const bg = isLight ? 'rgba(248, 250, 253, 0.97)' : 'rgba(20, 25, 34, 0.96)';
                const border = isLight ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.16)';
                const fg = isLight ? '#181c24' : '#eef2f7';
                const muted = isLight ? 'rgba(24, 28, 36, 0.62)' : 'rgba(226, 232, 240, 0.66)';
                const hover = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.08)';
                const activeBg = isLight ? 'rgba(37, 99, 235, 0.12)' : 'rgba(96, 165, 250, 0.18)';
                const activeBorder = isLight ? 'rgba(37, 99, 235, 0.34)' : 'rgba(147, 197, 253, 0.42)';
                const accent = isLight ? '#2563eb' : '#93c5fd';
                const shadowCss = isLight
                    ? '0 14px 36px rgba(15, 23, 42, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.72)'
                    : '0 16px 40px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.10)';

                shadow.innerHTML = `
<style>
  :host { all: initial; position: fixed; inset: 0; z-index: 2147483001; pointer-events: none; font-family: "Segoe UI Variable Text", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif; }
  * { box-sizing: border-box; }
  .menu {
    pointer-events: auto;
    position: fixed;
    left: ${left}px;
    top: ${top}px;
    width: ${popW}px;
    padding: 8px;
    border-radius: 12px;
    border: 1px solid ${border};
    background: ${bg};
    color: ${fg};
    box-shadow: ${shadowCss};
    -webkit-app-region: no-drag;
  }
  .hdr {
    padding: 2px 8px 7px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: .02em;
    color: ${muted};
    border-bottom: 1px solid ${border};
    margin-bottom: 5px;
  }
  .opt {
    width: 100%;
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 7px 8px;
    margin: 2px 0;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: ${fg};
    text-align: left;
    cursor: pointer;
    font: inherit;
    transition: background-color 120ms ease, border-color 120ms ease;
  }
  .opt:hover, .opt:focus-visible { background: ${hover}; outline: none; }
  .opt:focus-visible { box-shadow: 0 0 0 2px ${accent}; }
  .opt.active { background: ${activeBg}; border-color: ${activeBorder}; }
  .ic { flex: none; width: 16px; height: 16px; margin-top: 2px; display: inline-flex; color: ${fg}; opacity: .9; }
  .opt.active .ic { color: ${accent}; opacity: 1; }
  .meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .lbl { font-size: 12.5px; font-weight: 600; line-height: 1.25; }
  .desc { font-size: 11px; line-height: 1.3; color: ${muted}; }
  .chk { flex: none; width: 14px; text-align: center; font-size: 12px; font-weight: 700; color: ${accent}; margin-top: 2px; opacity: 0; }
  .opt.active .chk { opacity: 1; }
  @media (forced-colors: active) {
    .menu { border-color: CanvasText; background: Canvas; color: CanvasText; }
    .opt.active { border-color: Highlight; }
  }
</style>
<div class="menu" id="ag-weather-popover" role="menu" aria-label="${loc.title}">
  <div class="hdr">${loc.title}</div>
  ${COMPOSER_WEATHERS.map(w => {
      const item = loc.items[w.id] || { label: w.label, desc: '' };
      const active = state.composerWeather === w.id;
      return `<button type="button" class="opt ${active ? 'active' : ''}" role="menuitemradio" aria-checked="${active ? 'true' : 'false'}" data-weather-val="${w.id}"><span class="ic">${weatherIconSvg(w.id, 15)}</span><span class="meta"><span class="lbl">${item.label}</span><span class="desc">${item.desc}</span></span><span class="chk" aria-hidden="true">✓</span></button>`;
  }).join('')}
</div>`;

                if (!shadow.__agWeatherBound && typeof shadow.addEventListener === 'function') {
                    shadow.__agWeatherBound = true;
                    shadow.addEventListener('click', (ev) => {
                        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
                        const target = ev && ev.target && typeof ev.target.closest === 'function'
                            ? ev.target.closest('[data-weather-val]')
                            : null;
                        if (!target) return;
                        const val = target.getAttribute('data-weather-val');
                        if (!val || !isValidWeather(val)) return;
                        if (val === state.composerWeather) {
                            closePopover(true);
                            return;
                        }
                        closePopover(true);
                        playSfx('click');
                        applyComposerWeather(val);
                    });
                    shadow.addEventListener('keydown', (ev) => {
                        if (!ev) return;
                        if (ev.key === 'Escape') {
                            if (typeof ev.preventDefault === 'function') ev.preventDefault();
                            if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
                            closePopover(true);
                            return;
                        }
                        if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
                        if (typeof shadow.querySelectorAll !== 'function') return;
                        const items = Array.from(shadow.querySelectorAll('[role="menuitemradio"]') || []);
                        if (!items.length) return;
                        if (typeof ev.preventDefault === 'function') ev.preventDefault();
                        const activeEl = shadow.activeElement;
                        const curIdx = items.indexOf(activeEl);
                        const delta = ev.key === 'ArrowDown' ? 1 : -1;
                        const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + items.length) % items.length;
                        if (typeof items[nextIdx].focus === 'function') items[nextIdx].focus();
                    });
                }
                if (hadMenuFocus && typeof shadow.querySelector === 'function') {
                    const activeOpt = shadow.querySelector('.opt.active') || shadow.querySelector('.opt');
                    if (activeOpt && typeof activeOpt.focus === 'function') activeOpt.focus();
                }
            }

            function openPopover() {
                if (popoverOpen || !button || !button.isConnected) return;
                const parent = document.body || document.documentElement;
                if (!parent || typeof document.createElement !== 'function') return;
                popoverOpen = true;
                popoverHost = document.createElement('div');
                popoverHost.id = POPOVER_HOST_ID;
                popoverHost.className = 'notranslate';
                popoverHost.setAttribute('translate', 'no');
                popoverHost.setAttribute('data-ob-owned', '');
                parent.appendChild(popoverHost);
                renderPopover();
                updateButtonView();
                if (typeof document.addEventListener === 'function') {
                    document.addEventListener('pointerdown', onOutsidePointerDown, true);
                    document.addEventListener('keydown', onGlobalKeyDown, true);
                }
                if (typeof window.addEventListener === 'function') {
                    window.addEventListener('resize', onWindowDismiss);
                    window.addEventListener('blur', onWindowDismiss);
                }
                if (popoverHost.shadowRoot && typeof popoverHost.shadowRoot.querySelector === 'function') {
                    const activeOpt = popoverHost.shadowRoot.querySelector('.opt.active') || popoverHost.shadowRoot.querySelector('.opt');
                    if (activeOpt && typeof activeOpt.focus === 'function') activeOpt.focus();
                }
            }

            function createButton() {
                const btn = document.createElement('button');
                btn.id = BTN_ID;
                btn.type = 'button';
                btn.className = 'notranslate';
                btn.setAttribute('translate', 'no');
                btn.setAttribute('data-ob-owned', '');
                btn.setAttribute('data-ag-weather-control', 'sidebar');
                btn.setAttribute('aria-haspopup', 'menu');
                btn.setAttribute('aria-expanded', 'false');
                btn.setAttribute('aria-controls', 'ag-weather-popover');

                const iconSpan = document.createElement('span');
                iconSpan.className = 'ag-weather-icon';
                const labelSpan = document.createElement('span');
                labelSpan.className = 'ag-weather-label';
                const badgeSpan = document.createElement('span');
                badgeSpan.className = 'ag-weather-badge';
                btn.appendChild(iconSpan);
                btn.appendChild(labelSpan);
                btn.appendChild(badgeSpan);
                btn.__agIcon = iconSpan;
                btn.__agLabel = labelSpan;
                btn.__agBadge = badgeSpan;

                if (typeof btn.addEventListener === 'function') {
                    btn.addEventListener('click', (ev) => {
                        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
                        if (popoverOpen) closePopover(true);
                        else openPopover();
                    });
                }
                return btn;
            }

            const navObserver = typeof MutationObserver === 'function'
                ? new MutationObserver(() => {
                    if (resyncRaf) return;
                    const schedule = typeof window.requestAnimationFrame === 'function'
                        ? window.requestAnimationFrame
                        : (fn) => setTimeout(fn, 16);
                    resyncRaf = schedule(() => {
                        resyncRaf = 0;
                        sync();
                    });
                })
                : null;

            function syncNavObserver(nav) {
                if (!navObserver) return;
                if (observedNav && !observedNav.isConnected) observedNav = null;
                if (nav === observedNav) return;
                navObserver.disconnect();
                observedNav = nav || null;
                if (observedNav) navObserver.observe(observedNav, { childList: true });
            }

            function removeButton() {
                closePopover(false);
                syncNavObserver(null);
                lastStyleRef = null;
                lastBtnKey = '';
                if (button && button.isConnected) {
                    if (typeof button.remove === 'function') button.remove();
                    else if (button.parentElement && typeof button.parentElement.removeChild === 'function') {
                        button.parentElement.removeChild(button);
                    }
                }
            }

            if (typeof window.addEventListener === 'function') {
                window.addEventListener('resize', () => { lastStyleRef = null; });
            }

            function sync() {
                if (state.style === 'native-baseline') {
                    removeButton();
                    return;
                }
                const target = findSidebarTarget();
                if (!target) {
                    removeButton();
                    return;
                }
                const { nav, styleRef, insertAfter, stableAnchor } = target;
                let freshBtn = false;
                if (!button) {
                    button = (typeof document.getElementById === 'function' ? document.getElementById(BTN_ID) : null) || createButton();
                    if (!button) return;
                    freshBtn = true;
                    lastBtnKey = '';
                }
                const needsInsert = button.parentElement !== nav
                    || (stableAnchor && button.previousElementSibling !== insertAfter);
                if (needsInsert) {
                    if (typeof nav.insertBefore === 'function') {
                        nav.insertBefore(button, insertAfter.nextSibling || null);
                    } else if (typeof nav.appendChild === 'function') {
                        nav.appendChild(button);
                    }
                }
                if (freshBtn || styleRef !== lastStyleRef) {
                    syncMetrics(button, styleRef);
                    lastStyleRef = styleRef;
                }
                updateButtonView();
                if (popoverOpen) renderPopover();
                syncNavObserver(nav);
            }

            return {
                sync,
                updateView: updateButtonView,
                syncPopover: () => { if (popoverOpen) renderPopover(); },
                close: () => closePopover(false)
            };
        }
        const sidebarWeather = createSidebarWeatherControl();

        function setAttrIfChanged(el, name, value) {
            if (el.getAttribute?.(name) !== value) el.setAttribute(name, value);
        }

        function setPropIfChanged(el, name, value) {
            if (el.style.getPropertyValue?.(name) !== value) el.style.setProperty(name, value);
        }

        function applyComposerWeather(val) {
            if (!isValidWeather(val)) return;
            state.composerWeather = val;
            saveState(state);
            const html = document.documentElement;
            if (html) setAttrIfChanged(html, 'data-ag-composer-weather', state.composerWeather);
            obsidian.refreshWeather();
            sidebarWeather.updateView();
            sidebarWeather.syncPopover();
            if (showSwitcher) {
                const host = document.getElementById(HOST_ID);
                if (host && host.shadowRoot) renderSwitcher(host.shadowRoot);
            }
        }

        function applyStateToDom() {
            const html = document.documentElement;
            if (!html) return;
            projectRows.refresh(state.style !== 'native-baseline');
            const resolvedAppearance = detectAppearance();
            const resolvedMaterial = state.material === 'auto'
                ? (detectWallpaperActive() ? 'glass' : 'solid')
                : state.material;

            setAttrIfChanged(html, 'data-ag-style', state.style);
            setAttrIfChanged(html, 'data-ag-motion', state.motion);
            setAttrIfChanged(html, 'data-ag-composer-weather', state.composerWeather);
            setAttrIfChanged(html, 'data-ag-material', resolvedMaterial);
            setAttrIfChanged(html, 'data-ag-appearance', resolvedAppearance);
            setAttrIfChanged(html, 'data-ag-aura', state.reactiveAura ? 'on' : 'off');
            setAttrIfChanged(html, 'data-ag-cursor-glow', state.cursorGlow ? 'on' : 'off');
            setAttrIfChanged(html, 'data-ag-agent-state', state.reactiveAura ? agentState : 'idle');
            setPropIfChanged(html, '--ag-radius-scale', String(state.radiusScale));
            setPropIfChanged(html, '--ag-glass-intensity', String(state.glassIntensity));
            obsidian.refresh();
            sidebarWeather.sync();
        }

        function renderSwitcher(shadow) {
            const curStyle = STYLES.find(s => s.id === state.style) || STYLES[0];
            const isLight = detectAppearance() === 'light';
            shadow.innerHTML = `
<style>
  :host { all: initial; font-family: "Segoe UI Variable Text", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif; }
  * { box-sizing: border-box; }
  .wrap { position: fixed; right: 16px; top: 46px; z-index: 2147483000; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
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
  .chk-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .chk-btn {
    display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 8px;
    border: 1px solid ${isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)'};
    background: transparent; color: inherit; font-size: 11px; cursor: pointer;
  }
  .chk-btn input { margin: 0; accent-color: ${curStyle.dot}; cursor: pointer; }
  .foot { display: flex; justify-content: space-between; align-items: center; padding-top: 2px; }
  .link-btn { border: 0; background: none; color: inherit; font-size: 11px; opacity: 0.65; cursor: pointer; padding: 2px 4px; }
  .link-btn:hover { opacity: 1; text-decoration: underline; }
</style>
<div class="wrap ${state.pillHidden ? 'hidden' : ''}">
  <button class="pill" data-action="toggle" title="Modern UI Studio (Ctrl/Cmd+Alt+U)">
    <span class="dot"></span>
    <span>${curStyle.label}</span>
  </button>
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
    <div>
      <div class="sec-lbl">前景光效</div>
      <div class="chk-row">
        <label class="chk-btn">
          <input type="checkbox" data-action="toggleAura" ${state.reactiveAura ? 'checked' : ''}>
          <span>AI 状态流光</span>
        </label>
        <label class="chk-btn">
          <input type="checkbox" data-action="toggleCursorGlow" ${state.cursorGlow ? 'checked' : ''}>
          <span>光标反光边</span>
        </label>
      </div>
    </div>
    <div>
      <div class="sec-lbl">输入框微气候</div>
      <div class="seg">
        ${COMPOSER_WEATHERS.map(w => `<button class="seg-btn ${state.composerWeather === w.id ? 'active' : ''}" data-action="composerWeather" data-val="${w.id}">${w.label}</button>`).join('')}
      </div>
    </div>
    <div>
      <div class="sec-lbl">交互音效</div>
      <div class="seg">
        ${SFX_THEMES.map(s => `<button class="seg-btn ${state.sfxTheme === s.id ? 'active' : ''}" data-action="sfxTheme" data-val="${s.id}">${s.label}</button>`).join('')}
      </div>
    </div>
    <div class="foot">
      <button class="link-btn" data-action="reset">恢复默认</button>
      <button class="link-btn" data-action="collapse">收起面板</button>
    </div>
  </div>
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
                let useVt = false;
                if (action === 'toggle') state.panelOpen = !state.panelOpen;
                else if (action === 'collapse') state.panelOpen = false;
                else if (action === 'style' && val) { state.style = val; useVt = true; }
                else if (action === 'motion' && val) state.motion = val;
                else if (action === 'material' && val) { state.material = val; useVt = true; }
                else if (action === 'appearance' && val) { state.appearance = val; useVt = true; }
                else if (action === 'composerWeather' && val) {
                    if (isValidWeather(val)) {
                        playSfx('click');
                        applyComposerWeather(val);
                    }
                    return;
                }
                else if (action === 'sfxTheme' && val) state.sfxTheme = val;
                else if (action === 'reset') { state = { ...DEFAULTS, panelOpen: true }; useVt = true; }
                else return;
                saveState(state);
                playSfx('click');
                if (useVt) {
                    runWithViewTransition(e, () => {
                        applyStateToDom();
                        renderSwitcher(shadow);
                    });
                } else {
                    applyStateToDom();
                    renderSwitcher(shadow);
                }
            });
            shadow.addEventListener('change', (e) => {
                const inp = e.target;
                if (!inp || !inp.getAttribute) return;
                const action = inp.getAttribute('data-action');
                if (action === 'toggleAura') state.reactiveAura = Boolean(inp.checked);
                else if (action === 'toggleCursorGlow') state.cursorGlow = Boolean(inp.checked);
                else return;
                saveState(state);
                playSfx('click');
                applyStateToDom();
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
            if (!showSwitcher) {
                const existing = document.getElementById(HOST_ID);
                if (existing) existing.remove();
                return;
            }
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
            if (!showSwitcher) return;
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
            if (!document.documentElement) return;
            const inactive = document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus());
            document.documentElement.setAttribute('data-ag-window-inactive', inactive ? 'true' : 'false');
        };
        window.addEventListener('blur', updateInactive);
        window.addEventListener('focus', updateInactive);
        document.addEventListener('visibilitychange', updateInactive);

        // Single-rAF pointermove tracker for cursorGlow (computes local element coordinates so backdrop-filter / transform ancestors never break offset)
        // 单帧节流指针追踪：直接计算目标组件局部坐标 (--ag-lx / --ag-ly)，避免祖先 backdrop-filter 或 transform 导致 fixed 背景坐标偏移。
        const GLOW_TARGET_SEL = '[data-testid="sidebar-navigation-items"] button, [data-testid="conversation-row-sidebar"], .agy-sidebar-row, .settings-card, .plugin-card, [data-testid*="card"]';
        const GLOW_FORBIDDEN_SEL = '.monaco-editor, .cm-editor, .terminal, .xterm, pre, code, [data-browser-hole], webview';
        const GLOW_COMPOSER_SEL = '[data-ob-primary], [data-ob-composer-layer], [data-hover-card-popup], [data-select-popup]';
        let glowRafId = 0;
        let glowLastX = -999;
        let glowLastY = -999;
        let glowLastTarget = null;
        window.addEventListener('pointermove', (e) => {
            if (!state.cursorGlow || document.hidden) return;
            if (document.documentElement && document.documentElement.getAttribute('data-ag-window-inactive') === 'true') return;
            glowLastX = e.clientX;
            glowLastY = e.clientY;
            glowLastTarget = e.target;
            if (!glowRafId && typeof window.requestAnimationFrame === 'function') {
                glowRafId = window.requestAnimationFrame(() => {
                    glowRafId = 0;
                    const rawTarget = glowLastTarget;
                    let glowTargetEl = (rawTarget && typeof rawTarget.closest === 'function')
                        ? rawTarget.closest(GLOW_TARGET_SEL)
                        : null;
                    if (glowTargetEl && typeof glowTargetEl.closest === 'function' && glowTargetEl.closest(GLOW_FORBIDDEN_SEL)) {
                        glowTargetEl = null;
                    }
                    // Pointer inside the composer or its popups must not drive an ancestor card's glow: inherited variables restyle the subtree every frame.
                    // 指针在输入舱或其浮层内时不驱动外层 card 的反光：可继承变量会让子树每帧重算样式。
                    if (rawTarget && typeof rawTarget.closest === 'function' && rawTarget.closest(GLOW_COMPOSER_SEL)) {
                        glowTargetEl = null;
                    }
                    if (glowTargetEl && glowTargetEl.isConnected === false) {
                        glowTargetEl = null;
                    }
                    // Never write pointer variables on <html>: an inherited custom property there restyles the whole document every frame and stalls the composer orbit.
                    // 不要把指针变量写到 <html>：根节点上的可继承自定义属性会让整棵文档每帧重算样式，拖慢输入舱巡航光条。
                    if (glowTargetEl && glowTargetEl.style && typeof glowTargetEl.getBoundingClientRect === 'function') {
                        const rect = glowTargetEl.getBoundingClientRect();
                        glowTargetEl.style.setProperty('--ag-lx', `${Math.round(glowLastX - rect.left)}px`);
                        glowTargetEl.style.setProperty('--ag-ly', `${Math.round(glowLastY - rect.top)}px`);
                    }
                });
            }
        }, { passive: true });

        // Lightweight global button/send SFX listener (only active when sfxTheme !== 'off')
        document.addEventListener('click', (e) => {
            if (state.sfxTheme === 'off') return;
            const t = e.target;
            if (!t || !t.closest) return;
            if (t.closest(`#${HOST_ID}`)) return;
            if (t.closest('#ag-weather-popover-host, #ag-weather-sidebar-btn')) return;
            const sendBtn = t.closest('[data-testid="send-button"]');
            if (sendBtn && !sendBtn.classList.contains('cursor-not-allowed')) {
                playSfx('send');
                return;
            }
            if (t.closest('button:not(:disabled), [role="menuitem"], [role="option"]')) {
                playSfx('click');
            }
        }, true);

        // Lightweight 1000ms AI agent state detector (skips when hidden or reactiveAura is off)
        function detectAgentState() {
            if (!state.reactiveAura || document.hidden) return;
            let nextState = 'idle';
            try {
                const approvalBtns = document.querySelectorAll('[role="alertdialog"] button, [data-testid*="permission"] button, [data-testid*="approval"] button');
                let hasApproval = false;
                for (let i = 0; i < approvalBtns.length; i++) {
                    const txt = (approvalBtns[i].textContent || '').trim();
                    if (txt.includes('Allow') || txt.includes('是否允许') || txt.includes('允许')) {
                        hasApproval = true;
                        break;
                    }
                }
                if (hasApproval || document.querySelector('[data-testid*="approval-card"], [data-testid*="permission-card"]')) {
                    nextState = 'approval';
                } else if (document.querySelector('[data-testid="running-items-panel"].grid-rows-\\[1fr\\], [data-testid="stop-button"], button[aria-label*="Stop"], button[aria-label*="停止"]')) {
                    nextState = 'thinking';
                }
            } catch (e) {}

            if (nextState === 'idle' && agentState === 'thinking') {
                agentState = 'complete';
                playSfx('complete');
                if (completeResetTimer) clearTimeout(completeResetTimer);
                completeResetTimer = setTimeout(() => {
                    agentState = 'idle';
                    applyStateToDom();
                }, 950);
                if (completeResetTimer && typeof completeResetTimer.unref === 'function') completeResetTimer.unref();
            } else if (nextState !== agentState) {
                if (nextState === 'approval') playSfx('approval');
                if (completeResetTimer && nextState !== 'idle') {
                    clearTimeout(completeResetTimer);
                    completeResetTimer = null;
                }
                agentState = nextState;
            }
            if (document.documentElement) {
                document.documentElement.setAttribute('data-ag-agent-state', agentState);
            }
        }

        const stateTimer = setInterval(detectAgentState, 1000);
        if (stateTimer && typeof stateTimer.unref === 'function') stateTimer.unref();

        if (opts.bus && typeof opts.bus.on === 'function') {
            opts.bus.on('wallpaper:frame', (frame) => {
                let nextDetected = wallpaperDetected;
                if (frame?.clear) nextDetected = false;
                else if (frame?.reset) return;
                else if (Array.isArray(frame?.bins) || frame?.regions || typeof frame?.lum === 'number') nextDetected = true;
                else return;
                if (nextDetected === wallpaperDetected) return;
                wallpaperDetected = nextDetected;
                if (state.material === 'auto') applyStateToDom();
            });
        }

        const healTimer = setInterval(() => {
            applyStateToDom();
            if (showSwitcher) {
                const host = document.getElementById(HOST_ID);
                if (!host || !host.isConnected) ensureSwitcherMounted();
            } else {
                const host = document.getElementById(HOST_ID);
                if (host) host.remove();
            }
        }, 2500);
        if (healTimer && typeof healTimer.unref === 'function') healTimer.unref();

        return {
            getState: () => ({ ...state }),
            setState: (patch) => {
                const nextPatch = patch || {};
                const keys = Object.keys(nextPatch);
                if (keys.length === 1 && keys[0] === 'composerWeather' && isValidWeather(nextPatch.composerWeather)) {
                    applyComposerWeather(nextPatch.composerWeather);
                    return;
                }
                state = { ...state, ...nextPatch };
                saveState(state);
                applyStateToDom();
                if (showSwitcher) {
                    const host = document.getElementById(HOST_ID);
                    if (host && host.shadowRoot) renderSwitcher(host.shadowRoot);
                }
            }
        };
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = initModernUiStudio;
    } else if (root) {
        root.initModernUiStudio = initModernUiStudio;
    }
})(typeof globalThis !== 'undefined' ? globalThis : window);
