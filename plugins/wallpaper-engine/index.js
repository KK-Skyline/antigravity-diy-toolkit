'use strict';

const fs = require('fs');
const path = require('path');

const SIGNATURE_START = "/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */";
const SIGNATURE_END = "/* --- ANTIGRAVITY CHINESE LOCALIZATION END --- */";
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
        '    linear-gradient(180deg, rgb(0 0 0 / calc(var(--ag-scrim, .34) * .94)) 0, rgb(0 0 0 / calc(var(--ag-scrim, .34) * .41)) 60px, transparent 140px),',
        '    linear-gradient(0deg, rgb(0 0 0 / calc(var(--ag-scrim, .34) * 1.24)) 0, transparent 240px),',
        '    linear-gradient(90deg, rgb(0 0 0 / calc(var(--ag-scrim, .34) * .88)) 0, transparent 380px) !important;',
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

        const weReader = require(path.join(ctx.rootDir, 'wallpaper_engine_reader'));
        const { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, localFile, readLocalFile } = require('../../core/wallpaper_paths');
        const safeMedia = (wallpaper, file, extensions) => wallpaper?.dir && file
            ? localFile(wallpaper.dir, path.relative(wallpaper.dir, file), extensions) : null;
        const prepScript = path.join(ctx.rootDir, 'prepare_hd_wallpaper.py');
        const selected = ctx.shared.selectedResource;
        const readWallpaper = () => {
            if (!selected) return weReader.getActiveWallpaper(userCfg.monitor, userCfg.workshopId);
            const exact = weReader.getWallpaperForSelection(selected);
            if (!exact) throw new Error('RESOURCE_CHANGED');
            return exact;
        };
        let wp = readWallpaper();
        if (ctx.hostHelpers?.runPrepareHdWallpaper && userCfg.workshopId && fs.existsSync(prepScript)) {
            try {
                ctx.hostHelpers.runPrepareHdWallpaper(prepScript, userCfg, selected ? wp.dir : undefined);
            } catch (error) {
                console.warn('[壁纸引擎] 高清封面处理失败:', error.code || error.name);
            }
            wp = readWallpaper();
        }
        let poster = safeMedia(wp, wp?.mediaPath, IMAGE_EXTENSIONS);
        let video = safeMedia(wp, wp?.videoPath, VIDEO_EXTENSIONS);
        let lastGood = ctx.shared.wallpaperPrevious?.lastGood;
        let lastGoodResource = ctx.shared.wallpaperPrevious?.lastGoodResource ?? null;
        let mediaSelection = selected;
        if (wp && !video && isLowResThumbnail(poster)) {
            if (!lastGood && (ctx.shared.firstWallpaperInstall || !stored)) {
                const previous = state.readLegacyLastGood(ctx.rootDir);
                if (typeof previous?.workshopId === 'string' && /^\d{1,20}$/.test(previous.workshopId)) lastGood = previous.workshopId;
            }
            console.warn('[壁纸引擎] 所选壁纸暂无完整视频或高清原画，本次不使用低清素材。');
            const fallback = lastGoodResource === null ? lastGood && weReader.getWallpaperById(lastGood)
                : lastGoodResource.id === lastGood && weReader.getWallpaperForSelection(lastGoodResource);
            const fallbackPoster = safeMedia(fallback, fallback?.mediaPath, IMAGE_EXTENSIONS);
            const fallbackVideo = safeMedia(fallback, fallback?.videoPath, VIDEO_EXTENSIONS);
            if (fallbackPoster || fallbackVideo) {
                console.warn('[壁纸引擎] 继续使用上一张正常的壁纸。');
                wp = fallback;
                mediaSelection = lastGoodResource;
                poster = fallbackPoster;
                video = fallbackVideo;
            }
        } else if (userCfg.workshopId && (poster || video)) {
            lastGood = userCfg.workshopId;
            if (selected) {
                lastGoodResource = { id: selected.id, dir: selected.dir, resourceId: selected.resourceId };
            } else if (lastGoodResource?.id !== lastGood || lastGoodResource.dir !== wp.dir) {
                lastGoodResource = null;
            }
        }
        if (!poster && !video) return;

        const effects = wp.dir && wp.type !== 'video' ? detectSceneEffects(wp.dir) : {};
        if (ctx.isV2) {
            ctx.shared.wallpaperMedia = {
                dir: wp.dir,
                poster: poster ? path.relative(wp.dir, poster.path) : null,
                video: video ? path.relative(wp.dir, video.path) : null,
                selectedId: userCfg.workshopId,
                ...(mediaSelection && wp.dir === mediaSelection.dir ? { resourceId: mediaSelection.resourceId } : {}),
                effects, lastGood
            };
            ctx.shared.wallpaperLastGoodResource = lastGoodResource;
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
        const videoModulePath = path.join(ctx.distDir, 'agWallpaperVideo.js');
        if (fs.existsSync(mainPath)) {
            const root = path.resolve(__dirname, '../..');
            fs.copyFileSync(path.join(__dirname, 'main.js'), videoModulePath);
            fs.copyFileSync(path.join(root, 'core/wallpaper_paths.js'), path.join(ctx.distDir, 'agWallpaperPaths.js'));
            fs.copyFileSync(path.join(root, 'core/wallpaper_state.js'), path.join(ctx.distDir, 'agWallpaperState.js'));
            fs.copyFileSync(path.join(root, 'core/hub_session.js'), path.join(ctx.distDir, 'agWallpaperHubSession.js'));
            fs.copyFileSync(path.join(root, 'core/file_identity.js'), path.join(ctx.distDir, 'file_identity.js'));
            const mainContent = fs.readFileSync(mainPath, 'utf-8');
            if (!mainContent.includes("require('./agWallpaperVideo')")) {
                fs.writeFileSync(mainPath, mainContent + "\n" + SIGNATURE_START + "\ntry { require('./agWallpaperVideo'); } catch (e) { console.error('[Antigravity] 视频壁纸服务加载失败:', e.code || e.name); }\n" + SIGNATURE_END + "\n", 'utf-8');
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

    function rgb2hsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
        if (mx === mn) return [0, 0, l];
        const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
        const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return [h * 60, s, l];
    }

    function analyzeFrame(src, sw, sh) {
        const w = 120, h = Math.max(1, Math.round(120 * sh / sw));
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const ctx2d = cv.getContext('2d', { willReadFrequently: true });
        ctx2d.drawImage(src, 0, 0, w, h);
        const d = ctx2d.getImageData(0, 0, w, h).data;
        const bins = [];
        for (let i = 0; i < 36; i++) bins.push({ w: 0, r: 0, g: 0, b: 0 });
        let lumSum = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
            lumSum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; n++;
            const hsl = rgb2hsl(d[i], d[i + 1], d[i + 2]);
            if (hsl[1] < 0.18 || hsl[2] < 0.1 || hsl[2] > 0.93) continue;
            const wt = hsl[1] * hsl[1] * (1 - Math.abs(hsl[2] - 0.5) * 1.3);
            if (wt <= 0) continue;
            const bn = bins[Math.floor(hsl[0] / 10) % 36];
            bn.w += wt; bn.r += d[i] * wt; bn.g += d[i + 1] * wt; bn.b += d[i + 2] * wt;
        }
        return { bins: bins, lum: n ? lumSum / n : 0 };
    }

    function getManualAccent(wp) {
        const m = wp && wp.config && wp.config.accent;
        return (typeof m === 'string' && /^#[0-9a-f]{6}$/i.test(m)) ? m : null;
    }

    function analyzeImage(wp) {
        try {
            const manual = getManualAccent(wp);
            if (manual) {
                bus.emit('wallpaper:frame', { bins: null, lum: null, manualAccent: manual, config: wp.config || {}, isVideoSample: false });
            }
            if (!wp.dataUrl) return;
            const img = new Image();
            img.onload = () => {
                try {
                    const r = analyzeFrame(img, img.naturalWidth, img.naturalHeight);
                    bus.emit('wallpaper:frame', { bins: r.bins, lum: r.lum, manualAccent: manual, config: wp.config || {}, isVideoSample: false });
                } catch (e) { console.warn('[Antigravity] 壁纸分析失败，使用默认参数:', e); }
            };
            img.src = wp.dataUrl;
        } catch (e) {}
    }

    let videoEl = null, videoHost = null, sampleTimer = null;
    const resumeVideo = () => {
        if (videoEl && !document.hidden && videoEl.paused) videoEl.play().catch(() => {});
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
            if (!videoEl || videoEl.readyState < 2 || document.hidden || !videoEl.videoWidth) return;
            const r = analyzeFrame(videoEl, videoEl.videoWidth, videoEl.videoHeight);
            bus.emit('wallpaper:frame', {
                bins: r.bins,
                lum: r.lum,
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
        if (currentWp?.videoUrl) currentWp = { ...currentWp, type: 'image', videoUrl: null };
        unmountVideo();
        applyWallpaper(currentWp);
    }
    function mountVideo(wp, filter) {
        if (!document.body) {
            document.addEventListener('DOMContentLoaded', () => mountVideo(wp, filter), { once: true });
            return;
        }
        if (videoEl && !videoEl.isConnected) unmountVideo();
        if (!videoEl) {
            videoEl = document.createElement('video');
            videoEl.muted = true; videoEl.loop = true; videoEl.autoplay = true; videoEl.playsInline = true;
            videoEl.crossOrigin = 'anonymous';
            videoHost = document.createElement('div');
            videoHost.id = 'ag-wallpaper-video';
            videoHost.setAttribute('aria-hidden', 'true');
            videoHost.attachShadow({ mode: 'closed' }).appendChild(videoEl);
            document.body.insertBefore(videoHost, document.body.firstChild);
            for (const name of ['loadedmetadata', 'timeupdate', 'playing', 'pause']) videoEl.addEventListener(name, updateVideoStatus);
            videoEl.addEventListener('error', () => { if (videoEl) stopVideo(); });
            document.addEventListener('visibilitychange', resumeVideo);
            window.addEventListener('focus', resumeVideo);
            sampleTimer = setInterval(sampleVideo, 2500);
        }
        videoEl.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:cover;z-index:0;filter:' + filter + ';';
        if (videoEl.getAttribute('src') !== wp.videoUrl) {
            const manual = getManualAccent(wp);
            bus.emit('wallpaper:frame', { bins: null, lum: null, manualAccent: manual, config: wp.config || {}, isVideoSample: true, reset: true });
            videoEl.src = wp.videoUrl;
            videoEl.play().catch(() => {});
        }
    }

    let lastAppliedWp = null;
    function applyWallpaper(wp) {
        try {
            if (!wp || !(wp.dataUrl || wp.videoUrl)) return;
            const cfg = wp.config || {};
            if (cfg.enabled === false) return;

            if (wp !== lastAppliedWp) {
                lastAppliedWp = wp;
                bus.emit('wallpaper:frame', { reset: true });
            }

            const blurVal = cfg.blur ? cfg.blur + 'px' : '0px';
            const contVal = typeof cfg.contrast === 'number' ? cfg.contrast : 105;
            const satVal = typeof cfg.saturate === 'number' ? cfg.saturate : 110;
            const artFilter = 'brightness(var(--ag-wp-bright, .91)) contrast(' + contVal + '%) saturate(' + satVal + '%) blur(' + blurVal + ')';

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
                'body::before {',
                '  content: "" !important;',
                '  position: fixed !important;',
                '  inset: -10px !important;',
                '  z-index: 0 !important;',
                '  pointer-events: none !important;',
                wp.dataUrl ? '  background: url("' + wp.dataUrl + '") center / cover no-repeat !important;' : '  background: none !important;',
                '  filter: ' + artFilter + ' !important;',
                '}',
                'body::after {',
                '  content: "" !important;',
                '  position: fixed !important;',
                '  inset: 0 !important;',
                '  z-index: 0 !important;',
                '  pointer-events: none !important;',
                '  background:',
                '    linear-gradient(180deg, rgb(0 0 0 / calc(var(--ag-scrim, .34) * .94)) 0, rgb(0 0 0 / calc(var(--ag-scrim, .34) * .41)) 60px, transparent 140px),',
                '    linear-gradient(0deg, rgb(0 0 0 / calc(var(--ag-scrim, .34) * 1.24)) 0, transparent 240px),',
                '    linear-gradient(90deg, rgb(0 0 0 / calc(var(--ag-scrim, .34) * .88)) 0, transparent 380px) !important;',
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

            if (wp.type === 'video' && wp.videoUrl) {
                mountVideo(wp, artFilter);
            } else {
                unmountVideo();
                if (wp !== analyzeImage.last || !document.documentElement.style.getPropertyValue('--ag-glass-a')) {
                    analyzeImage.last = wp;
                    analyzeImage(wp);
                }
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
        const ipc = require('electron').ipcRenderer;
        ipc.on('antigravity:wallpaper-video-revoked', stopVideo);
        ipc.invoke('antigravity:wallpaper-state').then(wp => {
            currentWp = wp;
            applyWallpaper(currentWp);
        }).catch(error => console.warn('[Antigravity] Wallpaper Engine 状态不可用:', error.name));
    }
`;
    }
};
