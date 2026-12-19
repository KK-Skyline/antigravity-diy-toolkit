import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import paths from '../core/wallpaper_paths.js';
import config from '../core/wallpaper_original_config.js';
import policy from '../core/wallpaper_original_runtime.js';
import windows from '../core/wallpaper_original_windows.js';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const addon = require(path.join(root, 'core/wallpaper_original_capture.node'));

const SKUTTA = 'CN=Skutta Software GmbH, O=Skutta Software GmbH, L=Leverkusen, C=DE, SERIALNUMBER=HRB 110119, OID.2.5.4.15=Private Organization, OID.1.3.6.1.4.1.311.60.2.1.1=Köln, OID.1.3.6.1.4.1.311.60.2.1.2=Nordrhein-Westfalen, OID.1.3.6.1.4.1.311.60.2.1.3=DE';
const SKUTTA_PREVIOUS = 'CN=Skutta Software GmbH, O=Skutta Software GmbH, L=Leverkusen, S=Nordrhein-Westfalen, C=DE, SERIALNUMBER=HRB 110119, OID.2.5.4.15=Private Organization, OID.1.3.6.1.4.1.311.60.2.1.1=Köln, OID.1.3.6.1.4.1.311.60.2.1.2=Nordrhein-Westfalen, OID.1.3.6.1.4.1.311.60.2.1.3=DE';
const MICROSOFT = 'CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US';

const MESSAGES = {
    ORIGINAL_ENGINE_UNSIGNED: 'Original preview engine file is not signed',
    ORIGINAL_ENGINE_SIGNATURE: 'Original preview engine signature is not valid',
    ORIGINAL_ENGINE_REVOKED: 'Original preview engine signature was revoked',
    ORIGINAL_ENGINE_SIGNER: 'Original preview engine signer is not allowed'
};
const stageOf = error => windows.nativeStageError(error.message).code;

test('the trust policy pins exact publisher subjects and no per-file hashes', () => {
    assert.equal(Object.isFrozen(policy), true);
    assert.deepEqual(policy.signers.map(signer => [signer.subject, signer.issuerOrganization]), [
        [SKUTTA, 'DigiCert, Inc.'], [SKUTTA_PREVIOUS, 'DigiCert, Inc.'], [MICROSOFT, 'Microsoft Corporation']
    ]);
    for (const signer of policy.signers) {
        assert.equal(Object.isFrozen(signer), true);
        assert.deepEqual(Object.keys(signer).sort(), ['issuerOrganization', 'subject']);
        // A subject is the whole certificate name, so a different organization with the same common name cannot match.
        // 主体是完整的证书名称，所以通用名相同的另一机构无法匹配。
        assert.match(signer.subject, /^CN=.+, O=.+, /);
    }
    assert.equal(new Set(policy.signers.map(signer => signer.subject)).size, policy.signers.length);
    assert.ok(!JSON.stringify(policy).match(/[0-9a-f]{64}/), 'the retired hash inventory must not come back');
    const { staged } = policy;
    assert.deepEqual([...staged.required], ['wallpaper64.exe']);
    assert.deepEqual([...staged.trees], ['bin', 'assets']);
    assert.ok(staged.limits.files > 4000 && staged.limits.totalBytes >= 1024 ** 3 && staged.limits.fileBytes >= 300 * 1024 ** 2);
    for (const name of ['bin/debug.log', 'bin/scenestorage/', 'bin/diagnostics32.exe']) assert.ok(staged.excluded.includes(name), name);
});

test('signature failures and unsafe stage files each have their own stage code', async () => {
    for (const [code, message] of Object.entries(MESSAGES)) {
        assert.equal(windows.nativeStageError(message).code, code, message);
        // The verifier may answer asynchronously, so both a throw and a rejection map to the same stage code.
        // 校验器可能异步应答，因此抛出与拒绝都会映射到同一个阶段代码。
        await assert.rejects(() => config.verifySigned({ verifyFile() { throw new Error(message); } }, 'engine.exe', policy.signers), { code });
        await assert.rejects(() => config.verifySigned({ verifyFile: async () => { throw new Error(message); } }, 'engine.exe', policy.signers),
            { code });
    }
    assert.equal(windows.nativeStageError('Original preview stage file is unsafe').code, 'ORIGINAL_NATIVE_STAGE');
    await assert.rejects(() => config.verifySigned({ verifyFile() { throw new Error('Original preview stage file is unsafe'); } }, 'x', policy.signers),
        { code: 'ORIGINAL_ENGINE_COMPONENT' });
});

