'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const child_process = require('child_process');
const { setTimeout: delay } = require('node:timers/promises');

// IMPORTANT: Always call child_process.execFileSync(...) via the module object
// rather than destructuring at top-level, so test shims (--require) can intercept
// PowerShell, /usr/bin/pgrep, and /usr/bin/osascript.

function macClientPids(installDir) {
    let output;
    try {
        output = child_process.execFileSync('/usr/bin/pgrep', ['-x', 'Antigravity'], { encoding: 'utf8' });
    } catch (error) {
        if (error.status === 1) return [];
        throw error;
    }
    const values = output.trim().split(/\s+/).filter(Boolean);
    if (values.some(value => !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))) {
        throw new Error('无法核验 macOS 客户端 PID。');
    }
    const pids = values.map(Number).filter(pid => pid !== process.pid);
    if (!pids.length) return [];
    let app = fs.realpathSync(installDir);
    while (!app.endsWith('.app') && path.dirname(app) !== app) app = path.dirname(app);
    if (!app.endsWith('.app')) throw new Error('无法定位 macOS 客户端应用包。');
    const expected = fs.realpathSync(path.join(app, 'Contents', 'MacOS', 'Antigravity'));
    return pids.filter(pid => {
        const script = `ObjC.import('AppKit'); function run(args) {
            const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(args[0]));
            if (!app) return 'null';
            return JSON.stringify({ pid: Number(app.processIdentifier), path: ObjC.unwrap(app.executableURL.path) });
        }`;
        const out = child_process.execFileSync('/usr/bin/osascript',
            ['-l', 'JavaScript', '-e', script, String(pid)], { encoding: 'utf8' });
        const identity = JSON.parse(out.trim());
        if (identity?.pid !== pid || typeof identity.path !== 'string' ||
            !path.isAbsolute(identity.path) || /[\r\n]/.test(identity.path)) {
            throw new Error(`无法核验 macOS 客户端进程 ${pid} 的可执行路径。`);
        }
        return fs.realpathSync(identity.path) === expected;
    });
}

function windowsClientExecutable(installDir, resourcesDir) {
    // The installer may select a child archive even if the installation root is itself named resources.
    // 即使安装根目录也叫 resources，安装器仍可能选中其子目录里的归档。
    const directory = fs.realpathSync.native(path.resolve(installDir));
    const direct = resourcesDir ? path.resolve(installDir) === path.resolve(resourcesDir)
        : !fs.existsSync(path.join(directory, 'resources'));
    const root = direct && path.basename(directory).toLowerCase() === 'resources' ? path.dirname(directory) : directory;
    return path.join(root, 'Antigravity.exe');
}

function windowsExecutableIdentity(executable) {
    const normalized = fs.realpathSync.native(executable);
    if (path.dirname(normalized) !== fs.realpathSync.native(path.dirname(executable))) {
        throw new Error('Executable resolves outside its installation directory');
    }
    return normalized;
}

const WINDOWS_PROCESS_SCAN = `
$clients = @(foreach ($client in [Diagnostics.Process]::GetProcessesByName('Antigravity')) {
    try {
        if ($client.HasExited) { continue }
        $null = $client.Handle
        if ($client.HasExited) { continue }
        @{ pid = $client.Id; path = $client.MainModule.FileName; started = [string]($client.StartTime.ToUniversalTime().Ticks) }
    } catch {
        if (!$client.HasExited) { throw }
    } finally {
        $client.Dispose()
    }
})
ConvertTo-Json -InputObject $clients -Compress
`;

