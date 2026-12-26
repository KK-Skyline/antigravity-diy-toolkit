const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('node:vm');
const { spawn } = require('child_process');
const { requestHubTicket } = require('./core/hub_session');
const { installationKey } = require('./core/wallpaper_state');

const hash = file => fs.existsSync(file)
    ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
const fixtureRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-hub-test-')));
let fixture = fixtureRoot;
if (process.platform === 'win32') {
    // Exercise an aliased fixture root without allowing aliases in production media lookup.
    // 用临时别名覆盖测试夹具的根目录解析，生产媒体查找仍然拒绝别名。
    const directory = path.join(fixtureRoot, 'data');
    const alias = path.join(fixtureRoot, 'temp-alias');
    fs.mkdirSync(directory);
    fs.symlinkSync(directory, alias, 'junction');
    fixture = fs.realpathSync.native(alias);
}
const fixtureConfig = path.join(fixture, 'wallpaper_config.json');
const workshopItem = path.join(fixture, 'steamapps', 'workshop', 'content', '431960', '123');
const calls = path.join(fixture, 'localizer.calls');
const appliedConfigs = path.join(fixture, 'localizer.applied');
const failFlag = path.join(fixture, 'localizer.fail');
const busyFlag = path.join(fixture, 'localizer.busy');
const exit75Flag = path.join(fixture, 'localizer.exit75');
const waitFlag = path.join(fixture, 'localizer.wait');
const browserInvocation = path.join(fixture, 'browser.invocation');
let server;
let competingServer;
let browserEntrypoint;
let fixturePort;
let fixtureSession;
const runtimeBase = process.platform === 'win32' ? fixture
    : process.platform === 'darwin' ? path.join(fixture, 'Library', 'Application Support')
        : path.join(fixture, '.local', 'state');
const fixtureKey = path.join(runtimeBase, 'antigravity2-cn', 'hub', 'identity.key');
const privateConfig = path.join(runtimeBase, 'antigravity2-cn', 'wallpaper', 'wallpaper_config.json');

