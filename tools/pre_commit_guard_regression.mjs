#!/usr/bin/env node
// Regression for tools/pre_commit_guard.mjs: pure checks, real git staging, and path -> gate routing.
// 护栏回归：纯函数用例 + 真实暂存区端到端用例 + 路径到门禁的路由映射。

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const GUARD = join(ROOT, 'tools', 'pre_commit_guard.mjs');

const guard = await import(pathToFileURL(GUARD).href);

let checks = 0;
const ok = (label) => { checks += 1; console.log(`  ok  ${label}`); };

// Fixtures are assembled from fragments so this file never carries a literal credential.
const FAKE_GITHUB_TOKEN = ['gh', 'p_', 'Z'.repeat(36)].join('');
const FAKE_OPENAI_KEY = ['sk', '-', 'Q'.repeat(32)].join('');
const FAKE_GOOGLE_KEY = ['AIza', 'B'.repeat(35)].join('');
const PRIVATE_KEY_HEADER = ['-----BEGIN ', 'RSA PRIVATE KEY', '-----'].join('');

// ---- pure checks -------------------------------------------------------------------------------

assert.deepEqual(guard.checkForbiddenPaths(['docs/readme.md']), []);
assert.equal(guard.checkForbiddenPaths(['wallpaper_config.json'])[0].rule, 'personal-wallpaper-config');
assert.equal(guard.checkForbiddenPaths(['nested/wallpaper_config.json'])[0].rule, 'personal-wallpaper-config');
assert.equal(guard.checkForbiddenPaths(['.env'])[0].rule, 'env-file');
assert.equal(guard.checkForbiddenPaths(['config/.env.local'])[0].rule, 'env-file');
assert.deepEqual(guard.checkForbiddenPaths(['.env.example']), []);
assert.equal(guard.checkForbiddenPaths(['auth.json'])[0].rule, 'auth-json');
assert.equal(guard.checkForbiddenPaths(['.claude/worktrees/copy/x.js'])[0].rule, 'local-worktree');
assert.equal(guard.checkForbiddenPaths(['certs/server.pem'])[0].rule, 'key-material');
assert.equal(guard.checkForbiddenPaths(['certs/server.KEY'])[0].rule, 'key-material');
// Case-insensitive file systems hand back whatever spelling the user typed, so every rule must fold case.
assert.equal(guard.checkForbiddenPaths(['Wallpaper_Config.json'])[0].rule, 'personal-wallpaper-config');
assert.equal(guard.checkForbiddenPaths(['nested/WALLPAPER_CONFIG.JSON'])[0].rule, 'personal-wallpaper-config');
assert.equal(guard.checkForbiddenPaths(['.ENV'])[0].rule, 'env-file');
assert.equal(guard.checkForbiddenPaths(['config/.Env.Local'])[0].rule, 'env-file');
assert.deepEqual(guard.checkForbiddenPaths(['.ENV.EXAMPLE']), []);
assert.equal(guard.checkForbiddenPaths(['AUTH.JSON'])[0].rule, 'auth-json');
assert.equal(guard.checkForbiddenPaths(['.claude/Worktrees/Copy/x.js'])[0].rule, 'local-worktree');
assert.equal(guard.checkForbiddenPaths(['Certs/Server.Pem'])[0].rule, 'key-material');
assert.equal(guard.checkForbiddenPaths(['certs\\id_rsa.pem'])[0].rule, 'key-material');
ok('forbidden path rules, including case and separator variants');

