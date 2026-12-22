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
            let g = { x: 11, y: 96, w: 510 };
            let flakes = [], puffs = [], h = new Float32Array(0), baseH = new Float32Array(0), k = new Float32Array(0);
            let lastPuffAt = 0, prevTextLen = 0;
            let seed = 0x41475749;

            function rng() {
                seed = (seed + 1831565813) | 0;
                let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
                t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            }

            function getPalette() {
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

            function initGeometry(W) {
                const canvasW = W + 32;
                const canvasH = 124;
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

            function stepAndDraw(dt, tSec, palette) {
                if (!ctx || !canvas || !g.w) return;
                const dpr = lastDpr || 1;
                const canvasW = lastW + 32;
                const canvasH = 124;
                ctx.save();
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                ctx.clearRect(0, 0, canvasW, canvasH);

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
                ctx.restore();
            }

            let inTick = false;
            function tick(now) {
                rafId = null;
                if (inTick || !enabled || !overlay?.isConnected || document.hidden || !inView || reduced.matches) return;
                const ts = typeof now === 'number' ? now : (window.performance?.now?.() ?? Date.now());
                inTick = true;
                try {
                    syncCanvasSize();
                    if (puffs.length || !lastDraw || ts - lastDraw >= 33) {
                        if (!startTime) startTime = ts;
                        const dt = lastTick ? Math.min(0.05, Math.max(0, (ts - lastTick) / 1000)) : 0.016;
                        lastTick = ts;
                        lastDraw = ts;
                        stepAndDraw(dt, (ts - startTime) / 1000, getPalette());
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
                if (!enabled || !overlay?.isConnected || document.hidden || !inView) {
                    if (rafId !== null) { window.cancelAnimationFrame(rafId); rafId = null; }
                    return;
                }
                syncCanvasSize();
                if (reduced.matches) {
                    if (rafId !== null) { window.cancelAnimationFrame(rafId); rafId = null; }
                    stepAndDraw(0, 0, getPalette());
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
                const now = performance.now();
                if (textLen > 0) {
                    if (now - lastPuffAt >= 90) {
                        lastPuffAt = now;
                        puff(5, 0.74);
                    }
                } else if (prevTextLen >= 2) {
                    puff(22, 0.04);
                }
                prevTextLen = textLen;
            }

            function sync(nextScope, nextCard) {
                if (!enabled || !nextScope || !nextCard) {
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
                }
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
                lastW = 0;
                lastDpr = 0;
            }

            document.addEventListener('visibilitychange', scheduleLoop);
            reduced.addEventListener?.('change', scheduleLoop);
            return { sync, unmount, onEditorInput, refresh: scheduleLoop };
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
            } else if (event.target?.closest?.('[data-testid="conversation-row-sidebar"], .agy-sidebar-row, [data-testid="new-conversation-button"], [data-testid="sidebar-navigation-items"]')) {
                setTimeout(queue, 80);
            }
            if (!composer?.contains(event.target)) return;
            const node = event.target?.closest?.('button, [role="button"], [role="combobox"]');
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
        return { refresh };
    }

    function initModernUiStudio(options) {
        const opts = options || {};
        if (typeof window !== 'undefined' && window.top !== window) return null;
        const showSwitcher = opts.showSwitcher === true;
        const showPlaceholderTelemetry = opts.showPlaceholderTelemetry === true;

        const DEFAULTS = {
            style: opts.defaultStyle || 'liquid-glass',
            motion: opts.defaultMotion || 'fluid',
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

        function applyStateToDom() {
            const html = document.documentElement;
            if (!html) return;
            projectRows.refresh(state.style !== 'native-baseline');
            const resolvedAppearance = detectAppearance();
            const resolvedMaterial = state.material === 'auto'
                ? (detectWallpaperActive() ? 'glass' : 'solid')
                : state.material;

            html.setAttribute('data-ag-style', state.style);
            html.setAttribute('data-ag-motion', state.motion);
            html.setAttribute('data-ag-material', resolvedMaterial);
            html.setAttribute('data-ag-appearance', resolvedAppearance);
            html.setAttribute('data-ag-aura', state.reactiveAura ? 'on' : 'off');
            html.setAttribute('data-ag-cursor-glow', state.cursorGlow ? 'on' : 'off');
            html.setAttribute('data-ag-agent-state', state.reactiveAura ? agentState : 'idle');
            html.style.setProperty('--ag-radius-scale', String(state.radiusScale));
            html.style.setProperty('--ag-glass-intensity', String(state.glassIntensity));
            obsidian.refresh();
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
                if (frame?.reset) wallpaperDetected = false;
                else if (Array.isArray(frame?.bins)) wallpaperDetected = true;
                else return;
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
                state = { ...state, ...(patch || {}) };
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