// Keep the process handle open from identity verification through the close request.
// 从核验进程身份到发出关闭请求期间一直持有同一进程句柄。
const WINDOWS_PROCESS_CLOSE = `
$gracefulFailed = $false
foreach ($identity in (ConvertFrom-Json -InputObject $env:AG_CLIENT_IDENTITIES)) {
    try {
        $client = [Diagnostics.Process]::GetProcessById($identity.pid)
    } catch [ArgumentException] {
        continue
    }
    try {
        if ($client.HasExited) { continue }
        $null = $client.Handle
        if ($client.HasExited) { continue }
        if ([string]($client.StartTime.ToUniversalTime().Ticks) -cne $identity.started) { continue }
        $clientPath = $client.MainModule.FileName
        if ([string]::IsNullOrEmpty($clientPath)) { throw 'Cannot read process executable' }
        if (![string]::Equals($clientPath, $identity.path, [StringComparison]::Ordinal)) { continue }
        if ($env:AG_CLIENT_CLOSE_MODE -eq 'force') {
            $client.Kill()
        } else {
            try { $null = $client.CloseMainWindow() }
            catch { $gracefulFailed = $true }
        }
    } catch {
        if (!$client.HasExited) { throw }
    } finally {
        $client.Dispose()
    }
}
if ($gracefulFailed) { 'graceful-failed' } else { 'ok' }
`;

function windowsProcessCommand(script, input = {}) {
    const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // Load the inbox JSON cmdlets directly instead of searching every inherited module directory.
    // 直接加载系统自带的 JSON 命令，避免遍历继承的模块搜索路径。
    const prefix = "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
        'Import-Module "$PSHOME\\Modules\\Microsoft.PowerShell.Utility\\Microsoft.PowerShell.Utility.psd1"; ';
    try {
        // Cold Windows PowerShell 5.1 startup on fresh runners can exceed 5s.
        // 全新环境冷启动 Windows PowerShell 5.1 可能超过 5 秒。
        return child_process.execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', prefix + script], {
            encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 15000,
            env: { ...process.env, ...input }
        }).trim();
    } catch (error) {
        throw new Error('无法核验或关闭 Windows Antigravity 客户端，请先手动关闭。', { cause: error });
    }
}

function windowsClients(installDir, resourcesDir) {
    try {
        const records = JSON.parse(windowsProcessCommand(WINDOWS_PROCESS_SCAN));
        const pids = new Set();
        if (!Array.isArray(records)) throw new Error('Invalid process list');
        if (!records.length) return [];
        const expected = windowsExecutableIdentity(windowsClientExecutable(installDir, resourcesDir));
        return records.filter(record => {
            if (!Number.isInteger(record?.pid) || record.pid <= 0 || pids.has(record.pid) ||
                typeof record.started !== 'string' || !/^[1-9]\d{0,18}$/.test(record.started) ||
                typeof record.path !== 'string' || !path.isAbsolute(record.path) ||
                (path.sep === '\\' && path.parse(record.path).root.length < 3) || /[\x00-\x1f]/.test(record.path)) {
                throw new Error('Invalid process identity');
            }
            pids.add(record.pid);
            return windowsExecutableIdentity(record.path) === expected;
        });
    } catch (error) {
        throw new Error('无法核验 Windows Antigravity 客户端的安装归属，请先手动关闭。', { cause: error });
    }
}

function closeWindowsClients(clients, mode) {
    const result = windowsProcessCommand(WINDOWS_PROCESS_CLOSE, {
        AG_CLIENT_IDENTITIES: JSON.stringify(clients), AG_CLIENT_CLOSE_MODE: mode
    });
    if (result === 'graceful-failed' && mode === 'graceful') {
        console.warn('[Antigravity] Graceful client close request failed.');
    } else if (result !== 'ok') {
        throw new Error('无法确认 Windows Antigravity 客户端的关闭结果，请先手动关闭。');
    }
}

function checkIfAppIsRunning(installDir, resourcesDir) {
    if (process.platform === 'win32') {
        return windowsClients(installDir, resourcesDir).length > 0;
    }
    if (process.platform === 'darwin') {
        return macClientPids(installDir).length > 0;
    }
    return false;
}

