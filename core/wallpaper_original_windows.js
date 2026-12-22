'use strict';

const { setTimeout: delay } = require('node:timers/promises');
const { currentHardwareAdapter } = require('./wallpaper_original_gpu');

// Native messages are fixed literals; only their stable stage code leaves the process in logs.
// 原生错误文本是固定字面量；日志只输出对应的稳定阶段码。
const NATIVE_STAGES = Object.freeze([
    ['ORIGINAL_NATIVE_INPUT_DESKTOP', ['Original preview requires the admitted input desktop', 'Could not verify the preview desktop']],
    ['ORIGINAL_NATIVE_INPUT_DESKTOP_LOST', ['Original preview input desktop is no longer available']],
    ['ORIGINAL_NATIVE_WINDOW', ['Original preview requires an owned workbench window', 'Original preview requires a workbench window',
        'Original preview workbench handle is invalid']],
    ['ORIGINAL_NATIVE_STAGE', ['Original preview must use the isolated stage', 'Original preview stage inputs changed',
        'Original preview stage is unavailable', 'Original preview path is invalid', 'Original preview frame rate is not valid',
        'Original preview stage file is unsafe']],
    ['ORIGINAL_NATIVE_RESERVATION_INVALID', ['Original preview reservation is not valid',
        'Could not verify original preview physical coordinates']],
    ['ORIGINAL_NATIVE_WORKBENCH', ['Original preview workbench window is no longer available',
        'Original preview workbench window is minimized or hidden', 'Original preview workbench window cannot cover the host']],
    ['ORIGINAL_NATIVE_HOST_WINDOW', ['Could not create original preview window', 'Could not place original preview window',
        'Could not release original preview window']],
    ['ORIGINAL_NATIVE_ADMISSION_LOST', ['Original preview window is not admitted', 'Original preview window changed before launch',
        'Original preview window is no longer admitted']],
    ['ORIGINAL_NATIVE_PROCESS', ['Could not assign the preview process to its job', 'Could not create the owned preview job',
        'Could not create the suspended preview process', 'Could not resume the owned preview process',
        'Could not stop the owned preview job', 'Could not stop the unassigned preview process',
        'Could not verify the preview job exited', 'The owned preview job did not fully exit',
        'Owned preview requires a local host and an exact executable', 'Could not retain original preview cancellation',
        'Could not resume a paused preview process', 'Could not resume a preview process after a failed pause']],
    // The engine was stopped because it could not be paused; it may be opened afresh once the workbench is back.
    // 引擎因无法暂停而被停止；工作台返回后可以重新打开。
    ['ORIGINAL_NATIVE_PAUSE', ['Could not list the preview processes to pause', 'Could not open a preview process to pause',
        'Could not verify a preview process belongs to its job', 'Could not pause a preview process']],
    ['ORIGINAL_NATIVE_DEVICE_LOST', ['Original preview graphics device was lost']],
    ['ORIGINAL_NATIVE_CHILD', ['Original preview child did not start', 'Original preview child changed before capture',
        'The preview host has an unexpected direct child', 'The preview host has more than one source window',
        'The preview source does not fill the admitted host', 'Could not check the owned preview extent',
        'Could not check the owned preview position', 'Owned preview host is no longer ready',
        'The owned preview process or host is no longer active']],
    ['ORIGINAL_NATIVE_CAPTURE', ['Original preview capture is unavailable', 'Original preview capture has no admitted source',
        'Original preview capture could not use the isolated settings', 'Original preview capture geometry changed',
        'Could not check original preview capture size', 'Original preview source extent changed',
        'Original preview texture dimensions changed', 'Original preview texture copy did not complete',
        'Original preview texture was not ready to copy', 'Invalid preview capture texture',
        'Invalid original preview frame lease', 'Original preview frame lease changed']],
    ['ORIGINAL_NATIVE_GPU', ['Original preview requires the admitted GPU', 'Original preview could not enumerate DXGI adapters',
        'Original preview could not identify a DXGI adapter', 'Original preview could not identify the receiving texture adapter']],
    // The engine's signature is checked on the staged copies that will run, so these name the stage that failed.
    // 引擎签名是在将要运行的暂存副本上校验的，所以这些阶段码指明失败的环节。
    ['ORIGINAL_ENGINE_UNSIGNED', ['Original preview engine file is not signed']],
    ['ORIGINAL_ENGINE_SIGNATURE', ['Original preview engine signature is not valid']],
    ['ORIGINAL_ENGINE_REVOKED', ['Original preview engine signature was revoked']],
    ['ORIGINAL_ENGINE_SIGNER', ['Original preview engine signer is not allowed']],
    ['ORIGINAL_NATIVE_WINDOWS_API', ['Original preview Windows API failed']]
].flatMap(([code, messages]) => messages.map(message => [message, code])));
const NATIVE_STAGE = new Map(NATIVE_STAGES);

