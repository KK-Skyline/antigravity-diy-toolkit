'use strict';

// Runs the product binding inside Electron: one real workbench window, one real offscreen GPU witness.
// 在 Electron 里跑产品绑定：一个真实工作台窗口加一个真实离屏 GPU 证人窗口。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, screen } = require('electron');

const profile = process.env.ORIGINAL_WIRING_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'ag-original-wiring-'));
const reportPath = process.argv[2] || path.join(os.tmpdir(), `original-wiring-${process.pid}.json`);
for (const name of ['userData', 'sessionData', 'home', 'appData', 'temp', 'downloads', 'documents', 'desktop']) {
    const folder = path.join(profile, name);
    fs.mkdirSync(folder, { recursive: true });
    app.setPath(name, folder);
}
app.commandLine.appendSwitch('disable-background-networking');

const native = require('../core/wallpaper_original_native.js');
const addon = require('../core/wallpaper_original_capture.node');
const report = { electron: process.versions.electron, profile, node: process.versions.node };

function physical(rect, scale) {
    return {
        left: Math.round(rect.x * scale), top: Math.round(rect.y * scale),
        right: Math.floor((rect.x + rect.width) * scale), bottom: Math.floor((rect.y + rect.height) * scale)
    };
}

function contained(inner, outer) {
    return inner.left >= outer.left && inner.top >= outer.top && inner.right <= outer.right && inner.bottom <= outer.bottom;
}

function stage() {
    const directory = fs.mkdtempSync(path.join(profile, 'original-preview-'));
    const project = path.join(directory, 'project');
    fs.mkdirSync(project);
    for (const file of [path.join(directory, 'wallpaper64.exe'), path.join(directory, 'config.json'),
        path.join(project, 'project.json')]) fs.writeFileSync(file, '');
    return {
        directory, executable: path.join(directory, 'wallpaper64.exe'),
        config: path.join(directory, 'config.json'), projectFile: path.join(project, 'project.json')
    };
}

async function run() {
    const window = new BrowserWindow({
        show: true, focusable: false, x: 40, y: 40, width: 640, height: 400,
        webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false }
    });
    await window.loadURL('data:text/html;charset=utf-8,%3Chtml%3E%3Cbody%3Eworkbench%3C/body%3E%3C/html%3E');
    assert.equal(window.isVisible(), true);
    const driver = native.createForWindow({
        app, window, contents: window.webContents, frame: window.webContents.mainFrame
    });
    const signal = new AbortController().signal;
    const lease = { resourceId: 'wiring', attempt: 'b'.repeat(32) };
    const primary = screen.getPrimaryDisplay();
    const scale = primary.scaleFactor || 1;
    report.workArea = physical(primary.workArea, scale);
    report.windowBounds = physical(window.getBounds(), scale);
    report.displays = screen.getAllDisplays().length;
    report.freeCorner = native.selectReservedArea(report.workArea, report.windowBounds);
    assert.ok(report.freeCorner, 'the workbench window must be able to cover a 512x360 reservation');
    assert.equal(contained(report.freeCorner, report.windowBounds), true);
    assert.equal(report.freeCorner.right - report.freeCorner.left, 512);
    assert.equal(report.freeCorner.bottom - report.freeCorner.top, 360);
    report.adapters = addon.enumerateAdapters();
    report.gpu = (await app.getGPUInfo('complete')).gpuDevice;
    try {
        report.witness = await native.receiverWitness(addon, signal);
    } catch (error) {
        report.witnessError = error.message;
    }
    let inspected = null;
    try {
        inspected = await driver.inspect({ lease, signal });
    } catch (error) {
        report.inspectError = error.message;
    }
    report.inspected = inspected;
    if (inspected) {
        assert.match(inspected.account, /\S/);
        assert.equal(inspected.displays, report.displays);
        assert.equal(inspected.displays, 1);
        const preview = stage();
        const stream = await driver.openPreview({ preview, admission: inspected, lease, signal });
        report.openError = await stream.finished.then(() => null, error => error.message);
        assert.match(report.openError ?? '', /^Original preview /);
        try {
            await stream.stop();
            report.stopAfterFailure = 'resolved';
        } catch (error) {
            report.stopAfterFailure = error.message;
        }
        await assert.rejects(driver.openPreview({ preview, admission: inspected, lease, signal }),
            /needs a current admission/);
        const again = await driver.inspect({ lease, signal });
        assert.ok(again, 'a second admission must be available after the first attempt failed');
        report.repeated = true;
    }
    window.destroy();
}

function finish(code) {
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    app.exit(code);
}

const watchdog = setTimeout(() => {
    report.error = report.error || 'wiring fixture timed out';
    finish(1);
}, 40000);
watchdog.unref?.();
app.on('window-all-closed', () => {});
app.whenReady().then(run).then(() => finish(0), error => {
    report.error = error.stack;
    finish(1);
});