assert.deepEqual(guard.checkSecrets('notes.md', 'nothing to see here'), []);
assert.equal(guard.checkSecrets('notes.md', `token ${FAKE_GITHUB_TOKEN}`)[0].rule, 'github-token');
assert.equal(guard.checkSecrets('notes.md', `pat ${['github', '_pat_', 'A'.repeat(30)].join('')}`)[0].rule, 'github-pat');
assert.equal(guard.checkSecrets('notes.md', `key ${FAKE_OPENAI_KEY}`)[0].rule, 'openai-key');
assert.equal(guard.checkSecrets('notes.md', `key ${FAKE_GOOGLE_KEY}`)[0].rule, 'google-api-key');
assert.equal(guard.checkSecrets('notes.md', PRIVATE_KEY_HEADER)[0].rule, 'private-key');
assert.equal(guard.checkSecrets('notes.md', `access ${['AKIA', 'ABCDEFGHIJKLMNOP'].join('')}`)[0].rule, 'aws-access-key');
const markedLine = `token ${FAKE_GITHUB_TOKEN} // ${guard.SECRET_ALLOW_MARKER}`;
assert.deepEqual(guard.checkSecrets('notes.md', markedLine), [], 'an explicit allow marker must clear the line');
// A matched pattern is only the first credential on the line; a masked excerpt still echo-attacks the rest.
// 只脱敏命中的那一段，同行第二份凭据就会原样回显，故报告里完全不带行内容。
const duplicateSameLine = guard.checkSecrets('notes.md', `a ${FAKE_GITHUB_TOKEN} b ${FAKE_GITHUB_TOKEN}`);
assert.equal(duplicateSameLine.length, 1);
assert.doesNotMatch(duplicateSameLine[0].message, new RegExp(FAKE_GITHUB_TOKEN), 'a repeated credential must not be echoed');
const mixedSameLine = guard.checkSecrets('notes.md', `a ${FAKE_GITHUB_TOKEN} b ${FAKE_OPENAI_KEY}`);
assert.deepEqual(mixedSameLine.map((finding) => finding.rule).sort(), ['github-token', 'openai-key']);
for (const finding of mixedSameLine) {
    assert.doesNotMatch(finding.message, new RegExp(FAKE_GITHUB_TOKEN));
    assert.doesNotMatch(finding.message, new RegExp(FAKE_OPENAI_KEY.replace('-', '[-]')));
    assert.equal(finding.line, 1);
}
ok('credential patterns, allow marker, and no-echo reporting');

const crlf = (lines) => Buffer.from(lines.join('\r\n'), 'utf8');
const batOk = crlf(['@chcp 65001 >nul', '@echo off', 'echo ok']);
assert.deepEqual(guard.checkBatFile('ok.bat', batOk), []);
assert.equal(guard.checkBatFile('bom.bat', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), batOk]))[0].rule, 'bat-bom');
assert.equal(guard.checkBatFile('lf.bat', Buffer.from('@chcp 65001 >nul\n@echo off\n', 'utf8'))[0].rule, 'bat-line-ending');
assert.equal(guard.checkBatFile('gbk.bat', Buffer.from([0x40, 0x63, 0x68, 0x63, 0x70, 0x20, 0x36, 0x35, 0x30, 0x30, 0x31, 0x20, 0x3e, 0x6e, 0x75, 0x6c, 0x0d, 0x0a, 0xd6, 0xd0, 0x0d, 0x0a]))[0].rule, 'bat-encoding');
assert.equal(guard.checkBatFile('nochcp.bat', crlf(['@echo off', 'echo ok']))[0].rule, 'bat-codepage');
ok('bat encoding, BOM, CRLF and code-page rules');

assert.deepEqual(guard.planCommands(['docs/readme.md']).map((command) => command.label), []);
assert.deepEqual(guard.planCommands(['plugins/theme-studio/studio.css']).map((command) => command.label),
    ['theme studio regression', 'npm run test:plugin']);
assert.deepEqual(guard.planCommands(['theme-acrylic.css']).map((command) => command.label),
    ['theme studio regression', 'npm run test:plugin']);
assert.deepEqual(guard.planCommands(['design/deep_obsidian_orbit.html']).map((command) => command.label),
    ['theme studio regression', 'npm run test:plugin']);
assert.deepEqual(guard.planCommands(['hub.js']).map((command) => command.label),
    ['npm run test:hub-i18n', 'npm run test:hub-launcher', 'npm run test:security']);
assert.deepEqual(guard.planCommands(['hub_i18n.css']).map((command) => command.label),
    ['npm run test:hub-i18n', 'npm run test:hub-launcher', 'npm run test:security']);
assert.deepEqual(guard.planCommands(['wallpaper_hub_server.js']).map((command) => command.label),
    ['npm run test:hub-i18n', 'npm run test:hub-launcher', 'npm run test:security']);