function prepareFixture() {
    fs.mkdirSync(workshopItem, { recursive: true });
    fs.writeFileSync(path.join(workshopItem, 'project.json'), JSON.stringify({ type: 'image', file: 'preview.png' }));
    fs.writeFileSync(path.join(workshopItem, 'preview.png'), 'synthetic thumbnail');
    const source = fs.readFileSync(path.join(__dirname, 'wallpaper_hub_server.js'), 'utf8');
    fs.writeFileSync(path.join(fixture, 'wallpaper_hub_server.js'),
        source.replace('const PORT = 3210;', 'let PORT = Number(process.env.HUB_TEST_PORT || 0);')
            .replace('server.listen(PORT, HOST, () => {', 'server.listen(PORT, HOST, () => { PORT = server.address().port;'));
    // Sample at the response boundary inside the fixture, before network timing can hide late cleanup.
    // 在夹具发送响应的瞬间检查，避免网络时序掩盖过晚的清理。
    fs.appendFileSync(path.join(fixture, 'wallpaper_hub_server.js'), `
server.prependListener('request', (req, res) => {
    if (req.url !== '/api/apply') return;
    const writeHead = res.writeHead;
    res.writeHead = function (...args) {
        const directory = ${JSON.stringify(path.dirname(privateConfig))};
        const pending = fs.existsSync(directory) && fs.readdirSync(directory).some(name => name.startsWith('request-'));
        this.setHeader('X-Fixture-Pending-Request', String(pending));
        return writeHead.apply(this, args);
    };
});
`);
    for (const file of ['hub.css', 'hub.js', 'hub_i18n.css', 'hub_i18n.js', 'wallpaper_engine_reader.js']) {
        fs.copyFileSync(path.join(__dirname, file), path.join(fixture, file));
    }
    fs.cpSync(path.join(__dirname, 'core'), path.join(fixture, 'core'), { recursive: true });
    for (const asset of ['b-select.html', 'stage-entry.js', 'b-select.js', 'shared/kit.js',
        'shared/superres.js', 'vendor/three/three.module.js']) {
        const file = path.join('design', 'hub-redesign', asset);
        fs.mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true });
        fs.copyFileSync(path.join(__dirname, file), path.join(fixture, file));
    }
    // Use the real catalogue and resolver against only the temporary Steam library.
    // 真实目录和资源解析器只读取临时 Steam 库。
    fs.appendFileSync(path.join(fixture, 'core', 'wallpaper_paths.js'),
        '\nmodule.exports.steamPathFromLookup = () => null;\nmodule.exports.steamInstallations = () => ['
        + JSON.stringify(fixture) + '];\n');
    // The localizer stub prepares state without installing a graphical client.
    // 安装器桩只准备状态，无需安装图形客户端。
    fs.appendFileSync(path.join(fixture, 'core', 'wallpaper_deployment.js'),
        '\nmodule.exports.readWallpaperDeployment = resources => ({ id: "a".repeat(32), runtimeKey: "b".repeat(64) });\n');
    const bootstrapResources = path.join(fixture, 'automatically-detected', 'resources');
    fs.mkdirSync(bootstrapResources, { recursive: true });
    fs.writeFileSync(path.join(bootstrapResources, 'app.asar'), 'synthetic installation');
    fs.writeFileSync(path.join(fixture, 'core', 'host_env.js'),
        'exports.probeInstallationDir = () => ' + JSON.stringify(path.dirname(bootstrapResources)) + ';\n' +
        "exports.resolveResourcesDir = dir => dir && require('path').join(dir, 'resources');\n");
    fs.writeFileSync(path.join(fixture, 'localization_engine.js'), [
        "const fs = require('fs');",
        "if (fs.existsSync(process.env.HUB_STUB_BUSY)) { process.stderr.write('ASAR_BUSY\\n'); process.exit(75); }",
        "if (fs.existsSync(process.env.HUB_STUB_EXIT75)) process.exit(75);",
        "const args = process.argv.slice(2);",
        "const configArg = args.indexOf('--hub-config-request');",
        "if (configArg < 0 || !/^[a-f0-9]{64}$/.test(args[configArg + 1]) || args.some(arg => arg.includes('workshopId'))) throw new Error('Expected an opaque Hub request');",
        "const invocation = JSON.stringify(args.filter((_, i) => i !== configArg && i !== configArg + 1)) + '\\n';",
        "if (fs.existsSync(process.env.HUB_STUB_FAIL)) {",
        "    fs.appendFileSync(process.env.HUB_STUB_CALLS, invocation);",
        "    process.stderr.write('PRIVATE_LOCALIZER_DETAILS\\n');",
        "    process.exit(17);",
        "}",
        "const { createWallpaperState } = require('./core/wallpaper_state');",
        "const state = createWallpaperState(require('./core/hub_session').getPrivateRuntimeDir());",
        "const previous = state.read() || state.readLegacy(__dirname);",
        "const requested = state.readRequest(args[configArg + 1]);",
        "const scope = requested.scope;",
        "const installations = { ...previous.installations };",
        "let target = installations[scope];",
        "if (!target && !requested.bootstrap) throw new Error('Unexpected unbound fixture request');",
        "target ||= { resourcesDir: " + JSON.stringify(bootstrapResources) + ", settings: { ...previous } };",
        "const { operationId, config, resource } = requested;",
        "if (!operationId || !resource || resource.id !== config.workshopId) throw new Error('Invalid fixture preparation identity');",
        "const candidate = { operationId, resourceId: resource.resourceId, settings: { ...target.settings, ...config },",
        "    media: { selectedId: resource.id, dir: resource.dir, resourceId: resource.resourceId } };",
        "installations[scope] = { ...target, candidate, deploymentId: 'a'.repeat(32), runtimeKey: 'b'.repeat(64) };",
        "const next = { ...previous, installations };",
        "fs.writeFileSync(state.file, JSON.stringify(next, null, 2), { mode: 0o600 });",
        "fs.appendFileSync(process.env.HUB_STUB_CALLS, invocation);",
        "fs.appendFileSync(process.env.HUB_STUB_APPLIED, JSON.stringify(candidate.settings) + '\\n');",
        "if (fs.existsSync(process.env.HUB_STUB_WAIT)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 350);"
    ].join('\n'));
    fs.writeFileSync(path.join(fixture, 'stub-browser.cjs'), [
        "const { EventEmitter } = require('node:events');",
        "const { writeFileSync } = require('node:fs');",
        "require('node:child_process').spawn = (_program, args) => {",
        "    writeFileSync(process.env.HUB_BROWSER_INVOCATION, JSON.stringify(args));",
        "    const fakeBrowser = new EventEmitter();",
        "    fakeBrowser.unref = () => {};",
        "    queueMicrotask(() => fakeBrowser.emit('spawn'));",
        "    return fakeBrowser;",
        "};"
    ].join('\n'));
    fs.writeFileSync(fixtureConfig, JSON.stringify({ privateMarker: 'FIXTURE_CONFIG_PRIVATE' }));
}