// A genuinely signed executable that is available wherever the tests run: the Node binary that runs them.
// 任何运行测试的机器上都有的真实签名可执行文件：运行测试的 Node 本身。
function signerOf(file) {
    const script = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $s = Get-AuthenticodeSignature -LiteralPath $env:AG_SIGNED_FILE; $s.Status; $s.SignerCertificate.Subject; $s.SignerCertificate.Issuer';
    const [status, subject, issuer] = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', env: { ...process.env, AG_SIGNED_FILE: file } }).split(/\r?\n/);
    const organization = /(?:^|, )O=(?:"((?:[^"]|"")*)"|([^,]*))/.exec(issuer ?? '');
    return { status, subject, issuerOrganization: organization ? (organization[1] ?? organization[2]).replaceAll('""', '"') : '' };
}

const signed = process.platform === 'win32' ? signerOf(process.execPath) : { status: 'NotSigned' };
const pinned = signed.status === 'Valid' ? [{ subject: signed.subject, issuerOrganization: signed.issuerOrganization }] : null;
const foreign = [{ subject: MICROSOFT, issuerOrganization: 'Microsoft Corporation' }];
const skip = !pinned && 'the test runtime is not signed';
// A CI run that silently skips the exact-match assertions would report green without checking them.
// CI 上静默跳过精确匹配断言会报绿却什么都没验，所以整份测试直接失败。
if (skip && (process.env.CI || process.env.GITHUB_ACTIONS)) {
    throw new Error('This regression needs a signed test runtime: ' + skip);
}

function sandbox(t) {
    const directory = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'ag-original-signature-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    return directory;
}

// A catalog-signed system file carries no embedded signature, which is exactly what an unsigned engine file looks like.
// 目录签名的系统文件没有内嵌签名，这与未签名的引擎文件完全一致。
const unsignedSource = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe');

function flip(file, offset, value) {
    const handle = fs.openSync(file, 'r+');
    try {
        const one = Buffer.alloc(1);
        fs.readSync(handle, one, 0, 1, offset);
        one[0] = value ?? one[0] ^ 0xff;
        fs.writeSync(handle, one, 0, 1, offset);
    } finally { fs.closeSync(handle); }
}

