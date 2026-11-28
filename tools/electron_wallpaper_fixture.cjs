'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, session } = require('electron');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixture.json'), 'utf8'));
Object.defineProperty(process, 'resourcesPath', { value: fixture.resources });
const profile = path.join(__dirname, 'electron-profile');
fs.mkdirSync(profile);
app.setPath('userData', profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.on('window-all-closed', () => {});

const requests = [];
const createServer = http.createServer;
http.createServer = (...args) => {
    const server = createServer(...args);
    server.on('request', (req, res) => {
        if (req.url.startsWith('/wallpaper/')) res.on('finish', () => requests.push({
            url: 'http://' + req.headers.host + req.url,
            proof: Boolean(req.headers['x-ag-wallpaper-view']), range: req.headers.range,
            status: res.statusCode
        }));
    });
    return server;
};
require('./dist/agWallpaperVideo');
http.createServer = createServer;

function recordSyntheticVideo() {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    context.fillStyle = '#1976d2';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const poster = canvas.toDataURL('image/png').split(',')[1];
    const stream = canvas.captureStream(24);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const chunks = [];
    let frame = 0;
    return new Promise((resolve, reject) => {
        recorder.onerror = () => reject(new Error('synthetic video recording failed'));
        recorder.ondataavailable = event => chunks.push(event.data);
        recorder.onstop = () => {
            stream.getTracks().forEach(track => track.stop());
            const reader = new FileReader();
            reader.onload = () => resolve({ video: reader.result.split(',')[1], poster });
            reader.onerror = reject;
            reader.readAsDataURL(new Blob(chunks, { type: 'video/webm' }));
        };
        recorder.start();
        const timer = setInterval(() => {
            context.fillStyle = frame++ % 2 ? '#1976d2' : '#11aa66';
            context.fillRect(0, 0, canvas.width, canvas.height);
            if (frame >= 24) { clearInterval(timer); recorder.stop(); }
        }, 40);
    });
}

function tryBorrowedVideo(url) {
    return new Promise(resolve => {
        const video = document.createElement('video');
        video.crossOrigin = 'anonymous';
        video.addEventListener('loadedmetadata', () => resolve(true), { once: true });
        video.addEventListener('error', () => resolve(false), { once: true });
        video.src = url;
        document.body.appendChild(video);
    });
}

async function until(check, label) {
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
        if (await check()) return;
        await delay(80);
    }
    assert.fail(label + ' did not finish');
}

async function run() {
    ipcMain.handle('window:set-title-bar-overlay', () => {});
    let applicationHeaderChecks = 0;
    const server = http.createServer((req, res) => {
        if (req.headers['x-fixture-application-hook'] === 'present') applicationHeaderChecks++;
        res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src http://127.0.0.1:*" +
                (req.url === '/opaque' ? '; sandbox allow-scripts' : '')
        });
        res.end('<!doctype html><meta charset="utf-8"><body><main id="root">Synthetic wallpaper workbench</main>');
    });
    await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const hostURL = origin + '/workbench';
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [origin + '/*'] }, (details, callback) => {
        callback({ requestHeaders: { ...details.requestHeaders, 'x-fixture-application-hook': 'present' } });
    });
    const windows = [];
    const makeWindow = () => {
        const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, sandbox: true,
            contextIsolation: true, preload: path.join(__dirname, 'dist', 'preload.js') } });
        windows.push(win);
        return win;
    };
    try {
        const generator = makeWindow();
        await generator.loadURL(hostURL);
        const assets = await generator.webContents.executeJavaScript('(' + recordSyntheticVideo.toString() + ')()');
        assert.ok(assets.video.length > 1000);
        generator.destroy();
        const state = JSON.parse(fs.readFileSync(fixture.state, 'utf8'));
        const scope = Object.values(state.installations).find(install => install.settings.workshopId === '112233445566778899');
        const assetFile = path.join(scope.media.dir, 'fixture-clip.webm');
        fs.writeFileSync(assetFile, Buffer.from(assets.video, 'base64'));
        fs.writeFileSync(path.join(scope.media.dir, scope.media.poster), Buffer.from(assets.poster, 'base64'));
        scope.media.video = path.basename(assetFile);
        fs.writeFileSync(fixture.state, JSON.stringify(state));

        const host = makeWindow();
        const other = makeWindow();
        const opaque = makeWindow();
        host.hub = host.webContents;
        const samples = [];
        ipcMain.on('fixture-wallpaper-sample', (event, count) => {
            if (event.sender === host.webContents) samples.push(count);
        });
        await Promise.all([host.loadURL(hostURL), other.loadURL(hostURL), opaque.loadURL(new URL('/opaque', hostURL).href)]);
        assert.equal(await opaque.webContents.executeJavaScript('self.origin'), 'null');
        await until(() => samples.some(count => count === 36), 'native playback and canvas sampling');
        const native = requests.find(request => request.proof && request.status === 206 && request.range);
        assert.ok(native, 'native video used an authorized HTTP Range request');
        const outer = await host.webContents.executeJavaScript(`(() => {
            const node = document.getElementById('ag-wallpaper-video');
            return Boolean(node?.dataset.hasSource === 'true' && !node.shadowRoot && !document.querySelector('video')
                && !document.documentElement.innerHTML.includes('/wallpaper/'));
        })()`);
        assert.equal(outer, true);
        for (const stranger of [other, opaque]) {
            const result = await stranger.webContents.executeJavaScript('(' + tryBorrowedVideo.toString() + ')(' + JSON.stringify(native.url) + ')');
            assert.equal(result, false, 'another view cannot reuse the licensed media URL');
        }
        assert.equal(requests.some(request => !request.proof && request.status === 404), true);

        const inspector = new BrowserWindow({ show: false });
        windows.push(inspector);
        host.webContents.setDevToolsWebContents(inspector.webContents);
        host.webContents.openDevTools({ mode: 'detach', activate: false });
        await until(() => host.webContents.executeJavaScript(`!document.getElementById('ag-wallpaper-video') &&
            document.getElementById('antigravity-we-style').textContent.includes('data:image/png;base64,')`), 'poster after debugger detach');
        assert.equal(host.webContents.debugger.isAttached(), false);
        host.webContents.closeDevTools();
        const occupied = makeWindow();
        occupied.hub = occupied.webContents;
        occupied.webContents.debugger.attach('1.3');
        await occupied.loadURL(hostURL);
        await until(() => occupied.webContents.executeJavaScript(`!document.getElementById('ag-wallpaper-video') &&
            document.getElementById('antigravity-we-style')?.textContent.includes('data:image/png;base64,')`), 'poster when debugger occupied');
        assert.equal(occupied.webContents.debugger.isAttached(), true);
        const beforeNavigation = applicationHeaderChecks;
        await host.loadURL(hostURL + '?after-devtools');
        await until(() => requests.some(request => request.url !== native.url && request.proof && request.status === 206), 'new native playback after navigation');
        assert.equal(applicationHeaderChecks > beforeNavigation, true, 'the existing application request hook is still installed');
        process.stdout.write('Native Electron wallpaper privacy fixture passed.\n');
    } finally {
        for (const win of windows) if (!win.isDestroyed()) win.destroy();
        server.close();
    }
}

app.whenReady().then(run).then(() => app.quit(), error => {
    process.stderr.write(String(error.message) + '\n');
    process.stderr.write(JSON.stringify(requests.map(({ proof, range, status }) => ({ proof, ranged: Boolean(range), status }))) + '\n');
    app.exit(1);
});
