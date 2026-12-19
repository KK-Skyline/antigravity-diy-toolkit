import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(new URL('../core/host_env.js', import.meta.url));
const source = readFileSync(new URL('../core/host_env.js', import.meta.url), 'utf8');

function windowsHost({ exitsAfter = Infinity, gracefulError } = {}) {
    const calls = [];
    const warnings = [];
    let now = 0;
    let forced = false;
    const modules = {
        child_process: { execFileSync(program, args) {
            if (program === 'tasklist') return !forced && now < exitsAfter ? 'Antigravity.exe 1234 Console' : '';
            assert.equal(program, 'taskkill');
            calls.push({ args: Array.from(args), at: now });
            if (args.includes('/f')) forced = true;
            else if (gracefulError) throw gracefulError;
        } },
        'node:timers/promises': { async setTimeout(ms) { now += ms; } }
    };
    const context = {
        module: {},
        process: { platform: 'win32' },
        performance: { now: () => now },
        console: { log() {}, warn: (...args) => warnings.push(args.join(' ')) },
        require: name => modules[name] || require(name)
    };
    runInNewContext(source, context);
    return { host: context.module.exports, calls, warnings };
}

test('the Windows installer lets a graceful close finish without forcing process termination', async () => {
    const { host, calls, warnings } = windowsHost({ exitsAfter: 2100 });
    await host.closeAntigravityProcesses('fixture');
    assert.deepEqual(calls, [{ args: ['/im', 'Antigravity.exe'], at: 0 }]);
    assert.deepEqual(warnings, []);
});

test('a refused graceful close is reported and force remains a bounded fallback', async () => {
    const error = Object.assign(new Error('fixture detail'), { code: 'FIXTURE_CLOSE_REFUSED' });
    const { host, calls, warnings } = windowsHost({ gracefulError: error });
    await host.closeAntigravityProcesses('fixture');
    assert.deepEqual(calls.map(call => call.args),
        [['/im', 'Antigravity.exe'], ['/f', '/im', 'Antigravity.exe', '/t']]);
    assert.ok(calls[1].at >= 10_000 && calls[1].at < 10_350);
    assert.match(warnings[0], /FIXTURE_CLOSE_REFUSED/);
    assert.match(warnings[1], /timed out/);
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
