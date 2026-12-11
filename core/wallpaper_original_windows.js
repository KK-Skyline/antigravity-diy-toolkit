'use strict';

const { setTimeout: delay } = require('node:timers/promises');
const { currentHardwareAdapter } = require('./wallpaper_original_gpu');

function reservedArea(area) {
    if (!area || typeof area !== 'object') return null;
    const { left, top, right, bottom } = area;
    if (![left, top, right, bottom].every(value => Number.isInteger(value) &&
        value >= -0x80000000 && value <= 0x7fffffff) || right - left !== 512 || bottom - top !== 360) return null;
    return Object.freeze({ left, top, right, bottom });
}

function createWindowsPreviewDriver(addon, app, window, inspectLocalPreview, observeReceiver) {
    if (typeof addon?.begin !== 'function' || typeof addon.enumerateAdapters !== 'function' ||
        typeof addon.ownsWindow !== 'function' || typeof app?.getGPUInfo !== 'function' ||
        typeof window?.getNativeWindowHandle !== 'function' || typeof inspectLocalPreview !== 'function') {
        throw new Error('Original wallpaper Windows driver is unavailable');
    }
    const permits = new WeakMap();
    const windowHandle = () => {
        if (window.isDestroyed?.()) return null;
        const handle = window.getNativeWindowHandle();
        return Buffer.isBuffer(handle) && handle.length === 8 && addon.ownsWindow(handle) ? Buffer.from(handle) : null;
    };

    return {
        async inspect({ lease, signal }) {
            signal.throwIfAborted();
            const foreground = windowHandle();
            if (!foreground) return null;
            const verified = await inspectLocalPreview({ lease, signal });
            signal.throwIfAborted();
            const reserved = reservedArea(verified?.reserved);
            if (!reserved || verified.displays !== 1) return null;
            const adapter = await currentHardwareAdapter(app, addon, signal, observeReceiver);
            const currentWindow = windowHandle();
            if (!adapter || !currentWindow || !foreground.equals(currentWindow)) return null;
            const { account, displays } = verified;
            const permit = Object.freeze({ account, displays });
            permits.set(permit, {
                lease,
                signal,
                reserved,
                foreground,
                adapter
            });
            return permit;
        },

        async openPreview({ preview, admission, lease, signal }) {
            const permit = permits.get(admission);
            if (!permit || permit.lease !== lease || permit.signal !== signal) {
                throw new Error('Original wallpaper preview needs a current admission');
            }
            permits.delete(admission);
            signal.throwIfAborted();
            const { reserved, foreground, adapter } = permit;
            const current = await currentHardwareAdapter(app, addon, signal, observeReceiver);
            if (!current || current.low !== adapter.low || current.high !== adapter.high) {
                throw new Error('Original preview receiving GPU changed after admission');
            }
            const currentWindow = windowHandle();
            if (!currentWindow || !foreground.equals(currentWindow)) {
                throw new Error('Original preview workbench window changed after admission');
            }
            signal.throwIfAborted();
            const native = addon.begin({ ...preview, reserved, foreground, adapter });
            const open = Promise.withResolvers();
            const terminal = (async () => {
                for (;;) {
                    const status = native.status();
                    if (status.phase === 'failed' || status.phase === 'stopped') {
                        open.resolve();
                        return status;
                    }
                    if (status.phase === 'running') open.resolve();
                    if (signal.aborted) native.cancel();
                    await delay(15);
                }
            })().catch(error => {
                try { native.cancel(); } catch (cleanup) {
                    error = new AggregateError([error, cleanup], 'Original wallpaper native control failed');
                }
                open.resolve();
                return { phase: 'failed', error: error.message, cleanupVerified: false };
            });
            const finished = terminal.then(status => {
                if (status.phase === 'failed') throw new Error(status.error);
            });
            // The provider attaches its terminal handler once openPreview returns.
            // 提供者在 openPreview 返回后挂接结束处理器。
            void finished.catch(() => {});
            await Promise.race([terminal, open.promise]);
            return {
                finished,
                async nextFrame() {
                    while (!signal.aborted) {
                        if (native.status().phase !== 'running') return null;
                        const frame = native.take();
                        if (frame) return frame;
                        await delay(12);
                    }
                    return null;
                },
                releaseFrame: sequence => native.release(sequence),
                async stop() {
                    native.cancel();
                    const status = await terminal;
                    if (!status.cleanupVerified) throw new Error('Original wallpaper native cleanup was not verified');
                }
            };
        }
    };
}

module.exports = { createWindowsPreviewDriver };
