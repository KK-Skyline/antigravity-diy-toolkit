import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import windows from '../core/wallpaper_original_windows.js';

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'native-src');
const setup = path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');

test('every reason the pause code can give has its own stage code', () => {
    const text = fs.readFileSync(path.join(source, 'preview_pause.h'), 'utf8');
    const reasons = [...text.matchAll(/(?:runtime_error\(|failure = )"([^"]+)"/g)].map(match => match[1]);
    assert.ok(reasons.length >= 8, 'the reasons are read from the source');
    for (const reason of reasons) assert.notEqual(windows.nativeStageError(reason).code, 'ORIGINAL_NATIVE_FAILED', reason);
    assert.equal(windows.nativeStageError('Could not resume a paused preview process').code, 'ORIGINAL_NATIVE_PROCESS');
    assert.equal(windows.nativeStageError('Could not verify a preview process belongs to its job').code, 'ORIGINAL_NATIVE_PAUSE');
    assert.equal(windows.nativeStageError('Original preview graphics device was lost').code, 'ORIGINAL_NATIVE_DEVICE_LOST');
});

// The shipped header is compiled as it is: once against injected failures, once against real processes in a job of its own.
// 直接编译交付的头文件：一次针对注入的失败，一次针对自有作业中的真实进程。
for (const [name, flag] of [['injected failures', ''], ['real processes', '/DLIVE']]) {
    test('pausing the engine: ' + name, { skip: fs.existsSync(setup) ? false : 'needs the Visual Studio 2022 build tools' }, t => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-pause-'));
        t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
        for (const file of ['preview_pause.h', 'pause_test.cpp']) fs.copyFileSync(path.join(source, file), path.join(directory, file));
        fs.writeFileSync(path.join(directory, 'run.cmd'), ['@echo off', `call "${setup}" >nul || exit /b 1`,
            `cl /nologo /std:c++20 /permissive- /EHsc /utf-8 /W4 /WX /MT /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 ${flag} pause_test.cpp || exit /b 1`,
            '.\\pause_test.exe', ''].join('\r\n'));
        const result = spawnSync('cmd.exe', ['/d', '/c', '.\\run.cmd'], { cwd: directory, encoding: 'utf8', timeout: 90000 });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stdout, /\d+ checks, 0 failed/);
    });
}