async function closeAntigravityProcesses(installDir, resourcesDir) {
    console.log("[1] 检测到 Antigravity 客户端正在运行，正在关闭以解除文件锁...");
    if (process.platform === 'win32') {
        const clients = windowsClients(installDir, resourcesDir);
        if (!clients.length) return;
        closeWindowsClients(clients, 'graceful');
        const deadline = performance.now() + 10_000;
        const original = new Map(clients.map(client => [client.pid, client]));
        let remaining;
        for (;;) {
            remaining = windowsClients(installDir, resourcesDir);
            if (!remaining.length) return;
            if (remaining.some(client => {
                const initial = original.get(client.pid);
                return initial?.started !== client.started || initial.path !== client.path;
            })) {
                throw new Error('Windows Antigravity 客户端在关闭期间重新启动，请先手动关闭。');
            }
            if (performance.now() >= deadline) break;
            await delay(350);
        }
        console.warn('[Antigravity] Graceful client close timed out. Forcing the verified client processes to exit.');
        closeWindowsClients(remaining, 'force');
    } else if (process.platform === 'darwin') {
        try {
            for (const pid of macClientPids(installDir)) process.kill(pid, 'SIGTERM');
        } catch (error) {
            console.warn('[Antigravity] macOS client close request failed:', error.code || error.name);
        }
    }
    await delay(1500);
}

function detectInstallationDir(manualDir) {
    if (manualDir) {
        if (fs.existsSync(manualDir)) {
            let resolved = process.platform === 'darwin' ? fs.realpathSync(manualDir) : path.resolve(manualDir);
            if (fs.statSync(resolved).isFile() && resolved.endsWith('app.asar')) {
                resolved = path.dirname(resolved);
            }
            return resolved;
        } else {
            console.error(`[错误] 手动指定的路径不存在: ${manualDir}`);
            process.exit(1);
        }
    }

    const candidates = [];
    const seenCandidates = new Set();
    const addCandidate = (candidate) => {
        if (!candidate) return;
        const normalized = path.resolve(candidate);
        const key = normalized.toLowerCase();
        if (!seenCandidates.has(key)) {
            candidates.push(normalized);
            seenCandidates.add(key);
        }
    };
    const hasAntigravityResources = (candidate) => {
        return fs.existsSync(path.join(candidate, "resources", "app.asar")) ||
            fs.existsSync(path.join(candidate, "resources", "app.asar.rollback")) ||
            fs.existsSync(path.join(candidate, "resources", "app.asar.baseline.json")) ||
            fs.existsSync(path.join(candidate, "app.asar")) ||
            fs.existsSync(path.join(candidate, "app.asar.rollback")) ||
            fs.existsSync(path.join(candidate, "Contents", "Resources", "app.asar")) ||
            fs.existsSync(path.join(candidate, "Contents", "Resources", "app.asar.rollback")) ||
            fs.existsSync(path.join(candidate, "resources", "app", "product.json"));
    };

    if (process.platform === 'win32') {
        addCandidate(process.env.ANTIGRAVITY_INSTALL_DIR);
        addCandidate(process.env.ANTIGRAVITY_HOME);

        const registryRoots = [
            'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
        ];
        for (const root of registryRoots) {
            try {
                const output = child_process.execFileSync('reg', ['query', root, '/s', '/f', 'Antigravity', '/d'], { encoding: 'utf-8', stdio: 'pipe', windowsHide: true });
                for (const line of output.split(/\r?\n/)) {
                    const match = line.match(/^\s*(InstallLocation|DisplayIcon)\s+REG_\w+\s+(.+)$/i);
                    if (!match) continue;
                    let value = match[2].trim().replace(/^"|"$/g, '');
                    if (/Antigravity\.exe/i.test(value)) {
                        value = path.dirname(value);
                    }
                    addCandidate(value);
                }
            } catch (e) {
                // Registry probing is best-effort; fall back to common locations below.
            }
        }

        const driveLetters = ['C', 'D', 'E', 'F'];
        for (const drive of driveLetters) {
            addCandidate(`${drive}:\\Programs\\Antigravity`);
            addCandidate(`${drive}:\\Antigravity`);
        }
        addCandidate("C:\\Program Files\\Antigravity");

        const localAppdata = process.env.LOCALAPPDATA;
        if (localAppdata) {
            addCandidate(path.join(localAppdata, 'Programs', 'antigravity'));
        }
    } else if (process.platform === 'darwin') {
        addCandidate("/Applications/Antigravity.app");
        addCandidate(path.join(process.env.HOME || '', 'Applications', 'Antigravity.app'));
    }

    for (const p of candidates) {
        if (fs.existsSync(p) && hasAntigravityResources(p)) {
            console.log(`[探测] 成功自动识别到 Antigravity 安装目录: ${p}`);
            return path.resolve(p);
        }
    }

    console.error("[错误] 未找到默认安装目录，请使用 --install-dir 手动指定您的安装路径！");
    process.exit(1);
}

