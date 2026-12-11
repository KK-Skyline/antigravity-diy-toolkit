'use strict';

function createOriginalSource(driver, verifyCurrent) {
    if (typeof driver?.inspect !== 'function' || typeof driver?.openPreview !== 'function') {
        throw new Error('Original wallpaper capture driver is unavailable');
    }

    return async function startSource({ lease, signal, offer, fail, prepare }) {
        const check = () => {
            signal.throwIfAborted();
            verifyCurrent?.();
        };
        check();
        const admission = await driver.inspect({ lease, signal });
        if (!admission) throw new Error('Original wallpaper preview was not admitted');
        check();
        const preview = await prepare({ account: admission.account, displays: admission.displays });
        check();
        const stream = await driver.openPreview({ preview, admission, lease, signal });
        if (!stream || typeof stream.stop !== 'function') throw new Error('Original wallpaper capture did not open');

        try {
            check();
            if (typeof stream.nextFrame !== 'function' || typeof stream.releaseFrame !== 'function' ||
                typeof stream.finished?.then !== 'function') {
                throw new Error('Original wallpaper capture returned an invalid stream');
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
            () => report(new Error('Original wallpaper capture ended')),
            report
        );
        const pump = (async () => {
            while (!closing && !failed && !signal.aborted) {
                const frame = await stream.nextFrame();
                if (!frame) {
                    report(new Error('Original wallpaper frame stream ended'));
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

        return { stop };
    };
}

module.exports = { createOriginalSource };
