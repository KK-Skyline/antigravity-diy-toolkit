'use strict';

const fs = require('fs');
const path = require('path');

module.exports = {
    getStyles(ctx) {
        const acrylicCssPath = path.join(ctx.rootDir, 'theme-acrylic.css');
        const css = fs.existsSync(acrylicCssPath) ? fs.readFileSync(acrylicCssPath, 'utf8') : '';
        return {
            id: 'antigravity-acrylic-theme',
            layerOrder: 20,
            css
        };
    },

    getPreloadRuntime() {
        return `
    function rgb2hsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
        if (mx === mn) return [0, 0, l];
        const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
        const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return [h * 60, s, l];
    }
    function hsl2rgb(h, s, l) {
        const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
        const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
        return [f(0), f(8), f(4)].map(v => Math.round(v * 255));
    }
    function luminance(c) {
        const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    }
    function tuneAccent(c) {
        const hsl = rgb2hsl(c[0], c[1], c[2]);
        return hsl2rgb(hsl[0], Math.min(0.85, Math.max(0.5, hsl[1])), 0.66);
    }
    function mergeBins(a, b) {
        return a.map((x, i) => ({ w: x.w + b[i].w, r: x.r + b[i].r, g: x.g + b[i].g, b: x.b + b[i].b }));
    }
    function accentFromBins(bins) {
        const top = bins.filter(b => b.w > 0).sort((a, b) => b.w - a.w)[0];
        if (!top) return null;
        return tuneAccent([Math.round(top.r / top.w), Math.round(top.g / top.w), Math.round(top.b / top.w)]);
    }
    function parseHexAccent(hex) {
        if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) {
            return tuneAccent([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
        }
        return null;
    }
    const wallpaperProperties = new Map();
    function setWallpaperProperty(root, key, value) {
        const current = root.style.getPropertyValue(key);
        const priority = root.style.getPropertyPriority(key);
        const saved = wallpaperProperties.get(key);
        if (saved && saved.root === root && current === value && !priority) {
            return;
        }
        if (!saved || saved.root !== root || current !== saved.applied || priority) {
            wallpaperProperties.set(key, { root, current, priority });
        }
        root.style.setProperty(key, value);
        wallpaperProperties.get(key).applied = root.style.getPropertyValue(key);
    }
    function clearWallpaperProperties() {
        for (const [key, { root, current, priority, applied }] of wallpaperProperties) {
            if (root.style.getPropertyValue(key) !== applied || root.style.getPropertyPriority(key)) continue;
            if (current) root.style.setProperty(key, current, priority);
            else root.style.removeProperty(key);
        }
        wallpaperProperties.clear();
    }
    function setAccent(c, manual = false) {
        const root = document.documentElement;
        if (!root || !c) return;
        for (const [key, value] of [
            ['--ag-accent', c.join(' ')],
            ['--ag-tint-h', String(Math.round(rgb2hsl(c[0], c[1], c[2])[0]))],
            ['--ag-accent-ink', luminance(c) > 0.35 ? '6 14 16' : '255 255 255']
        ]) {
            if (manual) {
                wallpaperProperties.delete(key);
                root.style.setProperty(key, value);
            } else setWallpaperProperty(root, key, value);
        }
    }

    function createRegionState() {
        return { lum: null, avgRgb: null, busyness: null, mode: null, flipCount: 0 };
    }
    let adaptBase = null, lumEma = null, accentBins = null, accentSamples = 0;
    let sbState = createRegionState(), compState = createRegionState();

    function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
    function srgbLin(c) {
        const v = clamp(c, 0, 255) / 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }
    function relLum(rgb) {
        return 0.2126 * srgbLin(rgb[0]) + 0.7152 * srgbLin(rgb[1]) + 0.0722 * srgbLin(rgb[2]);
    }
    function contrastRatio(a, b) {
        const la = relLum(a), lb = relLum(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }
    function alphaBlend(fg, a, bg) {
        const al = clamp(a, 0, 1);
        return [
            Math.round(fg[0] * al + bg[0] * (1 - al)),
            Math.round(fg[1] * al + bg[1] * (1 - al)),
            Math.round(fg[2] * al + bg[2] * (1 - al))
        ];
    }
    function rgbaStr(rgb, a) {
        return 'rgba(' + Math.round(clamp(rgb[0], 0, 255)) + ', ' + Math.round(clamp(rgb[1], 0, 255)) + ', ' + Math.round(clamp(rgb[2], 0, 255)) + ', ' + Number(clamp(a, 0, 1).toFixed(3)) + ')';
    }
    function pickFg(bg) {
        const dark = [11, 18, 32], light = [255, 255, 255];
        return contrastRatio(dark, bg) >= contrastRatio(light, bg) ? dark : light;
    }
    function ensureContrast(rgb, bg, minRatio, preferDark) {
        if (contrastRatio(rgb, bg) >= minRatio) return rgb.slice(0, 3);
        const hsl = rgb2hsl(rgb[0], rgb[1], rgb[2]);
        const step = preferDark ? -0.025 : 0.025;
        let l = hsl[2], best = rgb.slice(0, 3), bestR = contrastRatio(best, bg);
        for (let i = 0; i < 42; i++) {
            l = clamp(l + step, 0, 1);
            const cand = hsl2rgb(hsl[0], hsl[1], l);
            const r = contrastRatio(cand, bg);
            if (r >= minRatio) return cand;
            if (r > bestR) { bestR = r; best = cand; }
            if (l === 0 || l === 1) break;
        }
        const extreme = preferDark ? [9, 13, 20] : [255, 255, 255];
        return contrastRatio(extreme, bg) >= bestR ? extreme : best;
    }

    function smoothRegion(region, state, isVideoSample) {
        const rawLum = typeof region.lum === 'number' ? region.lum : 0.08;
        const rawAvg = Array.isArray(region.avgRgb) ? region.avgRgb : (rawLum >= 0.40 ? [232, 236, 242] : [18, 24, 36]);
        const rawBusy = typeof region.busyness === 'number' ? region.busyness : 0.05;
        if (state.lum === null || !isVideoSample) {
            state.lum = rawLum;
            state.avgRgb = rawAvg.slice(0, 3);
            state.busyness = rawBusy;
        } else {
            state.lum = state.lum * 0.70 + rawLum * 0.30;
            state.avgRgb = [0, 1, 2].map(i => Math.round(state.avgRgb[i] * 0.70 + rawAvg[i] * 0.30));
            state.busyness = state.busyness * 0.70 + rawBusy * 0.30;
        }
        if (state.mode === null) {
            state.mode = state.lum >= 0.40 ? 'light' : 'dark';
            state.flipCount = 0;
        } else {
            const wantLight = state.mode === 'dark' ? state.lum >= 0.46 : state.lum > 0.32;
            const wantMode = wantLight ? 'light' : 'dark';
            if (wantMode !== state.mode) {
                if (isVideoSample) {
                    state.flipCount++;
                    if (state.flipCount >= 2) {
                        state.mode = wantMode;
                        state.flipCount = 0;
                    }
                } else {
                    state.mode = wantMode;
                    state.flipCount = 0;
                }
            } else {
                state.flipCount = 0;
            }
        }
        return { ...region, avgRgb: state.avgRgb, lum: state.lum, busyness: state.busyness, resolvedMode: state.mode };
    }

    function buildRegionPalette(region, prevMode, prefix, ranges) {
        const lum = typeof region.lum === 'number' ? region.lum : 0.08;
        const avgRgb = Array.isArray(region.avgRgb) ? region.avgRgb : (lum >= 0.40 ? [232, 236, 242] : [18, 24, 36]);
        const busyness = typeof region.busyness === 'number' ? region.busyness : 0.05;
        const isLight = region.resolvedMode
            ? region.resolvedMode === 'light'
            : (prevMode === 'dark' ? lum >= 0.46 : (prevMode === 'light' ? lum > 0.32 : lum >= 0.40));
        const mode = isLight ? 'light' : 'dark';
        const H = region.hasChroma ? region.hue : 215;
        const S = region.hasChroma ? clamp(region.sat, 0.16, 0.85) : 0.24;
        const rg = isLight ? ranges.light : ranges.dark;
        const midBrightLift = (!isLight && lum > 0.20) ? Math.min(0.10, (lum - 0.20) * 0.40) : 0;
        const tintAlpha = clamp(rg.base + Math.min(rg.max - rg.base, busyness * rg.busyScale + midBrightLift), rg.min, rg.max);
        const tintRgb = isLight ? hsl2rgb(H, clamp(S * 0.42, 0.06, 0.22), 0.96) : hsl2rgb(H, clamp(S * 0.52, 0.08, 0.26), 0.10);
        const composed = alphaBlend(tintRgb, tintAlpha, avgRgb);

        const textRgb = ensureContrast(isLight ? hsl2rgb(H, 0.22, 0.10) : hsl2rgb(H, 0.16, 0.96), composed, 7.0, isLight);
        const mutedRgb = ensureContrast(isLight ? hsl2rgb(H, 0.16, 0.24) : hsl2rgb(H, 0.14, 0.78), composed, 4.8, isLight);
        const iconRgb = ensureContrast(isLight ? hsl2rgb(H, 0.24, 0.14) : hsl2rgb(H, 0.18, 0.92), composed, 4.5, isLight);
        const accentRgb = ensureContrast(hsl2rgb(H, clamp(S * 1.15, 0.44, 0.78), isLight ? 0.34 : 0.70), composed, 4.5, isLight);
        const accentFgRgb = pickFg(accentRgb);

        const borderRgb = isLight ? hsl2rgb(H, 0.20, 0.16) : hsl2rgb(H, 0.20, 0.96);
        const rimRgb = isLight ? [255, 255, 255] : hsl2rgb(H, 0.25, 0.96);

        const tokens = {};
        tokens[prefix + 'bg'] = rgbaStr(tintRgb, tintAlpha);
        tokens[prefix + 'blur'] = '22px';
        tokens[prefix + 'saturate'] = '185%';
        tokens[prefix + 'text'] = rgbaStr(textRgb, 0.96);
        tokens[prefix + 'text-muted'] = rgbaStr(mutedRgb, 0.92);
        tokens[prefix + 'icon'] = rgbaStr(iconRgb, 0.95);
        tokens[prefix + 'accent'] = rgbaStr(accentRgb, 1);
        tokens[prefix + 'accent-fg'] = rgbaStr(accentFgRgb, 1);
        tokens[prefix + 'text-shadow'] = isLight ? '0 1px 1px rgba(255, 255, 255, 0.48)' : '0 1px 2px rgba(0, 0, 0, 0.42)';
        tokens[prefix + 'border'] = rgbaStr(borderRgb, isLight ? 0.20 : 0.20);
        tokens[prefix + 'inner-rim'] = rgbaStr(rimRgb, isLight ? 0.62 : 0.20);

        if (prefix === '--ag-sb-') {
            const pillBgRgb = isLight ? hsl2rgb(H, clamp(S * 0.42, 0.08, 0.28), 0.96) : hsl2rgb(H, clamp(S * 0.45, 0.12, 0.30), 0.92);
            const pillBgA = isLight ? 0.28 : 0.12;
            const pillComp = alphaBlend(pillBgRgb, pillBgA, composed);
            const pillTextRgb = ensureContrast(textRgb, pillComp, 4.5, isLight);

            const pillPriBgRgb = isLight ? hsl2rgb(H, clamp(S * 0.95, 0.36, 0.72), 0.34) : hsl2rgb(H, clamp(S * 0.95, 0.40, 0.74), 0.52);
            const pillPriA = isLight ? 0.72 : 0.58;
            const pillPriComp = alphaBlend(pillPriBgRgb, pillPriA, composed);
            const pillPriTextRgb = ensureContrast(isLight ? [255, 255, 255] : pickFg(pillPriComp), pillPriComp, 4.5, relLum(pillPriComp) >= 0.45);

            const folderBgRgb = isLight ? hsl2rgb(H, clamp(S * 0.68, 0.18, 0.46), 0.92) : hsl2rgb(H, clamp(S * 0.72, 0.20, 0.48), 0.24);
            const folderA = isLight ? 0.28 : 0.24;
            const folderComp = alphaBlend(folderBgRgb, folderA, composed);
            const folderFgRgb = ensureContrast(isLight ? hsl2rgb(H, 0.32, 0.12) : hsl2rgb(H, 0.22, 0.95), folderComp, 4.5, isLight);

            const cardBgRgb = isLight ? hsl2rgb(H, clamp(S * 0.35, 0.06, 0.22), 0.96) : hsl2rgb(H, clamp(S * 0.40, 0.08, 0.24), 0.16);
            const cardA = isLight ? 0.22 : 0.16;

            const tabSelRgb = isLight ? hsl2rgb(H, clamp(S * 0.55, 0.10, 0.30), 0.97) : hsl2rgb(H, clamp(S * 0.52, 0.12, 0.32), 0.94);
            const tabSelA = isLight ? 0.34 : 0.16;
            const tabSelComp = alphaBlend(tabSelRgb, tabSelA, composed);
            const tabSelTextRgb = ensureContrast(textRgb, tabSelComp, 4.5, isLight);
            const hoverRgb = isLight ? hsl2rgb(H, 0.24, 0.18) : hsl2rgb(H, 0.22, 0.95);

            tokens['--ag-sb-edge-top'] = rgbaStr(rimRgb, isLight ? 0.72 : 0.26);
            tokens['--ag-sb-pill-bg'] = rgbaStr(pillBgRgb, pillBgA);
            tokens['--ag-sb-pill-hover-bg'] = rgbaStr(pillBgRgb, isLight ? 0.42 : 0.20);
            tokens['--ag-sb-pill-border'] = rgbaStr(borderRgb, isLight ? 0.20 : 0.22);
            tokens['--ag-sb-pill-text'] = rgbaStr(pillTextRgb, 0.98);
            tokens['--ag-sb-pill-primary-bg'] = rgbaStr(pillPriBgRgb, pillPriA);
            tokens['--ag-sb-pill-primary-hover-bg'] = rgbaStr(pillPriBgRgb, clamp(pillPriA + 0.10, 0.2, 0.9));
            tokens['--ag-sb-pill-primary-border'] = rgbaStr(accentRgb, isLight ? 0.65 : 0.80);
            tokens['--ag-sb-pill-primary-text'] = rgbaStr(pillPriTextRgb, 1);
            tokens['--ag-sb-folder-bg'] = rgbaStr(folderBgRgb, folderA);
            tokens['--ag-sb-folder-hover-bg'] = rgbaStr(folderBgRgb, isLight ? 0.40 : 0.34);
            tokens['--ag-sb-folder-border'] = rgbaStr(rimRgb, isLight ? 0.56 : 0.24);
            tokens['--ag-sb-folder-fg'] = rgbaStr(folderFgRgb, 0.98);
            tokens['--ag-sb-card-bg'] = rgbaStr(cardBgRgb, cardA);
            tokens['--ag-sb-card-hover-bg'] = rgbaStr(cardBgRgb, isLight ? 0.34 : 0.26);
            tokens['--ag-sb-tab-hover-bg'] = rgbaStr(hoverRgb, isLight ? 0.08 : 0.09);
            tokens['--ag-sb-tab-selected-bg'] = rgbaStr(tabSelRgb, tabSelA);
            tokens['--ag-sb-tab-selected-border'] = rgbaStr(borderRgb, isLight ? 0.22 : 0.24);
            tokens['--ag-sb-tab-selected-text'] = rgbaStr(tabSelTextRgb, 1);
            tokens['--ag-sb-section-bg'] = rgbaStr(cardBgRgb, isLight ? 0.20 : 0.15);
            tokens['--ag-sb-section-border'] = rgbaStr(borderRgb, isLight ? 0.16 : 0.16);
            tokens['--ag-sb-icon-hover-bg'] = rgbaStr(hoverRgb, isLight ? 0.10 : 0.14);
            tokens['--ag-sb-icon-hover-border'] = rgbaStr(borderRgb, isLight ? 0.18 : 0.20);
        } else {
            tokens['--ag-comp-blur'] = '16px';
            tokens['--ag-comp-saturate'] = '190%';
            const focusAlpha = clamp(tintAlpha + 0.04, rg.min + 0.03, rg.max + 0.05);
            const pillBgRgb = isLight ? hsl2rgb(H, clamp(S * 0.42, 0.08, 0.28), 0.96) : hsl2rgb(H, clamp(S * 0.45, 0.12, 0.30), 0.92);
            const pillBgA = isLight ? 0.22 : 0.10;
            const pillComp = alphaBlend(pillBgRgb, pillBgA, composed);
            const pillTextRgb = ensureContrast(textRgb, pillComp, 4.5, isLight);
            const stopBg = isLight ? hsl2rgb(H, 0.42, 0.28) : hsl2rgb(H, 0.44, 0.26);

            tokens['--ag-comp-bg-focus'] = rgbaStr(tintRgb, focusAlpha);
            tokens['--ag-comp-placeholder'] = rgbaStr(mutedRgb, 0.88);
            tokens['--ag-comp-shadow'] = isLight
                ? '0 8px 22px rgba(15, 23, 42, 0.08), 0 1px 3px rgba(15, 23, 42, 0.04)'
                : '0 10px 26px rgba(0, 0, 0, 0.20), 0 1px 4px rgba(0, 0, 0, 0.12)';
            tokens['--ag-comp-pill-bg'] = rgbaStr(pillBgRgb, pillBgA);
            tokens['--ag-comp-pill-hover-bg'] = rgbaStr(pillBgRgb, isLight ? 0.34 : 0.17);
            tokens['--ag-comp-pill-border'] = rgbaStr(borderRgb, isLight ? 0.20 : 0.22);
            tokens['--ag-comp-pill-text'] = rgbaStr(pillTextRgb, 0.98);
            tokens['--ag-comp-btn-bg'] = rgbaStr(accentRgb, isLight ? 0.90 : 0.86);
            tokens['--ag-comp-btn-fg'] = rgbaStr(accentFgRgb, 1);
            tokens['--ag-comp-stop-bg'] = rgbaStr(stopBg, 0.86);
            tokens['--ag-comp-stop-fg'] = rgbaStr(pickFg(stopBg), 1);
        }

        return { mode, tokens };
    }

    const SB_RANGES = {
        dark: { base: 0.16, min: 0.14, max: 0.28, busyScale: 0.26 },
        light: { base: 0.20, min: 0.17, max: 0.28, busyScale: 0.26 }
    };
    const COMP_RANGES = {
        dark: { base: 0.09, min: 0.07, max: 0.15, busyScale: 0.18 },
        light: { base: 0.11, min: 0.09, max: 0.17, busyScale: 0.18 }
    };

    function applyAdaptiveRegions(frame) {
        const root = document.documentElement;
        if (!root) return;
        const isVideo = Boolean(frame.isVideoSample);
        const fallbackAccent = frame.bins ? accentFromBins(frame.bins) : null;
        const fbHsl = fallbackAccent ? rgb2hsl(fallbackAccent[0], fallbackAccent[1], fallbackAccent[2]) : [215, 0.24, 0.5];
        const fallbackLum = typeof frame.lum === 'number' ? frame.lum : 0.08;
        const fallbackRegion = {
            avgRgb: fallbackLum >= 0.40 ? [232, 236, 242] : [18, 24, 36],
            lum: fallbackLum,
            busyness: 0.06,
            hue: fbHsl[0],
            sat: fallbackAccent ? clamp(fbHsl[1], 0.18, 0.78) : 0.24,
            hasChroma: Boolean(fallbackAccent)
        };
        const sbRaw = (frame.regions && frame.regions.sidebar) || fallbackRegion;
        const compRaw = (frame.regions && frame.regions.composer) || fallbackRegion;

        const sbSmoothed = smoothRegion(sbRaw, sbState, isVideo);
        const sbPal = buildRegionPalette(sbSmoothed, sbState.mode, '--ag-sb-', SB_RANGES);
        if (root.getAttribute('data-ag-sb-mode') !== sbPal.mode) {
            root.setAttribute('data-ag-sb-mode', sbPal.mode);
        }
        for (const [k, v] of Object.entries(sbPal.tokens)) setWallpaperProperty(root, k, v);

        const compSmoothed = smoothRegion(compRaw, compState, isVideo);
        const compPal = buildRegionPalette(compSmoothed, compState.mode, '--ag-comp-', COMP_RANGES);
        if (root.getAttribute('data-ag-comp-mode') !== compPal.mode) {
            root.setAttribute('data-ag-comp-mode', compPal.mode);
        }
        for (const [k, v] of Object.entries(compPal.tokens)) setWallpaperProperty(root, k, v);
    }

    function setAdaptive(lum) {
        const root = document.documentElement;
        if (!root || typeof lum !== 'number') return;
        if (!adaptBase) {
            const cs = getComputedStyle(root);
            const num = (p, d) => { const v = parseFloat(cs.getPropertyValue(p)); return isNaN(v) ? d : v; };
            adaptBase = { glass: num('--ag-glass-a', 0.18), bright: num('--ag-wp-bright', 0.91), scrim: num('--ag-scrim', 0.34) };
        }
        lumEma = lumEma === null ? lum : lumEma * 0.7 + lum * 0.3;
        const t = Math.min(1, Math.max(0, (lumEma - 0.30) / 0.40));
        // Keep glass translucent instead of darkening to 0.72; polarity switching handles legibility.
        // 保持玻璃通透而不压成 0.72 深黑；可读性交由深浅色文字切换与对比度钳位保证。
        setWallpaperProperty(root, '--ag-glass-a', (clamp(adaptBase.glass, 0.14, 0.24) + 0.06 * t).toFixed(3));
        setWallpaperProperty(root, '--ag-wp-bright', (0.94 - 0.10 * t).toFixed(3));
        setWallpaperProperty(root, '--ag-scrim', (adaptBase.scrim + Math.max(0, 0.56 - adaptBase.scrim) * t).toFixed(3));
    }

    bus.on('wallpaper:frame', (frame) => {
        if (!frame) return;
        if (frame.reset) {
            accentBins = null; accentSamples = 0; lumEma = null;
            sbState.flipCount = 0; compState.flipCount = 0;
        }
        if (frame.clear) {
            clearWallpaperProperties();
            adaptBase = null;
            sbState = createRegionState();
            compState = createRegionState();
            if (document.documentElement) {
                document.documentElement.removeAttribute('data-ag-sb-mode');
                document.documentElement.removeAttribute('data-ag-comp-mode');
            }
            return;
        }
        const manual = parseHexAccent(frame.manualAccent);
        if (manual) setAccent(manual, true);
        if (typeof frame.lum === 'number') setAdaptive(frame.lum);
        if (frame.regions || typeof frame.lum === 'number') applyAdaptiveRegions(frame);
        if (frame.bins && !manual) {
            if (frame.isVideoSample) {
                if (accentSamples < 6) {
                    accentBins = accentBins ? mergeBins(accentBins, frame.bins) : frame.bins;
                    accentSamples++;
                    const c = accentFromBins(accentBins);
                    if (c) setAccent(c);
                }
            } else {
                const c = accentFromBins(frame.bins);
                if (c) setAccent(c);
            }
        }
    });

    try {
        const electron = require('electron');
        const ipc = electron && electron.ipcRenderer;
        if (ipc && process.platform === 'win32' && !ipc.__agTitleBarPatched) {
            ipc.__agTitleBarPatched = true;
            const TITLE_BAR_OVERLAY = { color: '#00000000', symbolColor: '#dde7e9' };
            const origInvoke = ipc.invoke.bind(ipc);
            ipc.invoke = (channel, ...args) => channel === 'window:set-title-bar-overlay'
                ? origInvoke(channel, TITLE_BAR_OVERLAY)
                : origInvoke(channel, ...args);
            origInvoke('window:set-title-bar-overlay', TITLE_BAR_OVERLAY).catch(() => {});
        }
    } catch (e) {}
`;
    }
};