function spawnHub(port = 0, browser = false) {
    const args = [path.join(fixture, 'wallpaper_hub_server.js')];
    if (browser) {
        args.unshift('--require', path.join(fixture, 'stub-browser.cjs'));
        args.push('--open-browser');
    }
    const child = spawn(process.execPath, args, {
        cwd: fixture, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, HOME: fixture, LOCALAPPDATA: fixture, USERPROFILE: fixture, HUB_TEST_PORT: String(port), HUB_STUB_CALLS: calls, HUB_STUB_APPLIED: appliedConfigs, HUB_STUB_FAIL: failFlag,
            HUB_STUB_BUSY: busyFlag, HUB_STUB_EXIT75: exit75Flag, HUB_STUB_WAIT: waitFlag, HUB_BROWSER_INVOCATION: browserInvocation }
    });
    child.output = { stdout: '', stderr: '' };
    child.stdout.on('data', chunk => { child.output.stdout += chunk; });
    child.stderr.on('data', chunk => { child.output.stderr += chunk; });
    return child;
}

function waitForStart(child) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Hub did not start: ' + child.output.stderr)), 5000);
        child.stdout.on('data', () => {
            const address = child.output.stdout.match(/http:\/\/127\.0\.0\.1:(\d+)/);
            if (address) {
                clearTimeout(timer);
                resolve(Number(address[1]));
            }
        });
        child.once('exit', code => {
            clearTimeout(timer);
            reject(new Error('Hub exited ' + code + ': ' + child.output.stderr));
        });
    });
}

function waitForExit(child) {
    if (child.exitCode !== null) return Promise.resolve(child.exitCode);
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Hub did not exit')), 5000);
        child.once('close', code => { clearTimeout(timer); resolve(code); });
    });
}

function request(pathname, { method = 'GET', headers = {}, body = '' } = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port: fixturePort, path: pathname, method,
            headers: { Host: '127.0.0.1:' + fixturePort, ...(fixtureSession ? { Authorization: 'Bearer ' + fixtureSession } : {}), ...headers } }, res => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        });
        req.on('error', reject);
        req.end(body);
    });
}

