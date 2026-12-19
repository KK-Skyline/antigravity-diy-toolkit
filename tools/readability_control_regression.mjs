import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'plugins', 'readability-control');
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'plugin.json'), 'utf8'));
assert.equal(manifest.id, 'readability-control');
assert.equal(manifest.defaultEnabled, false, 'wallpaper auto-enable is owned by localization_engine');
assert.deepEqual(manifest.requires, ['wallpaper-engine']);
assert.equal(manifest.layerOrder, 35, 'must load after studio and acrylic so its alpha wins');

for (const name of ['index.js', 'readability_runtime.js']) {
    execFileSync(process.execPath, ['--check', path.join(DIR, name)], { stdio: 'pipe' });
}

const plugin = require(path.join(DIR, 'index.js'));
const runtime = require(path.join(DIR, 'readability_runtime.js'));
const runtimeSource = fs.readFileSync(path.join(DIR, 'readability_runtime.js'), 'utf8');
const injector = require(path.join(ROOT, 'core', 'injector.js'));
const style = plugin.getStyles({});
assert.equal(style.id, 'antigravity-readability-control');
assert.equal(style.layerOrder, 35);
const css = style.css;
for (const token of ['--ag-glass-bg:', '--ag-glass-a:', '--ag-scrim:', '--ag-read-surface-pct', '--ag-read-scrim-a', '--ag-read-scrim-pct', '.monaco-editor', '.cm-editor', '.xterm', '[data-testid="conversation-view"]']) {
    assert.ok(css.includes(token), `missing readability CSS token ${token}`);
}
assert.ok(css.includes('!important'), 'must override later/high-specificity theme declarations');
assert.ok(!/(?:^|[;{\s])(?:filter|backdrop-filter|transform|opacity)\s*:/.test(css), 'must not blur, filter or hide wallpaper/app');
assert.ok(!/(?:--ag-wp-bright|--ag-wp-blur|--ag-blur-px|--ag-blur-sticky|--ag-sat|--ag-glass-intensity)\s*:/.test(css), 'must not take ownership of blur/brightness/saturation');
assert.match(css, /--ag-glass-bg: color-mix\(in srgb, var\(--ag-surface,/);
assert.match(css, /--ag-glass-bg-hi: color-mix\(in srgb, var\(--ag-surface-hi,/);
assert.match(css, /:is\(\.monaco-editor, \.cm-editor, \.xterm\) \{\s*background-color: color-mix\(in srgb, var\(--ag-surface,/);
assert.ok(!/(?:video|#ag-wallpaper|data-ag-wallpaper-drawn|canvas)/i.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'never restyle wallpaper media itself');

const preload = plugin.getPreloadRuntime({});
assert.match(preload, /initReadabilityControl/);
const payload = injector.buildPreloadPayload([
    { manifest, config: {}, module: plugin }
], injector.buildContextBase({ rootDir: ROOT, isV2: true, cliFlags: {}, allConfigs: {}, shared: {} }));
new vm.Script(payload);
assert.ok(payload.includes('antigravity-readability-control'));
assert.ok(payload.includes('可读性与遮罩设置'));
// The wallpaper layer promotes #root above auto-stacked fixed children. Keep the controls in a top-level host
// that only accepts pointer input on its actual controls, not on the empty full-viewport area.
assert.match(runtimeSource, /:host \{[^}]*position: fixed;[^}]*z-index: 2147483000;[^}]*pointer-events: none;/);
assert.match(runtimeSource, /#pill \{[^}]*pointer-events: auto;/);
assert.match(runtimeSource, /#panel \{[^}]*pointer-events: auto;/);

assert.equal(runtime.DEFAULTS.preset, 'balanced');
assert.deepEqual(Array.from(runtime.PRESETS, p => p.id), ['clear', 'balanced', 'focus', 'solid']);
const normalized = runtime.normalizeState({ surface: 5, veil: 999, panel: '88.4' });
assert.deepEqual({ ...normalized }, { surface: 70, veil: 72, panel: 88, preset: 'custom' });
assert.deepEqual({ ...runtime.normalizeState({ surface: 78, veil: 42, panel: 93 }) }, { ...runtime.DEFAULTS });
assert.equal(runtime.normalizeState({ surface: 'not-a-number', veil: null }).preset, 'custom');
assert.equal(runtime.normalizeState(null).preset, 'balanced');
assert.deepEqual(Array.from(runtime.parseRgb('#f1f5fa')), [241, 245, 250]);
assert.deepEqual(Array.from(runtime.parseRgb('236 242 244')), [236, 242, 244]);
assert.equal(typeof runtime.initReadabilityControl, 'function');
assert.ok(Math.abs(runtime.effectiveScrimAlpha(0) - 0.64) < 1e-9);
assert.ok(Math.abs(runtime.effectiveScrimAlpha(72) - 0.92) < 1e-9);
assert.ok(runtime.effectiveScrimAlpha(18) < runtime.effectiveScrimAlpha(42));
assert.ok(runtime.effectiveScrimAlpha(42) < runtime.effectiveScrimAlpha(72));
assert.equal(runtime.effectiveScrimAlpha('invalid'), runtime.effectiveScrimAlpha(42));

// Every shipped theme and preset must hold 4.5:1 on its base and raised surfaces over pure black and white frames.
const themeCss = fs.readFileSync(path.join(ROOT, 'plugins', 'theme-studio', 'studio.css'), 'utf8');
const themes = Array.from(themeCss.matchAll(/html\[data-ag-style="([^"]+)"\]\[data-ag-appearance="([^"]+)"\]\s*\{([^}]+)\}/g), match => {
    const read = name => match[3].match(new RegExp('--' + name + ':\\s*([^;]+)'))?.[1];
    return { style: match[1], scheme: match[2], fg: runtime.parseRgb(read('ag-fg'), [0, 0, 0]),
        ground: runtime.parseRgb(read('ag-ground'), [0, 0, 0]),
        surfaces: [runtime.parseRgb(read('ag-surface'), [0, 0, 0]), runtime.parseRgb(read('ag-surface-hi'), [0, 0, 0])] };
});
assert.equal(themes.length, 12, 'expected dark and light tokens for all six studio themes');
for (const { style, scheme, fg, ground, surfaces } of themes) {
    for (const p of runtime.PRESETS) {
        for (const surface of surfaces) {
            const ratio = runtime.worstCaseSurfaceContrast(fg, surface, p.values.surface / 100);
            assert.ok(ratio >= 4.5, `${style} ${scheme} ${p.id} surface fails worst-case contrast: ${ratio}`);
        }
        const alpha = runtime.effectiveScrimAlpha(p.values.veil);
        for (const backdrop of [[0, 0, 0], [255, 255, 255]]) {
            const tint = scheme === 'light' ? ground : [2, 6, 8];
            const veil = backdrop.map((channel, index) => tint[index] * alpha + channel * (1 - alpha));
            const ratioOverFrame = runtime.contrastRatio(fg, veil);
            assert.ok(ratioOverFrame >= 4.5, `${style} ${scheme} ${p.id} text over frame fails: ${ratioOverFrame}`);
        }
    }
}

// Fully transparent surfaces are allowed only in the pure warning calculation, never in stored state.
assert.ok(runtime.worstCaseSurfaceContrast([242, 245, 248], [17, 22, 29], 0) < 1.1);

// A production preload runs before documentElement and body exist; initialization must wait for the DOM.
const earlyListeners = new Map();
const earlyDocument = {
    addEventListener(type, listener) {
        const listeners = earlyListeners.get(type) ?? [];
        listeners.push(listener);
        earlyListeners.set(type, listeners);
    },
    removeEventListener(type, listener) {
        earlyListeners.set(type, (earlyListeners.get(type) ?? []).filter(item => item !== listener));
    }
};
const earlyContext = vm.createContext({ window: { addEventListener() {} }, document: earlyDocument });
vm.runInContext(fs.readFileSync(path.join(DIR, 'readability_runtime.js'), 'utf8'), earlyContext);
assert.equal(earlyContext.__agReadabilityRuntime.initReadabilityControl({}), null);
assert.equal(earlyListeners.get('DOMContentLoaded')?.length, 1);
assert.equal(earlyListeners.get('readystatechange')?.length, 1);

const engine = fs.readFileSync(path.join(ROOT, 'localization_engine.js'), 'utf8');
assert.match(engine, /enable\.includes\('wallpaper-engine'\) && !disable\.includes\('readability-control'\)/);
assert.match(engine, /enable\.push\('readability-control'\)/);

// Evaluate only the real selection function; never load the installer entry point.
const pluginLoader = require(path.join(ROOT, 'core', 'plugin_loader.js'));
const selectionStart = engine.indexOf('function getActivePlugins() {');
const selectionEnd = engine.indexOf('const hostHelpers', selectionStart);
assert.ok(selectionStart >= 0 && selectionEnd > selectionStart, 'engine selection function is extractable');
function activeIds(args) {
    const list = name => {
        const idx = args.indexOf(name);
        return idx >= 0 ? args[idx + 1].split(',').map(s => s.trim()).filter(Boolean) : [];
    };
    const context = {
        pluginLoader, __dirname: ROOT,
        NO_I18N: false, USE_DARK_BLUE: false, USE_WALLPAPER: args.includes('--wallpaper'),
        NO_THEME_STUDIO: false, CLI_ENABLE_PLUGINS: list('--enable'), CLI_DISABLE_PLUGINS: list('--disable'),
        USE_TW: false, HAS_BRAND_TITLE: false, BRAND_TITLE_MODE: 'english'
    };
    const body = '(function () {\n' + engine.slice(selectionStart, selectionEnd) + '\nreturn getActivePlugins();\n})()';
    return vm.runInNewContext(body, context).active.map(p => p.manifest.id);
}
const standard = activeIds(['--wallpaper']);
for (const id of ['wallpaper-engine', 'theme-acrylic', 'fx-rain', 'wallpaper-hub-launcher', 'theme-studio', 'readability-control']) {
    assert.ok(standard.includes(id), `wallpaper profile should activate ${id}`);
}
assert.ok(!activeIds(['--wallpaper', '--disable', 'wallpaper-engine']).includes('readability-control'));
assert.ok(!activeIds(['--wallpaper', '--disable', 'readability-control']).includes('readability-control'));
assert.ok(activeIds(['--enable', 'wallpaper-engine']).includes('readability-control'));
const disabledByCli = activeIds(['--wallpaper', '--enable', 'wallpaper-engine', '--disable', 'wallpaper-engine']);
assert.ok(!disabledByCli.includes('wallpaper-engine') && !disabledByCli.includes('readability-control'));
assert.throws(() => activeIds(['--enable', 'readability-control']), /requires "wallpaper-engine"/);
console.log('readability-control: OK (manifest, injected payload, early preload, CLI dependency sync, CSS alpha-only contract, clamp/preset/contrast checks)');
