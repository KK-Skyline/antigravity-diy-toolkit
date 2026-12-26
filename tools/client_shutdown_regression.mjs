import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(new URL('../core/host_env.js', import.meta.url));
const source = readFileSync(new URL('../core/host_env.js', import.meta.url), 'utf8');

const winPath = require('node:path').win32;
const installation = 'C:\\Apps\\反重力 A';
const executable = winPath.join(installation, 'Antigravity.exe');
const target = { pid: 1234, path: executable, started: '639017964006789010' };
const renderer = { ...target, pid: 3456, started: '639017964009999990' };
const other = { pid: 2345, path: 'D:\\Apps\\反重力 B\\Antigravity.exe', started: '639017964006789020' };
const alias = 'C:\\Alias\\Antigravity.exe';
const crossInstallLink = 'C:\\Another installation\\Antigravity.exe';
const resourcesAlias = 'C:\\Resources link';

function windowsHost({
    clients = [target], existing = [], currentClients, scanOutput, scanError, unknownPath,
    exitsAfter = Infinity, gracefulError = false, forceError = false
} = {}) {
    const calls = [];
    const actions = [];
    const commands = [];
    const warnings = [];
    let now = 0;
    const closed = new Set();
    const running = () => clients.filter(client => !closed.has(client.pid) &&
        (now < exitsAfter || client.path === other.path));
    const modules = {
        fs: {
            existsSync: value => existing.includes(value),
            realpathSync: { native(value) {
                if (value === unknownPath) throw Error('unavailable executable');
                if (value === resourcesAlias) return winPath.join(installation, 'resources');
                if (value.toLowerCase() === winPath.dirname(alias).toLowerCase()) return installation;
                if ([alias, executable, crossInstallLink].some(candidate => candidate.toLowerCase() === value.toLowerCase())) {
                    return executable;
                }
                return value;
            } }
        },
        path: winPath,
        child_process: { execFileSync(program, args, options) {
            assert.equal(winPath.basename(program), 'powershell.exe');
            assert.equal(options.encoding, 'utf8');
            commands.push({ program, args: Array.from(args), options });
            const script = args.at(-1);
            assert.match(script, /OutputEncoding/);
            if (script.includes('GetProcessesByName')) {
                assert.match(script, /ConvertTo-Json -InputObject \$clients/);
                if (scanError) throw scanError;
                return scanOutput ?? JSON.stringify(running());
            }

            const { AG_CLIENT_CLOSE_MODE: mode, AG_CLIENT_IDENTITIES: identities } = options.env;
            assert.match(script, /\$client\.Handle[\s\S]*\.StartTime[\s\S]*\.MainModule\.FileName[\s\S]*\.Kill\(\)/);
            assert.match(script, /\.CloseMainWindow\(\)/);
            const requested = JSON.parse(identities);
            calls.push({ mode, requested, at: now });
            const active = currentClients ? currentClients(mode) : running();
            for (const identity of requested) {
                const live = active.find(client => client.pid === identity.pid);
                if (live?.started !== identity.started || live.path !== identity.path) continue;
                actions.push({ mode, pid: identity.pid });
                if (mode === 'force') {
                    if (forceError) throw Error('fixture force failure');
                    closed.add(identity.pid);
                }
            }
            return mode === 'graceful' && gracefulError ? 'graceful-failed' : 'ok';
        } },
        'node:timers/promises': { async setTimeout(ms) { now += ms; } }
    };
    const context = {
        module: {},
        process: { platform: 'win32', env: { SystemRoot: process.env.SystemRoot } },
        performance: { now: () => now },
        console: { log() {}, warn: (...args) => warnings.push(args.join(' ')) },
        require: name => modules[name] || require(name)
    };
    runInNewContext(source, context);
    return { host: context.module.exports, calls, actions, commands, warnings };
}

test('Windows process scan reserves enough timeout for cold PowerShell startup', () => {
    const { host, commands } = windowsHost({ clients: [] });
    assert.equal(host.checkIfAppIsRunning(installation), false);
    assert.equal(commands.length, 1);
    assert.ok(commands[0].options.timeout >= 15_000, `expected timeout >= 15000ms, got ${commands[0].options.timeout}`);
});

