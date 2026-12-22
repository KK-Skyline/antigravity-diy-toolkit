'use strict';

// A late native failure settles shortly after the frame reader sees the stream stop.
// 原生失败会在取帧端看到流停止后很快结算。
const TERMINAL_GRACE_MS = 250;

function stageError(code, message) {
    return Object.assign(new Error(message), { code });
}

function createOriginalSource(driver, verifyCurrent) {
    if (typeof driver?.inspect !== 'function' || typeof driver?.openPreview !== 'function') {
        throw stageError('ORIGINAL_CAPTURE_DRIVER', 'Original wallpaper capture driver is unavailable');
    }

    return async function startSource({ lease, signal, offer, fail, prepare }) {
        const check = () => {
            signal.throwIfAborted();
            verifyCurrent?.();
        };
        check();
        const admission = await driver.inspect({ lease, signal });
        if (!admission) throw stageError('ORIGINAL_ADMISSION_DENIED', 'Original wallpaper preview was not admitted');
        check();
        const preview = await prepare({ account: admission.account, displays: admission.displays });
        check();
        const stream = await driver.openPreview({ preview, admission, lease, signal });
        if (!stream || typeof stream.stop !== 'function') {
            throw stageError('ORIGINAL_CAPTURE_OPEN', 'Original wallpaper capture did not open');
        }

        try {
            check();
            if (typeof stream.nextFrame !== 'function' || typeof stream.releaseFrame !== 'function' ||
                typeof stream.finished?.then !== 'function') {
                throw stageError('ORIGINAL_CAPTURE_STREAM', 'Original wallpaper capture returned an invalid stream');
            }
        } catch (error) {
            try { await stream.stop(); } catch (cleanup) {
                throw Object.assign(new AggregateError([error, cleanup], 'Original wallpaper capture could not stop after startup'),
                    { code: 'ORIGINAL_PREVIEW_CLEANUP_UNVERIFIED' });
            }
            throw error;
        }

        let closing;
        let failed = false;
        const report = error => {
            if (closing || failed || signal.aborted) return;
            failed = true;
            fail(error);
        };
        const finished = stream.finished.then(
            () => report(stageError('ORIGINAL_CAPTURE_ENDED', 'Original wallpaper capture ended')),
            report
        );
        const pump = (async () => {
            while (!closing && !failed && !signal.aborted) {
                const frame = await stream.nextFrame();
                if (!frame) {
                    // Let the native terminal status report the real stage before the generic end of stream.
                    // 先让原生的结束状态报告真实阶段，再报告笼统的流结束。
                    let timer;
                    await Promise.race([finished, new Promise(resolve => {
                        timer = setTimeout(resolve, TERMINAL_GRACE_MS);
                        timer.unref?.();
                    })]);
                    clearTimeout(timer);
                    report(stageError('ORIGINAL_FRAME_STREAM_ENDED', 'Original wallpaper frame stream ended'));
                    return;
                }
                if (closing || failed || signal.aborted) {
                    stream.releaseFrame(frame.sequence);
                    return;
                }
                const retired = Promise.withResolvers();
                offer({
                    ...frame,
                    release() {
                        try { stream.releaseFrame(frame.sequence); }
                        finally { retired.resolve(); }
                    }
                });
                await retired.promise;
            }
        })().catch(report);

        function stop() {
            if (!closing) {
                // The native source must wake a pending read without invalidating a texture already handed to Electron.
                // 停止原版源必须唤醒等待中的读取，并保留已交给 Electron 的纹理。
                closing = Promise.resolve().then(() => stream.stop()).then(() => Promise.all([pump, finished]));
            }
            return closing;
        }

        return { stop, pausable: stream.pausable === true };
    };
}

module.exports = { createOriginalSource };
