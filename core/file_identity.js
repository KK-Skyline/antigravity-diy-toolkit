'use strict';

function sameFileIdentity(visible, opened) {
    if (opened.ino === 0n || visible.ino !== opened.ino) return false;
    // Node 22.12 on Windows reports zero for the volume ID in path-based stat calls.
    // Windows 上的 Node 22.12 对基于路径的 stat 调用返回零卷标识。
    if (process.platform === 'win32' && visible.dev === 0n) return visible.birthtimeNs === opened.birthtimeNs;
    return visible.dev === opened.dev;
}

module.exports = { sameFileIdentity };
