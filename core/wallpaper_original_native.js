'use strict';

const os = require('node:os');
const path = require('node:path');

const { ORIGINAL_CAPTURE_BINARY } = require('./wallpaper_deployment');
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

function usableRect(rect) {
    return Boolean(rect) && Number.isSafeInteger(rect.left) && Number.isSafeInteger(rect.top) &&
        Number.isSafeInteger(rect.right) && Number.isSafeInteger(rect.bottom) &&
        rect.right > rect.left && rect.bottom > rect.top;
}

// The host sits beneath the workbench, so the reservation is the corner the workbench covers; other windows may overlap it.
// 宿主藏在工作台正下方，预留区取工作台自身覆盖的右下角，其他窗口可以与它重叠。
function selectReservedArea(workArea, workbench) {
    if (!workArea || typeof workArea !== 'object' || !usableRect(workbench)) return null;
    const area = { left: workArea.left, top: workArea.top, right: workArea.right, bottom: workArea.bottom };
    if (![area.left, area.top, area.right, area.bottom].every(value => Number.isSafeInteger(value))) return null;
    const right = Math.min(area.right, workbench.right);
    const bottom = Math.min(area.bottom, workbench.bottom);
    if (right - Math.max(area.left, workbench.left) < PREVIEW_WIDTH ||
        bottom - Math.max(area.top, workbench.top) < PREVIEW_HEIGHT) return null;
    return Object.freeze({ left: right - PREVIEW_WIDTH, top: bottom - PREVIEW_HEIGHT, right, bottom });
}

function accountName() {
    try {
        const name = os.userInfo().username;
        return typeof name === 'string' ? name : '';
    } catch {
        return '';
    }
}

// A workbench that is hidden, minimized or gone has no frame the host could sit beneath.
// 隐藏、最小化或已销毁的工作台没有可供宿主藏在其下的外框。
function workbenchRect(window, scale) {
    if (!window || window.isDestroyed?.() || window.isVisible?.() !== true || window.isMinimized?.()) return null;
    return physicalRect(window.getBounds(), scale);
}

// The desktop facts are read from the live process, never from a cached surface size.
// 桌面事实来自当前进程，而不是缓存的画面尺寸。
async function desktopAdmission({ signal, window } = {}) {
    signal?.throwIfAborted();
    const { screen } = require('electron');
    const primary = screen.getPrimaryDisplay();
    const scale = Number(primary?.scaleFactor) > 0 ? Number(primary.scaleFactor) : 1;
    const workArea = physicalRect(primary?.workArea, scale);
    const workbench = workbenchRect(window, scale);
    const reserved = workArea ? selectReservedArea(workArea, workbench) : null;
    const admission = { account: accountName(), displays: screen.getAllDisplays().length, reserved };
    if (!reserved) admission.reservedReason = reservedFailure(workArea, workbench);
    return admission;
}

// Only a category leaves this function, never window geometry.
// 只输出失败类别，不输出窗口几何。
function reservedFailure(workArea, workbench) {
    if (!workArea || workArea.right - workArea.left < PREVIEW_WIDTH || workArea.bottom - workArea.top < PREVIEW_HEIGHT) {
        return 'WORK_AREA';
    }
    return usableRect(workbench) ? 'WORKBENCH_SMALL' : 'WORKBENCH_HIDDEN';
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
        const onAbort = () => finish(signal.reason ?? Object.assign(new Error('Original preview receiving GPU was aborted'),
            { code: 'ORIGINAL_ADMISSION_GPU_WITNESS_ABORTED' }));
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
        timer = setTimeout(() => finish(Object.assign(new Error('Original preview receiving GPU timed out'),
            { code: 'ORIGINAL_ADMISSION_GPU_WITNESS_TIMEOUT' })), WITNESS_TIMEOUT_MS);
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
        addon = require(path.join(__dirname, ORIGINAL_CAPTURE_BINARY));
    } catch (error) {
        throw Object.assign(new Error('Original wallpaper native capture is unavailable', { cause: error }),
            { code: 'ORIGINAL_CAPTURE_UNAVAILABLE' });
    }
    if (typeof addon?.begin !== 'function' || typeof addon.enumerateAdapters !== 'function' ||
        typeof addon.ownsWindow !== 'function' || typeof addon.textureAdapter !== 'function') {
        throw Object.assign(new Error('Original wallpaper native capture is unavailable'),
            { code: 'ORIGINAL_CAPTURE_UNAVAILABLE' });
    }
    return addon;
}

// Binding a workbench window is not enough: the same process must also own the receiving GPU texture.
// 只绑定工作台窗口不够：同一进程还必须能自证接收帧的 GPU 纹理。
function createForWindow({ app, window } = {}) {
    if (!app || !window) {
        throw Object.assign(new Error('Original wallpaper native capture requires the running app and window'),
            { code: 'ORIGINAL_ADMISSION_WINDOW' });
    }
    const addon = loadCapture();
    const { createWindowsPreviewDriver } = require('./wallpaper_original_windows');
    return createWindowsPreviewDriver(addon, app, window, ({ signal }) => desktopAdmission({ signal, window }),
        signal => receiverWitness(addon, signal));
}

// The same native module checks signatures, so the engine is verified by the code that later launches it.
// 签名由同一个原生模块校验，因此引擎由之后启动它的同一份代码来校验。
function signatureVerifier() {
    const addon = loadCapture();
    if (typeof addon.verifyFileAsync !== 'function') {
        throw Object.assign(new Error('Original wallpaper native capture is unavailable'), { code: 'ORIGINAL_CAPTURE_UNAVAILABLE' });
    }
    return Object.freeze({ verifyFile: (file, signers) => addon.verifyFileAsync(file, signers) });
}

module.exports = { createForWindow, signatureVerifier, desktopAdmission, receiverWitness, reservedFailure, selectReservedArea };
