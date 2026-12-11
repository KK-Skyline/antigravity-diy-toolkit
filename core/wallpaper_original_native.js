'use strict';

const os = require('node:os');
const path = require('node:path');

const CAPTURE_SOURCE = 'wallpaper_original_capture.node';
const PREVIEW_WIDTH = 512;
const PREVIEW_HEIGHT = 360;
const WITNESS_TIMEOUT_MS = 4000;

// The native admission only accepts whole physical pixels, so every Electron rectangle is scaled first.
// 原生准入只接受物理整数像素，所以先把 Electron 的矩形统一换算成物理像素。
function physicalRect(rect, scale) {
    if (!rect || typeof rect !== 'object') return null;
    const left = Number.isInteger(rect.x) ? rect.x : rect.left;
    const top = Number.isInteger(rect.y) ? rect.y : rect.top;
    const right = Number.isInteger(rect.width) ? left + rect.width : rect.right;
    const bottom = Number.isInteger(rect.height) ? top + rect.height : rect.bottom;
    if (![left, top, right, bottom].every(Number.isInteger)) return null;
    // Rounded edges stay inside the reported area so a scaled display can never widen the reservation.
    // 边界向下取整，避免缩放的显示器把预留区撑出可用区域。
    const physical = {
        left: Math.round(left * scale), top: Math.round(top * scale),
        right: Math.floor(right * scale), bottom: Math.floor(bottom * scale)
    };
    if (physical.right <= physical.left || physical.bottom <= physical.top) return null;
    return physical;
}

function overlaps(left, right) {
    return left.left < right.right && right.left < left.right && left.top < right.bottom && right.top < left.bottom;
}

function usableRect(rect) {
    return Boolean(rect) && Number.isSafeInteger(rect.left) && Number.isSafeInteger(rect.top) &&
        Number.isSafeInteger(rect.right) && Number.isSafeInteger(rect.bottom) &&
        rect.right > rect.left && rect.bottom > rect.top;
}

// Corner preference keeps the reservation away from menus, docks and the window that opened the preview.
// 角点顺序保证预留区尽量避开菜单、任务栏和打开预览的窗口。
function selectReservedArea(workArea, obstacles) {
    if (!workArea || typeof workArea !== 'object') return null;
    const area = { left: workArea.left, top: workArea.top, right: workArea.right, bottom: workArea.bottom };
    if (![area.left, area.top, area.right, area.bottom].every(value => Number.isSafeInteger(value))) return null;
    if (area.right - area.left < PREVIEW_WIDTH || area.bottom - area.top < PREVIEW_HEIGHT) return null;
    const blocked = Array.isArray(obstacles) ? obstacles : [];
    // An unreadable obstacle is not proof that the corner is free.
    // 读不出几何的障碍物不能当作该角空闲的证据。
    if (!blocked.every(usableRect)) return null;
    const corners = [
        [area.right - PREVIEW_WIDTH, area.bottom - PREVIEW_HEIGHT],
        [area.left, area.bottom - PREVIEW_HEIGHT],
        [area.right - PREVIEW_WIDTH, area.top],
        [area.left, area.top]
    ];
    for (const [left, top] of corners) {
        const candidate = { left, top, right: left + PREVIEW_WIDTH, bottom: top + PREVIEW_HEIGHT };
        if (!blocked.some(rect => overlaps(rect, candidate))) return Object.freeze(candidate);
    }
    return null;
}

function accountName() {
    try {
        const name = os.userInfo().username;
        return typeof name === 'string' ? name : '';
    } catch {
        return '';
    }
}

function visibleWindows(BrowserWindow, scale) {
    const windows = BrowserWindow.getAllWindows();
    if (!Array.isArray(windows)) return [null];
    return windows
        .filter(window => window && !window.isDestroyed() && window.isVisible())
        .map(window => physicalRect(window.getBounds(), scale));
}

