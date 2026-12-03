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
        const opts = {
            defaultStyle: cfg.defaultStyle || 'liquid-glass',
            defaultMotion: cfg.defaultMotion || 'fluid',
            showSwitcher: cfg.showSwitcher !== false,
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
    }
};