test('another Windows installation does not count as the target or receive a close request', async () => {
    const { host, calls } = windowsHost({ clients: [other] });
    assert.equal(host.checkIfAppIsRunning(installation), false);
    await host.closeAntigravityProcesses(installation);
    assert.deepEqual(calls, []);
});

test('Windows accepts a resources path and canonicalizes candidate executable paths', async () => {
    const candidate = { ...target, path: alias.toUpperCase() };
    const { host, calls, warnings } = windowsHost({ clients: [other, candidate], exitsAfter: 2100 });
    const resources = winPath.join(installation, 'Resources');
    assert.equal(host.windowsClientExecutable(resources), executable);
    assert.equal(host.windowsClientExecutable(resourcesAlias), executable);
    assert.equal(host.checkIfAppIsRunning(resources), true);
    await host.closeAntigravityProcesses(resources);
    assert.deepEqual(calls, [{ mode: 'graceful', requested: [candidate], at: 0 }]);
    assert.deepEqual(warnings, []);
});

test('Windows uses the selected child archive when an installation root is itself named resources', async () => {
    const nested = winPath.join(installation, 'resources');
    const child = winPath.join(nested, 'resources');
    const { host, calls } = windowsHost({ clients: [target], existing: [child,
        winPath.join(nested, 'app.asar'), winPath.join(child, 'app.asar')] });
    assert.equal(host.resolveResourcesDir(nested), child);
    assert.equal(host.windowsClientExecutable(nested, child), winPath.join(nested, 'Antigravity.exe'));
    assert.equal(host.checkIfAppIsRunning(nested, child), false);
    await host.closeAntigravityProcesses(nested, child);
    assert.deepEqual(calls, []);
});

test('Windows force after grace targets verified same-install processes only', async () => {
    const { host, calls, actions, warnings } = windowsHost({ clients: [target, other, renderer], gracefulError: true });
    await host.closeAntigravityProcesses(installation);
    assert.deepEqual(calls.map(({ mode, requested }) => ({ mode, requested })), [
        { mode: 'graceful', requested: [target, renderer] }, { mode: 'force', requested: [target, renderer] }
    ]);
    assert.ok(calls[1].at >= 10_000 && calls[1].at < 10_350);
    assert.deepEqual(actions.map(({ pid }) => pid), [target.pid, renderer.pid, target.pid, renderer.pid]);
    assert.equal(host.checkIfAppIsRunning(installation), false);
    assert.match(warnings[0], /request failed/);
    assert.match(warnings[1], /timed out/);
});

for (const mode of ['graceful', 'force']) {
    test(`Windows revalidates PID incarnation and executable when issuing ${mode} close`, async () => {
        const replacement = { ...other, pid: target.pid };
        const sameInstallReplacement = { ...renderer, pid: target.pid };
        const changedPath = { ...target, path: other.path };
        for (const client of [replacement, sameInstallReplacement, changedPath]) {
            const { host, actions } = windowsHost({
                clients: [target],
                currentClients: currentMode => currentMode === mode ? [client] : [target],
                exitsAfter: mode === 'graceful' ? 350 : Infinity
            });
            await host.closeAntigravityProcesses(installation);
            assert.deepEqual(actions, mode === 'graceful' ? [] : [{ mode: 'graceful', pid: target.pid }]);
        }
    });
}

test('Windows stops when a new target incarnation appears during graceful close', async () => {
    const clients = [target];
    const { host, calls } = windowsHost({
        clients,
        currentClients() {
            clients[0] = { ...renderer, pid: target.pid };
            return [target];
        }
    });
    await assert.rejects(host.closeAntigravityProcesses(installation), /重新启动.*手动关闭/);
    assert.deepEqual(calls.map(({ mode }) => mode), ['graceful']);
});

