'use strict';

function uint32(value) {
    return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function optionalDword(value) {
    if (value === undefined || value === null || value === 0) return 0;
    if (uint32(value)) return value;
    if (Number.isInteger(value) && value >= -0x80000000 && value < 0) return value >>> 0;
    return null;
}

function selectHardwareAdapter(info, adapters, observed) {
    if (!Array.isArray(info?.gpuDevice) || info.auxAttributes?.softwareRendering === true || !Array.isArray(adapters)) {
        return null;
    }
    const active = info.gpuDevice.filter(device => device?.active === true);
    if (active.length !== 1) return null;
    const { vendorId, deviceId, subSysId, revision } = active[0];
    if (!uint32(vendorId) || !uint32(deviceId) || !vendorId || !deviceId) return null;
    const subsystem = optionalDword(subSysId);
    const deviceRevision = optionalDword(revision);
    if (subsystem === null || deviceRevision === null) return null;
    const match = adapters.filter(adapter => adapter?.hardware === true &&
        adapter.vendorId === vendorId && adapter.deviceId === deviceId &&
        (!subsystem || adapter.subSysId === subsystem) && (!deviceRevision || adapter.revision === deviceRevision) &&
        (observed === undefined || (observed?.low === adapter.low && observed?.high === adapter.high)));
    if (match.length !== 1) return null;
    const { low, high } = match[0];
    if (!uint32(low) || !Number.isInteger(high) || high < -0x80000000 || high > 0x7fffffff || !(low || high)) return null;
    return Object.freeze({ low, high });
}

async function currentHardwareAdapter(app, addon, signal, observeReceiver) {
    signal.throwIfAborted();
    if (app.isHardwareAccelerationEnabled?.() === false) return null;
    const info = await app.getGPUInfo('complete');
    const observed = observeReceiver ? await observeReceiver(signal) : undefined;
    signal.throwIfAborted();
    return selectHardwareAdapter(info, addon.enumerateAdapters(), observeReceiver ? observed ?? null : undefined);
}

module.exports = { currentHardwareAdapter, selectHardwareAdapter };