function stageError(code, message, cause) {
    return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });
}

function nativeStageError(message) {
    const text = typeof message === 'string' ? message : '';
    return stageError(NATIVE_STAGE.get(text) || 'ORIGINAL_NATIVE_FAILED', text || 'Original preview failed');
}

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
        throw stageError('ORIGINAL_CAPTURE_DRIVER', 'Original wallpaper Windows driver is unavailable');
    }
    const permits = new WeakMap();
    const windowHandle = () => {
        if (window.isDestroyed?.()) return null;
        const handle = window.getNativeWindowHandle();
        return Buffer.isBuffer(handle) && handle.length === 8 && addon.ownsWindow(handle) ? Buffer.from(handle) : null;
    };

    // The host sits beneath the workbench, so a hidden or minimized workbench would leave it visible on its own.
    // 宿主藏在工作台正下方，工作台隐藏或最小化会让宿主单独露出。
    const requireShown = () => {
        if (window.isVisible?.() === false || window.isMinimized?.() === true) {
            throw stageError('ORIGINAL_ADMISSION_WORKBENCH_HIDDEN', 'Original preview workbench window is hidden or minimized');
        }
    };

    return {
        async inspect({ lease, signal }) {
            signal.throwIfAborted();
            const workbench = windowHandle();
            if (!workbench) {
                throw stageError('ORIGINAL_ADMISSION_WINDOW', 'Original preview workbench window is not owned by this process');
            }
            requireShown();
            const verified = await inspectLocalPreview({ lease, signal });
            signal.throwIfAborted();
            if (verified?.displays !== 1) {
                throw stageError('ORIGINAL_ADMISSION_DISPLAYS', 'Original preview requires exactly one display');
            }
            const reserved = reservedArea(verified?.reserved);
            if (!reserved) {
                const code = /^[A-Z_]{1,48}$/.test(verified?.reservedReason) ? 'ORIGINAL_ADMISSION_RESERVED_' + verified.reservedReason
                    : 'ORIGINAL_ADMISSION_RESERVED';
                throw stageError(code, 'Original preview has no free 512x360 reserved area');
            }
            let adapter;
            try {
                adapter = await currentHardwareAdapter(app, addon, signal, observeReceiver);
            } catch (error) {
                if (signal.aborted || error?.code) throw error;
                throw stageError('ORIGINAL_ADMISSION_GPU_WITNESS', 'Original preview could not observe the receiving GPU', error);
            }
            if (!adapter) throw stageError('ORIGINAL_ADMISSION_GPU', 'Original preview receiving GPU is not a single hardware adapter');
            const currentWindow = windowHandle();
            if (!currentWindow || !workbench.equals(currentWindow)) {
                throw stageError('ORIGINAL_ADMISSION_WINDOW_CHANGED', 'Original preview workbench window changed during admission');
            }
            const { account, displays } = verified;
            const permit = Object.freeze({ account, displays });
            permits.set(permit, {
                lease,
                signal,
                reserved,
                workbench,
                adapter
            });
            return permit;
        },

        async openPreview({ preview, admission, lease, signal }) {
            const permit = permits.get(admission);
            if (!permit || permit.lease !== lease || permit.signal !== signal) {
                throw stageError('ORIGINAL_ADMISSION_EXPIRED', 'Original wallpaper preview needs a current admission');
            }
            permits.delete(admission);
            signal.throwIfAborted();
            const { reserved, workbench, adapter } = permit;
            // Without a chosen rate the stream runs at the pipeline ceiling.
            // 没有指定帧率时，按通路上限运行。
            const frameRate = preview.frameRate ?? 60;
            if (!Number.isInteger(frameRate) || frameRate < 1 || frameRate > 240) {
                throw stageError('ORIGINAL_STAGE_FRAME_RATE', 'Original wallpaper preview has no valid frame rate');
            }
            let current;
            try {
                current = await currentHardwareAdapter(app, addon, signal, observeReceiver);
            } catch (error) {
                if (signal.aborted || error?.code) throw error;
                throw stageError('ORIGINAL_ADMISSION_GPU_WITNESS', 'Original preview could not observe the receiving GPU', error);
            }
            if (!current || current.low !== adapter.low || current.high !== adapter.high) {
                throw stageError('ORIGINAL_ADMISSION_GPU_CHANGED', 'Original preview receiving GPU changed after admission');
            }
            const currentWindow = windowHandle();
            if (!currentWindow || !workbench.equals(currentWindow)) {
                throw stageError('ORIGINAL_ADMISSION_WINDOW_CHANGED', 'Original preview workbench window changed after admission');
            }
            requireShown();
            signal.throwIfAborted();
            // Only PE files are held against writes, so a same-user process could still add files to the per-user private stage.
            // 只有 PE 文件被锁定禁止写入，同一用户的进程仍可向每用户私有暂存区添加文件，在此威胁模型下可接受。
            let native;
            try {
                native = addon.begin({ ...preview, reserved, workbench, adapter, frameRate });
            } catch (error) {
                throw Object.assign(nativeStageError(error?.message), { cause: error });
            }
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
                return { phase: 'failed', error: error.message, cleanupVerified: false, controlFailed: true };
            });
            const finished = terminal.then(status => {
                if (status.phase !== 'failed') return;
                throw status.controlFailed ? stageError('ORIGINAL_NATIVE_CONTROL', status.error) : nativeStageError(status.error);
            });
            // The provider attaches its terminal handler once openPreview returns.
            // 提供者在 openPreview 返回后挂接结束处理器。
            void finished.catch(() => {});
            await Promise.race([terminal, open.promise]);
            // A signature accepted without any revocation data is surfaced once, by a stable code and without paths.
            // 在没有任何吊销数据的情况下接受的签名只会提示一次，只带稳定代码，不含路径。
            let unchecked = preview.revocationUnchecked === true;
            try { unchecked ||= typeof native.stats === 'function' && native.stats().uncheckedRevocation > 0; }
            catch { /* the counters are informational */ }
            if (unchecked) console.warn('[Antigravity] Original wallpaper engine accepted without revocation data: ORIGINAL_ENGINE_REVOCATION_UNCHECKED');
            return {
                finished,
                // The native side halts the engine while the workbench is away, so the owner may keep this stream open.
                // 工作台离开期间由原生端暂停引擎，所以所有者可以保留此数据流。
                pausable: native.status().pausable === true,
                async nextFrame() {
                    while (!signal.aborted) {
                        if (native.status().phase !== 'running') return null;
                        const frame = native.take();
                        if (frame) return frame;
                        // The native side wakes this wait the moment a frame is published, so no timer tick delays it.
                        // 原生端在帧发布的瞬间唤醒此等待，不再有定时器节拍带来的延迟。
                        if (typeof native.wait === 'function') await native.wait(50);
                        else await delay(12);
                    }
                    return null;
                },
                releaseFrame: sequence => native.release(sequence),
                async stop() {
                    native.cancel();
                    const status = await terminal;
                    if (!status.cleanupVerified) {
                        throw stageError('ORIGINAL_NATIVE_CLEANUP', 'Original wallpaper native cleanup was not verified');
                    }
                }
            };
        }
    };
}

module.exports = { createWindowsPreviewDriver, nativeStageError };
