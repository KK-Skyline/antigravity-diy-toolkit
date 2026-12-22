'use strict';

function stageError(code, message) {
    return Object.assign(new Error(message), { code });
}

// The native source is already verified stopped here; an incomplete staging removal must not poison the next attempt.
// 此时原生源已验证停止；暂存目录未删干净不应连带阻断下一次尝试。
const CLEANUP_PENDING = 'ORIGINAL_PREVIEW_CLEANUP_PENDING';
function cleanupPending(error) {
    return Object.assign(stageError(CLEANUP_PENDING, 'Original wallpaper staging cleanup is pending'), { cause: error });
}

// Errors from Electron or the platform keep their own code; an uncoded one gets the stage it came from.
// 来自 Electron 或平台的错误保留原有代码；没有代码的错误补上所在阶段。
function tagged(error, code) {
    if (error instanceof Error && !error.code && Object.isExtensible(error)) return Object.assign(error, { code });
    return error instanceof Error ? error : Object.assign(new Error('Original wallpaper stage failed'), { code });
}

async function startOriginalTextureSource(startSource, binding, { source, signal, offer, fail, stage }) {
    const { installation, deploymentId, operationId, resourceId, attempt } = binding;
    const lease = Object.freeze({ installation, deploymentId, operationId, resourceId, attempt });
    let firstSourceTime;
    let lastSourceTime = 0;
    let lastSequence = 0;

    function offerTexture(frame) {
        if (typeof frame?.release !== 'function') {
            fail(stageError('ORIGINAL_FRAME_INVALID', 'Original wallpaper texture has no release callback'));
            return false;
        }
        if (signal.aborted) {
            frame.release();
            return false;
        }
        const { sequence, sourceTime, width, height, handle } = frame;
        if (!Number.isSafeInteger(sequence) || !Number.isSafeInteger(sourceTime) || sequence < 1 || sourceTime < 1) {
            try { frame.release(); } finally { fail(stageError('ORIGINAL_FRAME_INVALID', 'Invalid original wallpaper source timestamp or sequence')); }
            return false;
        }
        if (sequence <= lastSequence || sourceTime <= lastSourceTime) {
            frame.release();
            return false;
        }
        // WGC source time is in 100 ns units. Electron expects microseconds relative to this source.
        // WGC 源时间的单位为 100 纳秒，Electron 接收相对此源的微秒值。
        firstSourceTime ??= sourceTime;
        lastSequence = sequence;
        lastSourceTime = sourceTime;
        return offer({
            sequence, width, height, handle,
            timestamp: Math.floor((sourceTime - firstSourceTime) / 10),
            release: () => frame.release()
        });
    }

    let staged;
    const prepare = options => {
        if (!staged) staged = stage(options);
        return staged.then(({ directory, config, projectFile, executable, frameRate, signers, revocationUnchecked }) =>
            ({ directory, config, projectFile, executable, frameRate, signers, revocationUnchecked }));
    };
    const remove = async () => {
        const preview = await staged?.catch(() => null);
        await preview?.remove();
    };
    let handle;
    try {
        handle = await startSource({ source, lease, signal, offer: offerTexture, fail, prepare });
        if (!handle || typeof handle.stop !== 'function') throw stageError('ORIGINAL_SOURCE_START', 'Original wallpaper source did not start');
        if (stage && !staged) throw stageError('ORIGINAL_SOURCE_STAGE', 'Original wallpaper source did not prepare an isolated project');
        await staged;
        return { pausable: handle.pausable === true, async stop() {
            await handle.stop();
            try { await remove(); }
            catch (error) { throw cleanupPending(error); }
        } };
    } catch (error) {
        if (error?.code === 'ORIGINAL_PREVIEW_CLEANUP_UNVERIFIED') throw error;
        try {
            await handle?.stop?.();
            await remove();
        } catch (cleanup) {
            throw new AggregateError([error, cleanup], 'Original wallpaper source failed to start');
        }
        throw error;
    }
}