// The desktop facts are read from the live process, never from a cached surface size.
// 桌面事实来自当前进程，而不是缓存的画面尺寸。
async function desktopAdmission({ signal } = {}) {
    signal?.throwIfAborted();
    const { screen, BrowserWindow } = require('electron');
    const primary = screen.getPrimaryDisplay();
    const scale = Number(primary?.scaleFactor) > 0 ? Number(primary.scaleFactor) : 1;
    const workArea = physicalRect(primary?.workArea, scale);
    const reserved = workArea ? selectReservedArea(workArea, visibleWindows(BrowserWindow, scale)) : null;
    return { account: accountName(), displays: screen.getAllDisplays().length, reserved };
}

function witnessOptions() {
    return {
        show: false, focusable: false, width: 160, height: 120,
        webPreferences: {
            contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false,
            offscreen: { useSharedTexture: true }
        }
    };
}

// A hidden offscreen window is the only source of a texture this process actually produced.
// 隐藏的离屏窗口是本进程唯一能自己产出的纹理来源。
function receiverWitness(addon, signal) {
    return new Promise((resolve, reject) => {
        const { BrowserWindow } = require('electron');
        signal?.throwIfAborted();
        let settled = false;
        let tick = 0;
        let timer;
        const witness = new BrowserWindow(witnessOptions());
        const pulse = setInterval(() => {
            if (settled || witness.isDestroyed()) return;
            witness.setBackgroundColor(tick++ % 2 === 0 ? '#101010' : '#e8e8e8');
            witness.webContents.invalidate();
        }, 80);
        const onAbort = () => finish(signal.reason ?? new Error('Original preview receiving GPU was aborted'));
        const settle = () => {
            settled = true;
            clearInterval(pulse);
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            if (!witness.isDestroyed()) witness.destroy();
        };
        function finish(error, adapter) {
            if (settled) return;
            settle();
            if (error) reject(error);
            else resolve(adapter);
        }
        timer = setTimeout(() => finish(new Error('Original preview receiving GPU timed out')), WITNESS_TIMEOUT_MS);
        signal?.addEventListener('abort', onAbort, { once: true });
        witness.webContents.on('paint', event => event.texture?.release());
        witness.webContents.prependListener('paint', event => {
            const info = event.texture?.textureInfo;
            if (settled || info?.widgetType !== 'frame') return;
            try {
                const adapter = addon.textureAdapter(info.handle.ntHandle);
                if (adapter) finish(null, adapter);
            } catch (error) {
                finish(error);
            }
        });
        witness.loadURL('data:text/html;charset=utf-8,%3Chtml%3E%3Ctitle%3EOriginal%20preview%20witness%3C/title%3E%3C/html%3E')
            .then(() => {
                if (settled) return;
                witness.webContents.startPainting();
                witness.webContents.setFrameRate(15);
            }, error => finish(error));
    });
}

function loadCapture() {
    let addon;
    try {
        addon = require(path.join(__dirname, CAPTURE_SOURCE));
    } catch (error) {
        throw new Error('Original wallpaper native capture is unavailable', { cause: error });
    }
    if (typeof addon?.begin !== 'function' || typeof addon.enumerateAdapters !== 'function' ||
        typeof addon.ownsWindow !== 'function' || typeof addon.textureAdapter !== 'function') {
        throw new Error('Original wallpaper native capture is unavailable');
    }
    return addon;
}

// Binding a workbench window is not enough: the same process must also own the receiving GPU texture.
// 只绑定工作台窗口不够：同一进程还必须能自证接收帧的 GPU 纹理。
function createForWindow({ app, window } = {}) {
    if (!app || !window) throw new Error('Original wallpaper native capture requires the running app and window');
    const addon = loadCapture();
    const { createWindowsPreviewDriver } = require('./wallpaper_original_windows');
    return createWindowsPreviewDriver(addon, app, window, desktopAdmission, signal => receiverWitness(addon, signal));
}

module.exports = { createForWindow, desktopAdmission, receiverWitness, selectReservedArea };
