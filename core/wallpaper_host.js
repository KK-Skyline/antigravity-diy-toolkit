'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const { DEPLOYMENT_FILE, ORIGINAL_CAPTURE_BINARY, ORIGINAL_CAPTURE_SUPPORT, parseDeployment,
    packageUsesWallpaperEntry, wallpaperRuntimeKey } = require('./wallpaper_deployment');

const versions = new Map();
const WALLPAPER_LOADER = [
    '/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */',
    "try { require('./agWallpaperVideo'); } catch (e) { console.error('[Antigravity] 视频壁纸服务加载失败:', e.code || e.name); }",
    '/* --- ANTIGRAVITY CHINESE LOCALIZATION END --- */'
].join('\n');
const LEGACY_WALLPAPER_LOADER = WALLPAPER_LOADER.replace('e.code || e.name', 'e');
const runtimeSources = {
    'agWallpaperVideo.js': '../plugins/wallpaper-engine/main.js',
    'agWallpaperState.js': 'wallpaper_state.js',
    'agWallpaperPaths.js': 'wallpaper_paths.js',
    'agWallpaperHubSession.js': 'hub_session.js',
    'install_lock.js': 'install_lock.js',
    'file_identity.js': 'file_identity.js',
    'wallpaper_deployment.js': 'wallpaper_deployment.js'
};
const presenterFiles = new Set(['agWallpaperVideo.js', 'agWallpaperPaths.js']);
const originalSources = {
    'agWallpaperOriginalProvider.js': 'wallpaper_original_provider.js',
    'agWallpaperOriginalSession.js': 'wallpaper_original_session.js',
    'agWallpaperOriginalConfig.js': 'wallpaper_original_config.js',
    'agWallpaperOriginalRuntime.js': 'wallpaper_original_runtime.js',
    'agWallpaperOriginalNative.js': 'wallpaper_original_native.js'
};

const captureSource = 'wallpaper_original_capture.node';
const captureSources = Object.fromEntries(ORIGINAL_CAPTURE_SUPPORT.map(name => [name, name]));
const originalSourceNames = [...Object.keys(originalSources), ...ORIGINAL_CAPTURE_SUPPORT, ORIGINAL_CAPTURE_BINARY];

function optionalOriginalFile(name) {
    try {
        const entry = fs.lstatSync(path.join(__dirname, name));
        if (entry.isFile() && entry.size > 0) return true;
        throw new Error('Invalid original wallpaper runtime file');
    } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }
}

function hasOriginalWallpaperProvider() {
    return optionalOriginalFile(originalSources['agWallpaperOriginalNative.js']);
}

function originalRuntimeSources() {
    if (!hasOriginalWallpaperProvider()) return {};
    return optionalOriginalFile(captureSource)
        ? { ...originalSources, ...captureSources, [ORIGINAL_CAPTURE_BINARY]: captureSource }
        : originalSources;
}

function copyWallpaperRuntimeFiles(distDir, withPresenter = false) {
    const sources = withPresenter ? { ...runtimeSources, ...originalRuntimeSources() } : runtimeSources;
    for (const [target, source] of Object.entries(sources)) {
        if (withPresenter || !presenterFiles.has(target)) {
            fs.copyFileSync(path.resolve(__dirname, source), path.join(distDir, target));
        }
    }
}

function executableText(source) {
    return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/g,
        token => token.replace(/[^\r\n]/g, ' '));
}

function completeCommonJs(source) {
    try {
        new Script(source);
        return true;
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return false;
    }
}

function reachesBoundary(source, masked, end) {
    if (!completeCommonJs(source.slice(0, end))) return false;
    // A syntactically complete prefix distinguishes a direct throw from one inside a callback or conditional.
    // 可独立编译的前缀可区分直接抛错与回调或条件内部抛错。
    for (const match of masked.slice(0, end).matchAll(/(^|[;\r\n}])[ \t]*throw\b/g)) {
        const throwAt = match.index + match[0].lastIndexOf('throw');
        if (completeCommonJs(source.slice(0, throwAt))) return false;
    }
    return true;
}