test('unknown Windows identities and failed enumeration stop before any close', async () => {
    for (const fixtures of [
        { scanError: Error('access denied') },
        { scanOutput: 'not-json' },
        { scanOutput: JSON.stringify(target) },
        { clients: [target, { ...other, path: null }] },
        { clients: [target, { ...other, path: '\\Apps\\Antigravity.exe' }] },
        { clients: [target, { ...other, started: 639017964006789020 }] },
        { clients: [target, { ...other, pid: target.pid }] },
        { clients: [target, other], unknownPath: other.path },
        { clients: [{ ...other, path: crossInstallLink }] },
        { clients: [other], unknownPath: executable }
    ]) {
        const { host, calls } = windowsHost(fixtures);
        assert.throws(() => host.checkIfAppIsRunning(installation), /无法核验.*手动关闭/);
        await assert.rejects(host.closeAntigravityProcesses(installation), /无法核验.*手动关闭/);
        assert.deepEqual(calls, []);
    }
    assert.equal(windowsHost({ clients: [] }).host.checkIfAppIsRunning(installation), false);
});

test('Windows reports a denied forced close', async () => {
    const { host } = windowsHost({ forceError: true });
    await assert.rejects(host.closeAntigravityProcesses(installation), /无法核验或关闭.*手动关闭/);
});

test('Windows PowerShell runs the inventory and safely handles a missing PID', {
    skip: process.platform !== 'win32'
}, async () => {
    const { host, commands } = windowsHost({ exitsAfter: 350 });
    await host.closeAntigravityProcesses(installation);
    const { execFileSync } = require('node:child_process');
    const [scan, close] = commands;
    const run = ({ program, args, options }, script, extraEnv = {}) => execFileSync(
        program, [...args.slice(0, -1), script], { ...options, env: { ...process.env, ...extraEnv } }
    ).trim();
    const scanSource = scan.args.at(-1);
    const candidateSource = "[Diagnostics.Process]::GetProcessesByName('Antigravity')";
    assert.ok(scanSource.includes(candidateSource));
    const scanFixture = expression => JSON.parse(run(scan, scanSource.replace(candidateSource, expression)));
    assert.deepEqual(scanFixture('@()'), []);
    const records = scanFixture('[Diagnostics.Process]::GetProcessById($PID)');
    assert.equal(records.length, 1);
    assert.ok(Number.isInteger(records[0].pid) && records[0].pid > 0);
    assert.equal(winPath.basename(records[0].path).toLowerCase(), 'powershell.exe');
    assert.match(records[0].started, /^[1-9]\d{0,18}$/);
    for (const mode of ['graceful', 'force']) {
        const status = run(close, close.args.at(-1), {
            AG_CLIENT_CLOSE_MODE: mode,
            AG_CLIENT_IDENTITIES: JSON.stringify([{ ...target, pid: 2147483647 }])
        });
        assert.equal(status, 'ok');
    }

    // A machine with a slow module search path must not need discovery to handle JSON.
    // 模块搜索路径很慢时，处理 JSON 不应依赖自动发现。
    const isolated = "$PSModuleAutoLoadingPreference = 'None'; ";
    assert.deepEqual(JSON.parse(run(scan, isolated + scanSource.replace(candidateSource, '@()'))), []);
    assert.equal(run(close, isolated + close.args.at(-1), { AG_CLIENT_IDENTITIES: '[]' }), 'ok');
});

test('macOS still allows the caller to recheck after a process exits during the close request', async () => {
    const app = '/Applications/Antigravity.app';
    const executable = app + '/Contents/MacOS/Antigravity';
    const warnings = [];
    let slept = false;
    const modules = {
        child_process: { execFileSync(program) {
            if (program === '/usr/bin/pgrep') return '1234';
            assert.equal(program, '/usr/bin/osascript');
            return JSON.stringify({ pid: 1234, path: executable });
        } },
        fs: { realpathSync: value => value },
        path: require('node:path').posix,
        'node:timers/promises': { async setTimeout(ms) { assert.equal(ms, 1500); slept = true; } }
    };
    const context = {
        module: {},
        process: { platform: 'darwin', pid: 9999, kill() { throw Object.assign(Error('gone'), { code: 'ESRCH' }); } },
        console: { log() {}, warn: (...args) => warnings.push(args.join(' ')) },
        require: name => modules[name] || require(name)
    };
    runInNewContext(source, context);
    await context.module.exports.closeAntigravityProcesses(app);
    assert.ok(slept);
    assert.match(warnings[0], /ESRCH/);
});
