import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'plugins', 'theme-studio');

function checkSyntax(filePath) {
    execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
}

// 1. Validate plugin.json contract (defaultEnabled and showSwitcher must stay false, bootSplash default true)
const pluginJson = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin.json'), 'utf8'));
assert.equal(pluginJson.defaultEnabled, false, 'plugin.json defaultEnabled must remain false');
assert.equal(pluginJson.settingsSchema?.showSwitcher?.type, 'boolean');
assert.equal(pluginJson.settingsSchema?.showSwitcher?.default, false, 'plugin.json showSwitcher must default to false');
assert.equal(pluginJson.settingsSchema?.bootSplash?.type, 'boolean');
assert.equal(pluginJson.settingsSchema?.bootSplash?.default, true);
assert.equal(pluginJson.settingsSchema?.composerWeather?.type, 'enum');
assert.deepEqual(pluginJson.settingsSchema?.composerWeather?.values, ['frost-storm', 'snow', 'off']);
assert.equal(pluginJson.settingsSchema?.composerWeather?.default, 'frost-storm');

// 2. Validate studio.css & theme-acrylic.css: 12 solid tokens, opaque floating rule, exclusion guards, voice-mode icon, zero white ripples
const css = fs.readFileSync(path.join(PLUGIN_DIR, 'studio.css'), 'utf8');
const acrylicCss = fs.readFileSync(path.join(ROOT, 'theme-acrylic.css'), 'utf8');
const themes = ['liquid-glass', 'linear-graphite', 'nordic-paper', 'aurora-pulse', 'monolith-oled', 'prism-clay'];
const appearances = ['dark', 'light'];

for (const theme of themes) {
    for (const app of appearances) {
        const blockRe = new RegExp(
            `html\\[data-ag-style="${theme}"\\]\\[data-ag-appearance="${app}"\\]\\s*\\{([\\s\\S]*?)\\}`,
            'm'
        );
        const m = css.match(blockRe);
        assert.ok(m, `Missing CSS block for ${theme} (${app})`);
        const valMatch = m[1].match(/--ag-floating-solid:\s*([^;]+);/);
        assert.ok(valMatch, `Missing --ag-floating-solid in ${theme} (${app})`);
        const val = valMatch[1].trim();
        const isOpaqueHex = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val);
        const isOpaqueRgb = /^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/.test(val) || /^rgb\(\s*\d+\s+\d+\s+\d+\s*\)$/.test(val);
        assert.ok(isOpaqueHex || isOpaqueRgb, `--ag-floating-solid must be opaque in ${theme} (${app}), got: ${val}`);
    }
}

const floatingBlockMatch = css.match(/\/\*\s*-+\s*2\.\s*100% Opaque Floating Surfaces[\s\S]*?\{([\s\S]*?)\}/);
assert.ok(floatingBlockMatch, 'Missing 100% Opaque Floating Surfaces rule block');
const floatingRuleHeader = css.slice(
    css.indexOf('/* ---------- 2. 100% Opaque Floating Surfaces'),
    css.indexOf('{', css.indexOf('/* ---------- 2. 100% Opaque Floating Surfaces'))
);
for (const sel of [
    '[data-radix-popper-content-wrapper]',
    '[cmdk-root]',
    '[role="listbox"]',
    '[role="menu"]',
    '[role="dialog"]'
]) {
    assert.ok(floatingRuleHeader.includes(sel), `Floating opaque rule missing selector: ${sel}`);
}
assert.ok(floatingBlockMatch[1].includes('var(--ag-floating-solid)'), 'Floating rule must set --ag-floating-solid');
assert.ok(floatingBlockMatch[1].includes('backdrop-filter: none !important'), 'Floating rule must disable backdrop-filter');

// Anti-regression: ensure cursor glow and pointerdown exclude code/editor/terminal & no persistent clip-path on roots
assert.ok(css.includes(':not(.monaco-editor *)'), 'CSS must exclude .monaco-editor *');
assert.ok(css.includes(':not(.xterm *)'), 'CSS must exclude .xterm *');
const nonKeyframesCss = css.replace(/@keyframes\s+agThemeCircleReveal\s*\{[\s\S]*?\}\s*\}/, '');
assert.ok(!/(?:html|body|#root|\.agy-inset-shell)[^\{]*\{[^}]*clip-path\s*:/m.test(nonKeyframesCss), 'Root shells must not carry persistent clip-path');

// Resident [data-ob-primary], zero white ripples, and voice-mode icon preservation
assert.match(css, /html\[data-ag-window-inactive="true"\]\s+\*:not\(\[data-ob-primary\]\)::after/, 'Window blur must not pause [data-ob-primary]');
assert.match(css, /\[id="antigravity\.agentSidePanelInputBox"\]:focus-within\s*>\s*:is\(\.surface-composer-card,\s*\.bg-card\):not\(\[data-ob-primary\]\)(?::not\([^)]+\))*::after/, 'aurora-pulse focus ring must exclude [data-ob-primary]');
assert.doesNotMatch(css, /\[data-testid="running-items-panel"\]\.grid-rows-\\\[1fr\\\]\s*>\s*div::after/, 'running-items-panel must not render spinning beam overlay');
assert.doesNotMatch(css, /html\[data-ag-cursor-glow="off"\]\s*:is\([^\)]*\[data-ob-primary\][^\)]*\)\s*\{\s*--ob-prism-level:\s*0/, 'cursorGlow off must not disable [data-ob-primary]');
for (const suppressed of [
    '[data-testid="pending-bubble-pulse"]',
    '.animate-shimmer-text',
    '.shimmer-text-mask',
    '.skeleton-shimmer',
    '[data-testid="decision-card-blocking-ring"]',
    '.animate-pulse',
    '.animate-pulse-strong',
    '.animate-unread-ping',
    '.animate-download-halo'
]) {
    assert.ok(css.includes(suppressed), `studio.css must suppress native white ripple/shimmer selector: ${suppressed}`);
}
for (const [label, sheet] of [['studio.css', css], ['theme-acrylic.css', acrylicCss]]) {
    assert.match(sheet, /\[data-testid="voice-live-pill"\]\.text-background:not\(\.bg-red-600\)[\s\S]*?background-color:\s*#FFFFFF\s*!important;[\s\S]*?color:\s*#090C10\s*!important;/, `${label} must preserve Start Voice mode white pill and black icon`);
}
assert.match(css, /html\[data-ag-style="prism-clay"\][^\{]*:not\(\[data-testid="voice-start-button"\]\)/, 'prism-clay must exclude voice-start-button');
assert.doesNotMatch(css, /@layer\s+ob-composer\b/, 'studio.css must NOT wrap ob-composer rules inside @layer (unlayered !important would defeat @layer !important)');
assert.match(css, /html\[data-ag-style\]:not\(\[data-ag-style="native-baseline"\]\)\s+body\s+:is\(\[id="antigravity\.agentSidePanelInputBox"\]\.surface-composer\s*>\s*\.surface-composer-card\[data-ob-primary\],\s*\[data-ob-primary\]\)/, 'Unlayered [data-ob-primary] rule must carry native-baseline guard and beat earlier/acrylic !important specificity');
assert.match(css, /html\[data-ag-style\]:not\(\[data-ag-style="native-baseline"\]\)\[data-ag-appearance="light"\]\s+\[data-testid="voice-live-pill"\]\.text-background:not\(\.bg-red-600\)[\s\S]*?border:\s*1px solid/, 'Light mode voice pill must include subtle hairline border');

// Regression: legacy > .bg-card composer rules must never hijack portaled [role="listbox"][data-mention-menu] popups
for (const [label, sheet] of [['theme-acrylic.css', acrylicCss], ['studio.css', css]]) {
    const legacyCardMatches = sheet.match(/\[id="antigravity\.agentSidePanelInputBox"\](?::focus-within)?\s*>\s*(?:\.bg-card|:is\(\.surface-composer-card,\s*\.bg-card\))[^\n,{]*/g) || [];
    assert.ok(legacyCardMatches.length > 0, `${label} should retain legacy composer card rules with guards`);
    for (const sel of legacyCardMatches) {
        assert.ok(sel.includes(':not([role="listbox"])') && sel.includes(':not([data-mention-menu])'), `${label} composer card rule must exclude [role="listbox"] and [data-mention-menu]: ${sel}`);
    }
}
for (const sel of ['[data-select-popup]', '[data-hover-card-popup]', '[role="listbox"][data-mention-menu]', '[data-chat-mention-menu]']) {
    assert.ok(floatingRuleHeader.includes(sel), `Floating opaque rule missing selector: ${sel}`);
}
assert.match(css, /@media \(prefers-reduced-transparency: reduce\)[\s\S]*?\[data-chat-mention-menu\]:not\(:empty\)[\s\S]*?\[data-ob-composer-layer\]:not\(:empty\)/, 'prefers-reduced-transparency must cover the role-less composer popups');
assert.match(css, /@media \(prefers-contrast: more\)[\s\S]*?\[data-select-popup\]:not\(:empty\)[\s\S]*?\[data-ob-composer-layer\]:not\(:empty\)/, 'prefers-contrast must cover the role-less composer popups');
assert.match(css, /\[id="antigravity\.agentSidePanelInputBox"\]\s*>\s*\[role="listbox"\]\[data-mention-menu\],\s*\[role="listbox"\]\[data-mention-menu\],\s*\[data-chat-mention-menu\][\s\S]*?background:\s*#11131A\s*!important;[\s\S]*?opacity:\s*1\s*!important;/, 'Section 9 opaque #11131A rule must directly style [role="listbox"][data-mention-menu] and [data-chat-mention-menu]');

// Regression: empty Lexical typeahead caret anchors (#typeahead-menu / [role="listbox"]:empty) must stay transparent & unstyled
for (const [label, sheet] of [['theme-acrylic.css', acrylicCss], ['studio.css', css]]) {
    assert.ok(sheet.includes('[role="listbox"]:not(:empty)'), `${label} must guard [role="listbox"] with :not(:empty)`);
    assert.match(sheet, /(?:#typeahead-menu:empty|:is\(#typeahead-menu[^)]*\):empty)[\s\S]*?background:\s*transparent\s*!important;[\s\S]*?border:\s*0\s*!important;[\s\S]*?box-shadow:\s*none\s*!important;/, `${label} must reset #typeahead-menu:empty to transparent with no border or shadow`);
    assert.match(sheet, /\[data-ob-layer-empty="1"\]\s*\{[\s\S]*?background:\s*transparent\s*!important;[\s\S]*?pointer-events:\s*none\s*!important;/, `${label} must reset whitespace-only layer anchors through data-ob-layer-empty`);
    assert.match(sheet, /\[data-ob-layer-empty="1"\]::before[\s\S]*?content:\s*none\s*!important;/, `${label} must hide pseudo elements on whitespace-only layer anchors`);
}

// Regression: no composer card (primary or sub-conversation/subagent) may inherit white top borders or 1px accent focus ring
assert.doesNotMatch(
    acrylicCss,
    /border-top-color:\s*rgb\(255 255 255 \/ \.34\)/,
    'theme-acrylic.css must not paint a 34% white top border on focused composer cards'
);
assert.doesNotMatch(
    acrylicCss,
    /0 0 0 1px rgb\(var\(--ag-accent\) \/ \.28\)/,
    'theme-acrylic.css must not paint a 1px accent wrapping ring on focused composer cards'
);
assert.doesNotMatch(
    css,
    /0 0 0 1px rgb\(var\(--ag-accent\) \/ \.28\)/,
    'studio.css must not paint a 1px accent wrapping ring on focused composer cards'
);
assert.match(
    acrylicCss,
    /\.bg-card:not\(\[role="listbox"\]\)[^\n]*[\s\S]*?\.surface-composer-card[^\n]*[\s\S]*?--glass-highlight:\s*transparent\s*!important;[\s\S]*?border:\s*1px solid transparent\s*!important;/,
    'theme-acrylic.css must explicitly force transparent border and --glass-highlight on both .bg-card and .surface-composer-card composer cards'
);
assert.match(
    css,
    /\[data-ob-primary\]\)[\s\S]*?\[data-ob-secondary-composer\]\)[\s\S]*?border:\s*1px solid transparent\s*!important;[\s\S]*?border-top-color:\s*transparent\s*!important;/,
    'studio.css must force transparent border and border-top-color on both [data-ob-primary] and [data-ob-secondary-composer]'
);

// 3. Validate studio_runtime.js inside a minimal vm DOM stub
const runtimePath = path.join(PLUGIN_DIR, 'studio_runtime.js');
checkSyntax(runtimePath);
const runtimeSrc = fs.readFileSync(runtimePath, 'utf8');

function createDomStub() {
    const attrs = new Map();
    const styles = new Map();
    const store = new Map();
    const docListeners = {};
    const winListeners = {};
    let audioConstructCount = 0;
    let oscCreateCount = 0;
    let oscStartCount = 0;

    function makeNode(tag) {
        const nodeAttrs = new Map();
        let _innerHTML = '';
        let _shadow = null;
        const _listeners = {};
        return {
            tagName: tag,
            isConnected: true,
            classList: { contains: () => false },
            dataset: {},
            setAttribute(k, v) { nodeAttrs.set(k, String(v)); },
            getAttribute(k) { return nodeAttrs.get(k); },
            remove() {},
            appendChild() {},
            attachShadow() {
                _shadow = {
                    get innerHTML() { return _innerHTML; },
                    set innerHTML(v) { _innerHTML = v; },
                    addEventListener(type, fn) {
                        (_listeners[type] ||= []).push(fn);
                    },
                    dispatch(type, ev) {
                        for (const fn of (_listeners[type] || [])) fn(ev);
                    }
                };
                return _shadow;
            },
            get shadowRoot() { return _shadow; }
        };
    }

    const hostMap = new Map();
    const documentElement = {
        classList: { contains: () => false },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k); },
        style: {
            setProperty(k, v) { styles.set(k, String(v)); },
            getPropertyValue(k) { return styles.get(k) || ''; }
        }
    };

    const body = {
        getAttribute: () => 'dark',
        classList: { contains: () => false },
        dataset: {},
        appendChild(el) { if (el.id) hostMap.set(el.id, el); }
    };

    class FakeAudioContext {
        constructor() {
            audioConstructCount++;
            this.state = 'running';
            this.currentTime = 0;
            this.destination = {};
        }
        createOscillator() {
            oscCreateCount++;
            return {
                type: 'sine',
                frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
                connect() {},
                disconnect() {},
                start() { oscStartCount++; },
                stop() {},
                onended: null
            };
        }
        createBiquadFilter() {
            return { type: 'lowpass', frequency: { setValueAtTime() {} }, connect() {}, disconnect() {} };
        }
        createGain() {
            return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} };
        }
    }

    const document = {
        readyState: 'complete',
        hidden: false,
        documentElement,
        body,
        hasFocus: () => true,
        getElementById: (id) => hostMap.get(id) || null,
        createElement: (tag) => makeNode(tag),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); }
    };

    body.removeChild = () => {};
    const origMakeNode = makeNode;
    function makeTrackableNode(tag) {
        const node = origMakeNode(tag);
        node.remove = () => {
            if (node.id && hostMap.get(node.id) === node) hostMap.delete(node.id);
        };
        return node;
    }
    document.createElement = (tag) => makeTrackableNode(tag);

    const window = {
        document,
        localStorage: {
            getItem: (k) => store.has(k) ? store.get(k) : null,
            setItem: (k, v) => store.set(k, String(v))
        },
        AudioContext: FakeAudioContext,
        matchMedia: () => ({ matches: false }),
        requestAnimationFrame: (cb) => { cb(); return 1; },
        cancelAnimationFrame() {},
        addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); }
    };
    window.top = window;

    const sandbox = {
        window,
        document,
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout,
        clearTimeout,
        module: { exports: {} },
        exports: {}
    };
    sandbox.globalThis = sandbox;
    return {
        sandbox,
        attrs,
        styles,
        store,
        hostMap,
        docListeners,
        winListeners,
        metrics: () => ({ audioConstructCount, oscCreateCount, oscStartCount })
    };
}

