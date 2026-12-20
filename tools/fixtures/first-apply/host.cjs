'use strict';

const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');
const children = require('node:child_process');

const root = process.env.ATG_FIRST_APPLY_ROOT;
if (!root || !fs.existsSync(path.join(root, '.first-apply-fixture'))) {
    throw new Error('First-apply fixture root is missing');
}

const toolkit = path.join(root, 'toolkit');
const installation = path.join(root, 'host');
const engine = path.join(toolkit, 'localization_engine.js');
const legacyRegistry = process.env.ATG_FIRST_APPLY_LEGACY_REGISTRY === '1';
const steamFixture = path.join(root, legacyRegistry ? 'Steam 游戏' : 'SteamLibrary');
const staleSteam = process.env.ATG_FIRST_APPLY_STALE_STEAM === '1';
const registryPath = staleSteam ? path.join(root, 'Old Steam installation') : steamFixture;
const customInstallation = process.env.ATG_FIRST_APPLY_CUSTOM_INSTALL === '1';
const simulateRestart = process.platform === 'win32' && process.env.ATG_FIRST_APPLY_RESTART_FAILURE === '1' &&
    process.argv.includes('--hub-config-request');
let fixtureClientRunning = simulateRestart;

if (process.env.ATG_FIRST_APPLY_INTERRUPT === '1' && process.argv.includes('--hub-config-request')) {
    const live = path.join(installation, 'resources', 'app.asar');
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
        const result = rename(from, to);
        if (from === live && to === live + '.rollback') process.exit(94);
        return result;
    };
}

function isInside(value, directory) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) return false;
    const relative = path.relative(directory, value);
    return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

const host = require(path.join(toolkit, 'core/host_env.js'));
const restartExecutable = process.platform === 'win32' ? path.join(fs.realpathSync.native(installation), 'Antigravity.exe') : null;
host.probeInstallationDir = () => customInstallation ? null : installation;
host.detectInstallationDir = manual => {
    if ((manual || customInstallation) && manual !== installation) {
        throw new Error('Unexpected installation in first-apply fixture');
    }
    return installation;
};
host.checkIfAppIsRunning = () => fixtureClientRunning;
host.closeAntigravityProcesses = () => {
    if (!simulateRestart) throw new Error('Process termination is unavailable in this fixture');
    fixtureClientRunning = false;
};

function fixturePath(value) {
    if (isInside(value, root)) return value;
    if (typeof value !== 'string') return null;
    if (legacyRegistry) {
        const legacy = /^R:[\\/]Steam 游戏(?:[\\/](.*))?$/i.exec(value);
        if (legacy) return path.join(steamFixture, legacy[1] || '');
    }
    if (process.env.ATG_FIRST_APPLY_STOCK !== '1') return null;
    const stock = /^E:[\\/]SteamLibrary(?:[\\/](.*))?$/i.exec(value);
    return stock ? path.join(steamFixture, stock[1] || '') : null;
}

const media = require(path.join(toolkit, 'core/wallpaper_paths.js'));
for (const method of ['localAbsolutePath', 'localEntry', 'localFile', 'localEntryAsync', 'localFileAsync']) {
    const original = media[method];
    media[method] = (value, ...args) => {
        const input = fixturePath(value);
        return isInside(input, root) ? original(input, ...args) : null;
    };
}

// core/wallpaper_paths reads VDF files through its own localEntry, so the exported wrapper above cannot reach it.
// core/wallpaper_paths 通过自身 localEntry 读取 VDF，上面的导出包装覆盖不到，因此在文件系统层把虚构盘翻成夹具目录。
const stockDrive = /^[Ee]:[\\/]/;
function fiction(value) {
    return process.env.ATG_FIRST_APPLY_STOCK === '1' && typeof value === 'string' && stockDrive.test(value)
        ? path.join(root, value.slice(2)) : value;
}
for (const method of ['readdirSync', 'lstatSync', 'statSync', 'existsSync', 'readFileSync', 'openSync',
    'realpathSync', 'accessSync', 'createReadStream']) {
    const original = fs[method];
    if (typeof original !== 'function') continue;
    fs[method] = function (value, ...args) {
        return original.call(fs, fiction(value), ...args);
    };
    // realpathSync carries a .native fast path that callers may use instead of the wrapper.
    // realpathSync 带有 .native 快路径，调用方可能绕过包装器。
    if (original.native) fs[method].native = (value, ...args) => original.native.call(original, fiction(value), ...args);
}
for (const method of ['readdir', 'lstat', 'stat', 'readFile', 'realpath', 'access', 'open']) {
    const original = fs.promises[method];
    if (typeof original !== 'function') continue;
    fs.promises[method] = function (value, ...args) {
        return original.call(fs.promises, fiction(value), ...args);
    };
    if (original.native) fs.promises[method].native = (value, ...args) => original.native.call(original, fiction(value), ...args);
}