assert.deepEqual(guard.planCommands(['plugins/wallpaper-hub-launcher/labels.js']).map((command) => command.label),
    ['npm run test:hub-i18n', 'npm run test:hub-launcher', 'npm run test:security']);
assert.deepEqual(guard.planCommands(['dicts/common.json']).map((command) => command.label), ['npm run test:dicts']);
assert.deepEqual(guard.planCommands(['dicts_tw/common.json']).map((command) => command.label), ['npm run test:dicts']);
assert.deepEqual(guard.planCommands(['tools/pre_commit_guard.mjs']).map((command) => command.label), ['npm run test:pre-commit']);
assert.deepEqual(guard.planCommands(['.githooks/pre-commit']).map((command) => command.label), ['npm run test:pre-commit']);
assert.deepEqual(guard.planCommands(['tools/pre_commit_guard_regression.mjs']).map((command) => command.label),
    ['npm run test:pre-commit']);
assert.deepEqual(guard.planCommands(['localization_engine.js']).map((command) => command.label),
    ['npm run test:asar', 'npm run test:fast-asar', 'npm run test:maintenance']);
assert.deepEqual(guard.planCommands(['core/asar_engine.mjs']).map((command) => command.label),
    ['npm run test:asar', 'npm run test:fast-asar', 'npm run test:maintenance']);
assert.deepEqual(guard.planCommands(['plugins/i18n-zh/plugin.json']).map((command) => command.label),
    ['npm run test:plugin']);
assert.deepEqual(guard.planCommands(['plugins/wallpaper-hub-launcher/plugin.json']).map((command) => command.label),
    ['npm run test:plugin', 'npm run test:hub-i18n', 'npm run test:hub-launcher', 'npm run test:security']);
assert.deepEqual(guard.planCommands(['plugins/theme-studio/plugin.json']).map((command) => command.label),
    ['theme studio regression', 'npm run test:plugin']);
assert.deepEqual(guard.planCommands(['plugins/fx-rain/index.js']).map((command) => command.label), []);
assert.deepEqual(guard.planCommands(['plugins/readability-control/readability.css']).map((command) => command.label),
    ['npm run test:readability']);
assert.deepEqual(guard.planCommands(['plugins/readability-control/plugin.json']).map((command) => command.label),
    ['npm run test:readability', 'npm run test:plugin']);
ok('path to gate routing');

// ---- end-to-end against a real index -----------------------------------------------------------

// The scratch repository is created inside the try block, so an early failure still removes it.
let repo = null;