function hasWallpaperLoader(source) {
    const text = source.replace(/\r\n/g, '\n');
    const code = executableText(text);
    if (!completeCommonJs(text)) return false;
    return [WALLPAPER_LOADER, LEGACY_WALLPAPER_LOADER].some(loader => {
        const index = text.lastIndexOf('\n' + loader + '\n');
        return index >= 0 && code.startsWith('try { require(', text.indexOf('\n', index + 1) + 1) &&
            reachesBoundary(text, code, index);
    });
}

function hasClosedExportSurface(source, masked, names) {
    // Compiled named exports may use direct member assignments and unrelated property descriptors.
    // 编译后的命名导出可直接赋值或为其他属性声明描述符。
    let code = masked;
    const descriptor = /^Object\.defineProperty\(exports, ["']([\w$]+)["'],/gm;
    for (const match of source.matchAll(descriptor)) {
        if (!names.includes(match[1]) && code.startsWith('Object.defineProperty(exports,', match.index)) {
            code = code.slice(0, match.index) + ' '.repeat(match[0].length) + code.slice(match.index + match[0].length);
        }
    }
    if (/(?<![.\w$])module(?![\w$])|(?<![.\w$])exports(?![\w$]|\s*\.)|\b(?:eval|Function)\s*\(/.test(code)) return false;
    return names.every(name => {
        const member = 'exports\\s*\\.\\s*' + name + '\\b';
        const writes = [...code.matchAll(new RegExp(member + '\\s*(?:[+*/%&|^?-]*=(?!=|>)|\\+\\+|--)', 'g'))];
        return writes.length === 1 && !new RegExp('\\bdelete\\s+' + member).test(code);
    });
}

function hasCallableExports(source, names) {
    const code = executableText(source);
    // Inspect the emitted CommonJS export declarations without loading the vendor module.
    // 检查编译后的 CommonJS 导出声明，避免加载供应商模块。
    const marker = /^Object\.defineProperty\(exports, ["']__esModule["'], \{ value: true \}\);/m.exec(source);
    const start = marker && code.startsWith('Object.defineProperty(exports,', marker.index) &&
        completeCommonJs(source.slice(0, marker.index))
        ? marker.index + marker[0].length : 0;
    const declarations = code.slice(start).trimStart();
    const preamble = /^(?:exports\.[^\r\n]+(?:\r?\n|$))+/.exec(declarations)?.[0];
    if (!preamble || !completeCommonJs(source) || !hasClosedExportSurface(source, code, names)) return false;
    return names.every(name => {
        const assignment = new RegExp('(?:^|;[ \\t]*)exports\\.' + name + '\\s*=\\s*([^;\\r\\n]+)', 'm').exec(preamble);
        const value = assignment?.[1].trim();
        if (!value) return false;
        if (/^(?:async\s+)?(?:function\b|(?:\([^)]*\)|[\w$]+)\s*=>)/.test(value)) return true;
        const implementation = value === name && new RegExp('^(?:async )?function ' + name + '\\(', 'm').exec(code);
        return implementation && completeCommonJs(source.slice(0, implementation.index));
    });
}

function inspectWallpaper(read, readPackage, building = false) {
    const main = read('main.js');
    const utils = read('utils.js');
    const auth = read('authBootstrap.js');
    const descriptor = read(DEPLOYMENT_FILE);
    const deployment = descriptor && parseDeployment(descriptor);
    const bundle = Object.keys(runtimeSources).filter(file => file !== 'wallpaper_deployment.js' || descriptor || building)
        .map(name => read(name));
    const [runtime] = bundle;
    const original = Object.keys(originalSources).map(name => read(name));
    const [provider, session, config, originalRuntime, originalNative] = original;
    const capture = read(ORIGINAL_CAPTURE_BINARY, 'base64');
    const support = ORIGINAL_CAPTURE_SUPPORT.map(name => read(name));
    const windowsComplete = capture ? config && originalRuntime && originalNative &&
        support.every(file => file.trim() && completeCommonJs(file)) : support.every(file => !file);
    const originalComplete = windowsComplete &&
        (original.every(file => !file) ||
            Boolean(provider && session && original.filter(Boolean).every(file => file.trim() && completeCommonJs(file))));
    const preload = read('preload.js');
    const entry = packageUsesWallpaperEntry(readPackage());
    const installed = Boolean(entry && hasWallpaperLoader(main) && hasWallpaperRuntime(runtime) &&
        bundle.every(file => file.trim() && completeCommonJs(file)) && originalComplete && preload.trim());
    const runtimeKey = installed ? wallpaperRuntimeKey(read, !descriptor && !building) : null;
    const verified = Boolean(installed && (building || !descriptor || (deployment && deployment.runtimeKey === runtimeKey)));
    return {
        installed: verified,
        runtimeKey: verified ? runtimeKey : null,
        deploymentId: verified && deployment ? deployment.id : null,
        canPresent: entry && hasCallableExports(utils, ['getLastFocusedLocalHubWindow', 'getHubWebContents']) &&
            hasCallableExports(auth, ['getActiveLsBaseUrl'])
    };
}

function wallpaperBuildIdentity(distDir) {
    const read = (filename, encoding = 'utf8') => {
        try { return fs.readFileSync(path.join(distDir, filename), encoding); }
        catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
    };
    const original = originalRuntimeSources();
    if (originalSourceNames.some(name => !Object.hasOwn(original, name) &&
        fs.existsSync(path.join(distDir, name)))) return null;
    for (const [target, source] of Object.entries({ ...runtimeSources, ...original })) {
        const encoding = target === ORIGINAL_CAPTURE_BINARY ? 'base64' : 'utf8';
        if (read(target, encoding) !== fs.readFileSync(path.resolve(__dirname, source), encoding)) return null;
    }
    return inspectWallpaper(read, () => read('../package.json'), true).runtimeKey;
}

function hasWallpaperRuntime(source) {
    const code = executableText(source);
    const registration = /^ipcMain\.handle\(['"]antigravity:wallpaper-(?:state|video-url)['"],/m.exec(source);
    return registration && code.startsWith('ipcMain.handle(', registration.index) &&
        reachesBoundary(source, code, registration.index) && completeCommonJs(source);
}

function wallpaperHost(resourcesDir) {
    const file = path.join(resourcesDir, 'app.asar');
    const archive = fs.statSync(file, { bigint: true });
    const revision = [archive.ino, archive.birthtimeNs, archive.size, archive.mtimeNs, archive.ctimeNs].join(':');
    if (versions.get(file)?.revision === revision) return versions.get(file);
    const asar = require('@electron/asar');
    asar.uncache(file);
    const entries = asar.getRawHeader(file).header.files;
    const read = (entry, name, encoding = 'utf8') => entry && !entry.link && !entry.unpacked && typeof entry.offset === 'string'
        ? asar.extractFile(file, name).toString(encoding) : '';
    const capture = entries.dist?.files?.[ORIGINAL_CAPTURE_BINARY];
    const result = capture && (capture.link || capture.unpacked || typeof capture.offset !== 'string' ||
        !Number.isSafeInteger(capture.size) || capture.size < 1)
        ? { revision, installed: false, runtimeKey: null, deploymentId: null, canPresent: false }
        : { revision, ...inspectWallpaper(
            (name, encoding) => read(entries.dist?.files?.[name], 'dist/' + name, encoding),
            () => read(entries['package.json'], 'package.json')) };
    if (versions.size >= 16) versions.clear();
    versions.set(file, result);
    return result;
}

module.exports = { wallpaperHost, wallpaperBuildIdentity, copyWallpaperRuntimeFiles,
    hasOriginalWallpaperProvider, hasWallpaperLoader, WALLPAPER_LOADER };
