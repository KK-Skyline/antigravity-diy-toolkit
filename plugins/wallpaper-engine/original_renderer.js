'use strict';

function renderOriginalFrame(target, packet, texture, suspended) {
    let frame;
    try {
        if (!target || !packet || suspended || packet.operationId !== target.operationId ||
            packet.nonce !== target.nonce || !Number.isSafeInteger(packet.sequence) ||
            packet.sequence <= target.sequence) return false;
        frame = texture.getVideoFrame();
        const { displayWidth: width, displayHeight: height } = frame;
        if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
            width < 1 || height < 1 || width > 16384 || height > 16384) {
            throw new Error('Invalid original wallpaper frame size');
        }
        const { canvas, context } = target;
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        // Replacing the full backing store avoids clearing it in a separate draw operation.
        // 直接替换整幅画布，省去一次单独的清空操作。
        if (context.globalCompositeOperation !== 'copy') context.globalCompositeOperation = 'copy';
        context.drawImage(frame, 0, 0, width, height);
        target.sequence = packet.sequence;
        return true;
    } finally {
        try { frame?.close(); }
        finally { texture.release(); }
    }
}

module.exports = { renderOriginalFrame };
