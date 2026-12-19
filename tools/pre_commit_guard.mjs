#!/usr/bin/env node
// Zero-dependency pre-commit guard.
// Inspects the STAGED blobs only (never the worktree) so unstaged edits can neither hide nor fake a violation.
// 零依赖 pre-commit 护栏：只读暂存区 blob，不读工作树，未暂存的改动既不会误报也不会漏报。

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';import { pathToFileURL } from 'node:url';

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const CHCP_FIRST_LINE = '@chcp 65001 >nul';
const MAX_BLOB_BYTES = 32 * 1024 * 1024;

// Windows and macOS file systems are case-insensitive, so every path rule compares the normalized form:
// forward slashes only and lower case. Otherwise `git add .ENV` or `Wallpaper_Config.json` slips through.
// 大小写不敏感的文件系统上，逐字比较会被 `.ENV`、`Wallpaper_Config.json` 这类写法绕过，故统一规范化后匹配。
export function normalizePath(file) {
    return file.replace(/\\/g, '/').toLowerCase();
}

// Paths that must never enter the repository, whatever the branch or reason.
export const FORBIDDEN_PATHS = [
    {
        id: 'personal-wallpaper-config',
        test: (file) => file === 'wallpaper_config.json' || file.endsWith('/wallpaper_config.json'),
        reason: 'personal wallpaper state of this machine'
    },
    {
        id: 'env-file',
        test: (file) => /(^|\/)\.env(\..+)?$/.test(file) && !/(^|\/)\.env\.example$/.test(file),
        reason: 'environment file that may hold credentials'
    },
    {
        id: 'auth-json',
        test: (file) => /(^|\/)auth\.json$/.test(file),
        reason: 'stored session credentials'
    },
    {
        id: 'local-worktree',
        test: (file) => file.startsWith('.claude/worktrees/') || file.includes('/.claude/worktrees/'),
        reason: 'local-only worktree copy'
    },
    {
        id: 'key-material',
        test: (file) => /\.(pem|key|p12)$/.test(file),
        reason: 'private key or certificate material'
    }
];

// High-confidence credential shapes. Kept narrow on purpose: every hit is a blocker, so false positives cost trust.
export const SECRET_PATTERNS = [
    { id: 'private-key', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
    { id: 'github-token', re: /\bghp_[A-Za-z0-9]{30,}/ },
    { id: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{30,}/ },
    { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
    { id: 'openai-key', re: /\bsk-[A-Za-z0-9]{20,}/ },
    { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { id: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ }
];

// An explicit opt-out on a single line, for fixtures and documentation that must spell a pattern out.
export const SECRET_ALLOW_MARKER = 'pre-commit-guard:allow-secret';

const TEXT_SKIP_EXTENSIONS = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|7z|asar|exe|dll|node|woff2?|ttf|otf|mp3|mp4|webm|wasm)$/i;

export function looksBinary(buffer) {
    return buffer.includes(0);
}

export function planForbiddenPath(file) {
    const normalized = normalizePath(file);
    return FORBIDDEN_PATHS.find((rule) => rule.test(normalized)) || null;
}

export function checkForbiddenPaths(files) {
    const findings = [];
    for (const file of files) {
        const rule = planForbiddenPath(file);
        if (rule) findings.push({ file, rule: rule.id, message: `forbidden path (${rule.reason})` });
    }
    return findings;
}

// The report names the file, the line and the rule, never the line itself: masking a matched pattern
// still leaks a second credential on the same line, so no excerpt is printed at all.
// 只报 文件:行号 + 规则，绝不输出行内容：仅把命中的那一段替换成 [REDACTED] 仍会泄露同一行里的第二份凭据。
export function checkSecrets(file, text) {
    if (TEXT_SKIP_EXTENSIONS.test(file)) return [];
    const findings = [];
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (line.includes(SECRET_ALLOW_MARKER)) continue;
        for (const pattern of SECRET_PATTERNS) {
            if (!pattern.re.test(line)) continue;
            findings.push({ file, line: index + 1, rule: pattern.id, message: `possible credential (${pattern.id}); line content withheld` });
        }
    }
    return findings;
}

// .bat files run under cmd.exe, so the bytes matter: UTF-8, no BOM, CRLF only, and the code page switch on line 1.
export function checkBatFile(file, buffer) {
    const findings = [];
    if (buffer.subarray(0, 3).equals(BOM)) {
        findings.push({ file, rule: 'bat-bom', message: 'must not start with a UTF-8 BOM' });
    }
    let text = null;
    try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
        findings.push({ file, rule: 'bat-encoding', message: 'must be valid UTF-8 (got legacy code page bytes)' });
    }
    const cr = (buffer.toString('latin1').match(/\r/g) || []).length;
    const lf = (buffer.toString('latin1').match(/\n/g) || []).length;
    if (!(cr === lf && cr > 0)) {
        findings.push({ file, rule: 'bat-line-ending', message: `must use CRLF only (CR=${cr}, LF=${lf})` });
    }
    if (text !== null) {
        const first = text.replace(/^\uFEFF/, '').split('\n')[0].replace(/\r$/, '');
        if (first !== CHCP_FIRST_LINE) {
            findings.push({ file, rule: 'bat-codepage', message: `first line must be "${CHCP_FIRST_LINE}" (got "${first}")` });
        }
    }
    return findings;
}