test('a validly signed executable passes only for its pinned signer', { skip }, t => {
    const copy = path.join(sandbox(t), 'signed.exe');
    fs.copyFileSync(process.execPath, copy);
    const verified = addon.verifyFile(copy, pinned);
    assert.equal(verified.subject, signed.subject);
    assert.equal(verified.issuerOrganization, signed.issuerOrganization);
    assert.match(verified.thumbprint, /^[0-9A-F]{40}$/);
    assert.equal(typeof verified.revocationChecked, 'boolean');
    assert.throws(() => addon.verifyFile(copy, foreign), error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNER');
    // The subject alone is not enough: the issuing organization is pinned as well.
    // 仅有主体不够：签发机构的组织名同样被固定。
    assert.throws(() => addon.verifyFile(copy, [{ subject: pinned[0].subject, issuerOrganization: 'Other Authority' }]),
        error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNER');
    assert.throws(() => addon.verifyFile(copy, [{ subject: pinned[0].subject.toLowerCase(), issuerOrganization: pinned[0].issuerOrganization }]),
        error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNER');
    // The match is exact: neither the leading part of the real subject nor the subject with something appended is the signer.
    // 匹配是精确的：真实主体的开头部分、或在其后追加内容，都不算该签名者。
    const fields = signed.subject.split(', ');
    assert.ok(fields.length > 2);
    const near = [fields[0], fields.slice(0, -1).join(', '), fields.slice(0, 2).join(', '), signed.subject + ', C=XX', signed.subject + ' ',
        ' ' + signed.subject, signed.subject.slice(0, -1), signed.subject + signed.subject];
    for (const subject of near) {
        assert.notEqual(subject, signed.subject);
        assert.throws(() => addon.verifyFile(copy, [{ subject, issuerOrganization: pinned[0].issuerOrganization }]),
            error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNER', subject);
    }
    for (const issuerOrganization of [pinned[0].issuerOrganization.slice(0, -1), pinned[0].issuerOrganization + ' ']) {
        assert.throws(() => addon.verifyFile(copy, [{ subject: pinned[0].subject, issuerOrganization }]), error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNER');
    }
    // Any one matching entry is enough, wherever it sits in the list.
    // 名单中只要有一项精确匹配即可，位置不限。
    assert.equal(addon.verifyFile(copy, [...foreign, ...near.map(subject => ({ subject, issuerOrganization: pinned[0].issuerOrganization })), pinned[0]]).subject, signed.subject);
});

test('the asynchronous verifier answers like the synchronous one and fails with the same codes', { skip }, async t => {
    const copy = path.join(sandbox(t), 'signed.exe');
    fs.copyFileSync(process.execPath, copy);
    const [offThread, onThread] = [await addon.verifyFileAsync(copy, pinned), addon.verifyFile(copy, pinned)];
    assert.equal(offThread.subject, onThread.subject);
    assert.equal(offThread.issuerOrganization, onThread.issuerOrganization);
    assert.equal(offThread.thumbprint, onThread.thumbprint);
    assert.equal(typeof offThread.revocationChecked, 'boolean');
    await assert.rejects(() => addon.verifyFileAsync(copy, foreign), error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNER');
    const unsigned = path.join(sandbox(t), 'unsigned.exe');
    fs.copyFileSync(unsignedSource, unsigned);
    await assert.rejects(() => addon.verifyFileAsync(unsigned, pinned), error => stageOf(error) === 'ORIGINAL_ENGINE_UNSIGNED');
    // A bad argument list is refused before any worker thread is queued.
    // 参数不合法时，在排队线程之前就被拒绝。
    assert.throws(() => addon.verifyFileAsync(copy, []), Error);
});

test('a tampered signed executable and an unsigned one are both refused, each with its own stage', { skip }, t => {
    const directory = sandbox(t);
    const tampered = path.join(directory, 'tampered.exe');
    fs.copyFileSync(process.execPath, tampered);
    flip(tampered, 2 * 1024 * 1024);
    assert.throws(() => addon.verifyFile(tampered, pinned), error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNATURE');
    const unsigned = path.join(directory, 'unsigned.exe');
    fs.copyFileSync(unsignedSource, unsigned);
    assert.throws(() => addon.verifyFile(unsigned, pinned), error => stageOf(error) === 'ORIGINAL_ENGINE_UNSIGNED');
    // Something that is not an executable is never accepted as one.
    // 不是可执行文件的东西不会被当成可执行文件接受。
    const text = path.join(directory, 'data.json');
    fs.writeFileSync(text, '{}');
    assert.throws(() => addon.verifyFile(text, pinned), error => stageOf(error) === 'ORIGINAL_NATIVE_STAGE');
    assert.throws(() => addon.verifyFile(path.join(directory, 'missing.exe'), pinned), /unsafe/);
    for (const signers of [[], null, [{ subject: 'x' }], 'x']) assert.throws(() => addon.verifyFile(unsigned, signers), Error, String(signers));
});

test('a whole stage is verified: every executable needs a pinned signer, data is not judged, and links are unsafe', { skip }, t => {
    const directory = path.join(sandbox(t), 'original-preview-fixture');
    const put = (relative, from) => {
        const file = path.join(directory, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (from) fs.copyFileSync(from, file); else fs.writeFileSync(file, '{}');
        return file;
    };
    put('wallpaper64.exe', process.execPath);
    put('bin/helper.dll', process.execPath);
    put('assets/materials/a.json');
    put('assets/shaders/b.frag');
    // The wallpaper's own files are data for the engine and are never judged as code.
    // 壁纸自己的文件对引擎而言是数据，不会被当成代码来判断。
    put('project/payload.exe', unsignedSource);
    const summary = addon.verifyStage(directory, pinned);
    assert.equal(summary.executables, 2);
    assert.equal(summary.files, 4);
    assert.throws(() => addon.verifyStage(directory, foreign), error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNER');

    const unsigned = put('bin/extra.dll', unsignedSource);
    assert.throws(() => addon.verifyStage(directory, pinned), error => stageOf(error) === 'ORIGINAL_ENGINE_UNSIGNED');
    fs.rmSync(unsigned);

    const hidden = put('assets/effects/payload.dll', unsignedSource);
    assert.throws(() => addon.verifyStage(directory, pinned), error => stageOf(error) === 'ORIGINAL_ENGINE_UNSIGNED',
        'an executable hidden inside assets is still code');
    fs.rmSync(hidden);

    flip(path.join(directory, 'bin/helper.dll'), 3 * 1024 * 1024);
    assert.throws(() => addon.verifyStage(directory, pinned), error => stageOf(error) === 'ORIGINAL_ENGINE_SIGNATURE');
    fs.rmSync(path.join(directory, 'bin/helper.dll'));
    put('bin/helper.dll', process.execPath);

    // A hard link makes the bytes reachable from outside the stage, so it is refused.
    // 硬链接让暂存区外也能改动这些字节，所以被拒绝。
    const outside = path.join(path.dirname(directory), 'outside.json');
    fs.writeFileSync(outside, '{}');
    fs.linkSync(outside, path.join(directory, 'assets/linked.json'));
    assert.throws(() => addon.verifyStage(directory, pinned), error => stageOf(error) === 'ORIGINAL_NATIVE_STAGE');
    fs.rmSync(path.join(directory, 'assets/linked.json'));
    fs.symlinkSync(path.join(directory, 'assets'), path.join(directory, 'bin/junction'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => addon.verifyStage(directory, pinned), error => stageOf(error) === 'ORIGINAL_NATIVE_STAGE');
    fs.rmdirSync(path.join(directory, 'bin/junction'));
    assert.equal(addon.verifyStage(directory, pinned).executables, 2);
    // Paths past MAX_PATH are checked like any other.
    // 超过 MAX_PATH 的路径与其他路径一样被检查。
    const deep = Array.from({ length: 12 }, () => 'nested-directory-name-for-length').join('/');
    put(deep + '/payload.dll', unsignedSource);
    assert.ok(path.join(directory, deep).length > 300);
    assert.throws(() => addon.verifyStage(directory, pinned), error => stageOf(error) === 'ORIGINAL_ENGINE_UNSIGNED');
});

function engineFixture(t, files = {}) {
    const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'ag-original-engine-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const dir = path.join(base, 'project');
    const runtime = path.join(base, 'runtime');
    const steam = path.join(base, 'Steam');
    const library = path.join(base, 'Library');
    const engine = path.join(library, 'steamapps', 'common', 'wallpaper_engine');
    for (const directory of [dir, runtime, path.join(steam, 'steamapps'), engine]) fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'),
        '"libraryfolders"\n{\n"path" "' + library.replaceAll('\\', '\\\\') + '"\n}\n');
    fs.writeFileSync(path.join(library, 'steamapps', 'appmanifest_431960.acf'),
        '"AppState"\n{\n"appid" "431960"\n"installdir" "wallpaper_engine"\n}\n');
    const manifest = path.join(dir, 'project.json');
    const entry = path.join(dir, 'index.html');
    fs.writeFileSync(entry, '<main>Web test</main>');
    fs.writeFileSync(manifest, '{"type":"web","file":"index.html"}');
    const source = {
        dir, entry, directoryRevision: paths.directoryRevision(paths.localEntry(dir, 'directory')),
        manifestRevision: paths.fileRevision(paths.localEntry(manifest, 'file')),
        entryRevision: paths.fileRevision(paths.localEntry(entry, 'file')),
        manifestDigest: createHash('sha256').update(fs.readFileSync(manifest)).digest('hex')
    };
    const fixturePaths = { ...paths, steamLibraryRoots: lookup => paths.steamLibraryRoots(lookup, [steam]) };
    const content = {
        'wallpaper64.exe': 'engine', 'wallpaper32.exe': 'engine32', 'version.json': '{"version":"2.9.23","success":true,"noise":"local"}',
        'locale/core_en-us.json': '{}', 'locale/core_de-de.json': '{}',
        'bin/helper.dll': 'helper', 'bin/data.pak': 'pak', 'bin/debug.log': 'log', 'bin/scenestorage/cache.bin': 'cache',
        'bin/CUESDK_2017.dll': 'corsair', 'bin/diagnostics32.exe': 'tool',
        'assets/materials/a.json': '{}', 'assets/shaders/effects/b.frag': 'void main() {}', 'assets/models/c.mdl': 'model',
        'ui/index.html': 'ui', 'distribution/setup.exe': 'setup', 'plugins/led/led.dll': 'led', 'config.json': 'private', 'log.txt': 'log',
        ...files
    };
    for (const [name, data] of Object.entries(content)) {
        fs.mkdirSync(path.dirname(path.join(engine, name)), { recursive: true });
        fs.writeFileSync(path.join(engine, name), data);
    }
    const checked = [];
    const verifier = { verifyFile(file, signers) { checked.push(path.relative(engine, file).split(path.sep).join('/')); assert.deepEqual(signers, policy.signers); } };
    const stage = (override = {}) => config.stageOriginalPreview(source, runtime, { account: 'Fixture Account', displays: 1 },
        fixturePaths, new AbortController().signal, { policy: override.policy ?? policy, verifier: override.verifier ?? verifier });
    const staged = directory => {
        const names = [];
        const walk = (current, prefix) => {
            for (const child of fs.readdirSync(current, { withFileTypes: true })) {
                const next = prefix ? prefix + '/' + child.name : child.name;
                if (child.isDirectory()) walk(path.join(current, child.name), next); else names.push(next);
            }
        };
        walk(directory, '');
        return names.sort();
    };
    return { engine, runtime, stage, checked, staged, source, fixturePaths };
}

test('only the policy categories of the verified engine are staged, with the version file reduced to its sanity form', async t => {
    const fixture = engineFixture(t);
    const prepared = await fixture.stage();
    try {
        assert.deepEqual(fixture.checked, ['wallpaper64.exe'], 'the main executable is verified before anything is copied');
        assert.deepEqual(prepared.signers, policy.signers);
        const names = fixture.staged(prepared.directory);
        assert.deepEqual(names.filter(name => !name.startsWith('project/')), [
            'assets/materials/a.json', 'assets/models/c.mdl', 'assets/shaders/effects/b.frag', 'bin/data.pak', 'bin/helper.dll',
            'config.json', 'locale/core_en-us.json', 'version.json', 'wallpaper32.exe', 'wallpaper64.exe']);
        assert.equal(fs.readFileSync(path.join(prepared.directory, 'version.json'), 'utf8'), '{\r\n\t"version" : "2.9.23"\r\n}\r\n');
        assert.notEqual(fs.readFileSync(path.join(prepared.directory, 'config.json'), 'utf8'), 'private', 'the staged configuration is our own');
        assert.equal(fs.readFileSync(path.join(prepared.directory, 'bin/helper.dll'), 'utf8'), 'helper');
    } finally { await prepared.remove(); }
    assert.deepEqual(fs.readdirSync(fixture.runtime), []);
});

test('an unverified main executable stops the stage before any engine file is copied', async t => {
    const fixture = engineFixture(t);
    for (const [code, message] of Object.entries(MESSAGES)) {
        let calls = 0;
        const verifier = { verifyFile() { calls++; throw new Error(message); } };
        await assert.rejects(fixture.stage({ verifier }), { code });
        assert.equal(calls, 1);
        assert.deepEqual(fs.readdirSync(fixture.runtime), [], code);
    }
    for (const trust of [{ policy: { signers: [] } }, { policy, verifier: {} }, undefined]) {
        await assert.rejects(config.stageOriginalPreview(fixture.source, fixture.runtime, { account: 'A', displays: 1 }, fixture.fixturePaths,
            new AbortController().signal, trust), { code: 'ORIGINAL_ENGINE_TRUST' });
    }
});

test('the version file is only a sanity check and an engine without a readable version is not found', async t => {
    const fixture = engineFixture(t, { 'version.json': '{ torn' });
    await assert.rejects(fixture.stage(), { code: 'ORIGINAL_ENGINE_UNKNOWN' });
    fs.writeFileSync(path.join(fixture.engine, 'version.json'), '{"version":"not a version"}');
    await assert.rejects(fixture.stage(), { code: 'ORIGINAL_ENGINE_UNKNOWN' });
    // Any well-formed version is accepted: the signature, not the version, is the trust anchor.
    // 只要格式正确，任何版本都被接受：信任锚点是签名而不是版本。
    fs.writeFileSync(path.join(fixture.engine, 'version.json'), '{"version":"9.9.9"}');
    const prepared = await fixture.stage();
    await prepared.remove();
    assert.deepEqual(fs.readdirSync(fixture.runtime), []);
});

test('links, oversize files and a missing main executable are refused with no staging folder left behind', async t => {
    const fixture = engineFixture(t);
    const outside = path.join(path.dirname(fixture.engine), 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'x.json'), '{}');

    const link = path.join(fixture.engine, 'assets', 'linked');
    fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(fixture.stage(), /missing or unsafe/);
    assert.deepEqual(fs.readdirSync(fixture.runtime), []);
    if (process.platform === 'win32') fs.rmdirSync(link); else fs.unlinkSync(link);

    const hard = path.join(fixture.engine, 'assets', 'materials', 'hard.json');
    fs.linkSync(path.join(outside, 'x.json'), hard);
    await assert.rejects(fixture.stage(), /missing or unsafe/);
    assert.deepEqual(fs.readdirSync(fixture.runtime), []);
    fs.rmSync(hard);

    const limited = limits => ({ policy: { ...policy, staged: { ...policy.staged, limits: { ...policy.staged.limits, ...limits } } } });
    for (const limits of [{ fileBytes: 8 }, { totalBytes: 30 }, { files: 3 }]) {
        await assert.rejects(fixture.stage(limited(limits)), /missing or unsafe/, JSON.stringify(limits));
        assert.deepEqual(fs.readdirSync(fixture.runtime), []);
    }

    fs.rmSync(path.join(fixture.engine, 'wallpaper64.exe'));
    await assert.rejects(fixture.stage(), { code: 'ORIGINAL_ENGINE_UNKNOWN' });
    assert.deepEqual(fs.readdirSync(fixture.runtime), []);
});