const probeReceipt = path.join(root, 'fixture-drive-alias-probes');
// The stock fixture maps E:/SteamLibrary into its root, so the drive probe must report that drive.
// stock 夹具把 E:/SteamLibrary 映射进自身根目录，因此盘符探测必须报告该盘。
const driveOutput = [path.parse(root).root,
    ...(process.env.ATG_FIRST_APPLY_STOCK === '1' ? ['E:\\'] : [])].join('\n') + '\n';
function countProbe(kind) {
    if (fs.existsSync(probeReceipt)) fs.appendFileSync(probeReceipt, kind);
}

children.execSync = (command, options) => {
    if (command !== 'reg query HKCU\\Software\\Valve\\Steam /v SteamPath') {
        throw new Error('Unexpected shell command in first-apply fixture');
    }
    countProbe('R');
    const output = legacyRegistry ? Buffer.concat([
        Buffer.from('SteamPath REG_SZ R:\\Steam ', 'ascii'), Buffer.from('d3cecfb7', 'hex'), Buffer.from('\r\n')
    ]) : Buffer.from('SteamPath REG_SZ ' + registryPath);
    return options?.encoding && options.encoding !== 'buffer' ? output.toString(options.encoding) : output;
};

const isDriveProbe = args => args.some(arg => typeof arg === 'string' && arg.includes('[IO.DriveInfo]::GetDrives()'));
const execFileSync = children.execFileSync;
children.execFileSync = (file, args, options) => {
    if (isDriveProbe(args)) {
        countProbe('D');
        return driveOutput;
    }
    if (path.basename(file).toLowerCase() === 'powershell.exe' &&
        args.some(arg => typeof arg === 'string' && arg.includes('[Microsoft.Win32.Registry]::GetValue('))) {
        return Buffer.from(registryPath, 'utf16le').toString('base64');
    }
    if (file === 'python' && args[0] === path.join(toolkit, 'prepare_hd_wallpaper.py') && isInside(args[1], root)) {
        fs.writeFileSync(path.join(root, 'prepare-args.json'), JSON.stringify(args.slice(1)));
        if (process.env.ATG_FIRST_APPLY_NO_PYTHON === '1') {
            throw Object.assign(new Error('Fixture Python is unavailable'), { code: 'ENOENT' });
        }
        return execFileSync(file, args, options);
    }
    throw new Error('Unexpected synchronous child process in first-apply fixture');
};

const execFile = children.execFile;
children.execFile = (file, args, options, callback) => {
    if (isDriveProbe(args)) {
        queueMicrotask(() => callback(null, driveOutput, ''));
        return;
    }
    if (file !== process.execPath || args[0] !== engine) throw new Error('Unexpected Hub child process in first-apply fixture');
    return execFile(file, ['--require', __filename, ...args], options, callback);
};

const realSpawn = children.spawn;
const hdWorker = path.join(toolkit, 'design', 'hub-redesign', 'hd_source.py');
children.spawn = (program, args, options) => {
    // The 超清 worker only reads the fixture's own Workshop folders and writes the fixture's private cache.
    // 「超清」进程只读夹具自己的创意工坊目录，只写夹具私有缓存。
    if (program === 'python' && args.length === 3 && args[0] === '-B' && args[1] === hdWorker && args[2] === '--serve') {
        return realSpawn(program, args, options);
    }
    if (path.basename(program).toLowerCase() === 'powershell.exe' && isDriveProbe(args)) {
        countProbe('W');
        const worker = new EventEmitter();
        worker.stdin = new PassThrough();
        worker.stdout = new PassThrough();
        worker.unref = () => {};
        worker.kill = () => {
            worker.stdin.destroy();
            worker.stdout.destroy();
        };
        worker.stdin.on('data', command => {
            if (command.toString() !== 'classify\n') throw new Error('Unexpected drive classification command');
            countProbe('C');
            const drive = path.parse(root).root[0] + (process.env.ATG_FIRST_APPLY_STOCK === '1' ? 'E' : '');
            const readsSteamRegistry = args.some(arg => arg.includes('[Microsoft.Win32.Registry]::GetValue('));
            const steam = !legacyRegistry && readsSteamRegistry ? '|' + Buffer.from(registryPath, 'utf16le').toString('base64') : '';
            worker.stdout.write(drive + steam + '\n');
        });
        return worker;
    }
    if (simulateRestart && program === restartExecutable && args.length === 0) {
        fs.writeFileSync(path.join(root, 'restart-attempted'), '');
        const processHandle = new EventEmitter();
        processHandle.unref = () => {};
        queueMicrotask(() => processHandle.emit('error', Object.assign(new Error('Fixture startup failed'), { code: 'ENOENT' })));
        return processHandle;
    }
    const launchDocument = args.at(-1);
    if (!process.send || !isInside(launchDocument, path.join(root, 'home')) ||
        !/^launch-[a-f0-9]{64}\.html$/.test(path.basename(launchDocument)) ||
        !/^(?:rundll32\.exe|open|xdg-open)$/i.test(path.basename(program))) {
        throw new Error('Unexpected browser process in first-apply fixture');
    }
    const browser = new EventEmitter();
    browser.unref = () => {};
    process.send(launchDocument);
    queueMicrotask(() => browser.emit('spawn'));
    return browser;
};