export function checkJsSyntax(file, buffer) {
    const extension = file.endsWith('.mjs') ? '.mjs' : '.js';
    const dir = mkdtempSync(join(tmpdir(), 'pre-commit-guard-'));
    const target = join(dir, `staged${extension}`);
    try {
        writeFileSync(target, buffer);
        const result = spawnSync(process.execPath, ['--check', target], { encoding: 'utf8' });
        if (result.status === 0) return [];
        const detail = (result.stderr || result.stdout || '').split('\n').filter(Boolean).slice(0, 3).join(' | ');
        return [{ file, rule: 'js-syntax', message: `node --check failed: ${detail}` }];
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

// Every rule names the regression that can catch a breakage in those files.
// 每条路由都指向真能抓到该类改坏的回归；核心运行时（localization_engine.js、core/*）与插件清单同样有门禁。
export const GUARD_ROUTES = [
    {
        id: 'theme-studio',
        test: (file) => file.startsWith('plugins/theme-studio/') ||
            file === 'design/deep_obsidian_orbit.html' ||
            file === 'theme-acrylic.css' ||
            file === 'tools/theme_studio_v2_regression.mjs',
        commands: [
            { label: 'theme studio regression', kind: 'node', file: 'tools/theme_studio_v2_regression.mjs' },
            { label: 'npm run test:plugin', kind: 'npm', script: 'test:plugin' }
        ]
    },
    {
        id: 'readability-control',
        test: (file) => file.startsWith('plugins/readability-control/') ||
            file === 'tools/readability_control_regression.mjs',
        commands: [{ label: 'npm run test:readability', kind: 'npm', script: 'test:readability' }]
    },
    {
        id: 'core-runtime',
        test: (file) => file === 'localization_engine.js' ||
            file.startsWith('core/') ||
            file === 'asar_transaction.mjs' ||
            file === 'asar_transaction_regression.mjs' ||
            file === 'tools/fast_asar_regression.mjs' ||
            file === 'tools/harness_maintenance_regression.mjs',
        commands: [
            { label: 'npm run test:asar', kind: 'npm', script: 'test:asar' },
            { label: 'npm run test:fast-asar', kind: 'npm', script: 'test:fast-asar' },
            { label: 'npm run test:maintenance', kind: 'npm', script: 'test:maintenance' }
        ]
    },
    {
        id: 'plugin-manifest',
        test: (file) => /^plugins\/[^/]+\/plugin\.json$/.test(file) ||
            file === 'tools/plugin_architecture_regression.mjs',
        commands: [{ label: 'npm run test:plugin', kind: 'npm', script: 'test:plugin' }]
    },
    {
        id: 'wallpaper-hub',
        test: (file) => file === 'hub.js' ||
            file.startsWith('hub_i18n.') ||
            file === 'wallpaper_hub_server.js' ||
            file === 'core/cli_help.js' ||
            file.startsWith('plugins/wallpaper-hub-launcher/') ||
            file === 'tools/hub_i18n_regression.mjs' ||
            file === 'tools/wallpaper_hub_launcher_regression.mjs' ||
            file === 'security_regression.js',
        commands: [
            { label: 'npm run test:hub-i18n', kind: 'npm', script: 'test:hub-i18n' },
            { label: 'npm run test:hub-launcher', kind: 'npm', script: 'test:hub-launcher' },
            { label: 'npm run test:security', kind: 'npm', script: 'test:security' }
        ]
    },
    {
        id: 'dictionaries',
        // tools/compare_dicts.js checks dicts/ and dicts_tw/ at the repository root.
        test: (file) => file.startsWith('dicts/') || file.startsWith('dicts_tw/') || file === 'tools/compare_dicts.js',
        commands: [{ label: 'npm run test:dicts', kind: 'npm', script: 'test:dicts' }]
    },
    {
        id: 'pre-commit-guard',
        test: (file) => file.startsWith('.githooks/') ||
            file === 'tools/pre_commit_guard.mjs' ||
            file === 'tools/pre_commit_guard_regression.mjs',
        commands: [{ label: 'npm run test:pre-commit', kind: 'npm', script: 'test:pre-commit' }]
    }
];

export function planCommands(files) {
    const plan = [];
    const seen = new Set();
    for (const route of GUARD_ROUTES) {
        if (!files.some((file) => route.test(file))) continue;
        for (const command of route.commands) {
            const key = command.label;
            if (seen.has(key)) continue;
            seen.add(key);
            plan.push({ ...command, route: route.id });
        }
    }
    return plan;
}

export function collectStagedFiles(root) {
    const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: MAX_BLOB_BYTES
    });
    return out.split('\0').filter(Boolean);
}