const domDefault = createDomStub();
// Seed a stale host node to verify default showSwitcher=false removes it cleanly
const staleHost = domDefault.sandbox.document.createElement('div');
staleHost.id = 'ag-ui-studio-host';
domDefault.hostMap.set('ag-ui-studio-host', staleHost);
vm.runInNewContext(runtimeSrc, domDefault.sandbox);
const defaultApi = domDefault.sandbox.module.exports({});
assert.equal(defaultApi.getState().pillHidden, true, 'pillHidden must default to true');
assert.equal(domDefault.hostMap.get('ag-ui-studio-host'), undefined, 'Default runtime must NOT mount #ag-ui-studio-host and must remove stale host');
for (const fn of (domDefault.winListeners.keydown || [])) {
    fn({ ctrlKey: true, altKey: true, key: 'u', preventDefault() {} });
}
assert.equal(domDefault.hostMap.get('ag-ui-studio-host'), undefined, 'Ctrl+Alt+U must NOT mount or open studio when showSwitcher is false');
assert.equal(defaultApi.getState().panelOpen, false, 'panelOpen must remain false on Ctrl+Alt+U when showSwitcher is false');

const dom = createDomStub();
vm.runInNewContext(runtimeSrc, dom.sandbox);
const api = dom.sandbox.module.exports({ showSwitcher: true });

// Verify cursorGlow computes local element coordinates (--ag-lx / --ag-ly) without broken fixed-background offset
assert.ok(css.includes('var(--ag-lx') && !css.includes('background-attachment: fixed'), 'Cursor glow must use local --ag-lx/--ag-ly instead of background-attachment: fixed');
const fakeCardStyles = new Map();
const fakeCard = {
    style: { setProperty: (k, v) => fakeCardStyles.set(k, v) },
    getBoundingClientRect: () => ({ left: 40, top: 300 }),
    closest: (sel) => (sel.includes('monaco-editor') ? null : fakeCard)
};
const rootStylesBeforeMove = JSON.stringify([...dom.styles]);
for (const fn of (dom.winListeners.pointermove || [])) {
    fn({ clientX: 95, clientY: 322, target: { closest: (sel) => (sel.includes('data-ob-') ? null : fakeCard) } });
}
assert.equal(fakeCardStyles.get('--ag-lx'), '55px');
assert.equal(fakeCardStyles.get('--ag-ly'), '22px');
assert.equal(JSON.stringify([...dom.styles]), rootStylesBeforeMove,
    'pointermove must never write inline styles on <html>: a root custom property restyles the whole document every frame and stalls the composer orbit');
// A fresh stub is required: its synchronous rAF leaves the glow frame id set, so a second move on the same instance never schedules.
// 必须用新桩：同步 rAF 会让反光帧 id 保持非零，同一实例上的第二次移动不会再调度。
const composerGlowDom = createDomStub();
vm.runInNewContext(runtimeSrc, composerGlowDom.sandbox);
composerGlowDom.sandbox.module.exports({ showSwitcher: true });
fakeCardStyles.clear();
for (const fn of (composerGlowDom.winListeners.pointermove || [])) {
    // The pointer is inside a composer that sits in a card ancestor.
    // 指针位于输入舱内，而输入舱包在一个 card 祖先里。
    fn({ clientX: 120, clientY: 340, target: { closest: (sel) => (sel.includes('[data-ob-primary]') ? {} : fakeCard) } });
}
assert.equal(fakeCardStyles.size, 0,
    'pointermove inside [data-ob-primary] must not write --ag-lx/--ag-ly on an ancestor card: it would restyle the composer subtree every frame');

const layerGlowDom = createDomStub();
vm.runInNewContext(runtimeSrc, layerGlowDom.sandbox);
layerGlowDom.sandbox.module.exports({ showSwitcher: true });
fakeCardStyles.clear();
for (const fn of (layerGlowDom.winListeners.pointermove || [])) {
    fn({ clientX: 150, clientY: 360, target: { closest: (sel) => (sel.includes('[data-ob-composer-layer]') ? {} : fakeCard) } });
}
assert.equal(fakeCardStyles.size, 0,
    'pointermove inside [data-ob-composer-layer] or hover/select popups must not drive ancestor card glow');

// Default sfxTheme === 'off' must NOT instantiate AudioContext
assert.equal(api.getState().sfxTheme, 'off');
assert.equal(dom.metrics().audioConstructCount, 0, 'AudioContext must not be instantiated when sfxTheme is off');
assert.equal(dom.attrs.get('data-ag-aura'), 'on');
assert.equal(dom.attrs.get('data-ag-cursor-glow'), 'on');

// Toggle reactiveAura & cursorGlow
api.setState({ reactiveAura: false, cursorGlow: false });
assert.equal(dom.attrs.get('data-ag-aura'), 'off');
assert.equal(dom.attrs.get('data-ag-cursor-glow'), 'off');
api.setState({ reactiveAura: true, cursorGlow: true });
assert.equal(dom.attrs.get('data-ag-aura'), 'on');
assert.equal(dom.attrs.get('data-ag-cursor-glow'), 'on');

// Switch sfxTheme to 'glass' and simulate click inside Shadow DOM
const host = dom.hostMap.get('ag-ui-studio-host');
assert.ok(host && host.shadowRoot, 'Studio host & shadowRoot must be mounted');
host.shadowRoot.dispatch('click', {
    clientX: 100,
    clientY: 120,
    target: {
        closest: (sel) => sel === '[data-action]'
            ? { getAttribute: (k) => (k === 'data-action' ? 'sfxTheme' : k === 'data-val' ? 'glass' : null) }
            : null
    }
});
assert.equal(api.getState().sfxTheme, 'glass');
assert.ok(dom.metrics().audioConstructCount >= 1, 'AudioContext must be instantiated when sfxTheme is active');
assert.ok(dom.metrics().oscCreateCount >= 1 && dom.metrics().oscStartCount >= 1, 'Oscillator must play on click');