async function sendOriginalTexture(transport, target, sourceFrame, signal, packet) {
    if (signal.aborted) return false;
    const { width, height, timestamp, handle } = sourceFrame;
    if (![width, height].every(value => Number.isInteger(value) && value > 0 && value <= 16384) ||
        !Number.isSafeInteger(timestamp) || timestamp < 0 || !Buffer.isBuffer(handle) || handle.length !== 8) {
        throw stageError('ORIGINAL_TRANSFER_INVALID', 'Invalid original wallpaper texture');
    }

    const references = Promise.withResolvers();
    const texture = transport.importSharedTexture({
        textureInfo: {
            pixelFormat: 'bgra',
            codedSize: { width, height },
            visibleRect: { x: 0, y: 0, width, height },
            timestamp,
            handle: { ntHandle: handle }
        },
        allReferencesReleased: references.resolve
    });
    try {
        await transport.sendSharedTexture({ frame: target, importedSharedTexture: texture }, packet);
    } finally {
        // Keep the source slot leased until Electron releases every reference, including after a failed send.
        // 即使发送失败，也要等 Electron 归还所有引用后才能复用源纹理。
        try { texture.release(); } finally { await references.promise; }
    }
    return !signal.aborted;
}

function openOriginalSession({ source, binding, isCurrent, startSource, sendFrame, onFailure }) {
    if (!source?.resourceId || source.resourceId !== binding?.resourceId) {
        throw stageError('ORIGINAL_SOURCE_MISMATCH', 'Original wallpaper source does not match the presentation');
    }

    const controller = new AbortController();
    const { signal } = controller;
    let inFlight = null;
    let lastSequence = 0;
    let closing;
    const current = () => !signal.aborted && isCurrent(binding);

    function close() {
        if (!closing) {
            const transfer = inFlight;
            // Await both the producer and the receiver before the owner replaces this session.
            // 旧会话的源端与接收端都退出后，所有者才可替换此会话。
            const stopping = startup.then(handle => handle?.stop?.(), error => {
                if (error?.code === 'ORIGINAL_PREVIEW_CLEANUP_UNVERIFIED') throw error;
            });
            closing = Promise.allSettled([stopping, transfer]).then(results => {
                const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
                const pending = failures.filter(error => error?.code === CLEANUP_PENDING);
                if (pending.length) {
                    const codes = pending.map(error => [error.code, error.cause?.code]
                        .filter(code => typeof code === 'string' && /^[A-Za-z][\w-]{0,63}$/.test(code)).join(' / '));
                    console.warn('[Antigravity] Original wallpaper staging cleanup pending:', codes.join(' / '));
                }
                const blocking = failures.filter(error => error?.code !== CLEANUP_PENDING);
                if (blocking.length === 1) throw blocking[0];
                if (blocking.length) throw new AggregateError(blocking, 'Original wallpaper session cleanup failed');
            });
            controller.abort();
        }
        return closing;
    }

    function fail(error) {
        if (current()) onFailure(binding, error);
        void close().catch(cleanupError => onFailure(binding, cleanupError));
    }

    function offer(frame) {
        const fresh = current() && Number.isSafeInteger(frame.sequence) && frame.sequence > lastSequence;
        if (fresh) lastSequence = frame.sequence;
        if (!fresh || inFlight) {
            frame.release();
            return false;
        }
        const transfer = Promise.withResolvers();
        inFlight = transfer.promise;
        void (async () => {
            try {
                await sendFrame(binding, frame, signal);
            } catch (error) {
                fail(tagged(error, 'ORIGINAL_TRANSFER'));
            } finally {
                try {
                    frame.release();
                } catch (error) {
                    fail(error);
                } finally {
                    inFlight = null;
                    transfer.resolve();
                }
            }
        })();
        return true;
    }

    let pausable = false;
    const startup = Promise.resolve().then(() => current() ? startSource({ source, signal, offer, fail }) : null);
    const ready = startup.then(handle => {
        if (handle && typeof handle.stop === 'function' && current()) {
            pausable = handle.pausable === true;
            return true;
        }
        if (current()) fail(stageError('ORIGINAL_SOURCE_START', 'Original wallpaper source did not start'));
        else void close().catch(error => onFailure(binding, error));
        return false;
    }, error => {
        if (error?.code === 'ORIGINAL_PREVIEW_CLEANUP_UNVERIFIED') {
            void close().catch(cleanupError => onFailure(binding, cleanupError));
        } else {
            fail(error);
        }
        return false;
    });

    return { ready, close, get pausable() { return pausable && !closing; } };
}

module.exports = { openOriginalSession, sendOriginalTexture, startOriginalTextureSource };