try {
    repo = mkdtempSync(join(tmpdir(), 'pre-commit-guard-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: repo });

    const git = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
    const stage = (file, data) => {
        const target = join(repo, file);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, data);
        git(['add', '--', file]);
    };
    const reset = () => git(['rm', '-r', '--cached', '--quiet', '-f', '.']);
    const runGuard = (env = {}) => {
        const result = spawnSync(process.execPath, [GUARD], {
            cwd: repo,
            encoding: 'utf8',
            env: { ...process.env, PRE_COMMIT_SKIP_TESTS: '1', ...env }
        });
        return { code: result.status, out: `${result.stdout || ''}${result.stderr || ''}` };
    };

    stage('docs/readme.md', 'safe\n');
    let result = runGuard();
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /staged content clean/);
    reset();
    ok('a clean staged file passes');

    stage('wallpaper_config.json', '{}\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /wallpaper_config\.json/);
    reset();
    ok('blocks wallpaper_config.json');

    stage('.env', 'TOKEN=1\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /forbidden path/);
    reset();
    stage('.env.example', 'TOKEN=\n');
    result = runGuard();
    assert.equal(result.code, 0, result.out);
    reset();
    ok('blocks .env but allows .env.example');

    stage('.claude/worktrees/composer/theme-acrylic.css', 'body{}\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /local-only worktree copy/);
    reset();
    ok('blocks .claude/worktrees copies');

    stage('certs/id_rsa.pem', 'x\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /private key or certificate material/);
    reset();
    ok('blocks key material by extension');

    stage('docs/leak.md', ['# notes', PRIVATE_KEY_HEADER, `token ${FAKE_GITHUB_TOKEN}`, `key ${FAKE_OPENAI_KEY}`].join('\n'));
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /possible credential \(private-key\)/);
    assert.match(result.out, /possible credential \(github-token\)/);
    assert.match(result.out, /possible credential \(openai-key\)/);
    assert.doesNotMatch(result.out, new RegExp(FAKE_GITHUB_TOKEN), 'the secret itself must not be echoed');
    reset();
    ok('blocks credential patterns without echoing them');

    // Each variant lives in a fresh directory: Win32 `git add` silently ignores a pathspec whose
    // spelling only differs in case from a file already on disk, which would make these checks vacuous.
    // 每个变体都放进新目录：Win32 上若同名文件已存在，仅大小写不同的 pathspec 会被 git 静默忽略。
    stage('state/Wallpaper_Config.json', '{}\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /forbidden path \(personal wallpaper state of this machine\)/);
    reset();
    stage('state/.ENV', 'TOKEN=1\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /environment file that may hold credentials/);
    reset();
    stage('AUTH.JSON', '{}\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /stored session credentials/);
    reset();
    stage('.claude/Worktrees/copy/x.js', 'module.exports = 1;\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /local-only worktree copy/);
    reset();
    ok('case-variant paths are blocked on case-insensitive file systems');

    stage('scripts/token.bat', crlf(['@chcp 65001 >nul', '@echo off', `set "T=${FAKE_GITHUB_TOKEN}"`]));
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /possible credential \(github-token\)/);
    assert.doesNotMatch(result.out, new RegExp(FAKE_GITHUB_TOKEN), 'a .bat credential must not be echoed');
    assert.doesNotMatch(result.out, /bat-(encoding|bom|line-ending|codepage)/, 'the compliant encoding itself must still pass');
    reset();
    ok('a compliant .bat is still scanned for credentials');

    stage('scripts/gbk.bat', Buffer.from([0x40, 0x63, 0x68, 0x63, 0x70, 0x20, 0x36, 0x35, 0x30, 0x30, 0x31, 0x20, 0x3e, 0x6e, 0x75, 0x6c, 0x0d, 0x0a, 0xd6, 0xd0, 0x0d, 0x0a]));
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /bat-encoding/);
    reset();
    stage('scripts/bom.bat', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), batOk]));
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /bat-bom/);
    reset();
    stage('scripts/lf.bat', Buffer.from('@chcp 65001 >nul\n@echo off\n', 'utf8'));
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /bat-line-ending/);
    reset();
    stage('scripts/nochcp.bat', crlf(['@echo off', 'echo ok']));
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /bat-codepage/);
    reset();
    stage('scripts/good.bat', batOk);
    result = runGuard();
    assert.equal(result.code, 0, result.out);
    reset();
    ok('bat guard blocks GBK, BOM, LF and missing code page, allows the compliant twin');

    stage('src/broken.js', 'module.exports = {\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /js-syntax/);
    reset();
    stage('src/broken.mjs', 'export const = 1;\n');
    result = runGuard();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /js-syntax/);
    reset();
    ok('js and mjs syntax errors are blocked');

    stage('src/ok.js', 'module.exports = 1;\n');
    writeFileSync(join(repo, 'src/ok.js'), `module.exports = '${FAKE_GITHUB_TOKEN}';\n`);
    result = runGuard();
    assert.equal(result.code, 0, result.out);
    assert.doesNotMatch(result.out, /possible credential/);
    reset();
    ok('worktree edits alone never trip the guard (staged blob is what counts)');

    stage('hub.js', 'module.exports = 1;\n');
    result = runGuard();
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /REGRESSION GATES SKIPPED/);
    assert.match(result.out, /npm run test:security/);
    reset();
    ok('PRE_COMMIT_SKIP_TESTS=1 warns loudly instead of running the gates');

    stage('src/ok.js', 'module.exports = 1;\n');
    result = runGuard({ PRE_COMMIT_SKIP_TESTS: '' });
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /no gate matched/, 'a path outside every route runs no gates');
    reset();
    ok('unrouted paths run no gates');
} finally {
    rmSync(repo, { recursive: true, force: true });
}

console.log('');
console.log(`pre_commit_guard_regression: PASS (${checks} groups)`);