const roomPath = path.join(ROOT, 'design', 'deep_obsidian_orbit.html');
const room = fs.readFileSync(roomPath, 'utf8').replaceAll('\r\n', '\n');
const shared = (source) => source.match(/\/\* BEGIN SHARED OBSIDIAN OPTICS \*\/[\s\S]*?\/\* END SHARED OBSIDIAN OPTICS \*\//)?.[0].replaceAll('\r\n', '\n');
assert.ok(shared(css), 'The plugin must ship the shared optical stylesheet');
assert.ok(shared(runtimeSrc), 'The plugin must ship the shared optical engine');
assert.ok(room.includes(shared(css)), 'The walkthrough must use exactly the same optical CSS');
assert.ok(room.includes(shared(runtimeSrc)), 'The walkthrough must use exactly the same optical engine');
const scripts = [...room.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scripts.length, 1, 'The walkthrough must be one self-contained HTML file');
new vm.Script(scripts[0][1], { filename: roomPath });
assert.ok(!/<(?:script|link|img)\b[^>]*(?:src|href)\s*=/i.test(room), 'The walkthrough must have zero external dependencies');
for (const id of ['p4', 'p5', 'p6', 'p7']) {
    assert.match(room, new RegExp('id="' + id + '"[^>]*ob-popover ob-optical-vessel[^>]*role="dialog"'));
    assert.match(room, new RegExp('data-panel="' + id + '"'));
}
assert.doesNotMatch(room, /<aside\b|id="(?:p1|p2|p3|p8|p9|conversation)"|data-ob-horizon/);
assert.doesNotMatch(room + runtimeSrc + css, /ob-shockwave-canvas|drawWaves/);
assert.match(room, /示例数据 · 生成速率/);
assert.match(runtimeSrc, /遥测 · 数据待接入/);
assert.doesNotMatch(runtimeSrc, /data-agent-telemetry|tokensPerSecond|setInterval\(meter|\/compact/);
assert.doesNotMatch(shared(css), /repeating-linear-gradient\(|background-blend-mode:\s*screen|#FFFFFF 0%, #E0F2FE|rgba\(255,\s*255,\s*255,\s*0\.38\)|rgba\(224,\s*242,\s*254,\s*0\.55\)/, 'Optical borders must not contain white stripe waves or white core washout');
assert.match(css, /#60A5FA 0%, #818CF8 16%, rgba\(125, 152, 224, 0\.82\) 32%[\s\S]*?rgba\(232, 197, 137, 0\.92\) 74%, rgba\(245, 158, 11, 0\.78\) 82%/);
assert.match(css, /mask-composite: intersect, exclude/);
assert.match(css, /data-ob-composer-layer[\s\S]+background: #11131A !important;[\s\S]+backdrop-filter: none !important;/);

function createOpticsFixture() {
    const listeners = new Map();
    const frames = new Map();
    const motion = { matches: false };
    const values = new Map();
    let now = 0;
    let frameId = 0;
    const win = {
        matchMedia: () => motion, performance: { now: () => now },
        requestAnimationFrame(fn) { frames.set(++frameId, fn); return frameId; },
        cancelAnimationFrame(id) { frames.delete(id); },
        addEventListener(type, fn) { listeners.set(type, fn); }
    };
    const doc = { hidden: false, addEventListener() {} };
    const width = 500;
    const height = 92;
    const vessel = {
        isConnected: true, closest: () => null, getClientRects: () => [{}],
        getBoundingClientRect: () => ({ left: 100, top: 500, width, height }),
        hasAttribute: key => key === 'data-ob-primary',
        style: { setProperty: (key, value) => values.set(key, value) }
    };
    const configuration = { active: true, brightness: 1, vessels: () => [vessel] };
    const engine = vm.runInNewContext(shared(runtimeSrc) + '\ncreateObsidianOptics;')(win, doc, () => configuration);
    function tick(time) {
        now = time;
        const queued = [...frames.values()];
        frames.clear();
        for (const draw of queued) draw(time);
        return ['--ob-lx', '--ob-ly'].map(property => Number.parseFloat(values.get(property)));
    }
    return { doc, motion, frames, values, tick, engine, configuration, listeners, width, height };
}

const optics = createOpticsFixture();
optics.engine.refresh();
assert.equal(optics.frames.size, 1, 'A visible composer starts a single animation loop');
assert.ok(!optics.listeners.has('pointerdown'), 'The optical effect must not listen for clicks');
const start = optics.tick(0);
const edges = new Set();
let previous = start;
let roundedCorner = false;
for (let time = 40; time <= 8000; time += 40) {
    if (time === 1840) {
        optics.listeners.get('pointermove')({ clientX: 200, clientY: 590, target: {} });
    }
    const point = optics.tick(time);
    const [x, y] = point;
    assert.ok(x >= 0 && x <= optics.width && y >= 0 && y <= optics.height);
    if (y === 0) edges.add('top');
    else if (x === optics.width) edges.add('right');
    else if (y === optics.height) edges.add('bottom');
    else if (x === 0) edges.add('left');
    else {
        roundedCorner = true;
        const centerX = x < optics.width / 2 ? 16 : optics.width - 16;
        const centerY = y < optics.height / 2 ? 16 : optics.height - 16;
        assert.ok(Math.abs(Math.hypot(x - centerX, y - centerY) - 16) < 0.02);
    }
    const step = Math.hypot(x - previous[0], y - previous[1]);
    assert.ok(step >= 5 && step <= 6, 'The orbit must advance smoothly through all four corners, regardless of pointer movement');
    assert.equal(optics.frames.size, 1, 'The orbit continues while the composer is visible');
    previous = point;
}
assert.equal(edges.size, 4);
assert.ok(roundedCorner);
assert.deepEqual(previous, start, 'One full orbit returns to the start without a jump');
assert.match(optics.values.get('--ob-sparkle-phase'), /deg$/);
// Every per-frame variable must be re-seeded on vessel children, or each write restyles the whole subtree (an open slash menu stalls the orbit).
// 每个逐帧变量都必须在容器子元素上重置，否则每次写入都会让整棵子树重算（打开“/”菜单时光条卡顿）。
const childReset = shared(css).match(/\.ob-optical-vessel > :not\(\.ob-optical-vessel\) \{([^}]*)\}/)?.[1] || '';
for (const property of optics.values.keys()) {
    assert.match(childReset, new RegExp(property + ':\\s*initial;'), property + ' must be reset on optical vessel children');
    assert.doesNotMatch(css, new RegExp('@property\\s+' + property + '\\b'), property + ' must stay unregistered: typed per-frame writes churn the GC');
}

for (const stop of [
    () => { optics.doc.hidden = true; },
    () => { optics.motion.matches = true; },
    () => { optics.configuration.brightness = 0; },
    () => { optics.configuration.active = false; }
]) {
    stop();
    optics.engine.refresh();
    assert.equal(optics.frames.size, 0);
    optics.doc.hidden = false;
    optics.motion.matches = false;
    optics.configuration.brightness = 1;
    optics.configuration.active = true;
    optics.engine.refresh();
    assert.equal(optics.frames.size, 1);
}

// Verify strict read-before-write batching (zero layout thrashing) and skip of redundant writes on settled secondary vessels
{
    const ops = [];
    const frames2 = new Map();
    let seq2 = 0;
    let now2 = 0;
    let secWrites = 0;
    const win2 = {
        matchMedia: () => ({ matches: false }),
        performance: { now: () => now2 },
        requestAnimationFrame(fn) { frames2.set(++seq2, fn); return seq2; },
        cancelAnimationFrame(id) { frames2.delete(id); },
        addEventListener() {}
    };
    const doc2 = { hidden: false, addEventListener() {} };
    const primaryV = {
        isConnected: true, closest: () => null, getClientRects: () => [{}],
        getBoundingClientRect: () => { ops.push('read'); return { left: 0, top: 0, width: 400, height: 90 }; },
        hasAttribute: k => k === 'data-ob-primary',
        style: { setProperty: () => { ops.push('write'); } }
    };
    const secInline = new Map();
    const secV = {
        isConnected: true, closest: () => null, getClientRects: () => [{}],
        getBoundingClientRect: () => { ops.push('read'); return { left: 20, top: 20, width: 120, height: 28 }; },
        hasAttribute: () => false,
        style: {
            setProperty: (k, v) => { ops.push('write'); secWrites++; secInline.set(k, String(v)); },
            getPropertyValue: (k) => secInline.get(k) || '',
            removeProperty: (k) => secInline.delete(k)
        }
    };
    const eng2 = vm.runInNewContext(shared(runtimeSrc) + '\ncreateObsidianOptics;')(
        win2, doc2, () => ({ active: true, brightness: 1, vessels: () => [primaryV, secV] })
    );
    eng2.refresh();
    const runFrame = (ms) => {
        now2 = ms;
        const cbs = [...frames2.values()];
        frames2.clear();
        for (const cb of cbs) cb(ms);
    };
    runFrame(16);
    const firstWriteIdx = ops.indexOf('write');
    assert.ok(firstWriteIdx > 0 && ops.slice(firstWriteIdx).every(op => op !== 'read'),
        'updateOptics must read all vessel rects before any style.setProperty write (zero layout thrashing)');
    assert.equal(secWrites, 3, 'Settled secondary vessel should write once on initial paint');
    secWrites = 0;
    runFrame(32);
    assert.equal(secWrites, 0, 'Settled secondary vessel must skip redundant CSSOM writes on subsequent frames');
    secWrites = 0;
    secV.style.removeProperty('--ob-lx');
    eng2.forget(secV);
    runFrame(48);
    assert.equal(secWrites, 3, 'forget(vessel) must invalidate optics cache so re-marked vessels rewrite inline vars on next frame');
    secWrites = 0;
    secV.style.removeProperty('--ob-lx');
    runFrame(64);
    assert.equal(secWrites, 3, 'missing --ob-lx inline property must bypass cache skip and rewrite inline vars');
}

// Verify the pointermove hot path stays allocation-free for plain hits while still honouring shadow-DOM excluded regions
{
    const frames = new Map();
    let seq = 0;
    let now = 0;
    const win = {
        matchMedia: () => ({ matches: false }),
        performance: { now: () => now },
        requestAnimationFrame(fn) { frames.set(++seq, fn); return seq; },
        cancelAnimationFrame(id) { frames.delete(id); },
        addEventListener(type, fn) { if (type === 'pointermove') win.move = fn; }
    };
    const doc = { hidden: false, addEventListener() {} };
    const vessel = {
        isConnected: true, closest: () => null, getClientRects: () => [{}],
        getBoundingClientRect: () => ({ left: 0, top: 900, width: 400, height: 90 }),
        hasAttribute: () => false,
        style: { setProperty() {}, getPropertyValue: () => '' }
    };
    const engine = vm.runInNewContext(shared(runtimeSrc) + '\ncreateObsidianOptics;')(
        win, doc, () => ({ active: true, brightness: 1, vessels: () => [vessel] })
    );
    const drain = (time) => {
        now = time;
        const cbs = [...frames.values()];
        frames.clear();
        for (const cb of cbs) cb(time);
    };
    engine.refresh();
    drain(0);
    assert.equal(frames.size, 0, 'A settled secondary-only vessel stops the orbit loop');

    win.move({ clientX: 10, clientY: 10, target: { closest: () => null } });
    assert.equal(frames.size, 1, 'A plain pointer hit must still be recorded and queue one optics frame');
    drain(16);

    const excludedHit = { closest: (sel) => (sel.includes('.monaco-editor') ? excludedHit : null) };
    const shadowHost = { shadowRoot: {}, closest: () => null };
    let composedCalls = 0;
    win.move({ clientX: 5, clientY: 5, target: shadowHost, composedPath: () => { composedCalls++; return [excludedHit, shadowHost]; } });
    assert.equal(composedCalls, 1, 'A shadow-host hit must resolve composedPath() exactly once');
    assert.equal(frames.size, 0, 'A shadow-DOM hit inside an excluded inner editor must not queue an optics frame');

    win.move({ clientX: 6, clientY: 6, target: shadowHost, composedPath: () => [{ closest: () => null }, shadowHost] });
    assert.equal(frames.size, 1, 'A shadow-host hit outside every excluded region must still be recorded');
    drain(32);

    // The plain hit above never paid for composedPath(); only shadow hosts reach that branch.
    win.move({ clientX: 12, clientY: 12, target: { closest: () => null } });
    assert.equal(frames.size, 1, 'Plain hits keep the zero-allocation fast path');
}

// 4. Validate resident [data-ob-primary] orbit, zero dummy telemetry, voice-mode isolation, and winter snow overlay
{
    const makeEl = (tag, init = {}) => {
        const attrs = new Map(Object.entries(init.attrs || {}));
        const classes = new Set(init.classes || []);
        const inline = new Map();
        const children = [];
        const el = {
            tagName: tag.toUpperCase(),
            id: init.id || '',
            textContent: init.textContent || '',
            parentElement: null,
            children,
            clientWidth: init.clientWidth ?? 520,
            offsetWidth: init.offsetWidth ?? 520,
            isConnected: true,
            style: {
                cssText: '',
                setProperty: (k, v) => inline.set(k, String(v)),
                getPropertyValue: (k) => inline.get(k) || '',
                removeProperty: (k) => inline.delete(k),
                _map: inline
            },
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
                contains: (c) => classes.has(c)
            },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
            hasAttribute(k) { return attrs.has(k); },
            removeAttribute(k) { attrs.delete(k); },
            getBoundingClientRect: () => ({ left: 20, top: 400, width: 520, height: 96, bottom: 496, right: 540 }),
            getClientRects: () => [{}],
            matches: (sel) => sel.split(',').some(s => {
                const t = s.trim();
                if (t === '[data-ob-owned]') return attrs.has('data-ob-owned');
                if (t === '[role="dialog"][aria-modal="true"]') return false;
                return false;
            }),
            closest: (sel) => {
                let cur = el;
                while (cur) {
                    if (sel.includes('voice-live-pill') && cur.getAttribute('data-testid') === 'voice-live-pill') return cur;
                    if (sel.includes('holiday-snow-overlay') && cur.getAttribute('data-testid') === 'holiday-snow-overlay') return cur;
                    if (sel.includes('agentSidePanelInputBox') && (cur.id === 'antigravity.agentSidePanelInputBox' || cur.classList.contains('surface-composer'))) return cur;
                    cur = cur.parentElement;
                }
                return null;
            },
            contains(target) {
                let cur = target;
                while (cur) {
                    if (cur === el) return true;
                    cur = cur.parentElement;
                }
                return false;
            },
            appendChild(child) {
                child.parentElement = el;
                children.push(child);
                return child;
            },
            insertBefore(child, ref) {
                child.parentElement = el;
                const idx = ref ? children.indexOf(ref) : -1;
                if (idx >= 0) children.splice(idx, 0, child);
                else children.push(child);
                return child;
            },
            remove() {
                if (el.parentElement) {
                    const idx = el.parentElement.children.indexOf(el);
                    if (idx >= 0) el.parentElement.children.splice(idx, 1);
                    el.parentElement = null;
                }
                el.isConnected = false;
            },
            addEventListener() {},
            getContext: () => null,
            querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
            querySelectorAll: (sel) => {
                const res = [];
                const parts = sel.split(',').map(s => s.trim());
                const matchOne = (node) => parts.some(p => {
                    if (p === ':scope > .surface-composer-card' || p === '.surface-composer-card') return node.classList.contains('surface-composer-card');
                    if (p === 'textarea' || p === '[contenteditable="true"]') return node.tagName === 'TEXTAREA' || node.getAttribute('contenteditable') === 'true';
                    if (p === '[data-testid="send-button"]') return node.getAttribute('data-testid') === 'send-button';
                    if (p === 'button[aria-label="语音输入"]' || p === '[data-testid="voice-input-button"]') return node.getAttribute('aria-label') === '语音输入';
                    if (p === '[data-testid="holiday-snow-overlay"]:not([data-ob-owned])') return node.getAttribute('data-testid') === 'holiday-snow-overlay' && !node.hasAttribute('data-ob-owned');
                    return false;
                });
                const walk = (node) => {
                    for (const child of node.children) {
                        if (matchOne(child)) res.push(child);
                        walk(child);
                    }
                };
                walk(el);
                return res;
            }
        };
        return el;
    };

    const scope = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', classes: ['surface-composer'] });
    const card = makeEl('div', { classes: ['surface-composer-card'] });
    const editor = makeEl('textarea', {});
    const toolbar = makeEl('div', { attrs: { 'data-testid': 'composer-toolbar', role: 'toolbar' } });
    const voicePill = makeEl('span', { attrs: { 'data-testid': 'voice-live-pill' }, classes: ['text-background'] });
    const voiceBtn = makeEl('button', { attrs: { 'data-testid': 'voice-start-button', 'aria-label': '语音输入' } });
    const sendBtn = makeEl('button', { attrs: { 'data-testid': 'send-button' } });
    voicePill.appendChild(voiceBtn);
    toolbar.appendChild(voicePill);
    toolbar.appendChild(sendBtn);
    card.appendChild(editor);
    card.appendChild(toolbar);
    scope.appendChild(card);

    const rafQueue = new Map();
    let rafSeq = 0;
    let fakeNow = 0;
    const composerDom = createDomStub();
    composerDom.sandbox.document.createElement = (tag) => makeEl(tag);
    composerDom.sandbox.document.querySelectorAll = (sel) => sel.includes('agentSidePanelInputBox') ? [scope] : [];
    composerDom.sandbox.document.querySelector = (sel) => sel.includes('stop-button') ? {} : null;
    composerDom.sandbox.window.getComputedStyle = () => ({ position: 'relative' });
    composerDom.sandbox.window.performance = { now: () => fakeNow };
    composerDom.sandbox.window.requestAnimationFrame = (cb) => { const id = ++rafSeq; rafQueue.set(id, cb); return id; };
    composerDom.sandbox.window.cancelAnimationFrame = (id) => { rafQueue.delete(id); };
    const flushRaf = (ms) => {
        fakeNow = ms;
        const cbs = [...rafQueue.values()];
        rafQueue.clear();
        for (const cb of cbs) cb(ms);
    };

    vm.runInNewContext(runtimeSrc, composerDom.sandbox);
    const compApi = composerDom.sandbox.module.exports({});
    flushRaf(16);

    assert.equal(card.hasAttribute('data-ob-primary'), true, 'Composer card must receive data-ob-primary');
    assert.equal(card.classList.contains('ob-optical-vessel'), true, 'Composer card must receive ob-optical-vessel');
    assert.equal(voiceBtn.hasAttribute('data-ob-composer-control'), false, 'Voice pill button must NOT be tagged with data-ob-composer-control');
    assert.equal(toolbar.children.some(c => c.hasAttribute('data-ob-telemetry')), false, 'Placeholder telemetry button must NOT be injected by default');

    const snowOverlay = scope.children.find(c => c.getAttribute('data-testid') === 'holiday-snow-overlay');
    assert.ok(snowOverlay, 'Winter snow overlay must be mounted inside composer scope');
    assert.equal(scope.children.indexOf(snowOverlay) < scope.children.indexOf(card), true, 'Snow overlay must precede composer card');
    assert.ok(snowOverlay.children[0] && snowOverlay.children[0].tagName === 'CANVAS', 'Snow overlay must contain canvas');
    assert.ok(snowOverlay.style.cssText.includes('pointer-events:none'), 'Snow overlay must have pointer-events: none');

    // Decoupled from cursorGlow: false and active during thinking state
    compApi.setState({ cursorGlow: false, reactiveAura: true });
    composerDom.attrs.set('data-ag-agent-state', 'thinking');
    flushRaf(100);
    const lx1 = card.style.getPropertyValue('--ob-lx');
    const ly1 = card.style.getPropertyValue('--ob-ly');
    flushRaf(2100);
    const lx2 = card.style.getPropertyValue('--ob-lx');
    const ly2 = card.style.getPropertyValue('--ob-ly');
    assert.ok(lx1 && lx2 && (lx1 !== lx2 || ly1 !== ly2), '[data-ob-primary] orbit must keep advancing when cursorGlow is false');

    // Native baseline cleanly unmounts winter snow overlay
    compApi.setState({ style: 'native-baseline' });
    assert.equal(scope.children.some(c => c.getAttribute('data-testid') === 'holiday-snow-overlay'), false, 'native-baseline must unmount snow overlay');

    // 4a-bis. Multi-composer focus switching (main composer vs sub-conversation / subagent composer)
    {
        const mainScope = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', classes: ['surface-composer'] });
        const mainCard = makeEl('div', { classes: ['surface-composer-card'] });
        const mainEditor = makeEl('textarea', {});
        mainCard.appendChild(mainEditor);
        mainScope.appendChild(mainCard);

        const subScope = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', classes: ['surface-composer'] });
        const subCard = makeEl('div', { classes: ['surface-composer-card'] });
        const subEditor = makeEl('textarea', {});
        subCard.appendChild(subEditor);
        subScope.appendChild(subCard);

        const multiRafQueue = new Map();
        let multiRafSeq = 0;
        const multiDom = createDomStub();
        multiDom.sandbox.document.activeElement = null;
        multiDom.sandbox.document.createElement = (tag) => makeEl(tag);
        multiDom.sandbox.document.querySelectorAll = (sel) => sel.includes('agentSidePanelInputBox') ? [mainScope, subScope] : [];
        multiDom.sandbox.window.getComputedStyle = () => ({ position: 'relative' });
        multiDom.sandbox.window.requestAnimationFrame = (cb) => { const id = ++multiRafSeq; multiRafQueue.set(id, cb); return id; };
        multiDom.sandbox.window.cancelAnimationFrame = (id) => { multiRafQueue.delete(id); };
        const flushMultiRaf = (ms = 16) => {
            const cbs = [...multiRafQueue.values()];
            multiRafQueue.clear();
            for (const cb of cbs) cb(ms);
        };

        vm.runInNewContext(runtimeSrc, multiDom.sandbox);
        multiDom.sandbox.module.exports({});
        flushMultiRaf(16);

        assert.equal(mainCard.hasAttribute('data-ob-primary'), true, 'Main composer card must initially hold data-ob-primary');
        assert.equal(mainCard.classList.contains('ob-optical-vessel'), true, 'Main composer card must initially hold ob-optical-vessel');
        assert.equal(subCard.hasAttribute('data-ob-secondary-composer'), true, 'Secondary composer card must receive data-ob-secondary-composer');
        assert.equal(subCard.hasAttribute('data-ob-primary'), false, 'Secondary composer card must not hold data-ob-primary');
        assert.equal(subCard.classList.contains('ob-optical-vessel'), false, 'Secondary composer card must not hold ob-optical-vessel');

        multiDom.sandbox.document.activeElement = subEditor;
        for (const fn of (multiDom.docListeners.focusin || [])) fn({ target: subEditor });
        flushMultiRaf(32);

        assert.equal(subCard.hasAttribute('data-ob-primary'), true, 'Focusing subagent editor must move data-ob-primary to subCard');
        assert.equal(subCard.classList.contains('ob-optical-vessel'), true, 'Focusing subagent editor must move ob-optical-vessel to subCard');
        assert.equal(subCard.hasAttribute('data-ob-secondary-composer'), false, 'Focused subCard must drop data-ob-secondary-composer');
        assert.equal(mainCard.hasAttribute('data-ob-secondary-composer'), true, 'Previous mainCard must receive data-ob-secondary-composer');
        assert.equal(mainCard.hasAttribute('data-ob-primary'), false, 'Previous mainCard must drop data-ob-primary');
        assert.equal(mainCard.classList.contains('ob-optical-vessel'), false, 'Previous mainCard must drop ob-optical-vessel');
    }
}

// 4b. Verify collapsed floating pill exclusion & Lexical mutation/keyup snow puff without native `input` event
{
    assert.ok(runtimeSrc.includes('.surface-composer:not(.agy-floating-composer-pill):not([data-mode="collapsed"])'), 'COMPOSER_INPUT must exclude collapsed floating pill');

    let arcCount = 0;
    const makeLexEl = (tag, init = {}) => {
        const attrs = new Map(Object.entries(init.attrs || {}));
        const classes = new Set(init.classes || []);
        const inline = new Map();
        const children = [];
        const el = {
            tagName: tag.toUpperCase(),
            id: init.id || '',
            textContent: init.textContent || '',
            parentElement: null,
            children,
            clientWidth: 520,
            offsetWidth: 520,
            isConnected: true,
            style: {
                cssText: '',
                setProperty: (k, v) => inline.set(k, String(v)),
                getPropertyValue: (k) => inline.get(k) || '',
                removeProperty: (k) => inline.delete(k)
            },
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
                contains: (c) => classes.has(c)
            },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
            hasAttribute(k) { return attrs.has(k); },
            removeAttribute(k) { attrs.delete(k); },
            getBoundingClientRect: () => ({ left: 20, top: 400, width: 520, height: 96, bottom: 496, right: 540 }),
            getClientRects: () => [{}],
            matches: (sel) => sel.split(',').some(s => {
                const t = s.trim();
                if (t === '[data-ob-owned]') return attrs.has('data-ob-owned');
                if (t === '.agy-floating-composer-pill') return classes.has('agy-floating-composer-pill');
                if (t === '[data-mode="collapsed"]') return attrs.get('data-mode') === 'collapsed';
                return false;
            }),
            closest: (sel) => {
                let cur = el;
                while (cur) {
                    if (sel.includes('agy-floating-composer-pill') && (cur.classList.contains('agy-floating-composer-pill') || cur.getAttribute('data-mode') === 'collapsed')) return cur;
                    cur = cur.parentElement;
                }
                return null;
            },
            appendChild(child) { child.parentElement = el; children.push(child); return child; },
            insertBefore(child, ref) {
                child.parentElement = el;
                const idx = ref ? children.indexOf(ref) : -1;
                if (idx >= 0) children.splice(idx, 0, child);
                else children.push(child);
                return child;
            },
            remove() {
                if (el.parentElement) {
                    const idx = el.parentElement.children.indexOf(el);
                    if (idx >= 0) el.parentElement.children.splice(idx, 1);
                    el.parentElement = null;
                }
                el.isConnected = false;
            },
            addEventListener() {},
            getContext: () => ({
                save() {}, restore() {}, setTransform() {}, clearRect() {},
                beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
                arc() { arcCount++; }, fill() {}, stroke() {},
                createLinearGradient: () => ({ addColorStop() {} })
            }),
            querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
            querySelectorAll: (sel) => {
                const res = [];
                const parts = sel.split(',').map(s => s.trim());
                const matchOne = (node) => parts.some(p => {
                    if (p === ':scope > .surface-composer-card' || p === '.surface-composer-card') return node.classList.contains('surface-composer-card');
                    if (p === '[contenteditable="true"]') return node.getAttribute('contenteditable') === 'true';
                    return false;
                });
                const walk = (node) => { for (const c of node.children) { if (matchOne(c)) res.push(c); walk(c); } };
                walk(el);
                return res;
            }
        };
        return el;
    };

    const collapsedPill = makeLexEl('div', {
        attrs: { 'data-testid': 'aux-pane-floating-composer', 'data-mode': 'collapsed' },
        classes: ['agy-floating-composer-pill', 'surface-composer']
    });
    const collapsedCard = makeLexEl('div', { classes: ['surface-composer-card'] });
    collapsedPill.appendChild(collapsedCard);

    const lexScope = makeLexEl('div', { id: 'antigravity.agentSidePanelInputBox', classes: ['surface-composer'] });
    const lexCard = makeLexEl('div', { classes: ['surface-composer-card'] });
    const lexEditor = makeLexEl('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
    lexCard.appendChild(lexEditor);
    lexScope.appendChild(lexCard);

    const observers = [];
    class FakeMutationObserver {
        constructor(cb) { this.cb = cb; this.target = null; observers.push(this); }
        observe(target) { this.target = target; }
        disconnect() { this.target = null; }
        trigger() { if (this.target) this.cb([]); }
    }

    const lexRaf = new Map();
    let lexSeq = 0;
    let lexNow = 0;
    const lexDom = createDomStub();
    lexDom.sandbox.MutationObserver = FakeMutationObserver;
    lexDom.sandbox.document.createElement = (tag) => makeLexEl(tag);
    lexDom.sandbox.document.querySelectorAll = (sel) => {
        if (!sel.includes('agentSidePanelInputBox')) return [];
        // Return collapsedPill only if selector does NOT exclude it
        return sel.includes(':not(.agy-floating-composer-pill)') ? [lexScope] : [collapsedPill, lexScope];
    };
    lexDom.sandbox.window.getComputedStyle = () => ({ position: 'relative' });
    lexDom.sandbox.window.performance = { now: () => lexNow };
    lexDom.sandbox.performance = lexDom.sandbox.window.performance;
    lexDom.sandbox.window.requestAnimationFrame = (cb) => { const id = ++lexSeq; lexRaf.set(id, cb); return id; };
    lexDom.sandbox.window.cancelAnimationFrame = (id) => { lexRaf.delete(id); };
    const flushLexRaf = (ms) => {
        lexNow = ms;
        const cbs = [...lexRaf.values()];
        lexRaf.clear();
        for (const cb of cbs) cb(ms);
    };

    vm.runInNewContext(runtimeSrc, lexDom.sandbox);
    lexDom.sandbox.module.exports({ composerWeather: 'snow' });
    flushLexRaf(16);

    assert.equal(collapsedCard.hasAttribute('data-ob-primary'), false, 'Collapsed floating composer pill must NOT receive data-ob-primary');
    assert.equal(collapsedPill.children.some(c => c.getAttribute('data-testid') === 'holiday-snow-overlay'), false, 'Collapsed pill must NOT mount snow overlay');

    const editorObs = observers.find(o => o.target === lexEditor);
    assert.ok(editorObs, 'Lexical contenteditable editor must be observed by MutationObserver');

    // Simulate typing without native `input` event (Lexical preventDefault() path)
    lexEditor.textContent = 'hello';
    lexNow = 100;
    editorObs.trigger();
    arcCount = 0;
    flushLexRaf(116);
    assert.equal(arcCount, 39, 'Typing in Lexical must trigger 5 puff particles (34 flakes + 5 puffs = 39 arcs)');

    // Simulate Lexical Enter/Backspace clear to empty without `input` event
    lexEditor.textContent = '\n';
    lexNow = 200;
    editorObs.trigger();
    arcCount = 0;
    flushLexRaf(216);
    assert.equal(arcCount, 61, 'Clearing Lexical editor to empty must trigger 22 puff particles (34 flakes + 5 + 22 = 61 arcs)');
}

// 4b-bis. Verify new default frost-storm micro-weather (ice-flowers + slanted rain + restrained micro-lightning + send cooldown + off/snow switching + reduced motion)
{
    let strokeCount = 0;
    let moveToCount = 0;
    let lineToCount = 0;
    let gradCount = 0;
    const makeStormEl = (tag, init = {}) => {
        const attrs = new Map(Object.entries(init.attrs || {}));
        const classes = new Set(init.classes || []);
        const inline = new Map();
        const children = [];
        const el = {
            tagName: tag.toUpperCase(),
            id: init.id || '',
            textContent: init.textContent || '',
            parentElement: null,
            children,
            clientWidth: 520,
            offsetWidth: 520,
            isConnected: true,
            style: {
                cssText: '',
                setProperty: (k, v) => inline.set(k, String(v)),
                getPropertyValue: (k) => inline.get(k) || '',
                removeProperty: (k) => inline.delete(k)
            },
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
                contains: (c) => classes.has(c)
            },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
            hasAttribute(k) { return attrs.has(k); },
            removeAttribute(k) { attrs.delete(k); },
            getBoundingClientRect: () => ({ left: 20, top: 400, width: 520, height: 96, bottom: 496, right: 540 }),
            getClientRects: () => [{}],
            matches: (sel) => sel.split(',').some(s => {
                const t = s.trim();
                if (t === '[data-ob-owned]') return attrs.has('data-ob-owned');
                if (t === '[data-testid="send-button"]') return attrs.get('data-testid') === 'send-button';
                return false;
            }),
            closest: (sel) => {
                let cur = el;
                while (cur) {
                    if (sel.includes('button') && cur.tagName === 'BUTTON') return cur;
                    if (sel.includes('agentSidePanelInputBox') && cur.id === 'antigravity.agentSidePanelInputBox') return cur;
                    cur = cur.parentElement;
                }
                return null;
            },
            contains(target) {
                let cur = target;
                while (cur) { if (cur === el) return true; cur = cur.parentElement; }
                return false;
            },
            appendChild(child) { child.parentElement = el; children.push(child); return child; },
            insertBefore(child, ref) {
                child.parentElement = el;
                const idx = ref ? children.indexOf(ref) : -1;
                if (idx >= 0) children.splice(idx, 0, child);
                else children.push(child);
                return child;
            },
            remove() {
                if (el.parentElement) {
                    const idx = el.parentElement.children.indexOf(el);
                    if (idx >= 0) el.parentElement.children.splice(idx, 1);
                    el.parentElement = null;
                }
                el.isConnected = false;
            },
            addEventListener() {},
            getContext: () => ({
                save() {}, restore() {}, setTransform() {}, clearRect() {},
                beginPath() {}, closePath() {}, arc() {}, fill() {},
                moveTo() { moveToCount++; },
                lineTo() { lineToCount++; },
                stroke() { strokeCount++; },
                createLinearGradient: () => ({ addColorStop() {} }),
                createRadialGradient: () => { gradCount++; return { addColorStop() {} }; }
            }),
            querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
            querySelectorAll: (sel) => {
                const res = [];
                const parts = sel.split(',').map(s => s.trim());
                const matchOne = (node) => parts.some(p => {
                    if (p === ':scope > .surface-composer-card' || p === '.surface-composer-card') return node.classList.contains('surface-composer-card');
                    if (p === '[contenteditable="true"]') return node.getAttribute('contenteditable') === 'true';
                    if (p === '[data-testid="send-button"]') return node.getAttribute('data-testid') === 'send-button';
                    return false;
                });
                const walk = (node) => { for (const c of node.children) { if (matchOne(c)) res.push(c); walk(c); } };
                walk(el);
                return res;
            }
        };
        return el;
    };

    const sScope = makeStormEl('div', { id: 'antigravity.agentSidePanelInputBox', classes: ['surface-composer'] });
    const sCard = makeStormEl('div', { classes: ['surface-composer-card'] });
    const sEditor = makeStormEl('div', { attrs: { contenteditable: 'true' } });
    const sSend = makeStormEl('button', { attrs: { 'data-testid': 'send-button' } });
    sCard.appendChild(sEditor);
    sCard.appendChild(sSend);
    sScope.appendChild(sCard);

    const stormRaf = new Map();
    let stormSeq = 0;
    let stormNow = 1000;
    const reducedMedia = { matches: false };
    const stormDom = createDomStub();
    stormDom.sandbox.window.matchMedia = (q) => q.includes('reduced-motion') ? reducedMedia : { matches: false };
    stormDom.sandbox.document.createElement = (tag) => makeStormEl(tag);
    stormDom.sandbox.document.querySelectorAll = (sel) => sel.includes('agentSidePanelInputBox') ? [sScope] : [];
    stormDom.sandbox.window.getComputedStyle = () => ({ position: 'relative' });
    stormDom.sandbox.window.performance = { now: () => stormNow };
    stormDom.sandbox.performance = stormDom.sandbox.window.performance;
    stormDom.sandbox.window.requestAnimationFrame = (cb) => { const id = ++stormSeq; stormRaf.set(id, cb); return id; };
    stormDom.sandbox.window.cancelAnimationFrame = (id) => { stormRaf.delete(id); };
    const flushStorm = (ms) => {
        stormNow = ms;
        const cbs = [...stormRaf.values()];
        stormRaf.clear();
        for (const cb of cbs) cb(ms);
    };

    vm.runInNewContext(runtimeSrc, stormDom.sandbox);
    const stormApi = stormDom.sandbox.module.exports({});
    flushStorm(1016);
    flushStorm(1050);

    assert.equal(stormDom.attrs.get('data-ag-composer-weather'), 'frost-storm', 'Default composerWeather must be frost-storm');
    const stormOverlay = sScope.children.find(c => c.getAttribute('data-testid') === 'holiday-snow-overlay');
    assert.ok(stormOverlay, 'Default frost-storm must mount overlay inside composer scope');
    assert.equal(stormOverlay.getAttribute('data-ob-weather-mode'), 'frost-storm', 'Overlay must expose data-ob-weather-mode="frost-storm"');
    assert.ok(strokeCount >= 30 && moveToCount > 150 && lineToCount > 150, `frost-storm must stroke slanted rain, 6-point ice-flowers, and frosted ridge (got stroke=${strokeCount}, moveTo=${moveToCount}, lineTo=${lineToCount})`);
    const idleStrokes = strokeCount;

    // Sending triggers micro-lightning downward zip + ridge impact glow; immediate editor clear within 1200ms must share cooldown
    gradCount = 0;
    strokeCount = 0;
    stormNow = 2000;
    for (const fn of (stormDom.docListeners.click || [])) fn({ target: sSend });
    flushStorm(2016);
    flushStorm(2066);
    gradCount = 0;
    strokeCount = 0;
    flushStorm(2086);
    assert.equal(gradCount, 1, 'Clicking active send button must trigger a single micro-lightning radial glow on ridge touch');
    const boltStrokes = strokeCount;
    assert.ok(boltStrokes >= idleStrokes + 6, `Micro-lightning must add multi-pass bolt, branch, and ridge-sheen strokes (idle=${idleStrokes}, bolt=${boltStrokes})`);

    // Editor clear within 1200ms must NOT double-fire lightning (advance past progress >= 0.92 so a rogue second bolt would emit a 2nd glow)
    sEditor.textContent = 'hi';
    stormNow = 2200;
    for (const fn of (stormDom.docListeners.input || [])) fn({ target: sEditor });
    sEditor.textContent = '';
    stormNow = 2300;
    for (const fn of (stormDom.docListeners.input || [])) fn({ target: sEditor });
    flushStorm(2316);
    gradCount = 0;
    flushStorm(2366);
    assert.equal(gradCount, 1, 'Cooldown must prevent double-bolt when send also clears the editor (a second bolt would emit 2 glows by +66ms)');

    // Switching to off cleanly unmounts; switching back to snow & frost-storm remounts cleanly
    stormApi.setState({ composerWeather: 'off' });
    flushStorm(2400);
    assert.equal(sScope.children.some(c => c.getAttribute('data-testid') === 'holiday-snow-overlay'), false, 'composerWeather: off must unmount overlay');

    stormApi.setState({ composerWeather: 'snow' });
    flushStorm(2450);
    const backSnow = sScope.children.find(c => c.getAttribute('data-testid') === 'holiday-snow-overlay');
    assert.equal(backSnow?.getAttribute('data-ob-weather-mode'), 'snow', 'Switching to snow must remount with data-ob-weather-mode="snow"');

    // Reduced motion renders static frost without bolts or rAF loop
    reducedMedia.matches = true;
    gradCount = 0;
    strokeCount = 0;
    stormRaf.clear();
    stormApi.setState({ composerWeather: 'frost-storm' });
    flushStorm(2500);
    assert.ok(strokeCount > 0, 'prefers-reduced-motion must still render a static frost frame');
    assert.equal(gradCount, 0, 'prefers-reduced-motion must not render lightning bolts');
    assert.equal(stormRaf.size, 0, 'prefers-reduced-motion must not schedule continuous rAF loop');
}

// 4b-ter. Verify sidebar composer-weather row directly below #ag-hub-launcher-btn and Shadow-DOM popover switching
{
    const makeWxEl = (tag, init = {}) => {
        const attrs = new Map(Object.entries(init.attrs || {}));
        const classes = new Set(init.classes || []);
        const inline = new Map();
        const children = [];
        const listeners = {};
        let _innerHTML = '';
        let _textContent = init.textContent !== undefined ? init.textContent : undefined;
        let _shadow = null;
        const el = {
            tagName: tag.toUpperCase(),
            id: init.id || '',
            type: '',
            className: '',
            _focused: false,
            parentElement: null,
            children,
            isConnected: Boolean(init.isConnected),
            get textContent() {
                if (_textContent !== undefined) return _textContent;
                return children.map(c => c.textContent).join('');
            },
            set textContent(v) { _textContent = String(v); },
            get innerHTML() { return _innerHTML; },
            set innerHTML(v) { _innerHTML = String(v); },
            get nextSibling() {
                if (!el.parentElement) return null;
                const idx = el.parentElement.children.indexOf(el);
                return idx >= 0 ? (el.parentElement.children[idx + 1] || null) : null;
            },
            get previousElementSibling() {
                if (!el.parentElement) return null;
                const idx = el.parentElement.children.indexOf(el);
                return idx > 0 ? el.parentElement.children[idx - 1] : null;
            },
            style: {
                cssText: '',
                setProperty: (k, v) => inline.set(k, String(v)),
                getPropertyValue: (k) => inline.get(k) || '',
                removeProperty: (k) => inline.delete(k)
            },
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
                contains: (c) => classes.has(c) || el.className.split(/\s+/).includes(c)
            },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
            hasAttribute(k) { return attrs.has(k); },
            removeAttribute(k) { attrs.delete(k); },
            getBoundingClientRect: () => init.rect || { left: 12, top: 200, width: 200, height: 32, right: 212, bottom: 232 },
            getClientRects: () => [{}],
            focus() { el._focused = true; },
            addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
            dispatch(type, ev = {}) { for (const fn of (listeners[type] || [])) fn(ev); },
            matches: (sel) => sel.split(',').some(s => {
                const t = s.trim();
                if (t === '[data-ob-owned]') return attrs.has('data-ob-owned');
                if (t === '#ag-hub-launcher-btn') return el.id === 'ag-hub-launcher-btn';
                if (t === 'button') return el.tagName === 'BUTTON';
                return false;
            }),
            closest: (sel) => {
                let cur = el;
                while (cur) {
                    if (sel.includes('agentSidePanelInputBox') && cur.id === 'antigravity.agentSidePanelInputBox') return cur;
                    if (sel.includes('ag-weather-sidebar-btn') && cur.id === 'ag-weather-sidebar-btn') return cur;
                    if (sel.includes('ag-weather-popover-host') && cur.id === 'ag-weather-popover-host') return cur;
                    cur = cur.parentElement;
                }
                return null;
            },
            contains(target) {
                let cur = target;
                while (cur) { if (cur === el) return true; cur = cur.parentElement; }
                return false;
            },
            appendChild(child) {
                if (child.parentElement) child.parentElement.removeChild(child);
                child.parentElement = el;
                children.push(child);
                const markConn = (n, val) => { n.isConnected = val; n.children.forEach(c => markConn(c, val)); };
                markConn(child, Boolean(el.isConnected));
                return child;
            },
            insertBefore(child, ref) {
                if (!ref) return el.appendChild(child);
                if (child.parentElement) child.parentElement.removeChild(child);
                const idx = children.indexOf(ref);
                if (idx < 0) return el.appendChild(child);
                child.parentElement = el;
                children.splice(idx, 0, child);
                const markConn = (n, val) => { n.isConnected = val; n.children.forEach(c => markConn(c, val)); };
                markConn(child, Boolean(el.isConnected));
                return child;
            },
            removeChild(child) {
                const idx = children.indexOf(child);
                if (idx >= 0) {
                    children.splice(idx, 1);
                    child.parentElement = null;
                    const markConn = (n) => { n.isConnected = false; n.children.forEach(markConn); };
                    markConn(child);
                }
                return child;
            },
            remove() {
                if (el.parentElement) el.parentElement.removeChild(el);
                else el.isConnected = false;
            },
            attachShadow() {
                let _sHtml = '';
                const _sListeners = {};
                _shadow = {
                    get innerHTML() { return _sHtml; },
                    set innerHTML(v) { _sHtml = String(v); },
                    addEventListener(type, fn) { (_sListeners[type] ||= []).push(fn); },
                    dispatch(type, ev = {}) { for (const fn of (_sListeners[type] || [])) fn(ev); },
                    querySelector: () => null,
                    querySelectorAll: () => []
                };
                return _shadow;
            },
            get shadowRoot() { return _shadow; },
            getContext: () => ({
                save() {}, restore() {}, setTransform() {}, clearRect() {},
                beginPath() {}, closePath() {}, arc() {}, fill() {},
                moveTo() {}, lineTo() {}, stroke() {},
                createLinearGradient: () => ({ addColorStop() {} }),
                createRadialGradient: () => ({ addColorStop() {} })
            }),
            querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
            querySelectorAll: (sel) => {
                const res = [];
                const parts = sel.split(',').map(s => s.trim());
                const matchOne = (node) => parts.some(p => {
                    if (p === 'button') return node.tagName === 'BUTTON';
                    if (p === '[role="button"]') return node.getAttribute('role') === 'button';
                    if (p === 'a') return node.tagName === 'A';
                    if (p === ':scope > .surface-composer-card' || p === '.surface-composer-card') return node.classList.contains('surface-composer-card');
                    if (p === 'svg') return node.tagName === 'SVG';
                    return false;
                });
                const walk = (node) => { for (const c of node.children) { if (matchOne(c)) res.push(c); walk(c); } };
                walk(el);
                return res;
            }
        };
        return el;
    };

    const wxBody = makeWxEl('body', { isConnected: true });
    const wxNav = makeWxEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' }, isConnected: true });
    const wxPlugins = makeWxEl('button', { attrs: { 'data-testid': 'plugins-button' }, textContent: '插件', isConnected: true });
    const wxHub = makeWxEl('button', { id: 'ag-hub-launcher-btn', textContent: '壁纸', isConnected: true });
    wxNav.appendChild(wxPlugins);
    wxNav.appendChild(wxHub);
    wxBody.appendChild(wxNav);

    const wxScope = makeWxEl('div', { id: 'antigravity.agentSidePanelInputBox', classes: ['surface-composer'], isConnected: true });
    const wxCard = makeWxEl('div', { classes: ['surface-composer-card'], isConnected: true });
    wxScope.appendChild(wxCard);
    wxBody.appendChild(wxScope);

    const wxRaf = new Map();
    let wxSeq = 0;
    const wxObservers = [];
    const wxDom = createDomStub();
    wxDom.sandbox.document.body = wxBody;
    wxDom.sandbox.document.createElement = (tag) => makeWxEl(tag);
    wxDom.sandbox.document.getElementById = (id) => {
        const findById = (node) => {
            if (node.id === id) return node;
            for (const c of node.children) { const r = findById(c); if (r) return r; }
            return null;
        };
        return findById(wxBody);
    };
    wxDom.sandbox.document.querySelector = (sel) => {
        if (sel.includes('sidebar-navigation-items')) return wxNav;
        return null;
    };
    wxDom.sandbox.document.querySelectorAll = (sel) => sel.includes('agentSidePanelInputBox') ? [wxScope] : [];
    wxDom.sandbox.document.removeEventListener = (type, fn) => {
        const arr = wxDom.docListeners[type];
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
    };
    wxDom.sandbox.window.removeEventListener = (type, fn) => {
        const arr = wxDom.winListeners[type];
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
    };
    wxDom.sandbox.window.innerWidth = 1280;
    wxDom.sandbox.window.innerHeight = 720;
    wxDom.sandbox.window.getComputedStyle = () => ({ paddingLeft: '10px', paddingRight: '10px', columnGap: '8px', fontSize: '13px', fontWeight: '500', borderRadius: '8px', color: 'rgb(230, 236, 245)' });
    wxDom.sandbox.window.requestAnimationFrame = (cb) => { const id = ++wxSeq; wxRaf.set(id, cb); return id; };
    wxDom.sandbox.window.cancelAnimationFrame = (id) => { wxRaf.delete(id); };
    wxDom.sandbox.MutationObserver = class FakeWxObserver {
        constructor(cb) { this.cb = cb; this.target = null; wxObservers.push(this); }
        observe(target) { this.target = target; }
        disconnect() { this.target = null; }
    };
    const flushWx = (ms = 16) => {
        const cbs = [...wxRaf.values()];
        wxRaf.clear();
        for (const cb of cbs) cb(ms);
    };

    vm.runInNewContext(runtimeSrc, wxDom.sandbox);
    const wxApi = wxDom.sandbox.module.exports({ locale: 'zh-CN' });
    flushWx(16);

    const wxBtn = wxNav.children.find(c => c.id === 'ag-weather-sidebar-btn');
    assert.ok(wxBtn, '#ag-weather-sidebar-btn must mount inside sidebar-navigation-items');
    assert.equal(wxNav.children.indexOf(wxBtn), wxNav.children.indexOf(wxHub) + 1, 'Weather row must mount immediately after #ag-hub-launcher-btn');
    assert.equal(wxBtn.getAttribute('translate'), 'no');
    assert.equal(wxBtn.classList.contains('notranslate'), true);
    assert.equal(wxBtn.hasAttribute('data-ob-owned'), true);
    assert.equal(wxBtn.getAttribute('aria-haspopup'), 'menu');
    assert.equal(wxBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(wxBtn.getAttribute('data-ag-weather-mode'), 'frost-storm');
    assert.ok(wxBtn.textContent.includes('微气候') && wxBtn.textContent.includes('冰花雷雨'), `Expected zh-CN label & badge, got: ${wxBtn.textContent}`);

    // Clicking button opens Shadow-DOM popover with 3 menuitemradio options
    let computedStyleCalls = 0;
    let rootPropWrites = 0;
    const origGetCS = wxDom.sandbox.window.getComputedStyle;
    wxDom.sandbox.window.getComputedStyle = (...args) => { computedStyleCalls++; return origGetCS(...args); };
    const origSetProp = wxDom.sandbox.document.documentElement.style.setProperty;
    wxDom.sandbox.document.documentElement.style.setProperty = (k, v) => {
        if (k === '--ag-radius-scale' || k === '--ag-glass-intensity') rootPropWrites++;
        return origSetProp(k, v);
    };

    wxBtn.dispatch('click', { stopPropagation() {} });
    const popHost = wxBody.children.find(c => c.id === 'ag-weather-popover-host');
    assert.ok(popHost && popHost.shadowRoot, 'Clicking weather row must mount #ag-weather-popover-host with shadowRoot');
    assert.equal(wxBtn.getAttribute('aria-expanded'), 'true');
    const popHtml = popHost.shadowRoot.innerHTML;
    assert.equal((popHtml.match(/role="menuitemradio"/g) || []).length, 3, 'Popover must expose 3 menuitemradio options');
    assert.match(popHtml, /aria-checked="true"[^>]*data-weather-val="frost-storm"/, 'frost-storm must be checked initially');
    assert.doesNotMatch(popHtml, /backdrop-filter:\s*blur/, 'Weather popover must avoid stacking an extra GPU backdrop-filter blur pass');

    // Instrument innerHTML writes on open popover to verify option click closes without rebuilding popover DOM
    let popInnerWrites = 0;
    const popShadowDesc = Object.getOwnPropertyDescriptor(popHost.shadowRoot, 'innerHTML');
    Object.defineProperty(popHost.shadowRoot, 'innerHTML', {
        configurable: true,
        get: () => popShadowDesc.get.call(popHost.shadowRoot),
        set: (v) => { popInnerWrites++; popShadowDesc.set.call(popHost.shadowRoot, v); }
    });
    computedStyleCalls = 0;
    rootPropWrites = 0;

    // Selecting snow switches composer overlay, updates sidebar badge, persists localStorage, and unmounts popover with zero thrash
    popHost.shadowRoot.dispatch('click', {
        stopPropagation() {},
        target: { closest: (sel) => sel === '[data-weather-val]' ? { getAttribute: () => 'snow' } : null }
    });
    flushWx(32);
    assert.equal(popInnerWrites, 0, 'Clicking a weather option must close popover without rewriting popover shadow innerHTML');
    assert.equal(computedStyleCalls, 0, 'Weather switch fast path must not call getComputedStyle');
    assert.equal(rootPropWrites, 0, 'Weather switch fast path must not rewrite root --ag-radius-scale/--ag-glass-intensity');
    assert.equal(wxBody.children.some(c => c.id === 'ag-weather-popover-host'), false, 'Selecting an option must unmount popover host');
    assert.equal(wxDom.attrs.get('data-ag-composer-weather'), 'snow');
    const wxOverlay = wxScope.children.find(c => c.getAttribute('data-testid') === 'holiday-snow-overlay');
    assert.equal(wxOverlay?.getAttribute('data-ob-weather-mode'), 'snow', 'Composer overlay must update to snow');
    assert.ok(wxBtn.textContent.includes('冬雪'), `Expected badge 冬雪, got: ${wxBtn.textContent}`);
    assert.equal(JSON.parse(wxDom.store.get('ag.modernUiStudio.v1')).composerWeather, 'snow', 'Selection must persist in localStorage');

    // Selecting off unmounts overlay and updates badge with zero root thrash
    wxBtn.dispatch('click', { stopPropagation() {} });
    const popHost2 = wxBody.children.find(c => c.id === 'ag-weather-popover-host');
    computedStyleCalls = 0;
    rootPropWrites = 0;
    popHost2.shadowRoot.dispatch('click', {
        stopPropagation() {},
        target: { closest: (sel) => sel === '[data-weather-val]' ? { getAttribute: () => 'off' } : null }
    });
    flushWx(48);
    assert.equal(computedStyleCalls, 0, 'Switching to off must not call getComputedStyle');
    assert.equal(rootPropWrites, 0, 'Switching to off must not rewrite root style properties');
    assert.equal(wxScope.children.some(c => c.getAttribute('data-testid') === 'holiday-snow-overlay'), false, 'Selecting off must unmount composer weather overlay');
    assert.ok(wxBtn.textContent.includes('关闭'), `Expected badge 关闭, got: ${wxBtn.textContent}`);

    // Re-verify wallpaper:frame ignores unchanged active state (no repeated root thrash every 2.5s)
    {
        const listeners = {};
        let frameCsCalls = 0;
        let framePropWrites = 0;
        const busDom = createDomStub();
        busDom.sandbox.window.getComputedStyle = () => { frameCsCalls++; return {}; };
        const origBusSetProp = busDom.sandbox.document.documentElement.style.setProperty;
        busDom.sandbox.document.documentElement.style.setProperty = (k, v) => {
            if (k === '--ag-radius-scale' || k === '--ag-glass-intensity') framePropWrites++;
            return origBusSetProp(k, v);
        };
        const fakeBus = {
            on(evt, fn) { (listeners[evt] ||= []).push(fn); },
            emit(evt, data) { for (const fn of (listeners[evt] || [])) fn(data); }
        };
        vm.runInNewContext(runtimeSrc, busDom.sandbox);
        busDom.sandbox.module.exports({ bus: fakeBus });
        fakeBus.emit('wallpaper:frame', { bins: [1, 2, 3] });
        frameCsCalls = 0;
        framePropWrites = 0;
        fakeBus.emit('wallpaper:frame', { bins: [4, 5, 6] });
        fakeBus.emit('wallpaper:frame', { bins: [7, 8, 9] });
        assert.equal(frameCsCalls, 0, 'Unchanged wallpaper:frame emissions must not re-run getComputedStyle');
        assert.equal(framePropWrites, 0, 'Unchanged wallpaper:frame emissions must not rewrite root CSS vars');

        // reset:true without clear:true must keep material="glass" instead of flashing "solid"
        fakeBus.emit('wallpaper:frame', { reset: true });
        assert.equal(busDom.sandbox.document.documentElement.getAttribute('data-ag-material'), 'glass', 'reset without clear must preserve glass material');
        fakeBus.emit('wallpaper:frame', { reset: true, clear: true });
        assert.equal(busDom.sandbox.document.documentElement.getAttribute('data-ag-material'), 'solid', 'clear:true must drop material back to solid');
    }

    // Verify theme-acrylic adaptive polarity lock, EMA smoothing, and debounce against transient bright spikes
    {
        const acrylicMod = require(path.join(ROOT, 'plugins', 'theme-acrylic', 'index.js'));
        const acrylicSrc = acrylicMod.getPreloadRuntime();
        const props = new Map();
        const attrs = new Map();
        const listeners = {};
        const fakeRoot = {
            style: {
                getPropertyValue: (k) => props.get(k) || '',
                getPropertyPriority: () => '',
                setProperty: (k, v) => props.set(k, String(v)),
                removeProperty: (k) => props.delete(k)
            },
            getAttribute: (k) => attrs.get(k) ?? null,
            setAttribute: (k, v) => attrs.set(k, String(v)),
            removeAttribute: (k) => attrs.delete(k)
        };
        const fakeBus = {
            on(evt, fn) { (listeners[evt] ||= []).push(fn); },
            emit(evt, data) { for (const fn of (listeners[evt] || [])) fn(data); }
        };
        const acCtx = vm.createContext({
            bus: fakeBus,
            document: { documentElement: fakeRoot },
            getComputedStyle: () => ({ getPropertyValue: () => '' }),
            require: () => { throw new Error('no electron in stub'); },
            process: { platform: 'linux' }
        });
        vm.runInContext(acrylicSrc, acCtx);
        const parseRgba = (s) => {
            const m = String(s).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0];
        };
        const relLum = (rgb) => {
            const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
            return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
        };

        // 1. Mid-bright dark-mode frame must stay dark mode with light text (never snap to black)
        fakeBus.emit('wallpaper:frame', {
            lum: 0.28,
            isVideoSample: false,
            regions: {
                sidebar: { avgRgb: [148, 148, 148], lum: 0.28, busyness: 0.06, hue: 215, sat: 0.1, hasChroma: false },
                composer: { avgRgb: [148, 148, 148], lum: 0.28, busyness: 0.06, hue: 215, sat: 0.1, hasChroma: false }
            }
        });
        assert.equal(attrs.get('data-ag-sb-mode'), 'dark', 'mid-bright frame (lum=0.28) must stay dark mode');
        assert.ok(relLum(parseRgba(props.get('--ag-sb-text'))) > 0.6, `dark mode text must stay light, got ${props.get('--ag-sb-text')}`);

        // 2. Dark baseline followed by bright video frames must enforce BOTH EMA smoothing AND 2-frame debounce
        fakeBus.emit('wallpaper:frame', { reset: true, clear: true });
        const darkRegion = { avgRgb: [20, 26, 36], lum: 0.08, busyness: 0.05, hue: 215, sat: 0.2, hasChroma: true };
        const brightRegion = { avgRgb: [240, 244, 248], lum: 0.85, busyness: 0.05, hue: 215, sat: 0.05, hasChroma: false };
        fakeBus.emit('wallpaper:frame', { lum: 0.08, isVideoSample: true, regions: { sidebar: darkRegion, composer: darkRegion } });
        assert.equal(attrs.get('data-ag-sb-mode'), 'dark');
        // Bright sample #1: EMA = 0.08*0.7 + 0.85*0.3 = 0.311 (< 0.46)
        fakeBus.emit('wallpaper:frame', { lum: 0.85, isVideoSample: true, regions: { sidebar: brightRegion, composer: brightRegion } });
        assert.equal(attrs.get('data-ag-sb-mode'), 'dark', 'single bright spike must not flip sidebar to light mode');
        assert.ok(relLum(parseRgba(props.get('--ag-sb-text'))) > 0.6, 'single bright spike must not turn sidebar text black');
        // Bright sample #2: EMA = 0.311*0.7 + 0.85*0.3 = 0.4727 (>= 0.46, first frame above threshold -> flipCount = 1)
        fakeBus.emit('wallpaper:frame', { lum: 0.85, isVideoSample: true, regions: { sidebar: brightRegion, composer: brightRegion } });
        assert.equal(attrs.get('data-ag-sb-mode'), 'dark', 'first frame crossing EMA threshold must wait for 2-frame debounce');
        assert.ok(relLum(parseRgba(props.get('--ag-sb-text'))) > 0.6, 'first threshold-crossing frame must keep light text');
        // Bright sample #3: EMA = 0.4727*0.7 + 0.85*0.3 = 0.5859 (>= 0.46, second consecutive frame -> flip to light)
        fakeBus.emit('wallpaper:frame', { lum: 0.85, isVideoSample: true, regions: { sidebar: brightRegion, composer: brightRegion } });
        assert.equal(attrs.get('data-ag-sb-mode'), 'light', 'second consecutive bright frame above threshold must transition to light mode');
        assert.ok(relLum(parseRgba(props.get('--ag-sb-text'))) < 0.2, `light mode text must be dark, got ${props.get('--ag-sb-text')}`);

        // 3. frame.reset without clear preserves mode; setWallpaperProperty skips identical writes
        fakeBus.emit('wallpaper:frame', { reset: true });
        assert.equal(attrs.get('data-ag-sb-mode'), 'light', 'frame.reset without clear must preserve current sidebar mode');
        fakeBus.emit('wallpaper:frame', { lum: 0.85, isVideoSample: false, regions: { sidebar: brightRegion, composer: brightRegion } });
        let acPropWrites = 0;
        const origAcSet = fakeRoot.style.setProperty;
        fakeRoot.style.setProperty = (k, v) => { acPropWrites++; return origAcSet(k, v); };
        fakeBus.emit('wallpaper:frame', { lum: 0.85, isVideoSample: false, regions: { sidebar: brightRegion, composer: brightRegion } });
        assert.equal(acPropWrites, 0, 'identical region palette writes must be skipped');
        fakeRoot.style.setProperty = origAcSet;

        // 4. Static bright image adapts immediately on frame 1
        fakeBus.emit('wallpaper:frame', { reset: true, clear: true });
        fakeBus.emit('wallpaper:frame', {
            lum: 0.80,
            isVideoSample: false,
            regions: {
                sidebar: { avgRgb: [232, 236, 242], lum: 0.80, busyness: 0.05, hue: 215, sat: 0.05, hasChroma: false },
                composer: { avgRgb: [232, 236, 242], lum: 0.80, busyness: 0.05, hue: 215, sat: 0.05, hasChroma: false }
            }
        });
        assert.equal(attrs.get('data-ag-sb-mode'), 'light', 'static bright image must adapt immediately to light mode');
        assert.ok(relLum(parseRgba(props.get('--ag-sb-text'))) < 0.2, 'static bright image text must be dark');

        // 5. clear:true removes mode attributes and tokens
        fakeBus.emit('wallpaper:frame', { reset: true, clear: true });
        assert.equal(attrs.get('data-ag-sb-mode'), undefined, 'clear:true must remove data-ag-sb-mode');
        assert.equal(props.get('--ag-sb-text'), undefined, 'clear:true must clear --ag-sb-text');
    }

    // Verify setState({ composerWeather }) immediately updates an open sidebar popover
    wxBtn.dispatch('click', { stopPropagation() {} });
    const popHostOpen = wxBody.children.find(c => c.id === 'ag-weather-popover-host');
    assert.ok(popHostOpen, 'Popover must be open before external setState test');
    wxApi.setState({ composerWeather: 'frost-storm' });
    assert.match(popHostOpen.shadowRoot.innerHTML, /aria-checked="true"[^>]*data-weather-val="frost-storm"/, 'External setState must refresh open popover active state immediately');

    // Verify ArrowDown/ArrowUp keyboard cycling and outside pointerdown dismissal
    const kbItems = [0, 1, 2].map(() => ({ focused: false, focus() { this.focused = true; } }));
    popHostOpen.shadowRoot.querySelectorAll = (sel) => sel === '[role="menuitemradio"]' ? kbItems : [];
    popHostOpen.shadowRoot.activeElement = kbItems[0];
    popHostOpen.shadowRoot.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
    assert.equal(kbItems[1].focused, true, 'ArrowDown must move focus to next menuitemradio');
    popHostOpen.shadowRoot.activeElement = kbItems[0];
    popHostOpen.shadowRoot.dispatch('keydown', { key: 'ArrowUp', preventDefault() {} });
    assert.equal(kbItems[2].focused, true, 'ArrowUp from first item must wrap focus to last menuitemradio');
    for (const fn of (wxDom.docListeners.pointerdown || [])) fn({ target: wxBody, composedPath: () => [wxBody] });
    assert.equal(wxBody.children.some(c => c.id === 'ag-weather-popover-host'), false, 'Outside pointerdown must close popover');

    // Verify repeated unchanged applyStateToDom/sync does not rewrite the sidebar icon SVG markup
    let iconWrites = 0;
    const origIconDesc = Object.getOwnPropertyDescriptor(wxBtn.__agIcon, 'innerHTML');
    Object.defineProperty(wxBtn.__agIcon, 'innerHTML', {
        configurable: true,
        get: () => origIconDesc.get.call(wxBtn.__agIcon),
        set: (v) => { iconWrites++; origIconDesc.set.call(wxBtn.__agIcon, v); }
    });
    wxApi.setState({ cursorGlow: false });
    assert.equal(iconWrites, 0, 'Unchanged weather mode/open state must not rebuild sidebar SVG icon');

    // Verify zh-TW and en localized sidebar button labels and concise popover descriptions
    for (const [loc, expectedRow, expectedDesc] of [
        ['zh-TW', '微氣候', '細雨、六角冰花與克制微閃電'],
        ['en', 'Weather', 'Rain, ice flowers &amp; micro-arcs']
    ]) {
        const lBody = makeWxEl('body', { isConnected: true });
        const lNav = makeWxEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' }, isConnected: true });
        lNav.appendChild(makeWxEl('button', { attrs: { 'data-testid': 'plugins-button' }, textContent: 'Plugins', isConnected: true }));
        lBody.appendChild(lNav);
        const lDom = createDomStub();
        lDom.sandbox.document.body = lBody;
        lDom.sandbox.document.createElement = (tag) => makeWxEl(tag);
        lDom.sandbox.document.querySelector = (sel) => sel.includes('sidebar-navigation-items') ? lNav : null;
        lDom.sandbox.document.querySelectorAll = () => [];
        lDom.sandbox.window.getComputedStyle = () => ({});
        vm.runInNewContext(runtimeSrc, lDom.sandbox);
        lDom.sandbox.module.exports({ locale: loc });
        const lBtn = lNav.children.find(c => c.id === 'ag-weather-sidebar-btn');
        assert.ok(lBtn && lBtn.textContent.includes(expectedRow), `Locale ${loc} must render row label ${expectedRow}`);
        lBtn.dispatch('click', { stopPropagation() {} });
        const lPop = lBody.children.find(c => c.id === 'ag-weather-popover-host');
        assert.ok(lPop.shadowRoot.innerHTML.includes(expectedDesc.replace('&amp;', '&')), `Locale ${loc} must render concise description`);
    }

    // Re-open and dismiss with Escape
    wxBtn.dispatch('click', { stopPropagation() {} });
    assert.ok(wxBody.children.some(c => c.id === 'ag-weather-popover-host'));
    for (const fn of (wxDom.docListeners.keydown || [])) fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(wxBody.children.some(c => c.id === 'ag-weather-popover-host'), false, 'Escape must unmount popover host');
    assert.equal(wxBtn.getAttribute('aria-expanded'), 'false');

    // native-baseline cleanly unmounts sidebar button; switching back remounts it below #ag-hub-launcher-btn
    wxApi.setState({ style: 'native-baseline' });
    assert.equal(wxNav.children.some(c => c.id === 'ag-weather-sidebar-btn'), false, 'native-baseline must unmount sidebar weather button');
    wxApi.setState({ style: 'liquid-glass' });
    const wxBtnBack = wxNav.children.find(c => c.id === 'ag-weather-sidebar-btn');
    assert.ok(wxBtnBack && wxNav.children.indexOf(wxBtnBack) === wxNav.children.indexOf(wxHub) + 1, 'Returning from native-baseline must remount below #ag-hub-launcher-btn');

    // Late-mounted #ag-hub-launcher-btn re-anchors weather row directly beneath it via navObserver -> rAF
    wxNav.removeChild(wxHub);
    const wxObs = wxObservers.find(o => o.target === wxNav);
    assert.ok(wxObs, 'Sidebar weather control must observe nav childList');
    wxObs.cb([]);
    flushWx(64);
    assert.equal(wxNav.children.indexOf(wxBtnBack), wxNav.children.indexOf(wxPlugins) + 1, 'Without hub button, weather row sits right below plugins button');
    wxNav.insertBefore(wxHub, wxPlugins.nextSibling);
    wxObs.cb([]);
    flushWx(80);
    assert.equal(wxNav.children.indexOf(wxBtnBack), wxNav.children.indexOf(wxHub) + 1, 'Late-mounted hub button must re-anchor weather row directly beneath it');
}

// 4c. Verify portaled [role="listbox"][data-mention-menu].bg-card sibling in scope gets tagged as command layer without stealing data-ob-primary
{
    const makePopupEl = (tag, init = {}) => {
        const attrs = new Map(Object.entries(init.attrs || {}));
        const classes = new Set(init.classes || []);
        const inline = new Map();
        const children = [];
        const el = {
            tagName: tag.toUpperCase(),
            id: init.id || '',
            textContent: init.textContent || '',
            parentElement: null,
            children,
            clientWidth: 520,
            offsetWidth: 520,
            isConnected: true,
            style: {
                cssText: '',
                setProperty: (k, v) => inline.set(k, String(v)),
                getPropertyValue: (k) => inline.get(k) || '',
                removeProperty: (k) => inline.delete(k)
            },
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
                contains: (c) => classes.has(c)
            },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
            hasAttribute(k) { return attrs.has(k); },
            removeAttribute(k) { attrs.delete(k); },
            getBoundingClientRect: () => ({ left: 20, top: 260, width: 520, height: 140, bottom: 400, right: 540 }),
            getClientRects: () => [{}],
            contains: (other) => {
                if (other === el) return true;
                for (const c of children) if (c.contains(other)) return true;
                return false;
            },
            matches: (sel) => sel.split(',').some(s => {
                const t = s.trim();
                if (t === '[data-ob-owned]') return attrs.has('data-ob-owned');
                if (t === '[role="listbox"]') return attrs.get('role') === 'listbox';
                if (t === '[role="listbox"][data-mention-menu]') return attrs.get('role') === 'listbox' && attrs.has('data-mention-menu');
                if (t === '[data-chat-mention-menu]') return attrs.has('data-chat-mention-menu');
                if (t === '[role="dialog"][aria-modal="true"]') return false;
                return false;
            }),
            closest: () => null,
            appendChild(child) { child.parentElement = el; children.push(child); return child; },
            insertBefore(child, ref) {
                child.parentElement = el;
                const idx = ref ? children.indexOf(ref) : -1;
                if (idx >= 0) children.splice(idx, 0, child);
                else children.push(child);
                return child;
            },
            remove() {
                if (el.parentElement) {
                    const idx = el.parentElement.children.indexOf(el);
                    if (idx >= 0) el.parentElement.children.splice(idx, 1);
                    el.parentElement = null;
                }
                el.isConnected = false;
            },
            addEventListener() {},
            getContext: () => null,
            querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
            querySelectorAll: (sel) => {
                const res = [];
                const parts = sel.split(',').map(s => s.trim());
                const matchOne = (node, isDirect) => parts.some(p => {
                    if (p === ':scope > .surface-composer-card') return isDirect && node.classList.contains('surface-composer-card');
                    if (p.startsWith(':scope > .bg-card')) {
                        return isDirect && node.classList.contains('bg-card') &&
                            node.getAttribute('role') !== 'listbox' && !node.hasAttribute('data-mention-menu');
                    }
                    if (p === '[contenteditable="true"]') return node.getAttribute('contenteditable') === 'true';
                    if (p === '[data-testid="model-picker"]') return node.getAttribute('data-testid') === 'model-picker';
                    if (p === '[role="listbox"]' || p === '[role="listbox"][data-mention-menu]') {
                        return node.getAttribute('role') === 'listbox' && (p === '[role="listbox"]' || node.hasAttribute('data-mention-menu'));
                    }
                    return false;
                });
                const walk = (node, depth) => {
                    for (const c of node.children) {
                        if (matchOne(c, depth === 0)) res.push(c);
                        walk(c, depth + 1);
                    }
                };
                walk(el, 0);
                return res;
            }
        };
        return el;
    };

    const pScope = makePopupEl('div', { id: 'antigravity.agentSidePanelInputBox', classes: ['surface-composer'] });
    const slashMenu = makePopupEl('div', { attrs: { role: 'listbox', 'data-mention-menu': '' }, classes: ['bg-card'] });
    slashMenu.appendChild(makePopupEl('div', { attrs: { role: 'option' }, textContent: '/plan' }));
    const emptyTypeaheadAnchor = makePopupEl('div', {
        id: 'typeahead-menu',
        attrs: { role: 'listbox', 'aria-label': 'Typeahead menu' }
    });
    const pCard = makePopupEl('div', { classes: ['surface-composer-card'] });
    const pEditor = makePopupEl('div', { attrs: { contenteditable: 'true', 'aria-controls': 'typeahead-menu' } });
    const pModel = makePopupEl('div', { attrs: { 'data-testid': 'model-picker' } });
    pCard.appendChild(pEditor);
    pCard.appendChild(pModel);
    // Insert slashMenu BEFORE pCard inside scope to prove it never steals data-ob-primary
    pScope.appendChild(slashMenu);
    pScope.appendChild(pCard);

    const popRaf = new Map();
    let popSeq = 0;
    const popDom = createDomStub();
    popDom.sandbox.document.createElement = (tag) => makePopupEl(tag);
    popDom.sandbox.document.getElementById = (id) => (id === 'typeahead-menu' ? emptyTypeaheadAnchor : null);
    popDom.sandbox.document.querySelectorAll = (sel) => {
        if (sel.includes('agentSidePanelInputBox')) return [pScope];
        if (sel.includes('[role="listbox"]')) return [slashMenu, emptyTypeaheadAnchor];
        return [];
    };
    popDom.sandbox.window.getComputedStyle = () => ({ position: 'absolute' });
    let popNow = 16;
    popDom.sandbox.window.performance = { now: () => popNow };
    popDom.sandbox.window.requestAnimationFrame = (cb) => { const id = ++popSeq; popRaf.set(id, cb); return id; };
    popDom.sandbox.window.cancelAnimationFrame = (id) => { popRaf.delete(id); };
    const popObservers = [];
    class FakePopObserver {
        constructor(cb) { this.cb = cb; this.target = null; popObservers.push(this); }
        observe(target) { this.target = target; }
        disconnect() { this.target = null; }
    }
    popDom.sandbox.MutationObserver = FakePopObserver;

    vm.runInNewContext(runtimeSrc, popDom.sandbox);
    popDom.sandbox.module.exports({});
    {
        const initCbs = [...popRaf.values()];
        popRaf.clear();
        for (const cb of initCbs) cb(16);
    }

    assert.equal(pCard.hasAttribute('data-ob-primary'), true, 'Composer card must still receive data-ob-primary');
    assert.equal(slashMenu.hasAttribute('data-ob-primary'), false, 'Portaled [role="listbox"][data-mention-menu] must NEVER receive data-ob-primary');
    assert.equal(slashMenu.getAttribute('data-ob-composer-layer'), 'command', 'Portaled slash/mention popup in scope must be tagged data-ob-composer-layer="command"');
    assert.equal(slashMenu.classList.contains('ob-optical-vessel'), true, 'Portaled slash/mention popup must receive ob-optical-vessel');
    assert.equal(emptyTypeaheadAnchor.hasAttribute('data-ob-composer-layer'), false, 'Empty #typeahead-menu anchor must NEVER receive data-ob-composer-layer');
    assert.equal(emptyTypeaheadAnchor.classList.contains('ob-optical-vessel'), false, 'Empty #typeahead-menu anchor must NEVER receive ob-optical-vessel');

    // Verify open [data-ob-composer-layer] is NOT written per-frame on mouse shake, and inner hover mutations do not trigger scope rescan
    const slashOption = slashMenu.children[0];
    slashOption.nodeType = 1;
    slashOption.closest = (sel) => (sel.includes('[data-ob-composer-layer]') ? slashMenu : null);
    let qsaCount = 0;
    const origQsa = popDom.sandbox.document.querySelectorAll;
    popDom.sandbox.document.querySelectorAll = (sel) => { qsaCount++; return origQsa(sel); };

    const slashLxBefore = slashMenu.style.getPropertyValue('--ob-lx');
    const cardLxBefore = pCard.style.getPropertyValue('--ob-lx');
    for (const fn of (popDom.winListeners.pointermove || [])) {
        fn({ clientX: 180, clientY: 310, target: slashOption });
    }
    for (const cb of [...popRaf.values()]) {
        popRaf.delete([...popRaf.keys()][0]);
        cb(32);
    }
    assert.equal(slashMenu.style.getPropertyValue('--ob-lx'), slashLxBefore,
        'Open [data-ob-composer-layer] must NOT be written per-frame by updateOptics when mouse shakes inside it');
    assert.notEqual(pCard.style.getPropertyValue('--ob-lx'), cardLxBefore,
        '[data-ob-primary] must keep orbiting smoothly while open popup is hovered');
    assert.equal(qsaCount, 0, 'Mouse shake inside popup must not trigger querySelectorAll rescans');

    const flushPop = (time = 64) => {
        let guard = 0;
        while (popRaf.size && guard++ < 20) {
            const cbs = [...popRaf.values()];
            popRaf.clear();
            for (const cb of cbs) cb(time);
        }
    };
    const queuePopSync = (time = 64) => {
        for (const fn of (popDom.docListeners.click || [])) fn({ target: pEditor });
        flushPop(time);
    };
    popDom.sandbox.document.querySelectorAll = (sel) => { qsaCount++; return origQsa(sel); };

    // L3: hover relight inside an open layer must never rescan; an inner visibility switch must re-evaluate
    const scopeObs = popObservers.find(observer => observer.target === pScope);
    assert.ok(scopeObs, 'scopeObserver must observe the composer scope');
    const mutation = (attributeName, target) => ({ type: 'attributes', attributeName, target });
    let rafCalls = 0;
    const countRaf = popDom.sandbox.window.requestAnimationFrame;
    popDom.sandbox.window.requestAnimationFrame = (cb) => { rafCalls += 1; return countRaf(cb); };
    flushPop(64);
    rafCalls = 0;
    qsaCount = 0;
    scopeObs.cb([mutation('class', slashOption)]);
    scopeObs.cb([mutation('aria-selected', slashOption)]);
    scopeObs.cb([{ type: 'childList', target: slashOption, addedNodes: [], removedNodes: [] }]);
    assert.equal(rafCalls, 0, 'Hover relight or child swap inside an open layer must not queue a document-wide rescan');
    assert.equal(qsaCount, 0, 'Hover relight inside an open layer must not run querySelectorAll');
    scopeObs.cb([mutation('style', slashOption)]);
    assert.equal(rafCalls, 1, 'An inner style switch must re-evaluate layer visibility');
    flushPop(48);
    assert.ok(qsaCount > 0, 'Re-evaluation after an inner visibility switch must re-query composer layers');
    popDom.sandbox.document.querySelectorAll = origQsa;
    const ownedOverlay = makePopupEl('div', { attrs: { 'data-ob-owned': '' } });
    ownedOverlay.nodeType = 1;
    ownedOverlay.closest = (sel) => (sel.includes('[data-ob-owned]') ? ownedOverlay : null);
    rafCalls = 0;
    scopeObs.cb([mutation('style', ownedOverlay)]);
    assert.equal(rafCalls, 0, 'Runtime-owned overlay style writes must never feed back into a rescan loop');
    scopeObs.cb([mutation('hidden', slashOption)]);
    assert.equal(rafCalls, 1, 'An inner hidden switch must re-evaluate layer visibility');
    flushPop(64);

    // A layer's own style write must not feed back while it stays visible, but hiding through its own style must be honoured
    const selfLayer = makePopupEl('div', { attrs: { 'data-ob-composer-layer': 'option' } });
    selfLayer.nodeType = 1;
    selfLayer.closest = (sel) => (sel.includes('[data-ob-composer-layer]') ? selfLayer : null);
    rafCalls = 0;
    scopeObs.cb([mutation('style', selfLayer)]);
    assert.equal(rafCalls, 0, 'A visible layer writing its own inline style must never queue a rescan');
    const selfLayerRects = selfLayer.getClientRects;
    selfLayer.getClientRects = () => [];
    scopeObs.cb([mutation('style', selfLayer)]);
    assert.equal(rafCalls, 1, 'A layer hidden through its own inline style must be re-evaluated');
    selfLayer.getClientRects = selfLayerRects;
    flushPop(64);

    // L5: whitespace-only anchors get an explicit marker so the stylesheet can drop the fake opaque panel
    assert.equal(emptyTypeaheadAnchor.getAttribute('data-ob-layer-empty'), '1',
        'A content-less #typeahead-menu anchor must be tagged data-ob-layer-empty="1"');
    emptyTypeaheadAnchor.textContent = '\n   ';
    queuePopSync();
    assert.equal(emptyTypeaheadAnchor.getAttribute('data-ob-layer-empty'), '1',
        'Whitespace-only #typeahead-menu must keep the empty marker (CSS :empty does not match it)');
    emptyTypeaheadAnchor.appendChild(makePopupEl('div', { attrs: { role: 'option' }, textContent: '/plan' }));
    queuePopSync();
    assert.equal(emptyTypeaheadAnchor.hasAttribute('data-ob-layer-empty'), false,
        'The empty marker must be removed once the anchor gains content');

    // O1: optics is declared before unmark(), and unmark() invalidates the optics cache through forget()
    assert.ok(runtimeSrc.indexOf('let optics = null') > -1 &&
        runtimeSrc.indexOf('let optics = null') < runtimeSrc.indexOf('function unmark('),
        'optics must be declared before unmark() so the cache hook never depends on declaration order');
    assert.match(runtimeSrc, /optics\?\.forget\?\.\(node\)/, 'unmark() must invalidate the optics cache');
    assert.equal(pModel.getAttribute('data-ob-composer-control'), 'model',
        'Model picker must be tracked as a secondary optical vessel');
    popNow = 1000;
    for (const fn of (popDom.winListeners.pointermove || [])) fn({ clientX: 180, clientY: 310, target: pModel });
    for (let step = 0; step < 8; step++) { popNow += 16; flushPop(popNow); }
    const followedLx = pModel.style.getPropertyValue('--ob-lx');
    assert.ok(followedLx && followedLx !== '182.00px',
        'A pointer-following secondary vessel must deviate from the static 35% baseline');
    pModel.getClientRects = () => [];
    queuePopSync();
    assert.equal(pModel.style.getPropertyValue('--ob-lx'), '', 'unmark() must clear the inline optical variables');
    pModel.getClientRects = () => [{}];
    popNow = 5000;
    queuePopSync(popNow);
    flushPop(popNow);
    assert.equal(pModel.style.getPropertyValue('--ob-lx'), '182.00px',
        'unmark() -> optics.forget() must drop the cached location so a re-tracked vessel restarts from the static baseline');
    assert.equal(pModel.style.getPropertyValue('--ob-ly'), '0.00px');
    assert.match(pModel.style.getPropertyValue('--ob-sparkle-phase'), /deg$/,
        'A re-tracked vessel must rewrite all three inline optical variables');
}

// 5. Validate index.js patchMain(ctx) and getPreloadRuntime(ctx)
const themePlugin = require(path.join(PLUGIN_DIR, 'index.js'));
assert.match(themePlugin.getPreloadRuntime({ pluginConfig: {} }), /"showSwitcher":false/, 'index.js must default showSwitcher to false');
assert.match(themePlugin.getPreloadRuntime({ pluginConfig: { showSwitcher: true } }), /"showSwitcher":true/, 'index.js must allow opt-in showSwitcher: true');
assert.match(themePlugin.getPreloadRuntime({ pluginConfig: {} }), /"composerWeather":"frost-storm"/, 'index.js must default composerWeather to frost-storm');
assert.match(themePlugin.getPreloadRuntime({ pluginConfig: { composerWeather: 'snow' } }), /"composerWeather":"snow"/, 'index.js must allow composerWeather: snow');
assert.match(themePlugin.getPreloadRuntime({ pluginConfig: { composerWeather: 'off' } }), /"composerWeather":"off"/, 'index.js must allow composerWeather: off');
assert.match(themePlugin.getPreloadRuntime({ pluginConfig: {} }), /"locale":"zh-CN"/, 'index.js must default locale to zh-CN');
assert.match(themePlugin.getPreloadRuntime({ pluginConfig: {}, allConfigs: { 'i18n-zh': { locale: 'zh-TW' } } }), /"locale":"zh-TW"/, 'index.js must propagate zh-TW locale');
assert.match(themePlugin.getPreloadRuntime({ pluginConfig: {}, allConfigs: {}, cliFlags: { NO_I18N: true } }), /"locale":"en"/, 'index.js must propagate en locale when NO_I18N is true');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-theme-v2-'));
try {
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    const loadingFile = path.join(distDir, 'loadingOverlay.js');
    fs.writeFileSync(loadingFile, [
        '"use strict";',
        'function getLoadingHtml(foregroundColor, backgroundColor, controlsToken) {',
        '  const controls = controlsToken ? { style: ".window-controls{}", markup: "<div class=\\"window-controls\\"></div>" } : { style: "", markup: "" };',
        '  return `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>.logo{width:64px;}${controls.style}</style></head><body>${controls.markup}<svg class="logo" viewBox="0 0 180 180"><path d="M0 0"/></svg></body></html>`;',
        '}',
        'exports.getLoadingHtml = getLoadingHtml;'
    ].join('\n'), 'utf8');

    themePlugin.patchMain({ distDir, pluginConfig: { bootSplash: true } });
    checkSyntax(loadingFile);
    const patched = fs.readFileSync(loadingFile, 'utf8');
    assert.ok(patched.includes('ag-boot-halo'), 'Patched loadingOverlay.js must include ag-boot-halo');
    assert.ok(patched.includes('ag-orbit-outer') && patched.includes('ag-orbit-inner'), 'Must include dual orbit rings');
    assert.ok(patched.includes('${controls.markup}') && patched.includes('${controls.style}'), 'Must preserve window controls');
    assert.ok(!patched.includes('<script'), 'Must not inject <script> tags');
    assert.ok(!patched.includes('Loading Antigravity'), 'Must not inject Loading Antigravity text');

    // Idempotency check
    themePlugin.patchMain({ distDir, pluginConfig: { bootSplash: true } });
    assert.equal(fs.readFileSync(loadingFile, 'utf8'), patched, 'patchMain must be idempotent');

    // Evaluate patched getLoadingHtml output
    const mod = require(loadingFile);
    const html = mod.getLoadingHtml('#ffffff', '#090c10', 'tok123');
    assert.ok(html.includes('ag-boot-halo') && html.includes('window-controls'));
    assert.ok(!html.includes('<script') && !html.includes('Loading Antigravity'));
} finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('theme_studio_v2_regression: ALL PASSED');