function resolveResourcesDir(installDir) {
    if (!installDir) return null;
    const candidates = [path.join(installDir, 'resources'), path.join(installDir, 'Contents', 'Resources'), installDir];
    for (const directory of candidates) {
        const live = path.join(directory, 'app.asar');
        if (fs.existsSync(live) || (fs.existsSync(live + '.config.pending') && fs.existsSync(live + '.rollback'))) {
            return path.resolve(directory);
        }
    }
    return null;
}

function probeInstallationDir(manualDir = null) {
    if (manualDir) {
        if (!fs.existsSync(manualDir)) return null;
        let resolved = process.platform === 'darwin' ? fs.realpathSync(manualDir) : path.resolve(manualDir);
        if (fs.statSync(resolved).isFile() && resolved.endsWith('app.asar')) {
            resolved = path.dirname(resolved);
        }
        return resolved;
    }

    const candidates = [];
    const seen = new Set();
    const addCandidate = (candidate) => {
        if (!candidate) return;
        const normalized = path.resolve(candidate);
        const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
        if (!seen.has(key)) {
            seen.add(key);
            candidates.push(normalized);
        }
    };

    if (process.platform === 'win32') {
        addCandidate(process.env.ANTIGRAVITY_INSTALL_DIR);
        addCandidate(process.env.ANTIGRAVITY_HOME);
        const registryRoots = [
            'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
        ];
        for (const root of registryRoots) {
            try {
                const output = child_process.execFileSync('reg', ['query', root, '/s', '/f', 'Antigravity', '/d'], { encoding: 'utf-8', stdio: 'pipe', windowsHide: true });
                for (const line of output.split(/\r?\n/)) {
                    const match = line.match(/^\s*(InstallLocation|DisplayIcon)\s+REG_\w+\s+(.+)$/i);
                    if (!match) continue;
                    let value = match[2].trim().replace(/^"|"$/g, '');
                    if (/Antigravity\.exe/i.test(value)) value = path.dirname(value);
                    addCandidate(value);
                }
            } catch (e) {}
        }
        for (const drive of ['C', 'D', 'E', 'F']) {
            addCandidate(`${drive}:\\Programs\\Antigravity`);
            addCandidate(`${drive}:\\Antigravity`);
        }
        addCandidate('C:\\Program Files\\Antigravity');
        if (process.env.LOCALAPPDATA) {
            addCandidate(path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity'));
        }
    } else if (process.platform === 'darwin') {
        addCandidate('/Applications/Antigravity.app');
        addCandidate(path.join(process.env.HOME || '', 'Applications', 'Antigravity.app'));
    }

    for (const p of candidates) {
        if (fs.existsSync(p) && resolveResourcesDir(p)) {
            return path.resolve(p);
        }
    }
    return null;
}

function runCommandSync(file, args) {
    try {
        const out = child_process.execFileSync(file, args, { encoding: 'utf-8', stdio: 'pipe' });
        return { success: true, stdout: out, stderr: '' };
    } catch (e) {
        return { success: false, stdout: e.stdout || '', stderr: e.stderr || e.message };
    }
}

function cleanElectronCache() {
    let appSupportDir = "";
    if (process.platform === 'darwin') {
        appSupportDir = path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity');
    } else if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        appSupportDir = path.join(appData, 'Antigravity');
    } else {
        appSupportDir = path.join(os.homedir(), '.config', 'Antigravity');
    }

    if (!fs.existsSync(appSupportDir)) return;

    const cacheDirs = ['Cache', 'Code Cache', 'GPUCache', 'DawnWebGPUCache', 'DawnGraphiteCache'];
    let cleanedCount = 0;
    for (const c of cacheDirs) {
        const p = path.join(appSupportDir, c);
        if (fs.existsSync(p)) {
            try {
                fs.rmSync(p, { recursive: true, force: true });
                cleanedCount++;
            } catch (e) {}
        }
    }
    if (cleanedCount > 0) {
        console.log(`[缓存] 已自动清理 ${cleanedCount} 个应用缓存目录，避免新旧版本字节码冲突。`);
    }
}