async function main() {
    prepareFixture();
    server = spawnHub();
    fixturePort = await waitForStart(server);

    assert.notStrictEqual(fixturePort, 3210, 'Do not use the workstation Hub port');
    for (const endpoint of ['/api/wallpapers', '/api/wallpapers?refresh=1', '/api/config', '/api/preview/123']) {
        const privateRead = await request(endpoint);
        assert.strictEqual(privateRead.status, 401, endpoint + ' must require a Hub session');
        assert.strictEqual(privateRead.headers['cache-control'], 'no-store');
    }
    for (const [endpoint, data] of [['/api/apply', { workshopId: '123' }], ['/api/open-folder', { id: '123' }]]) {
        const privateWrite = await request(endpoint, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
        });
        assert.strictEqual(privateWrite.status, 401, endpoint + ' must require a Hub session');
    }
    assert.strictEqual(fs.existsSync(calls), false);

    const origin = 'http://127.0.0.1:' + fixturePort;
    const key = fs.readFileSync(fixtureKey);
    assert.strictEqual((await requestHubTicket(origin, Buffer.alloc(32))).status, 'foreign');
    const grant = await requestHubTicket(origin, key);
    assert.strictEqual(grant.status, 'ready');
    const ticketHeader = { Origin: origin, Authorization: 'Bearer ' + grant.ticket };
    assert.strictEqual((await request('/_hub/session', { method: 'POST', headers: { Authorization: ticketHeader.Authorization } })).status, 403);
    const exchanged = await request('/_hub/session', { method: 'POST', headers: ticketHeader });
    assert.strictEqual(exchanged.status, 200);
    assert.strictEqual(exchanged.headers['cache-control'], 'no-store');
    assert.equal(exchanged.headers['set-cookie'], undefined);
    fixtureSession = JSON.parse(exchanged.text).session;
    assert.ok(/^[0-9a-f]{64}$/.test(fixtureSession));
    assert.strictEqual((await request('/_hub/session', { method: 'POST', headers: ticketHeader })).status, 401);
    assert.strictEqual((await request('/api/config', { headers: { Host: 'localhost:' + fixturePort } })).status, 401);

    const configResponse = await request('/api/config');
    assert.strictEqual(configResponse.status, 200);
    assert.strictEqual(configResponse.headers['cache-control'], 'no-store');
    assert.doesNotMatch(configResponse.text, /privateMarker|FIXTURE_CONFIG_PRIVATE|caretColor|monitor/);
    const page = await request('/');
    assert.strictEqual(page.status, 302);
    assert.strictEqual(page.headers.location, '/candidates/b-select.html');
    assert.match(page.headers['content-security-policy'], /script-src 'self'/);
    assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.strictEqual(page.headers['x-frame-options'], 'DENY');
    const stage = await request('/candidates/b-select.html');
    assert.strictEqual(stage.status, 200);
    assert.match(stage.text, /<title>壁纸选关<\/title>/);
    assert.doesNotMatch(stage.text, /壁纸管理|href="\/"/);
    assert.doesNotMatch(stage.text, /cdn\.tailwindcss|<script>|\sonclick=|\soninput=|\sonerror=/);
    assert.strictEqual((await request('/hub.css')).status, 200);
    assert.strictEqual((await request('/hub.js')).status, 200);
    const libraryPage = await request('/library');
    assert.strictEqual(libraryPage.status, 200);
    assert.match(libraryPage.text, /<title[^>]*>壁纸选择库/);
    assert.match(libraryPage.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.strictEqual(libraryPage.headers['x-frame-options'], 'DENY');
    assert.strictEqual((await request('/library', { headers: { Host: 'evil.example' } })).status, 403);

    const list = await request('/api/wallpapers');
    assert.strictEqual(list.status, 200);
    const wallpapers = JSON.parse(list.text).wallpapers;
    assert.strictEqual(wallpapers.length, 1);
    const [item] = wallpapers;
    assert.strictEqual(item.id, '123');
    assert.match(item.resourceId, /^[a-f0-9]{64}$/);
    assert.match(item.previewRevision, /^[a-f0-9]{64}$/);
    assert.strictEqual(list.headers['cache-control'], 'no-store');
    assert.deepStrictEqual(Object.keys(item).sort(), ['hasAnimated', 'hasPreview', 'id', 'isActive',
        'previewRevision', 'resourceId', 'title', 'type']);
    const previewPath = '/api/preview/' + item.resourceId + '?revision=' + item.previewRevision;
    assert.strictEqual((await request(previewPath, { headers: { Authorization: 'Bearer invalid' } })).status, 401);
    const numericPreview = await request('/api/preview/123');
    assert.strictEqual(numericPreview.status, 200, numericPreview.text);
    assert.strictEqual(numericPreview.text, 'synthetic thumbnail');
    assert.match(numericPreview.headers['x-hub-preview-digest'], /^[a-f0-9]{64}$/);
    assert.strictEqual((await request('/api/preview/999')).status, 404);
    const previewResponse = await request(previewPath);
    assert.strictEqual(previewResponse.status, 200, previewResponse.text);
    assert.strictEqual(previewResponse.headers['cache-control'], 'no-store');
    assert.strictEqual(previewResponse.headers['content-type'], 'image/png');
    assert.strictEqual(previewResponse.text, 'synthetic thumbnail');
    const badHost = await request('/', { headers: { Host: 'evil.example' } });
    assert.strictEqual(badHost.status, 403);
    assert.match(badHost.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.strictEqual(badHost.headers['x-frame-options'], 'DENY');
    assert.strictEqual((await request('/', { headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.strictEqual((await request('/', { headers: { Origin: 'null' } })).status, 403);
    assert.strictEqual((await request('/', { headers: { Host: 'localhost:' + fixturePort, Origin: 'http://localhost:' + fixturePort } })).status, 302);
    assert.strictEqual((await request('/api/apply', { method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: '{"workshopId":"123"}' })).status, 403);
    assert.strictEqual((await request('/api/apply', { method: 'OPTIONS' })).status, 404);

    const post = (pathname, data, headers = {}) => request(pathname, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data)
    });
    const apply = (patch, headers) => post('/api/apply', {
        workshopId: item.id, resourceId: item.resourceId, operationId: crypto.randomBytes(16).toString('hex'), ...patch
    }, headers);
    const candidateSettings = account => Object.values(account.installations)[0].candidate.settings;
    const failureFields = response => {
        const { success, code, error } = JSON.parse(response.text);
        return { success, code, error };
    };
    const fixtureConfigBefore = hash(fixtureConfig);
    assert.strictEqual((await apply({ workshopId: '1 & whoami' })).status, 400);
    assert.strictEqual((await apply({ workshopId: '../x' })).status, 400);
    assert.strictEqual((await apply({ workshopId: '1'.repeat(21) })).status, 400);
    assert.deepStrictEqual(JSON.parse((await apply({ workshopId: '123', opacity: -1 })).text),
        { success: false, code: 'INVALID_REQUEST', error: '请求参数无效。' });
    assert.strictEqual((await request('/api/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workshopId: item.id, resourceId: item.resourceId,
            operationId: crypto.randomBytes(16).toString('hex') }).replace(/}$/, ',"opacity":1e999}') })).status, 400);
    for (const frameRate of ['60', '30', 45, 120, 0, null, true, 'fast', [30], { rate: 30 }]) {
        assert.deepStrictEqual(JSON.parse((await apply({ workshopId: '123', frameRate })).text),
            { success: false, code: 'INVALID_REQUEST', error: '请求参数无效。' }, JSON.stringify(frameRate));
    }
    assert.strictEqual((await apply({ workshopId: '123', padding: 'x'.repeat(65536) })).status, 413);
    assert.strictEqual((await request('/api/apply', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
    assert.strictEqual((await post('/api/open-folder', { dir: '\\\\attacker\\share' })).status, 400);
    assert.strictEqual((await post('/api/open-folder', { id: '../x' })).status, 400);
    assert.strictEqual(hash(fixtureConfig), fixtureConfigBefore);
    assert.strictEqual(fs.existsSync(calls), false, 'Invalid requests must not invoke the localizer');

    const result = await apply({ opacity: 0.4, frameRate: 30, autoRestart: false });
    assert.strictEqual(result.status, 202, result.text);
    assert.strictEqual(result.headers['x-fixture-pending-request'], 'false');
    assert.strictEqual(JSON.parse(result.text).operation?.status, 'prepared');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(calls, 'utf8').trim()), ['--wallpaper', '--no-kill']);
    assert.strictEqual(candidateSettings(JSON.parse(fs.readFileSync(privateConfig, 'utf8'))).workshopId, '123');
    assert.strictEqual(candidateSettings(JSON.parse(fs.readFileSync(privateConfig, 'utf8'))).opacity, 0.4);
    assert.strictEqual(candidateSettings(JSON.parse(fs.readFileSync(privateConfig, 'utf8'))).frameRate, 30);
    assert.strictEqual(hash(fixtureConfig), fixtureConfigBefore, 'Hub applies never write the checkout configuration');
    assert.ok(!fs.readdirSync(path.dirname(privateConfig)).some(name => name.startsWith('request-')));
    assert.strictEqual(JSON.parse(fs.readFileSync(appliedConfigs, 'utf8').trim()).opacity, 0.4);
    assert.strictEqual(JSON.parse(fs.readFileSync(appliedConfigs, 'utf8').trim()).frameRate, 30);

    fs.writeFileSync(failFlag, '');
    const configBeforeFailure = fs.readFileSync(privateConfig);
    const failedApply = await apply({ workshopId: '123', opacity: 0.3, autoRestart: false });
    assert.strictEqual(failedApply.status, 500);
    assert.strictEqual(failedApply.headers['x-fixture-pending-request'], 'false');
    assert.deepStrictEqual(failureFields(failedApply),
        { success: false, code: 'APPLY_FAILED', error: '应用失败，请查看服务端日志。' });
    assert.doesNotMatch(failedApply.text, /PRIVATE_LOCALIZER_DETAILS|details|stderr|localization_engine/);
    assert.doesNotMatch(server.output.stderr, /PRIVATE_LOCALIZER_DETAILS/);
    assert.match(server.output.stderr, /APPLY_FAILED/);
    assert.deepStrictEqual(fs.readFileSync(privateConfig), configBeforeFailure, 'Failed apply mutated config');

    fs.unlinkSync(failFlag);
    fs.renameSync(privateConfig, privateConfig + '.saved');
    fs.mkdirSync(privateConfig);
    const failedWrite = await apply({ workshopId: '123', autoRestart: false });
    assert.strictEqual(failedWrite.status, 500);
    assert.deepStrictEqual(failureFields(failedWrite),
        { success: false, code: 'APPLY_FAILED', error: '应用失败，请查看服务端日志。' });
    assert.doesNotMatch(failedWrite.text, /wallpaper_config|EISDIR|details/);
    assert.strictEqual(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 2);
    fs.rmdirSync(privateConfig);
    fs.renameSync(privateConfig + '.saved', privateConfig);

    fs.writeFileSync(busyFlag, '');
    const configBeforeBusy = fs.readFileSync(privateConfig);
    const crossProcessBusy = await apply({ workshopId: '123', opacity: 0.2, autoRestart: false });
    assert.strictEqual(crossProcessBusy.status, 409);
    assert.strictEqual(crossProcessBusy.headers['x-fixture-pending-request'], 'false');
    assert.deepStrictEqual(failureFields(crossProcessBusy),
        { success: false, code: 'APPLY_BUSY', error: '已有应用任务正在执行。' });
    assert.deepStrictEqual(fs.readFileSync(privateConfig), configBeforeBusy, 'Busy apply mutated config');
    assert.strictEqual(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 2);
    fs.unlinkSync(busyFlag);
    fs.writeFileSync(exit75Flag, '');
    assert.strictEqual((await apply({ workshopId: '123', autoRestart: false })).status, 500);
    fs.unlinkSync(exit75Flag);
    fs.writeFileSync(waitFlag, '');
    const firstApply = apply({ workshopId: '123', autoRestart: true });
    for (let attempt = 0; attempt < 100; attempt++) {
        if (fs.readFileSync(calls, 'utf8').trim().split('\n').length === 3) break;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.strictEqual(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 3);
    const busyApply = await apply({ workshopId: '123', autoRestart: true });
    assert.strictEqual(busyApply.status, 409);
    assert.strictEqual(JSON.parse(busyApply.text).code, 'APPLY_BUSY');
    assert.strictEqual((await firstApply).status, 202);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(calls, 'utf8').trim().split('\n').at(-1)),
        ['--wallpaper', '--close-app']);
    fs.unlinkSync(waitFlag);

    const defaultRestartApply = await apply({ workshopId: '123' });
    assert.strictEqual(defaultRestartApply.status, 202, defaultRestartApply.text);
    assert.strictEqual(JSON.parse(defaultRestartApply.text).operation?.status, 'prepared');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(calls, 'utf8').trim().split('\n').at(-1)),
        ['--wallpaper', '--close-app']);

    competingServer = spawnHub(fixturePort);
    const conflictingExit = await waitForExit(competingServer);
    assert.strictEqual(conflictingExit, 1);
    assert.ok(competingServer.output.stderr.includes('端口 127.0.0.1:' + fixturePort + ' 已被占用'));
    assert.strictEqual((await request('/')).status, 302);

    browserEntrypoint = spawnHub(fixturePort, true);
    assert.strictEqual(await waitForExit(browserEntrypoint), 0, browserEntrypoint.output.stderr);
    const launchArgs = JSON.parse(fs.readFileSync(browserInvocation, 'utf8'));
    const launchedFile = launchArgs.at(-1);
    assert.ok(path.isAbsolute(launchedFile), 'the system browser receives a private launcher file');
    assert.ok(path.relative(runtimeBase, launchedFile).startsWith(path.join('antigravity2-cn', 'hub') + path.sep));
    const launchDocument = fs.readFileSync(launchedFile, 'utf8');
    const script = /<script>([\s\S]*)<\/script>/.exec(launchDocument)?.[1];
    assert.ok(script);
    let opened;
    vm.runInNewContext(script, { location: { replace: value => { opened = value; } } });
    const browserUrl = new URL(opened);
    assert.strictEqual(browserUrl.origin, origin);
    assert.strictEqual(browserUrl.search, '');
    const browserTicket = new URLSearchParams(browserUrl.hash.slice(1)).get('launch');
    assert.ok(/^[a-f0-9]{64}$/.test(browserTicket));
    assert.ok(!launchArgs.some(arg => arg.includes(browserTicket) || arg.includes('#launch=')));
    if (process.platform !== 'win32') {
        assert.equal(fs.statSync(launchedFile).mode & 0o077, 0);
        assert.equal(fs.statSync(path.dirname(launchedFile)).mode & 0o077, 0);
    }
    assert.ok(!(browserEntrypoint.output.stdout + browserEntrypoint.output.stderr).includes(browserTicket));
    const browserSession = await request('/_hub/session', {
        method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + browserTicket }
    });
    assert.strictEqual(browserSession.status, 200);
    assert.strictEqual(fs.existsSync(launchedFile), false, 'the Hub deletes the launcher after redemption');
    const authenticated = await request('/api/config', {
        headers: { Authorization: 'Bearer ' + JSON.parse(browserSession.text).session }
    });
    assert.strictEqual(authenticated.status, 200);

    const registeredFixture = name => {
        const installDir = path.join(fixture, name);
        const resourcesDir = path.join(installDir, 'resources');
        fs.mkdirSync(resourcesDir, { recursive: true });
        fs.writeFileSync(path.join(resourcesDir, 'app.asar'), 'synthetic installation');
        return { installDir, resourcesDir };
    };
    const installA = registeredFixture('registered-a');
    const installB = registeredFixture('registered-b');
    const scopeA = installationKey(installA.resourcesDir);
    const scopeB = installationKey(installB.resourcesDir);
    const account = JSON.parse(fs.readFileSync(privateConfig, 'utf8'));
    account.installations = { [scopeA]: { ...installA, settings: { workshopId: '301', blur: 4, frameRate: 60 } },
        [scopeB]: { ...installB, settings: { workshopId: '401', blur: 8 } } };
    fs.writeFileSync(privateConfig, JSON.stringify(account));
    const launchScope = async (scope, clockOffset = 0) => {
        let launch;
        const wallClock = Date.now;
        try {
            Date.now = () => wallClock() + clockOffset;
            launch = await requestHubTicket(origin, key, undefined, scope);
        } finally { Date.now = wallClock; }
        assert.equal(launch.status, 'ready');
        const exchange = await request('/_hub/session', { method: 'POST',
            headers: { Origin: origin, Authorization: 'Bearer ' + launch.ticket } });
        assert.equal(exchange.status, 200);
        return 'Bearer ' + JSON.parse(exchange.text).session;
    };
    const aSession = await launchScope(scopeA, -500);
    const bSession = await launchScope(scopeB);
    assert.equal(JSON.parse((await request('/api/config', { headers: { Authorization: aSession } })).text).blur, 4);
    assert.equal(JSON.parse((await request('/api/config', { headers: { Authorization: bSession } })).text).blur, 8);
    // The reported settings carry the frame rate: a saved choice as stored, and the engine rate when none was saved.
    // 报告的设置包含帧率：已保存的选择按原值，未保存时为引擎帧率。
    assert.equal(JSON.parse((await request('/api/config', { headers: { Authorization: aSession } })).text).frameRate, 60);
    assert.equal(JSON.parse((await request('/api/config', { headers: { Authorization: bSession } })).text).frameRate, 'native');
    const scopedApply = await apply({ blur: 9 }, { Authorization: bSession, 'X-Hub-Installation': scopeA });
    assert.equal(scopedApply.status, 202, scopedApply.text);
    const scopedUpdate = JSON.parse(fs.readFileSync(privateConfig, 'utf8'));
    assert.equal(scopedUpdate.installations[scopeA].settings.blur, 4);
    assert.equal(scopedUpdate.installations[scopeA].candidate, undefined);
    assert.equal(scopedUpdate.installations[scopeB].settings.blur, 8);
    assert.equal(scopedUpdate.installations[scopeB].candidate.settings.blur, 9);

    await request('/api/wallpapers?refresh=1');
    fs.unlinkSync(path.join(workshopItem, 'project.json'));
    fs.unlinkSync(path.join(workshopItem, 'preview.png'));
    fs.rmdirSync(workshopItem);
    const vanishedFolder = await post('/api/open-folder', { resourceId: item.resourceId });
    assert.strictEqual(vanishedFolder.status, 400);
    assert.deepStrictEqual(failureFields(vanishedFolder),
        { success: false, code: 'INVALID_REQUEST', error: '未找到壁纸。' });
    assert.ok(!vanishedFolder.text.includes(fixture));
    assert.doesNotMatch(vanishedFolder.text, /ENOENT|realpath|lstat/);

    const engine = fs.readFileSync(path.join(__dirname, 'localization_engine.js'), 'utf8');
    assert.match(engine, /execFileSync\('python', args, \{[^}]*shell: false/);
    assert.doesNotMatch(engine, /execSync\(`python/);
    const output = server.output.stdout + server.output.stderr;
    assert.ok(!output.includes(grant.ticket) && !output.includes(fixtureSession) && !output.includes(key.toString('hex')));
    assert.ok(!output.includes(fixture), 'Hub logs must omit private paths');
    console.log('security regression: PASS; EADDRINUSE exit=' + conflictingExit);
}

main().catch(error => { console.error(error, server?.output, competingServer?.output); process.exitCode = 1; })
    .finally(async () => {
        if (browserEntrypoint?.exitCode === null) browserEntrypoint.kill();
        if (competingServer?.exitCode === null) competingServer.kill();
        if (server?.exitCode === null) server.kill();
        if (browserEntrypoint) await waitForExit(browserEntrypoint);
        if (competingServer) await waitForExit(competingServer);
        if (server) await waitForExit(server);
        fs.rmSync(fixtureRoot, { recursive: true, force: true });
            console.log('fixture servers exited: ' + (server?.pid ?? 'none') + ', ' +
            (competingServer?.pid ?? 'none'));
    });
