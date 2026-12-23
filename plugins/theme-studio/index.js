'use strict';

const fs = require('fs');
const path = require('path');

module.exports = {
    getStyles(ctx) {
        const cssPath = path.join(__dirname, 'studio.css');
        const css = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : '';
        return {
            id: 'antigravity-modern-ui-studio',
            layerOrder: 25,
            css
        };
    },

    getPreloadRuntime(ctx) {
        const runtimePath = path.join(__dirname, 'studio_runtime.js');
        const runtimeSrc = fs.existsSync(runtimePath) ? fs.readFileSync(runtimePath, 'utf8') : '';
        const cfg = ctx.pluginConfig || {};
        const i18nCfg = ctx && ctx.allConfigs && ctx.allConfigs['i18n-zh'];
        const locale = i18nCfg && (i18nCfg.locale === 'zh-TW' || i18nCfg.locale === 'zh-CN')
            ? i18nCfg.locale
            : (ctx && ((ctx.cliFlags && ctx.cliFlags.NO_I18N) || (ctx.allConfigs && !i18nCfg)) ? 'en' : 'zh-CN');
        const opts = {
            defaultStyle: cfg.defaultStyle || 'liquid-glass',
            defaultMotion: cfg.defaultMotion || 'fluid',
            showSwitcher: Boolean(cfg.showSwitcher),
            composerWeather: cfg.composerWeather || 'frost-storm',
            locale,
            initialWallpaper: false
        };
        return `
    const __agStudioMod = { exports: {} };
    (function(module, exports) {
${runtimeSrc}
    })(__agStudioMod, __agStudioMod.exports);
    if (typeof __agStudioMod.exports === 'function') {
        __agStudioMod.exports({ ...${JSON.stringify(opts)}, bus });
    }
`;
    },

    patchMain(ctx) {
        const cfg = (ctx && ctx.pluginConfig) || {};
        if (cfg.bootSplash === false) return;
        const distDir = ctx && ctx.distDir;
        if (!distDir) return;
        const loadingPath = path.join(distDir, 'loadingOverlay.js');
        if (!fs.existsSync(loadingPath)) return;

        let src = fs.readFileSync(loadingPath, 'utf8');
        if (src.includes('ag-boot-halo')) return;

        const haloCss = [
            '/* AG_BOOT_HALO_START */',
            '.ag-boot-halo{position:relative;width:144px;height:144px;display:flex;align-items:center;justify-content:center;}',
            '.ag-halo-glow{position:absolute;inset:-18px;border-radius:50%;background:radial-gradient(circle,currentColor 0%,transparent 68%);opacity:0.14;animation:agHaloPulse 3.2s ease-in-out infinite;pointer-events:none;}',
            '.ag-orbit-outer,.ag-orbit-inner{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}',
            '.ag-orbit-outer{animation:agOrbitCw 11s linear infinite;opacity:0.55;}',
            '.ag-orbit-inner{inset:14px;width:calc(100% - 28px);height:calc(100% - 28px);animation:agOrbitCcw 7.5s linear infinite;opacity:0.42;}',
            '@keyframes agOrbitCw{to{transform:rotate(360deg);}}',
            '@keyframes agOrbitCcw{to{transform:rotate(-360deg);}}',
            '@keyframes agHaloPulse{0%,100%{opacity:0.10;transform:scale(0.94);}50%{opacity:0.22;transform:scale(1.06);}}'
        ].join('');

        const orbitSvgs = [
            '<div class="ag-halo-glow"></div>',
            '<svg class="ag-orbit-outer" viewBox="0 0 180 180" fill="none" aria-hidden="true">',
            '<defs><linearGradient id="agOrbitGradA" x1="0%" y1="0%" x2="100%" y2="100%">',
            '<stop offset="0%" stop-color="currentColor" stop-opacity="0.85"/>',
            '<stop offset="55%" stop-color="currentColor" stop-opacity="0.15"/>',
            '<stop offset="100%" stop-color="currentColor" stop-opacity="0"/>',
            '</linearGradient></defs>',
            '<circle cx="90" cy="90" r="82" stroke="url(#agOrbitGradA)" stroke-width="1.4" stroke-dasharray="180 110" stroke-linecap="round"/>',
            '</svg>',
            '<svg class="ag-orbit-inner" viewBox="0 0 180 180" fill="none" aria-hidden="true">',
            '<circle cx="90" cy="90" r="76" stroke="currentColor" stroke-width="1" stroke-dasharray="60 95" stroke-linecap="round" opacity="0.7"/>',
            '</svg>'
        ].join('');

        const isDoubleQuotedInline = /return\s+"<html>/.test(src);
        const esc = (s) => (isDoubleQuotedInline ? s.replace(/"/g, '\\"') : s);

        let updated = src;
        if (updated.includes('${controls.style}')) {
            updated = updated.replace('${controls.style}', `${haloCss}\${controls.style}`);
        } else if (updated.includes('</style>')) {
            updated = updated.replace('</style>', `${esc(haloCss)}</style>`);
        } else if (updated.includes('<body>')) {
            updated = updated.replace('<body>', `<style>${esc(haloCss)}</style><body>`);
        }

        const logoSvgRe = /<svg\b[^>]*\bclass\s*=\s*(?:\\?"logo\\?"|\\?'logo\\?')[^>]*>[\s\S]*?<\/svg>/;
        if (!logoSvgRe.test(updated)) return;
        updated = updated.replace(logoSvgRe, (match) => {
            return `${esc('<div class="ag-boot-halo">')}${esc(orbitSvgs)}${match}${esc('</div>')}`;
        });

        if (updated !== src) {
            fs.writeFileSync(loadingPath, updated, 'utf8');
            console.log('[theme-studio] 已注入冷启动引力光环动画 (loadingOverlay.js)');
        }
    }
};