function resignAppOnMac(anyPath) {
    if (process.platform !== 'darwin') return;

    let targetApp = "";
    let current = path.resolve(anyPath);
    for (let i = 0; i < 10; i++) {
        if (current.endsWith(".app")) {
            targetApp = current;
            break;
        }
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
    }

    if (targetApp && fs.existsSync(targetApp)) {
        try {
            runCommandSync('xattr', ['-d', '-r', 'com.apple.quarantine', targetApp]);
        } catch (e) {}
        console.log(`[签名] 检测到 macOS 平台，正在对应用包进行本地 ad-hoc 深度重签名: ${targetApp} ...`);
        const signRes = runCommandSync('codesign', ['--force', '--deep', '--sign', '-', targetApp]);
        if (signRes.success) {
            console.log(`[签名] 重新签名成功！`);
        } else {
            console.warn(`[警告] 重新签名失败。可能会导致应用无法打开。详情:\n${signRes.stderr}\n${signRes.stdout}`);
        }
    } else {
        console.warn(`[警告] 未能从路径 ${anyPath} 识别到有效的 .app 路径，跳过重新签名。`);
    }
}

function ensureWritePermission(targetDir) {
    if (process.platform !== 'darwin') return true;
    try {
        fs.accessSync(targetDir, fs.constants.W_OK);
        return true;
    } catch (err) {
        if (process.getuid && process.getuid() !== 0) {
            console.log("[权限] 检测到当前用户对 macOS 应用目录缺少写入权限，正在尝试请求管理员权限 (sudo) 重新运行...");
            const args = process.argv.slice(1);
            const res = child_process.spawnSync('sudo', [process.execPath, ...args], {
                stdio: 'inherit'
            });
            if (res.status === 0) {
                process.exit(0);
            } else {
                console.error("\n[错误] 管理员提权执行失败或用户取消了密码输入。");
                process.exit(res.status || 1);
            }
        }
        return false;
    }
}

function wallpaperStateOwner() {
    const uid = Number(process.env.SUDO_UID);
    const gid = Number(process.env.SUDO_GID);
    const user = process.env.SUDO_USER;
    if (process.platform !== 'darwin' || process.getuid?.() !== 0 || !user) {
        return { run: action => action() };
    }
    if (!Number.isSafeInteger(uid) || uid < 1 || !Number.isSafeInteger(gid) || gid < 1 || !/^[\w.-]+$/.test(user)) {
        throw new Error('Invalid sudo account for wallpaper state');
    }
    const record = child_process.execFileSync('/usr/bin/dscl', ['.', '-read', '/Users/' + user,
        'UniqueID', 'PrimaryGroupID', 'NFSHomeDirectory'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const home = /^NFSHomeDirectory: (\/[^\r\n]+)$/m.exec(record)?.[1];
    if (!home || Number(/^UniqueID: (\d+)$/m.exec(record)?.[1]) !== uid ||
        Number(/^PrimaryGroupID: (\d+)$/m.exec(record)?.[1]) !== gid) {
        throw new Error('Cannot verify sudo account for wallpaper state');
    }
    return {
        home, uid,
        run(action) {
            const originalGid = process.getegid();
            process.setegid(gid);
            try {
                process.seteuid(uid);
                return action();
            } finally {
                process.seteuid(0);
                process.setegid(originalGid);
            }
        }
    };
}

module.exports = {
    wallpaperStateOwner,
    macClientPids,
    windowsClientExecutable,
    checkIfAppIsRunning,
    closeAntigravityProcesses,
    detectInstallationDir,
    probeInstallationDir,
    resolveResourcesDir,
    runCommandSync,
    cleanElectronCache,
    resignAppOnMac,
    ensureWritePermission
};