export function readStagedBlob(root, file) {
    return execFileSync('git', ['show', `:${file}`], { cwd: root, maxBuffer: MAX_BLOB_BYTES });
}

// Only the staged bytes are inspected; a worktree edit alone must never trip the guard.
export function checkStagedContent(root, files) {
    const findings = [...checkForbiddenPaths(files)];
    for (const file of files) {
        if (planForbiddenPath(file)) continue;
        const buffer = readStagedBlob(root, file);
        if (buffer.length > MAX_BLOB_BYTES) {
            findings.push({ file, rule: 'blob-too-large', message: 'staged blob is too large to inspect' });
            continue;
        }
        if (file.toLowerCase().endsWith('.bat')) {
            findings.push(...checkBatFile(file, buffer));
        }
        if (looksBinary(buffer)) continue;
        if (/\.(m?js)$/i.test(file)) findings.push(...checkJsSyntax(file, buffer));
        findings.push(...checkSecrets(file, buffer.toString('utf8')));
    }
    return findings;
}

export function runCommand(command, root) {
    // A single command string keeps Node from warning about shell plus argument arrays (DEP0190).
    // script names come from GUARD_ROUTES, never from staged content, so concatenation is safe.
    // Windows 上 .cmd 必须经 shell 解析：直接传一条命令字符串，避免 shell+args 的弃用告警。
    const result = command.kind === 'npm'
        ? process.platform === 'win32'
            ? spawnSync(`npm run ${command.script}`, { cwd: root, stdio: 'inherit', shell: true })
            : spawnSync('npm', ['run', command.script], { cwd: root, stdio: 'inherit' })
        : spawnSync(process.execPath, [command.file], { cwd: root, stdio: 'inherit' });
    return result.status === 0;
}

export function reportFindings(findings) {
    console.error('');
    console.error('[pre-commit] blocked: staged content failed the safety guard');
    for (const finding of findings) {
        const where = finding.line ? `${finding.file}:${finding.line}` : finding.file;
        console.error(`  - ${where}  ${finding.message}  [${finding.rule}]`);
    }
    console.error('');
    console.error('Fix the staged content, or `git restore --staged <path>` to leave it out of this commit.');
    console.error('');
}

export function main() {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    const files = collectStagedFiles(root);
    if (!files.length) {
        console.log('[pre-commit] nothing staged, skip');
        return 0;
    }
    const findings = checkStagedContent(root, files);
    if (findings.length) {
        reportFindings(findings);
        return 1;
    }
    const plan = planCommands(files);
    if (!plan.length) {
        console.log(`[pre-commit] staged content clean (${files.length} file(s)), no gate matched`);
        return 0;
    }
    if (process.env.PRE_COMMIT_SKIP_TESTS === '1') {
        console.warn('');
        console.warn('!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!');
        console.warn('[pre-commit] PRE_COMMIT_SKIP_TESTS=1: REGRESSION GATES SKIPPED.');
        console.warn('This is an emergency escape hatch. Re-run them before pushing:');
        for (const command of plan) console.warn(`  - ${command.label}`);
        console.warn('!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!');
        console.warn('');
        return 0;
    }
    const failed = [];
    for (const command of plan) {
        console.log(`[pre-commit] running ${command.label}`);
        if (!runCommand(command, root)) failed.push(command.label);
    }
    if (failed.length) {
        console.error('');
        console.error('[pre-commit] blocked: regression gates failed');
        for (const label of failed) console.error(`  - ${label}`);
        console.error('Run them by hand to see the full output, then retry the commit.');
        console.error('');
        return 1;
    }
    console.log(`[pre-commit] passed (${files.length} staged file(s), ${plan.length} gate(s))`);
    return 0;
}

const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
    process.exitCode = main();
}
