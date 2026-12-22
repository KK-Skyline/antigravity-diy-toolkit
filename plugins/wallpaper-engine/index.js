'use strict';

const fs = require('fs');
const path = require('path');
const { renderOriginalFrame } = require('./original_renderer');

const { copyWallpaperRuntimeFiles, hasWallpaperLoader, WALLPAPER_LOADER } = require('../../core/wallpaper_host');
const IMAGE_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };

function isLowResThumbnail(file) {
    if (!file) return true;
    const base = path.basename(file.path).toLowerCase();
    if (base.startsWith('preview_hd') || base.startsWith('preview_animated')) return false;
    try {
        const buf = Buffer.alloc(64 * 1024);
        const { openLocalFile } = require('../../core/wallpaper_paths');
        const fd = openLocalFile(file);
        let n;
        try {
            n = fs.readSync(fd, buf, 0, buf.length, 0);
        } finally {
            fs.closeSync(fd);
        }
        let w = 0, h = 0;
        if (buf.toString('ascii', 0, 3) === 'GIF') { w = buf.readUInt16LE(6); h = buf.readUInt16LE(8); }
        else if (buf.readUInt32BE(0) === 0x89504e47) { w = buf.readUInt32BE(16); h = buf.readUInt32BE(20); }
        else if (buf[0] === 0xff && buf[1] === 0xd8) {
            for (let i = 2; i + 9 < n;) {
                if (buf[i] !== 0xff) { i++; continue; }
                const marker = buf[i + 1], len = buf.readUInt16BE(i + 2);
                if (marker === 0xc0 || marker === 0xc2) { h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break; }
                i += 2 + len;
            }
        }
        if (!w || !h) return false;
        return Math.min(w, h) < 720;
    } catch (e) {
        return false;
    }
}

function detectSceneEffects(dir) {
    const effects = {};
    try {
        const { localFile, openLocalFile, readLocalFile } = require('../../core/wallpaper_paths');
        const pkg = localFile(dir, 'scene.pkg');
        if (!pkg) return effects;
        const buf = Buffer.alloc(Math.min(Number(pkg.stat.size), 256 * 1024));
        const fd = openLocalFile(pkg);
        try {
            fs.readSync(fd, buf, 0, buf.length, 0);
        } finally {
            fs.closeSync(fd);
        }
        const names = buf.toString('latin1').toLowerCase();
        let rainOn = /particles\/[^\x00]*rain/.test(names);
        try {
            const manifest = localFile(dir, 'project.json');
            const proj = manifest ? JSON.parse(readLocalFile(manifest, 'utf8')) : {};
            const prop = proj.general && proj.general.properties && proj.general.properties.rain;
            if (prop && Array.isArray(prop.options)) {
                const opt = prop.options.find(o => String(o.value) === String(prop.value));
                if (opt && /off|关/i.test(String(opt.label))) rainOn = false;
            } else if (prop && prop.type === 'bool' && prop.value === false) {
                rainOn = false;
            }
        } catch (e) {}
        if (rainOn) effects.rain = { intensity: /down_?pour|heavy|storm/.test(names) ? 1 : 0.6 };
    } catch (e) {}
    return effects;
}

function buildWallpaperBaseCss(wp) {
    const cfg = (wp && wp.config) || {};
    const blurVal = cfg.blur ? cfg.blur + 'px' : '0px';
    const contVal = typeof cfg.contrast === 'number' ? cfg.contrast : 105;
    const satVal = typeof cfg.saturate === 'number' ? cfg.saturate : 110;
    const artFilter = 'brightness(var(--ag-wp-bright, .91)) contrast(' + contVal + '%) saturate(' + satVal + '%) blur(' + blurVal + ')';
    return [
        'html, body {',
        '  background-color: #05080a !important;',
        '  overflow: hidden !important;',
        '  width: 100% !important;',
        '  height: 100% !important;',
        '  margin: 0 !important;',
        '  padding: 0 !important;',
        '}',
        'body::before {',
        '  content: "" !important;',
        '  position: fixed !important;',
        '  inset: -10px !important;',
        '  z-index: 0 !important;',
        '  pointer-events: none !important;',
        '  background: none !important;',
        '  filter: ' + artFilter + ' !important;',
        '}',
        'body::after {',
        '  content: "" !important;',
        '  position: fixed !important;',
        '  inset: 0 !important;',
        '  z-index: 0 !important;',
        '  pointer-events: none !important;',
        '  background:',
        '    linear-gradient(180deg, rgb(0 0 0 / calc(min(var(--ag-scrim, .34), .36) * .72)) 0, rgb(0 0 0 / calc(min(var(--ag-scrim, .34), .36) * .28)) 48px, transparent 110px) !important;',
        '}',
        '#root {',
        '  position: relative !important;',
        '  z-index: 1 !important;',
        '  width: 100% !important;',
        '  height: 100% !important;',
        '  overflow: hidden !important;',
        '  background-color: transparent !important;',
        '}'
    ].join('\n');
}

