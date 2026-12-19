'use strict';

const fs = require('fs');
const path = require('path');

module.exports = {
    getStyles() {
        const css = fs.readFileSync(path.join(__dirname, 'readability.css'), 'utf8');
        return { id: 'antigravity-readability-control', layerOrder: 35, css };
    },

    getPreloadRuntime() {
        const runtimeSrc = fs.readFileSync(path.join(__dirname, 'readability_runtime.js'), 'utf8');
        return `
    const __agReadabilityMod = { exports: {} };
    (function(module, exports) {
${runtimeSrc}
    })(__agReadabilityMod, __agReadabilityMod.exports);
    if (__agReadabilityMod.exports && typeof __agReadabilityMod.exports.initReadabilityControl === 'function') {
        __agReadabilityMod.exports.initReadabilityControl({ bus });
    }
`;
    }
};