module.exports = {
    prepare(ctx) {
        if (!ctx.shared || ctx.shared.bakedWallpaper !== undefined) return;
        const { createWallpaperState, wallpaperSettings } = require('../../core/wallpaper_state');
        const { getPrivateRuntimeDir } = require('../../core/hub_session');
        const state = createWallpaperState(getPrivateRuntimeDir());
        const stored = ctx.shared.wallpaperState ?? state.read();
        const saved = stored ?? state.readLegacy(ctx.rootDir);
        const userCfg = wallpaperSettings(saved || {});
        ctx.shared.bakedWallpaper = null;
        ctx.shared.wallpaperMedia = null;
        if (!userCfg.enabled) return;

        const selection = ctx.shared.wallpaperSelection;
        const previous = ctx.shared.wallpaperPrevious?.media;
        if (ctx.isV2 && !selection && previous?.resourceId && previous.selectedId === userCfg.workshopId) {
            ctx.shared.wallpaperMedia = previous;
            return;
        }
        const weReader = require(path.join(ctx.rootDir, 'wallpaper_engine_reader'));
        const { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, localFile, readLocalFile, fileRevision } = require('../../core/wallpaper_paths');
        const safeMedia = (wallpaper, file, extensions) => wallpaper?.dir && file
            ? localFile(wallpaper.dir, path.relative(wallpaper.dir, file), extensions) : null;
        const projectMedia = (resource, selectedId) => {
            const video = resource.type === 'video' ? resource.entry : null;
            const poster = weReader.workshopPreview(resource);
            return {
                dir: resource.dir, selectedId, resourceId: resource.resourceId, projectType: resource.type,
                directoryRevision: resource.revisions.directory, manifestRevision: resource.revisions.manifest,
                manifestDigest: resource.revisions.manifestDigest,
                video: video ? path.relative(resource.dir, video.path) : null, videoRevision: fileRevision(video),
                poster: poster ? path.relative(resource.dir, poster.path) : null, posterRevision: fileRevision(poster),
                effects: {}
            };
        };
        const prepScript = path.join(ctx.rootDir, 'prepare_hd_wallpaper.py');
        if (selection) {
            if (selection.original) {
                const source = weReader.resolveOriginalWorkshopSource(selection);
                if (!source) throw new Error('RESOURCE_CHANGED');
                ctx.shared.wallpaperMedia = source;
                return;
            }
            const preparePoster = selection.type === 'video' && ctx.hostHelpers?.runPrepareHdWallpaper && fs.existsSync(prepScript);
            let coverPreparationFailed = selection.type === 'video' && !preparePoster;
            if (preparePoster) {
                try {
                    ctx.hostHelpers.runPrepareHdWallpaper(prepScript, selection.dir,
                        path.relative(selection.dir, selection.entry.path), selection.resourceId);
                } catch (error) {
                    coverPreparationFailed = true;
                    console.warn('[壁纸引擎] 高清封面处理失败:', error.code || error.name);
                }
            }
            const current = weReader.resolveWorkshopResource(selection);
            if (!current) throw new Error('RESOURCE_CHANGED');
            const failure = weReader.workshopPreparationError(current);
            if (failure) throw new Error(failure);
            ctx.shared.wallpaperCoverPreparationFailed = coverPreparationFailed;
            ctx.shared.wallpaperMedia = projectMedia(current, current.id);
            return;
        }
        let wp = weReader.getActiveWallpaper(userCfg.monitor, userCfg.workshopId);
        if (ctx.hostHelpers?.runPrepareHdWallpaper && wp?.dir && fs.existsSync(prepScript)) {
            try {
                ctx.hostHelpers.runPrepareHdWallpaper(prepScript, wp.dir);
                wp = weReader.getActiveWallpaper(userCfg.monitor, userCfg.workshopId);
            } catch (error) {
                console.warn('[壁纸引擎] 高清封面处理失败:', error.code || error.name);
            }
        }
        let poster = safeMedia(wp, wp?.mediaPath, IMAGE_EXTENSIONS);
        let video = safeMedia(wp, wp?.videoPath, VIDEO_EXTENSIONS);
        let lastGood = ctx.shared.wallpaperPrevious?.lastGood;
        const exactLastGood = ctx.shared.wallpaperPrevious?.lastGoodResource;
        if (wp && !video && isLowResThumbnail(poster)) {
            if (!lastGood && (ctx.shared.firstWallpaperInstall || !stored)) {
                const previous = state.readLegacyLastGood(ctx.rootDir);
                if (typeof previous?.workshopId === 'string' && /^\d{1,20}$/.test(previous.workshopId)) lastGood = previous.workshopId;
            }
            console.warn('[壁纸引擎] 所选壁纸暂无完整视频或高清原画，本次不使用低清素材。');
            if (ctx.isV2 && exactLastGood != null) {
                if (typeof lastGood !== 'string' || !/^\d{1,20}$/.test(lastGood) || exactLastGood.id !== lastGood) return;
                const directories = new Map();
                let resource = weReader.resolveWorkshopResource(exactLastGood, directories);
                if (!resource) {
                    const resourceId = weReader.catalogueIdForDriveAlias(exactLastGood, directories);
                    if (resourceId) resource = weReader.resolveWorkshopResource({ ...exactLastGood,
                        dir: exactLastGood.dir[0].toUpperCase() + exactLastGood.dir.slice(1), resourceId }, directories);
                }
                if (!resource || weReader.workshopPreparationError(resource)) return;
                ctx.shared.wallpaperMedia = { ...projectMedia(resource, userCfg.workshopId), lastGood };
                ctx.shared.wallpaperLastGoodResource = { id: lastGood, dir: resource.dir, resourceId: resource.resourceId };
                console.warn('[壁纸引擎] 继续使用上一张正常的壁纸。');
                return;
            }
            const fallback = lastGood && weReader.getWallpaperById(lastGood);
            const fallbackPoster = safeMedia(fallback, fallback?.mediaPath, IMAGE_EXTENSIONS);
            const fallbackVideo = safeMedia(fallback, fallback?.videoPath, VIDEO_EXTENSIONS);
            if (fallbackPoster || fallbackVideo) {
                console.warn('[壁纸引擎] 继续使用上一张正常的壁纸。');
                wp = fallback;
                poster = fallbackPoster;
                video = fallbackVideo;
            }
        } else if (userCfg.workshopId && (poster || video)) {
            lastGood = userCfg.workshopId;
            if (exactLastGood?.id !== lastGood || exactLastGood.dir !== wp.dir) {
                ctx.shared.wallpaperLastGoodResource = null;
            }
        }
        if (!poster && !video) return;

        const effects = wp.dir && wp.type !== 'video' ? detectSceneEffects(wp.dir) : {};
        if (ctx.isV2) {
            ctx.shared.wallpaperMedia = {
                dir: wp.dir,
                poster: poster ? path.relative(wp.dir, poster.path) : null,
                video: video ? path.relative(wp.dir, video.path) : null,
                selectedId: userCfg.workshopId, effects, lastGood
            };
            return;
        }
        const image = poster ? readLocalFile(poster) : null;
        const mediaType = poster ? IMAGE_MIME[path.extname(poster.path).toLowerCase()] : null;
        ctx.shared.bakedWallpaper = {
            type: 'image', dataUrl: image ? `data:${mediaType};base64,${image.toString('base64')}` : '',
            effects, config: userCfg
        };
    },

    patchMain(ctx) {
        if (!ctx.isV2 || !ctx.distDir) return;
        const mainPath = path.join(ctx.distDir, 'main.js');
        if (fs.existsSync(mainPath)) {
            copyWallpaperRuntimeFiles(ctx.distDir, true);
            const mainContent = fs.readFileSync(mainPath, 'utf-8');
            if (!hasWallpaperLoader(mainContent)) {
                fs.writeFileSync(mainPath, mainContent + "\n" + WALLPAPER_LOADER + "\n", 'utf-8');
            }
            console.log(`[修改] 视频壁纸服务已注入主进程 (dist/agWallpaperVideo.js)`);
        } else {
            console.warn(`[警告] 未找到 dist/main.js，视频壁纸将只显示静态封面。`);
        }
    },

    getStyles(ctx) {
        const bakedWallpaper = ctx.shared && ctx.shared.bakedWallpaper;
        if (!ctx.isV2 && !bakedWallpaper?.dataUrl) {
            return null;
        }
        return {
            id: 'antigravity-we-style',
            layerOrder: 15,
            css: ctx.isV2 ? '#ag-wallpaper-video { pointer-events: none; }' : buildWallpaperBaseCss(bakedWallpaper)
        };
    },

    getPreloadRuntime(ctx) {
        const bakedWallpaper = ctx.shared && ctx.shared.bakedWallpaper;
        if (!ctx.isV2 && !bakedWallpaper?.dataUrl) {
            return '';
        }
        return `
    let currentWp = ${JSON.stringify(ctx.isV2 ? null : bakedWallpaper)};
    let wallpaperIpc;
    let presentationCheck;
    const PRESENTED_MS = 1000;
    const PRESENTED_FRAMES = 12;
    const PRESENTED_POLL_MS = 250;
    let originalRun;
    let originalTarget;
    let pausedOriginal;
    let originalTextureReceiverInstalled = false;
    const renderOriginalFrame = ${renderOriginalFrame.toString()};

    function rgb2hsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
        if (mx === mn) return [0, 0, l];
        const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
        const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return [h * 60, s, l];
    }

    function _srgbLin(c) {
        const v = Math.max(0, Math.min(255, c)) / 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }

    function _newRegionAcc() {
        return { n: 0, sumR: 0, sumG: 0, sumB: 0, sumL: 0, sumL2: 0, hBins: new Float64Array(24), sBins: new Float64Array(24), cWeight: 0 };
    }

    function _pushRegion(acc, r, g, b, lum, hsl) {
        acc.n++;
        acc.sumR += r; acc.sumG += g; acc.sumB += b;
        acc.sumL += lum; acc.sumL2 += lum * lum;
        if (hsl[1] >= 0.14 && hsl[2] >= 0.10 && hsl[2] <= 0.92) {
            const w = hsl[1] * (1 - Math.abs(hsl[2] - 0.5) * 1.15);
            if (w > 0) {
                const bi = Math.floor(((hsl[0] % 360) + 360) % 360 / 15) % 24;
                acc.hBins[bi] += w;
                acc.sBins[bi] += hsl[1] * w;
                acc.cWeight += w;
            }
        }
    }

    function _finishRegion(acc) {
        if (!acc.n) return { avgRgb: [16, 22, 34], lum: 0.008, busyness: 0.05, hue: 215, sat: 0.24, hasChroma: false };
        const avgRgb = [Math.round(acc.sumR / acc.n), Math.round(acc.sumG / acc.n), Math.round(acc.sumB / acc.n)];
        const meanL = acc.sumL / acc.n;
        const busyness = Math.max(0, Math.min(0.5, Math.sqrt(Math.max(0, acc.sumL2 / acc.n - meanL * meanL))));
        let hue = 215, sat = 0.24, hasChroma = false;
        if (acc.cWeight > acc.n * 0.015) {
            let domBin = 0, domScore = -1;
            for (let b = 0; b < 24; b++) {
                const sc = acc.hBins[b] + 0.5 * (acc.hBins[(b + 23) % 24] + acc.hBins[(b + 1) % 24]);
                if (sc > domScore) { domScore = sc; domBin = b; }
            }
            let sinSum = 0, cosSum = 0, wSum = 0, satSum = 0;
            for (let off = -2; off <= 2; off++) {
                const bi = (domBin + off + 24) % 24;
                const w = acc.hBins[bi];
                if (w <= 0) continue;
                const rad = ((bi * 15 + 7.5) * Math.PI) / 180;
                sinSum += Math.sin(rad) * w;
                cosSum += Math.cos(rad) * w;
                wSum += w;
                satSum += acc.sBins[bi];
            }
            if (wSum > 0) {
                hue = (Math.atan2(sinSum, cosSum) * 180 / Math.PI + 360) % 360;
                sat = Math.max(0.16, Math.min(0.85, satSum / wSum));
                hasChroma = true;
            }
        }
        return { avgRgb, lum: meanL, busyness, hue, sat, hasChroma };
    }

    function analyzeFrame(src, sw, sh) {
        const w = 120, h = Math.max(1, Math.round(120 * sh / sw));
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const ctx2d = cv.getContext('2d', { willReadFrequently: true });
        ctx2d.drawImage(src, 0, 0, w, h);
        const d = ctx2d.getImageData(0, 0, w, h).data;
        const bins = [];
        for (let i = 0; i < 36; i++) bins.push({ w: 0, r: 0, g: 0, b: 0 });
        const sbAcc = _newRegionAcc();
        const compAcc = _newRegionAcc();
        const sbXMax = w * 0.24;
        const compXMin = w * 0.22;
        const compXMax = w * 0.96;
        const compYMin = h * 0.72;
        let lumSum = 0, n = 0;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const i = (y * w + x) * 4;
                const r = d[i], g = d[i + 1], b = d[i + 2];
                const relL = 0.2126 * _srgbLin(r) + 0.7152 * _srgbLin(g) + 0.0722 * _srgbLin(b);
                lumSum += relL; n++;
                const hsl = rgb2hsl(r, g, b);
                if (x < sbXMax) _pushRegion(sbAcc, r, g, b, relL, hsl);
                if (x >= compXMin && x <= compXMax && y >= compYMin) _pushRegion(compAcc, r, g, b, relL, hsl);
                if (hsl[1] < 0.18 || hsl[2] < 0.1 || hsl[2] > 0.93) continue;
                const wt = hsl[1] * hsl[1] * (1 - Math.abs(hsl[2] - 0.5) * 1.3);
                if (wt <= 0) continue;
                const bn = bins[Math.floor(hsl[0] / 10) % 36];
                bn.w += wt; bn.r += r * wt; bn.g += g * wt; bn.b += b * wt;
            }
        }
        return {
            bins: bins,
            lum: n ? lumSum / n : 0,
            regions: {
                sidebar: _finishRegion(sbAcc),
                composer: _finishRegion(compAcc)
            }
        };
    }

    function getManualAccent(wp) {
        const m = wp && wp.config && wp.config.accent;
        return (typeof m === 'string' && /^#[0-9a-f]{6}$/i.test(m)) ? m : null;
    }

    function analyzeImage(wp, mounted) {
        try {
            const manual = getManualAccent(wp);
            if (manual) {
                bus.emit('wallpaper:frame', { bins: null, lum: null, manualAccent: manual, config: wp.config || {}, isVideoSample: false });
            }
            if (!wp.dataUrl) return;
            const img = mounted || new Image();
            if (!mounted) img.src = wp.dataUrl;
            img.decode().then(() => {
                if (wp !== currentWp) return;
                try {
                    const r = analyzeFrame(img, img.naturalWidth, img.naturalHeight);
                    bus.emit('wallpaper:frame', { bins: r.bins, lum: r.lum, regions: r.regions, manualAccent: manual, config: wp.config || {}, isVideoSample: false });
                } catch (e) { console.warn('[Antigravity] 壁纸分析失败，使用默认参数:', e); }
            }).catch(e => console.warn('[Antigravity] 壁纸分析失败，使用默认参数:', e.name));
        } catch (e) {}
    }

    let videoEl = null, videoHost = null, sampleTimer = null, imageEl = null, imageHost = null;
    let scrimHost;
    let browserHoleObserver;
    let pendingVideo;
    const browserHole = () => document.body?.getAttribute('data-has-browser-hole') === 'true';
    const scrim = [
        'linear-gradient(180deg, rgb(0 0 0 / calc(min(var(--ag-scrim, .34), .36) * .72)) 0, rgb(0 0 0 / calc(min(var(--ag-scrim, .34), .36) * .28)) 48px, transparent 110px)'
    ].join(', ');

    function createMediaHost(id, media) {
        const host = document.createElement('div');
        host.id = id;
        host.setAttribute('aria-hidden', 'true');
        const style = document.createElement('style');
        // Important shadow host rules outrank external author rules at the media boundary.
        // 封闭 Shadow DOM 的宿主重要规则优先于媒体边界外的页面样式。
        style.textContent = [
            ':host { all: initial !important; display: block !important; position: fixed !important; inset: 0 !important;',
            'z-index: 0 !important; pointer-events: none !important; overflow: clip !important; }',
            ':host([data-ag-browser-hole]) { opacity: 0 !important; transition: opacity .2s ease !important; }',
            ':host::before, :host::after { content: none !important; }',
            'img,video,canvas { display: block; position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }',
            'img { inset: -10px; width: calc(100% + 20px); height: calc(100% + 20px); }'
        ].join(' ');
        host.attachShadow({ mode: 'closed' }).append(style, media);
        host.toggleAttribute('data-ag-browser-hole', browserHole());
        let before = id === 'ag-wallpaper-scrim' ? null : document.body.firstChild;
        if (id === 'ag-wallpaper-video' && imageHost) before = imageHost.nextSibling;
        if (id === 'ag-wallpaper-original') before = scrimHost?.isConnected ? scrimHost : document.getElementById('root');
        document.body.insertBefore(host, before);
        observeBrowserHole();
        return host;
    }

    function observeBrowserHole() {
        if (browserHoleObserver || !document.body) return;
        browserHoleObserver = new MutationObserver(() => {
            const suspended = browserHole();
            for (const layer of [imageHost, videoHost, scrimHost, originalTarget?.host, pausedOriginal?.host]) {
                layer?.toggleAttribute('data-ag-browser-hole', suspended);
            }
            reportBrowserHole(originalTarget?.wp || pendingVideo?.wp || currentWp);
            updatePresentationVisibility();
        });
        browserHoleObserver.observe(document.body, { attributeFilter: ['data-has-browser-hole'] });
    }

    function mountScrim() {
        if (!document.body || scrimHost?.isConnected) return;
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:absolute;inset:0;background:' + scrim;
        scrimHost = createMediaHost('ag-wallpaper-scrim', overlay);
    }

    function unmountImage() {
        imageHost?.remove();
        imageHost = imageEl = null;
    }

    function mountImage(wp, filter) {
        if (!document.body) return null;
        if (!imageEl?.isConnected) {
            unmountImage();
            imageEl = document.createElement('img');
            imageEl.alt = '';
            imageHost = createMediaHost('ag-wallpaper-image', imageEl);
        }
        imageEl.style.filter = filter;
        if (imageEl.getAttribute('src') !== wp.dataUrl) imageEl.src = wp.dataUrl;
        return imageEl;
    }
    const resumeVideo = () => {
        if (!originalTarget?.drawn && !pendingVideo?.startAt && videoEl && !document.hidden && videoEl.paused) videoEl.play().catch(() => {});
    };
    function updateVideoStatus() {
        if (!videoEl || !videoHost) return;
        videoHost.dataset.hasSource = String(!!videoEl.currentSrc);
        videoHost.dataset.paused = String(videoEl.paused);
        videoHost.dataset.time = String(videoEl.currentTime);
        videoHost.dataset.duration = String(videoEl.duration);
        videoHost.dataset.width = String(videoEl.videoWidth);
        videoHost.dataset.height = String(videoEl.videoHeight);
        const quality = videoEl.getVideoPlaybackQuality?.();
        videoHost.dataset.frames = String(quality?.totalVideoFrames ?? 0);
        videoHost.dataset.dropped = String(quality?.droppedVideoFrames ?? 0);
    }
    function sampleVideo() {
        try {
            if (originalTarget?.drawn || !videoEl || videoEl.readyState < 2 || document.hidden || !videoEl.videoWidth) return;
            const r = analyzeFrame(videoEl, videoEl.videoWidth, videoEl.videoHeight);
            bus.emit('wallpaper:frame', {
                bins: r.bins,
                lum: r.lum,
                regions: r.regions,
                manualAccent: getManualAccent(currentWp),
                config: currentWp.config || {},
                isVideoSample: true
            });
        } catch (e) {}
    }
    function unmountVideo() {
        if (sampleTimer) { clearInterval(sampleTimer); sampleTimer = null; }
        document.removeEventListener('visibilitychange', resumeVideo);
        window.removeEventListener('focus', resumeVideo);
        if (videoEl) {
            const current = videoEl;
            videoEl = null;
            current.pause();
            current.removeAttribute('src');
            current.load();
        }
        videoHost?.remove();
        videoHost = null;
    }
    function stopVideo() {
        if (currentWp?.presentation) {
            const wp = currentWp;
            unmountVideo();
            reportPresentation(wp, 'failed');
            return;
        }
        if (currentWp?.videoUrl) currentWp = { ...currentWp, type: 'image', videoUrl: null };
        unmountVideo();
        applyWallpaper(currentWp);
    }
    function createVideoPlayer() {
        const player = document.createElement('video');
        player.muted = true;
        player.loop = true;
        player.playsInline = true;
        player.crossOrigin = 'anonymous';
        return player;
    }

    function hasCurrentVideoData(player, url, startAt = 0) {
        return !player.error && player.readyState >= 2 && player.currentSrc === url &&
            (!startAt || (!player.seeking && player.currentTime >= startAt));
    }

    function stageVideo(wp, startAt = 0) {
        const player = createVideoPlayer();
        let finish;
        const ready = new Promise(resolve => {
            const onLoad = () => {
                if (hasCurrentVideoData(player, wp.videoUrl, startAt)) finish(player);
            };
            const onError = () => finish(null);
            const timeout = startAt ? setTimeout(onError, 8000) : null;
            finish = value => {
                if (timeout !== null) clearTimeout(timeout);
                player.removeEventListener('loadeddata', onLoad);
                player.removeEventListener('seeked', onLoad);
                player.removeEventListener('error', onError);
                resolve(value);
            };
            player.addEventListener('loadeddata', onLoad);
            if (startAt) player.addEventListener('seeked', onLoad);
            player.addEventListener('error', onError);
        });
        player.preload = 'auto';
        player.src = wp.videoUrl;
        if (startAt) player.currentTime = startAt;
        return {
            wp, nonce: wp.presentation?.nonce, url: wp.videoUrl, startAt, ready,
            discard() {
                finish(null);
                player.removeAttribute('src');
                player.load();
            }
        };
    }

    function mountVideo(wp, filter, preparedVideo) {
        if (!document.body) {
            document.addEventListener('DOMContentLoaded', () => mountVideo(wp, filter, preparedVideo), { once: true });
            return;
        }
        if (videoEl && (!videoEl.isConnected || preparedVideo)) unmountVideo();
        if (!videoEl) {
            const mounted = preparedVideo || createVideoPlayer();
            videoEl = mounted;
            videoEl.autoplay = !originalTarget?.drawn;
            videoHost = createMediaHost('ag-wallpaper-video', videoEl);
            for (const name of ['loadedmetadata', 'timeupdate', 'playing', 'pause']) videoEl.addEventListener(name, updateVideoStatus);
            videoEl.addEventListener('error', () => { if (videoEl === mounted) stopVideo(); });
            document.addEventListener('visibilitychange', resumeVideo);
            window.addEventListener('focus', resumeVideo);
            if (preparedVideo) updateVideoStatus();
            sampleTimer = setInterval(sampleVideo, 2500);
        }
        videoEl.style.filter = filter;
        if (preparedVideo || videoEl.getAttribute('src') !== wp.videoUrl) {
            const manual = getManualAccent(wp);
            bus.emit('wallpaper:frame', { bins: null, lum: null, manualAccent: manual, config: wp.config || {}, isVideoSample: true, reset: true });
            if (!preparedVideo) videoEl.src = wp.videoUrl;
            if (!originalTarget?.drawn) videoEl.play().catch(() => {
                if (currentWp === wp && wp.presentation && !document.hidden && !originalTarget?.drawn) reportPresentation(wp, 'failed');
            });
        }
        checkPresentation(wp);
    }

    async function reportPresentation(wp, status) {
        if (currentWp !== wp || !wp.presentation || !wallpaperIpc) return false;
        try {
            const { operationId, nonce } = wp.presentation;
            const accepted = await wallpaperIpc.invoke('antigravity:wallpaper-presentation', operationId, nonce, status);
            if (currentWp === wp && accepted && status !== 'media-ready') wp.presentation = null;
            return accepted;
        } catch (error) {
            console.warn('[Antigravity] Wallpaper presentation could not be confirmed:', error.name);
            return false;
        }
    }

    function reportBrowserHole(wp) {
        if (!wp?.presentation || !wallpaperIpc || !document.body) return;
        const blocked = browserHole();
        const pending = wp.presentation;
        if (pending.browserHole === blocked) return;
        pending.browserHole = blocked;
        wallpaperIpc.invoke('antigravity:wallpaper-presentation', pending.operationId, pending.nonce,
            blocked ? 'browser-hole-open' : 'browser-hole-closed').catch(error => {
            if (pending.browserHole === blocked) delete pending.browserHole;
            console.warn('[Antigravity] Wallpaper presentation availability could not be saved:', error.name);
        });
    }

    function drawableStyle(css) {
        return css.display !== 'none' && css.visibility === 'visible' && Number(css.opacity) > 0 &&
            css.contentVisibility === 'visible';
    }

    function unsuppressedLayer(css) {
        return drawableStyle(css) && css.clip === 'auto' && css.clipPath === 'none' && css.maskImage === 'none' &&
            (!css.maskBorderSource || css.maskBorderSource === 'none') && css.filter === 'none' &&
            css.mixBlendMode === 'normal' && css.transform === 'none' && css.translate === 'none' &&
            css.scale === 'none' && css.rotate === 'none' && css.perspective === 'none' &&
            css.contain === 'none' && css.backfaceVisibility === 'visible';
    }

    function drawableMedia(host, media) {
        const body = document.body;
        if (!host || !media?.isConnected || media.getRootNode().host !== host ||
            host.parentElement !== body || document.getElementById(host.id) !== host) return false;
        const hostStyle = getComputedStyle(host);
        const viewport = (element) => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && box.height > 0 && box.left <= 1 && box.top <= 1 &&
                box.right >= window.innerWidth - 1 && box.bottom >= window.innerHeight - 1;
        };
        return hostStyle.position === 'fixed' && hostStyle.zIndex === '0' && unsuppressedLayer(hostStyle) &&
            unsuppressedLayer(getComputedStyle(body)) && unsuppressedLayer(getComputedStyle(document.documentElement)) &&
            viewport(host) && viewport(body) && viewport(document.documentElement) &&
            drawableStyle(getComputedStyle(media)) && viewport(media);
    }

    function hasDecodedPixels(decoded) {
        const sourceWidth = decoded.videoWidth || decoded.naturalWidth;
        const sourceHeight = decoded.videoHeight || decoded.naturalHeight;
        const box = decoded.getBoundingClientRect();
        const scale = Math.max(box.width / sourceWidth, box.height / sourceHeight);
        const left = box.left + (box.width - sourceWidth * scale) / 2;
        const top = box.top + (box.height - sourceHeight * scale) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 9;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(decoded, -left / scale, -top / scale, window.innerWidth / scale, window.innerHeight / scale,
            0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const alpha = [decoded, decoded.getRootNode().host, document.body, document.documentElement]
            .reduce((value, layer) => value * Number(getComputedStyle(layer).opacity), 1);
        for (let i = 3; i < pixels.length; i += 4) {
            if (Math.round(pixels[i] * alpha) > 0) return true;
        }
        return false;
    }

    function checkPresentation(wp) {
        const suspended = () => document.hidden || !window.innerWidth || !window.innerHeight || browserHole();
        if (!wp.presentation || presentationCheck?.wp === wp || suspended() || !document.body) return;
        const run = { wp };
        presentationCheck = run;
        const active = () => presentationCheck === run && currentWp === wp && wp.presentation;
        const finish = async status => {
            if (!active()) return;
            if (suspended()) {
                presentationCheck = null;
                return;
            }
            const accepted = await reportPresentation(wp, status);
            if (active() && !accepted) {
                presentationCheck = null;
                setTimeout(() => { if (currentWp === wp) checkPresentation(wp); }, 200);
            } else if (active() && status === 'media-ready') {
                confirmPresented();
            }
        };
        // Decoding is not display: the same drawable media must keep reaching composited frames for a while.
        // 解码不等于出画：同一可绘制媒体须持续一段时间进入合成帧。
        const confirmPresented = () => {
            const isVideo = wp.type === 'video';
            const media = isVideo ? videoEl : imageEl;
            const still = () => active() &&
                (isVideo ? videoEl : imageEl) === media && media.currentSrc === (isVideo ? wp.videoUrl : wp.dataUrl);
            const drawable = () => drawableMedia(isVideo ? videoHost : imageHost, media);
            let firstAt;
            let frames = 0;
            let videoFrames = 0;
            let lastPresented;
            // A layer that stops being drawable restarts the window but keeps this check, so it never reports a failure itself.
            // 图层暂时不可绘制时只重新计时，仍保留本次检查，不由此报告失败。
            const reset = (paused = false) => {
                firstAt = undefined;
                frames = 0;
                videoFrames = 0;
                lastPresented = undefined;
                // A visible page held by a browser hole is polled slowly instead of on every frame.
                // 页面可见但被 browser hole 挂起时低频轮询，不逐帧空转。
                if (paused) setTimeout(() => requestAnimationFrame(onFrame), PRESENTED_POLL_MS);
                else requestAnimationFrame(onFrame);
            };
            const settle = () => {
                let shown = false;
                try { shown = drawable() && hasDecodedPixels(media); } catch {}
                if (shown) finish('media-presented');
                else reset();
            };
            // A short or slow loop still has to hand new video frames to the compositor during the window.
            // 短循环或低帧率视频也须在观察期内向合成器交付新帧。
            const onVideoFrame = (_now, metadata) => {
                if (!still()) return;
                if (metadata.presentedFrames !== lastPresented) {
                    if (lastPresented !== undefined) videoFrames++;
                    lastPresented = metadata.presentedFrames;
                }
                media.requestVideoFrameCallback(onVideoFrame);
            };
            // Hidden pages stop animation frames, so a suspended window simply resumes counting from zero.
            // 页面隐藏时动画帧暂停，恢复后从零重新计数。
            function onFrame(now) {
                if (!still()) return;
                if (suspended()) {
                    reset(true);
                    return;
                }
                if (!drawable()) {
                    reset();
                    return;
                }
                firstAt ??= now;
                frames++;
                if (now - firstAt >= PRESENTED_MS && frames >= PRESENTED_FRAMES && (!isVideo || videoFrames >= 2)) {
                    settle();
                    return;
                }
                requestAnimationFrame(onFrame);
            }
            if (!media) return;
            if (isVideo) media.requestVideoFrameCallback(onVideoFrame);
            requestAnimationFrame(onFrame);
        };
        if (wp.type === 'video') {
            const target = videoEl;
            if (!target || typeof target.requestVideoFrameCallback !== 'function') {
                finish('failed');
                return;
            }
            const hasLayer = () => drawableMedia(videoHost, target);
            const requestFrame = callback => target.requestVideoFrameCallback(callback);
            target.addEventListener('loadeddata', () => {
                if (active() && !suspended() && !hasLayer()) {
                    finish('failed');
                }
            }, { once: true });
            const decoded = () => {
                if (!active() || videoEl !== target) return;
                if (suspended()) {
                    presentationCheck = null;
                    return;
                }
                // Chromium can notify an early compositor frame before the selected media has current data.
                // Chromium 可能在所选媒体拿到当前帧数据前先回调合成器帧。
                if (target.readyState < 2 || !target.videoWidth || !target.videoHeight || target.currentSrc !== wp.videoUrl) {
                    requestFrame(decoded);
                    return;
                }
                try {
                    if (!hasLayer()) {
                        finish('failed');
                        return;
                    }
                    if (hasDecodedPixels(target)) {
                        finish('media-ready');
                        return;
                    }
                    requestFrame(decoded);
                } catch (error) {
                    if (error.name === 'InvalidStateError') requestFrame(decoded);
                    else finish('failed');
                }
            };
            requestFrame(decoded);
            return;
        }
        const image = imageEl;
        if (!image) {
            finish('failed');
            return;
        }
        image.decode().then(() => {
            requestAnimationFrame(() => requestAnimationFrame(() => {
                if (!active()) return;
                if (suspended()) {
                    presentationCheck = null;
                    return;
                }
                try {
                    const drawable = image === imageEl && image.currentSrc === wp.dataUrl && drawableMedia(imageHost, image);
                    finish(drawable && image.naturalWidth && image.naturalHeight && hasDecodedPixels(image) ? 'media-ready' : 'failed');
                } catch {
                    finish('failed');
                }
            }));
        }).catch(() => finish('failed'));
    }

    // A deliberate native shutdown keeps its last frame behind the incoming canvas until that canvas paints.
    // 主动收掉原生播放时，在下一块画布出画前保留最后一帧，避免最小化恢复时露出黑底。
    function dropPausedOriginal() {
        const paused = pausedOriginal;
        pausedOriginal = null;
        if (!paused) return false;
        paused.canvas.width = paused.canvas.height = 0;
        paused.host.remove();
        return true;
    }

    let originalSampleTimer = null;
    function stopOriginalSampler() {
        if (originalSampleTimer) {
            if (typeof clearInterval === 'function') clearInterval(originalSampleTimer);
            originalSampleTimer = null;
        }
    }
    function sampleOriginalCanvas() {
        try {
            if (!originalTarget?.drawn || document.hidden || browserHole()) return;
            const c = originalTarget.canvas;
            if (!c || !c.width || !c.height) return;
            const r = analyzeFrame(c, c.width, c.height);
            bus.emit('wallpaper:frame', {
                bins: r.bins,
                lum: r.lum,
                regions: r.regions,
                manualAccent: getManualAccent(originalTarget.wp),
                config: (originalTarget.wp && originalTarget.wp.config) || {},
                isVideoSample: true
            });
        } catch (e) {}
    }

    function clearOriginalWallpaper(operationId, nonce, options = {}) {
        const target = originalTarget;
        if (operationId !== undefined && (!target || operationId !== target.operationId || nonce !== target.nonce)) return;
        if (!options.keepPaused && !options.preserveDrawn) dropPausedOriginal();
        if (!target) return;
        if (typeof stopOriginalSampler === 'function') stopOriginalSampler();
        originalTarget = null;
        originalRun = null;
        if (options.preserveDrawn && target.drawn) {
            dropPausedOriginal();
            pausedOriginal = { canvas: target.canvas, host: target.host };
            target.host.setAttribute('data-ag-wallpaper-paused', '');
            return;
        }
        target.canvas.width = target.canvas.height = 0;
        target.host.remove();
        if (target.drawn && !options.keepPaused && !pausedOriginal) resumeVideo();
    }

    async function receiveOriginalTexture({ importedSharedTexture }, packet) {
        const target = originalTarget;
        try {
            if (!renderOriginalFrame(target, packet, importedSharedTexture, document.hidden || browserHole())) return;
            if (!target.drawn) {
                applyWallpaperLayerStyle(target.wp, target.canvas.style.filter);
                mountScrim();
                target.canvas.style.visibility = 'visible';
                target.drawn = true;
                target.host.setAttribute('data-ag-wallpaper-drawn', '');
                dropPausedOriginal();
                videoEl?.pause();
                confirmOriginalPresented(target);
                // Keep adaptive sampling isolated so sampler errors cannot reject an already-drawn frame.
                // 隔离自适应采样器，避免采样异常误拒已成功绘制的原版壁纸帧或破坏切片测试。
                try {
                    if (typeof sampleOriginalCanvas === 'function') sampleOriginalCanvas();
                    if (typeof stopOriginalSampler === 'function') stopOriginalSampler();
                    if (typeof setInterval === 'function' && typeof sampleOriginalCanvas === 'function') {
                        originalSampleTimer = setInterval(sampleOriginalCanvas, 2500);
                        if (originalSampleTimer && typeof originalSampleTimer.unref === 'function') originalSampleTimer.unref();
                    }
                } catch (e) {}
            }
        } catch (error) {
            if (target && originalTarget === target && packet?.operationId === target.operationId &&
                packet.nonce === target.nonce) rejectOriginalReceiver(target.operationId, target.nonce, error);
            else console.warn('[Antigravity] Original wallpaper frame could not be released:', error.name);
        }
    }

    // Receiving a frame is not display: the same canvas must stay drawable for a while, even when the scene is static.
    // 收到帧不等于出画：画布须持续可绘制一段时间，静态场景也一样。
    function confirmOriginalPresented(target) {
        // Only the newest run may continue, and this check resets instead of ever reporting a failure.
        // 只有最新一轮可以继续，且本检查只会重新计时，绝不报告失败。
        const run = {};
        originalRun = run;
        const still = () => originalRun === run && originalTarget === target && !target.presented;
        const suspended = () => document.hidden || !window.innerWidth || !window.innerHeight || browserHole();
        let firstAt;
        let frames = 0;
        const reset = (paused = false) => {
            firstAt = undefined;
            frames = 0;
            if (paused) setTimeout(() => requestAnimationFrame(onFrame), PRESENTED_POLL_MS);
            else requestAnimationFrame(onFrame);
        };
        const report = async () => {
            let accepted = false;
            try {
                accepted = await wallpaperIpc.invoke('antigravity:wallpaper-presentation', target.operationId, target.nonce,
                    'original-presented');
            } catch (error) {
                console.warn('[Antigravity] Original wallpaper presentation could not be confirmed:', error.name);
            }
            if (!still()) return;
            if (accepted) target.presented = true;
            else setTimeout(() => { if (still()) reset(); }, PRESENTED_POLL_MS);
        };
        function onFrame(now) {
            if (!still()) return;
            if (suspended()) {
                reset(true);
                return;
            }
            if (!target.canvas.width || !target.canvas.height || !drawableMedia(target.host, target.canvas)) {
                reset();
                return;
            }
            firstAt ??= now;
            frames++;
            if (now - firstAt >= PRESENTED_MS && frames >= PRESENTED_FRAMES) {
                report();
                return;
            }
            requestAnimationFrame(onFrame);
        }
        requestAnimationFrame(onFrame);
    }

    function updatePresentationVisibility() {
        // Hidden documents can suspend every frame callback before the next frame can reset its observations.
        // 文档隐藏时可能暂停所有帧回调，必须在事件中清除本轮观察。
        if (document.hidden || !window.innerWidth || !window.innerHeight || browserHole()) {
            presentationCheck = null;
            originalRun = null;
            return;
        }
        if (currentWp?.presentation) checkPresentation(currentWp);
        if (originalTarget?.drawn && !originalTarget.presented && !originalRun) {
            confirmOriginalPresented(originalTarget);
        }
    }

    function rejectOriginalReceiver(operationId, nonce, error) {
        clearOriginalWallpaper(operationId, nonce);
        console.warn('[Antigravity] Original wallpaper receiver unavailable:', error.name);
        wallpaperIpc.invoke('antigravity:wallpaper-presentation', operationId, nonce, 'failed')
            .catch(failure => console.warn('[Antigravity] Original wallpaper failure could not be reported:', failure.name));
    }

    function showOriginalWallpaper(wp, sharedTexture) {
        if (!wp.presentation) return;
        const { operationId, nonce } = wp.presentation;
        if (originalTarget?.operationId === operationId && originalTarget.nonce === nonce) return;
        clearOriginalWallpaper(undefined, undefined, { preserveDrawn: true, keepPaused: true });
        try {
            if (!originalTextureReceiverInstalled) {
                sharedTexture.setSharedTextureReceiver(receiveOriginalTexture);
                originalTextureReceiverInstalled = true;
            }
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 0;
            canvas.style.filter = wallpaperArtFilter(wp.config || {});
            canvas.style.visibility = 'hidden';
            // The scene is always opaque, so the canvas must never blend or premultiply with the page behind it.
            // 场景画面始终不透明，画布不得与其后的页面混合或预乘。
            const context = canvas.getContext('2d', { alpha: false });
            if (!context) throw new Error('Original wallpaper canvas is unavailable');
            const host = createMediaHost('ag-wallpaper-original', canvas);
            originalTarget = { wp, operationId, nonce, canvas, context, host, sequence: 0, drawn: false, presented: false };
            reportBrowserHole(wp);
            wallpaperIpc.invoke('antigravity:wallpaper-presentation', operationId, nonce, 'original-receiver-ready')
                .then(accepted => { if (!accepted) clearOriginalWallpaper(operationId, nonce); })
                .catch(error => rejectOriginalReceiver(operationId, nonce, error));
        } catch (error) {
            rejectOriginalReceiver(operationId, nonce, error);
        }
    }

    let lastAppliedWp = null;
    function clearWallpaper() {
        const hadWallpaper = currentWp || imageHost || videoHost || scrimHost || originalTarget || pausedOriginal;
        clearOriginalWallpaper();
        currentWp = lastAppliedWp = analyzeImage.last = presentationCheck = null;
        browserHoleObserver?.disconnect();
        browserHoleObserver = null;
        if (!hadWallpaper) return;
        unmountVideo();
        unmountImage();
        scrimHost?.remove();
        scrimHost = null;
        document.getElementById('antigravity-we-style')?.remove();
        bus.emit('wallpaper:frame', { reset: true, clear: true });
        bus.emit('wallpaper:effects', { rain: null });
    }

    function wallpaperArtFilter(cfg) {
        const blurVal = cfg.blur ? cfg.blur + 'px' : '0px';
        const contVal = typeof cfg.contrast === 'number' ? cfg.contrast : 105;
        const satVal = typeof cfg.saturate === 'number' ? cfg.saturate : 110;
        return 'brightness(var(--ag-wp-bright, .91)) contrast(' + contVal + '%) saturate(' + satVal + '%) blur(' + blurVal + ')';
    }

    function applyWallpaperLayerStyle(wp, artFilter) {
        let styleEl = document.getElementById('antigravity-we-style');
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'antigravity-we-style';
            const head = document.head || document.documentElement;
            if (head) {
                const acrylicEl = document.getElementById('antigravity-acrylic-theme');
                if (acrylicEl && acrylicEl.parentNode === head) {
                    head.insertBefore(styleEl, acrylicEl);
                } else {
                    head.appendChild(styleEl);
                }
            }
        }

        styleEl.textContent = [
            'html, body {',
            '  background-color: #05080a !important;',
            '  overflow: hidden !important;',
            '  width: 100% !important;',
            '  height: 100% !important;',
            '  margin: 0 !important;',
            '  padding: 0 !important;',
            '}',
            ...(${ctx.isV2} ? [] : ['body::before {',
            '  content: "" !important;',
            '  position: fixed !important;',
            '  inset: -10px !important;',
            '  z-index: 0 !important;',
            '  pointer-events: none !important;',
            wp.dataUrl ? '  background: url("' + wp.dataUrl + '") center / cover no-repeat !important;' : '  background: none !important;',
            '  filter: ' + artFilter + ' !important;',
            '}']),
            ...(${ctx.isV2} ? [] : ['body::after {',
            '  content: "" !important;',
            '  position: fixed !important;',
            '  inset: 0 !important;',
            '  z-index: 0 !important;',
            '  pointer-events: none !important;',
            '  background: ' + scrim + ' !important;',
            '}']),
            // The host's conversation fades use an opaque background token, even over a drawn original wallpaper.
            // 宿主的对话底部渐变使用不透明背景色，绘制原版壁纸后仍会遮住画面。
            'body:has(> #ag-wallpaper-original[data-ag-wallpaper-drawn]:not([data-ag-browser-hole]))',
            '  div.absolute.bottom-0.z-10.pointer-events-none:is(.left-4, .inset-x-4)[style*="linear-gradient(to top, var(--background), transparent)"] {',
            '  background-image: none !important;',
            '}',
            '#root {',
            '  position: relative !important;',
            '  z-index: 1 !important;',
            '  width: 100% !important;',
            '  height: 100% !important;',
            '  overflow: hidden !important;',
            '  background-color: transparent !important;',
            '}'
        ].join('\\n');
    }

    function applyWallpaper(wp, preparedVideo) {
        try {
            if (!wp || !(wp.dataUrl || wp.videoUrl)) return;
            const cfg = wp.config || {};
            if (cfg.enabled === false) return;
            reportBrowserHole(wp);

            const artFilter = wallpaperArtFilter(cfg);

            const video = wp.type === 'video' && wp.videoUrl;

            if (wp !== lastAppliedWp) {
                lastAppliedWp = wp;
                bus.emit('wallpaper:frame', { reset: true });
            }

            applyWallpaperLayerStyle(wp, artFilter);

            if (${ctx.isV2}) mountScrim();
            if (video) {
                if (wp.dataUrl) mountImage(wp, artFilter);
                else unmountImage();
                mountVideo(wp, artFilter, preparedVideo);
            } else {
                unmountVideo();
                const image = ${ctx.isV2} ? mountImage(wp, artFilter) : null;
                if ((!${ctx.isV2} || image) &&
                    (wp !== analyzeImage.last || !document.documentElement.style.getPropertyValue('--ag-glass-a'))) {
                    analyzeImage.last = wp;
                    analyzeImage(wp, image);
                }
                checkPresentation(wp);
            }

            bus.emit('wallpaper:effects', { rain: (wp.effects && wp.effects.rain) ? wp.effects.rain : null });
        } catch (e) {
            console.error('[Antigravity] Wallpaper Engine 渲染异常:', e.name);
        }
    }

    applyWallpaper(currentWp);
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => applyWallpaper(currentWp));
    }
    window.addEventListener('load', () => applyWallpaper(currentWp));
    setTimeout(() => applyWallpaper(currentWp), 100);
    setTimeout(() => applyWallpaper(currentWp), 500);

    if (${ctx.isV2} && process.isMainFrame) {
        const { ipcRenderer: ipc, sharedTexture } = require('electron');
        wallpaperIpc = ipc;
        let generation = 0;
        const discardPendingVideo = () => {
            const discarded = pendingVideo;
            pendingVideo = null;
            discarded?.discard();
            return Boolean(discarded?.startAt);
        };
        ipc.on('antigravity:wallpaper-video-revoked', () => {
            generation++;
            discardPendingVideo();
            stopVideo();
        });
        window.addEventListener('pagehide', () => clearOriginalWallpaper());
        ipc.on('antigravity:wallpaper-original-revoked', (_event, operationId, nonce, preserve) => {
            clearOriginalWallpaper(operationId, nonce, preserve === true ? { preserveDrawn: true } : undefined);
        });
        ipc.on('antigravity:wallpaper-unavailable', () => {
            generation++;
            discardPendingVideo();
            clearWallpaper();
        });
        const refresh = () => {
            if (document.readyState === 'loading' && !document.body) {
                document.addEventListener('DOMContentLoaded', refresh, { once: true });
                return;
            }
            const request = ++generation;
            ipc.invoke('antigravity:wallpaper-state').then(async wp => {
                if (request !== generation) return;
                if (wp?.type === 'original') {
                    // A host-away suspension keeps the frozen frame; the next restore asks for the real presentation again.
                    // 宿主离场挂起保留冻结帧；下一次恢复会重新请求真正的画面，这里不能清掉它。
                    if (wp.suspended) return;
                    if (discardPendingVideo()) resumeVideo();
                    showOriginalWallpaper(wp, sharedTexture);
                    return;
                }
                clearOriginalWallpaper();
                const sameLease = currentWp?.presentation?.nonce &&
                    currentWp.presentation.nonce === wp?.presentation?.nonce;
                if (sameLease || !wp) {
                    if (discardPendingVideo() && wp) resumeVideo();
                    if (!wp) clearWallpaper();
                    return;
                }
                let preparedVideo;
                const sameVideo = videoEl && wp.videoPlaybackId && wp.videoPlaybackId === currentWp?.videoPlaybackId &&
                    wp.videoUrl !== videoEl.getAttribute('src');
                const startAt = !wp.presentation && sameVideo && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
                if (wp.type === 'video' && wp.videoUrl && (wp.presentation || startAt > 0)) {
                    if (pendingVideo?.nonce !== wp.presentation?.nonce || pendingVideo?.url !== wp.videoUrl) {
                        const wasSeeking = discardPendingVideo();
                        if (startAt) videoEl.pause();
                        else if (wasSeeking) resumeVideo();
                        pendingVideo = stageVideo(wp, startAt);
                        observeBrowserHole();
                        reportBrowserHole(wp);
                    }
                    const candidate = pendingVideo;
                    preparedVideo = await candidate.ready;
                    if (request !== generation || candidate !== pendingVideo) return;
                    pendingVideo = null;
                    if (!preparedVideo || !hasCurrentVideoData(preparedVideo, wp.videoUrl, candidate.startAt)) {
                        candidate.discard();
                        if (wp.presentation) {
                            const { operationId, nonce } = wp.presentation;
                            await ipc.invoke('antigravity:wallpaper-presentation', operationId, nonce, 'failed');
                        } else {
                            resumeVideo();
                            console.warn('[Antigravity] Wallpaper video could not resume at its previous position.');
                        }
                        return;
                    }
                } else if (discardPendingVideo()) {
                    resumeVideo();
                }
                if (wp.presentation && wp.type === 'image') {
                    const image = new Image();
                    image.src = wp.dataUrl;
                    try {
                        await image.decode();
                    } catch {
                        if (request === generation) {
                            const { operationId, nonce } = wp.presentation;
                            await ipc.invoke('antigravity:wallpaper-presentation', operationId, nonce, 'failed');
                        }
                        return;
                    }
                    if (request !== generation) return;
                }
                presentationCheck = null;
                currentWp = wp;
                applyWallpaper(currentWp, preparedVideo);
            }).catch(error => console.warn('[Antigravity] Wallpaper Engine 状态不可用:', error.name));
        };
        const retryVisible = () => { if (currentWp?.presentation) checkPresentation(currentWp); };
        document.addEventListener('visibilitychange', updatePresentationVisibility);
        window.addEventListener('focus', retryVisible);
        window.addEventListener('resize', updatePresentationVisibility);
        ipc.on('antigravity:wallpaper-recheck', retryVisible);
        ipc.on('antigravity:wallpaper-refresh', refresh);
        refresh();
    }
`;
    }
};
