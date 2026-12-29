import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import * as asar from '@electron/asar';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(import.meta.dirname, '..');
const pluginLoader = require('../core/plugin_loader');
const injector = require('../core/injector');
const launcher = 'wallpaper-hub-launcher';
const moduleName = 'agWallpaperHubLauncher.js';
const channel = 'antigravity:open-wallpaper-hub';
const menuSource = 'const electron_1 = require("electron");\n' +
    'module.exports = function(menu) {\n    electron_1.Menu.setApplicationMenu(menu);\n};\n';
const styleId = 'antigravity-hub-launcher-style';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-hub-launcher-'));
const distDir = path.join(tmp, 'dist');

function syntaxCheck(file) {
    execFileSync(process.execPath, ['--check', file]);
}

function setup(dist, enable, settings = {}, cliFlags = {}, isV2 = true) {
    const manifests = pluginLoader.discoverPlugins(rootDir);
    const resolved = pluginLoader.resolvePlugins(rootDir, {
        enable, settings, disable: manifests.map(m => m.id).filter(id => !enable.includes(id))
    });
    const ctx = injector.buildContextBase({
        rootDir, distDir: dist, isV2, allConfigs: resolved.allConfigs, cliFlags,
        shared: { bakedWallpaper: { type: 'image', dataUrl: 'data:image/png;base64,AAAA', config: {} } }
    });
    return { active: resolved.active, ctx };
}

function testInjection() {
    const manifests = pluginLoader.discoverPlugins(rootDir);
    assert.deepEqual(manifests.map(item => item.id).sort(), [
        'devtools', 'fx-rain', 'i18n-zh', 'readability-control', 'theme-acrylic', 'theme-obsidian-blue',
        'theme-studio', 'wallpaper-engine', 'wallpaper-hub-launcher'
    ]);
    const manifest = manifests.find(item => item.id === launcher);
    assert.equal(manifest.layerOrder, 28);
    assert.equal(manifest.defaultEnabled, false);
    assert.equal(manifest.settingsSchema.port, undefined);
    assert.throws(() => pluginLoader.validatePluginConfig(manifest, { openMode: 'invalid' }), /must be one of/);

    for (const [locale, fileLabel, label] of [
        [null, '&File', 'Wallpaper Hub...'],
        ['zh-CN', '文件(&F)', '壁纸选择库...'],
        ['zh-TW', '檔案(&F)', '桌布選擇庫...']
    ]) {
        const { active, ctx } = setup(distDir, [launcher, ...(locale ? ['i18n-zh'] : [])],
            { 'i18n-zh': { locale } });
        const mainPath = path.join(distDir, 'main.js');
        const menuPath = path.join(distDir, 'menu.js');
        fs.writeFileSync(mainPath, '"use strict";\n');
        fs.writeFileSync(menuPath, menuSource);
        for (let i = 0; i < 2; i++) injector.runPatchMain(active, ctx);
        const main = fs.readFileSync(mainPath, 'utf8');
        const menu = fs.readFileSync(menuPath, 'utf8');
        assert.equal(main.split("require('./agWallpaperHubLauncher')").length, 2);
        assert.equal(menu.split('AG WALLPAPER HUB MENU START').length, 2);
        assert.equal(menu.includes('translateMenu(menu.items)'), Boolean(locale));
        for (const file of [mainPath, menuPath, path.join(distDir, moduleName)]) syntaxCheck(file);

        let calls = 0;
        let shouldThrow = false;
        let installed;
        const loggedErrors = [];
        const sandbox = {
            module: {},
            console: { error: (...args) => loggedErrors.push(args.join(' ')) },
            require(id) {
                if (id === 'electron') return {
                    Menu: { setApplicationMenu: menu => { installed = menu; } },
                    MenuItem: class { constructor(options) { Object.assign(this, options); } }
                };
                assert.equal(id, './agWallpaperHubLauncher');
                return {
                    openWallpaperHub: () => {
                        if (shouldThrow) throw new Error('simulated click failure');
                        return ++calls;
                    }
                };
            }
        };
        vm.runInNewContext(menu, sandbox);
        const unrelated = { label: 'View', submenu: { items: [] } };
        const submenu = { items: [], append(item) { this.items.push(item); } };
        const applicationMenu = { items: [unrelated, { label: fileLabel, submenu }] };
        sandbox.module.exports(applicationMenu);
        sandbox.module.exports(applicationMenu);
        assert.equal(installed, applicationMenu);
        assert.equal(unrelated.submenu.items.length, 0);
        assert.equal(submenu.items.length, 2);
        const [separator, entry] = submenu.items;
        assert.equal(separator.type, 'separator');
        assert.equal(entry.id, 'ag-open-wallpaper-hub');
        assert.equal(entry.label, label);
        assert.equal(entry.accelerator, 'CmdOrCtrl+Alt+W');
        assert.equal(entry.click(), 1);
        shouldThrow = true;
        assert.doesNotThrow(() => entry.click());
        assert.ok(loggedErrors.some(msg => msg.includes('Failed to open')));
    }

    const { active, ctx } = setup(distDir, ['theme-obsidian-blue', 'wallpaper-engine', 'theme-acrylic', launcher]);
    const styles = injector.collectStyles(active, ctx);
    assert.deepEqual(styles.map(({ id, layerOrder }) => [id, layerOrder]), [
        ['antigravity-dark-blue-theme', 10], ['antigravity-we-style', 15],
        ['antigravity-acrylic-theme', 20], [styleId, 28]
    ]);
    const payload = injector.buildPreloadPayload(active, ctx);
    for (const token of ['-webkit-app-region: no-drag', 'translate', 'notranslate', channel, 'DOMContentLoaded']) {
        assert.ok(payload.includes(token), token);
    }
    const preload = path.join(distDir, 'preload.js');
    fs.writeFileSync(preload, payload);
    syntaxCheck(preload);

    for (const options of [
        { settings: { showMenuItem: false }, button: true, menu: false },
        { settings: { showTopLeftButton: false }, button: false, menu: true },
        { flags: { NO_I18N: true }, button: true, menu: true }
    ]) {
        const { active, ctx } = setup(distDir, [launcher], { [launcher]: options.settings }, options.flags);
        const menuPath = path.join(distDir, 'menu.js');
        fs.writeFileSync(menuPath, Buffer.from(menuSource.replaceAll('\n', '\r\n')));
        const original = fs.readFileSync(menuPath);
        injector.runPatchMain(active, ctx);
        const menu = fs.readFileSync(menuPath);
        if (options.menu) assert.match(menu.toString(), /AG WALLPAPER HUB MENU START/);
        else assert.deepEqual(menu, original);
        const payload = injector.buildPreloadPayload(active, ctx);
        assert.equal(payload.includes(styleId), options.button);
        assert.equal(payload.includes(channel), options.button);
    }

    const rendererSrc = fs.readFileSync(path.join(rootDir, 'plugins', launcher, 'renderer.js'), 'utf8');
    assert.match(rendererSrc, /observer\.observe\(body,\s*\{\s*childList:\s*true,\s*subtree:\s*false\s*\}\)/);
    assert.doesNotMatch(rendererSrc, /observer\.observe\(body,\s*\{[^}]*subtree:\s*true/);
    assert.match(rendererSrc, /catch\s*\(\s*error\s*\)\s*\{[\s\S]*?console\.error\(/);

    const cssSrc = fs.readFileSync(path.join(rootDir, 'plugins', launcher, 'launcher.css'), 'utf8');
    assert.doesNotMatch(cssSrc, /^\s*(?:top|height):[^;]*!important/m);

    for (const file of ['index.js', 'main.js', 'renderer.js', 'start-hub.js']) {
        const src = fs.readFileSync(path.join(rootDir, 'plugins', launcher, file), 'utf8');
        assert.doesNotMatch(src, /(?:[A-Z]:\\|\/Users\/|\/home\/|shell:\s*true)/i);
    }
}

function testRendererPositioning() {
    const source = fs.readFileSync(path.join(rootDir, 'plugins', launcher, 'renderer.js'), 'utf8');
    function matchesSimple(el, sel) {
        sel = sel.trim();
        if (!sel || !el) return false;
        if (sel.includes(',')) return sel.split(',').some(s => matchesSimple(el, s));
        if (sel.startsWith('#')) return el.id === sel.slice(1);
        if (sel.startsWith('.')) return (el.className || '').split(/\s+/).includes(sel.slice(1));
        const tid = sel.match(/^\[data-testid="([^"]+)"\]$/);
        if (tid) return el.attrs['data-testid'] === tid[1];
        const tidContains = sel.match(/^\[data-testid\*="([^"]+)"\]$/);
        if (tidContains) return (el.attrs['data-testid'] || '').includes(tidContains[1]);
        const role = sel.match(/^\[role="([^"]+)"\]$/);
        if (role) return el.attrs.role === role[1];
        const attr = sel.match(/^\[([a-zA-Z0-9_-]+)\]$/);
        if (attr) return Object.prototype.hasOwnProperty.call(el.attrs, attr[1]);
        if (/^[a-z]+$/i.test(sel)) return el.tagName === sel.toUpperCase();
        return false;
    }

    function createDomEnv() {
        const makeEl = (tag, props = {}) => {
            const el = {
                tagName: tag.toUpperCase(),
                id: '',
                type: '',
                className: '',
                _textContent: undefined,
                title: '',
                disabled: false,
                isConnected: false,
                offsetWidth: 58,
                parentElement: null,
                children: [],
                attrs: {},
                dataset: {},
                style: {
                    setProperty(k, v) { this[k] = String(v); },
                    removeProperty(k) { delete this[k]; }
                },
                listeners: {},
                get textContent() {
                    if (this._textContent !== undefined) return this._textContent;
                    return this.children.map(c => c.textContent).join('');
                },
                set textContent(v) { this._textContent = v; },
                get nextSibling() {
                    if (!this.parentElement) return null;
                    const idx = this.parentElement.children.indexOf(this);
                    return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
                },
                get previousElementSibling() {
                    if (!this.parentElement) return null;
                    const idx = this.parentElement.children.indexOf(this);
                    return idx > 0 ? this.parentElement.children[idx - 1] : null;
                },
                setAttribute(k, v) { this.attrs[k] = String(v); },
                getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
                removeAttribute(k) { delete this.attrs[k]; },
                appendChild(child) {
                    if (child.parentElement) child.parentElement.removeChild(child);
                    child.parentElement = this;
                    this.children.push(child);
                    const setConn = (n, val) => { n.isConnected = val; n.children.forEach(c => setConn(c, val)); };
                    setConn(child, Boolean(this.isConnected));
                    return child;
                },
                insertBefore(child, ref) {
                    if (!ref) return this.appendChild(child);
                    if (child.parentElement) child.parentElement.removeChild(child);
                    const idx = this.children.indexOf(ref);
                    if (idx === -1) return this.appendChild(child);
                    child.parentElement = this;
                    this.children.splice(idx, 0, child);
                    const setConn = (n, val) => { n.isConnected = val; n.children.forEach(c => setConn(c, val)); };
                    setConn(child, Boolean(this.isConnected));
                    return child;
                },
                removeChild(child) {
                    const idx = this.children.indexOf(child);
                    if (idx >= 0) {
                        this.children.splice(idx, 1);
                        child.parentElement = null;
                        const setConn = (n) => { n.isConnected = false; n.children.forEach(setConn); };
                        setConn(child);
                    }
                    return child;
                },
                remove() {
                    if (this.parentElement) this.parentElement.removeChild(this);
                },
                contains(target) {
                    let cur = target;
                    while (cur) {
                        if (cur === this) return true;
                        cur = cur.parentElement;
                    }
                    return false;
                },
                matches(sel) { return matchesSimple(this, sel); },
                querySelector(sel) {
                    for (const child of this.children) {
                        if (matchesSimple(child, sel)) return child;
                        const nested = child.querySelector(sel);
                        if (nested) return nested;
                    }
                    return null;
                },
                querySelectorAll(sel) {
                    const out = [];
                    for (const child of this.children) {
                        if (matchesSimple(child, sel)) out.push(child);
                        out.push(...child.querySelectorAll(sel));
                    }
                    return out;
                },
                addEventListener(type, fn) { this.listeners[type] = fn; },
                getBoundingClientRect() { return this._rect || { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }; },
                getRootNode() { return this._root || null; },
                closest(sel) {
                    let cur = this;
                    while (cur) {
                        if (matchesSimple(cur, sel)) return cur;
                        cur = cur.parentElement;
                    }
                    return null;
                },
                ...props
            };
            return el;
        };
        return { makeEl };
    }

    function runInDom(menuItems, labels, buildCustomBody) {
        const { makeEl } = createDomEnv();
        const items = menuItems.map(item => makeEl('div', {
            textContent: item.text,
            _rect: item.rect,
            _computedStyle: { color: item.color || 'rgb(220, 226, 238)', fontSize: item.fontSize || '12px' },
            closest: sel => (sel.includes('title-menu-bar') ? menuBar : null)
        }));
        const menuBar = makeEl('div', { id: 'title-menu-bar', isConnected: true });
        const body = makeEl('body', { isConnected: true });
        if (buildCustomBody) buildCustomBody(makeEl, body);
        const document = {
            documentElement: makeEl('html'),
            body,
            createElement: tag => makeEl(tag),
            createElementNS: (_ns, tag) => makeEl(tag),
            getElementById: id => body.querySelector('#' + id),
            addEventListener() {},
            querySelector: sel => {
                const found = body.querySelector(sel);
                if (found) return found;
                return !buildCustomBody && sel.includes('title-menu-bar') ? menuBar : null;
            },
            querySelectorAll: sel => {
                const found = body.querySelectorAll(sel);
                if (found.length) return found;
                return !buildCustomBody && sel.includes('title-menu-bar-item') ? items : [];
            }
        };
        class MutationObserver { observe() {} disconnect() {} }
        class ResizeObserver { observe() {} disconnect() {} unobserve() {} }
        const intervals = new Map();
        let nextIntervalId = 1;
        const window = {
            innerWidth: 1280,
            addEventListener() {},
            getComputedStyle: el => el._computedStyle || { color: el._color, fontSize: el._fontSize }
        };
        window.top = window;
        const sandbox = {
            module: {},
            process,
            window,
            document,
            MutationObserver,
            ResizeObserver,
            requestAnimationFrame: fn => { fn(); return 1; },
            setTimeout: () => 0,
            clearTimeout() {},
            setInterval(fn, ms) {
                const id = nextIntervalId++;
                intervals.set(id, { fn, ms });
                return { id, unref() {} };
            },
            clearInterval(handle) {
                if (handle && typeof handle === 'object') intervals.delete(handle.id);
                else intervals.delete(handle);
            },
            require: id => {
                assert.equal(id, 'electron');
                return { ipcRenderer: { invoke: async () => ({ ok: true }) } };
            }
        };
        vm.runInNewContext(source, sandbox);
        sandbox.module.exports(labels, true);
        if (buildCustomBody) {
            return { button: body.querySelector('#ag-hub-launcher-btn'), body, makeEl, intervals };
        }
        return body.querySelector('#ag-hub-launcher-btn');
    }

    // 1. Native left-sidebar mount: placed right below 新建会话 / 自动化 / 插件 inside [data-testid="sidebar-navigation-items"]
    for (const [short, open] of [['壁纸', '打开壁纸选择库'], ['桌布', '開啟桌布選擇庫'], ['Wallpaper', 'Open Wallpaper Hub']]) {
        const navHolder = {};
        const { button: sidebarBtn } = runInDom([], { short, open, failure: 'fail' }, (makeEl, body) => {
            const shell = makeEl('div', { className: 'agy-inset-shell' });
            const sidebar = makeEl('aside', { className: 'bg-sidebar' });
            const nav = makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' }, _rect: { left: 12, right: 236, top: 64, bottom: 204, width: 224, height: 140 } });
            const addNavBtn = (text, testid, style) => {
                const btn = makeEl('button', {
                    textContent: text,
                    attrs: testid ? { 'data-testid': testid } : {},
                    _rect: { left: 20, right: 228, top: 70, bottom: 102, width: 208, height: 32 },
                    _computedStyle: style
                });
                const icon = makeEl('svg', { _rect: { left: 28, right: 44, top: 78, bottom: 94, width: 16, height: 16 } });
                btn.appendChild(icon);
                nav.appendChild(btn);
                return btn;
            };
            addNavBtn('新建会话', 'new-conversation-button', {
                color: 'rgb(255, 255, 255)', fontSize: '13px', fontWeight: '600',
                paddingLeft: '10px', paddingRight: '10px', columnGap: '8px', borderRadius: '10px'
            });
            addNavBtn('自动化', 'automations-button', {
                color: 'rgb(180, 188, 204)', fontSize: '13px', fontWeight: '500',
                paddingLeft: '10px', paddingRight: '10px', columnGap: '8px', borderRadius: '8px'
            });
            const pluginsBtn = addNavBtn('插件', 'plugins-button', {
                color: 'rgb(180, 188, 204)', fontSize: '13px', fontWeight: '500',
                paddingLeft: '10px', paddingRight: '10px', columnGap: '8px', borderRadius: '8px'
            });
            navHolder.nav = nav;
            navHolder.pluginsBtn = pluginsBtn;
            sidebar.appendChild(nav);
            shell.appendChild(sidebar);
            body.appendChild(shell);
        });
        assert.ok(sidebarBtn, `sidebar launcher button must mount for ${short}`);
        assert.equal(sidebarBtn.dataset.agLauncherMode, 'sidebar');
        assert.equal(sidebarBtn.parentElement, navHolder.nav, 'launcher must mount inside sidebar-navigation-items');
        assert.equal(sidebarBtn.previousElementSibling, navHolder.pluginsBtn, 'launcher must sit immediately after 插件');
        assert.equal(sidebarBtn.style['--ag-hub-height'], '32px');
        assert.equal(sidebarBtn.style['--ag-hub-fg'], 'rgb(180, 188, 204)', 'must clone neutral nav item color, not CTA color');
        assert.equal(sidebarBtn.style['--ag-hub-radius'], '8px');
        assert.equal(sidebarBtn.style['--ag-hub-icon-size'], '16px');
        assert.equal(sidebarBtn.children.find(c => c.className === 'ag-hub-launcher-label')?.textContent, short);
    }

    // 2. Sidebar fallback without data-testid="sidebar-navigation-items": still finds .bg-sidebar + 自动化/插件 stack
    {
        const navHolder = {};
        const { button: noTestIdBtn } = runInDom([], { short: '壁纸', open: '打开壁纸选择库', failure: 'fail' }, (makeEl, body) => {
            const sidebar = makeEl('div', { className: 'bg-sidebar' });
            const nav = makeEl('div', { _rect: { left: 12, right: 236, top: 64, bottom: 180, width: 224, height: 116 } });
            const autoBtn = makeEl('button', {
                textContent: '自动化',
                _rect: { left: 20, right: 228, top: 70, bottom: 102, width: 208, height: 32 },
                _computedStyle: { color: 'rgb(190, 196, 210)', fontSize: '13px', fontWeight: '500', paddingLeft: '12px', paddingRight: '12px', gap: '8px', borderRadius: '8px' }
            });
            const plugBtn = makeEl('button', {
                textContent: '插件',
                _rect: { left: 20, right: 228, top: 106, bottom: 138, width: 208, height: 32 },
                _computedStyle: { color: 'rgb(190, 196, 210)', fontSize: '13px', fontWeight: '500', paddingLeft: '12px', paddingRight: '12px', gap: '8px', borderRadius: '8px' }
            });
            nav.appendChild(autoBtn);
            nav.appendChild(plugBtn);
            sidebar.appendChild(nav);
            body.appendChild(sidebar);
            navHolder.nav = nav;
            navHolder.plugBtn = plugBtn;
        });
        assert.ok(noTestIdBtn);
        assert.equal(noTestIdBtn.dataset.agLauncherMode, 'sidebar');
        assert.equal(noTestIdBtn.parentElement, navHolder.nav);
        assert.equal(noTestIdBtn.previousElementSibling, navHolder.plugBtn);
    }

    // 3. Collapsed / delayed sidebar hydration: must NOT pop a floating topbar button while sidebar shell exists
    let delayedShell;
    const delayed = runInDom([], { short: '壁纸', open: '打开壁纸选择库', failure: 'fail' }, (makeEl, body) => {
        delayedShell = makeEl('div', { className: 'agy-inset-shell', _rect: { left: 0, right: 1280, top: 0, bottom: 800, width: 1280, height: 800 } });
        delayedShell.appendChild(makeEl('button', { attrs: { 'data-testid': 'sidebar-toggle' }, _rect: { left: 10, right: 34, top: 8, bottom: 32, width: 24, height: 24 } }));
        body.appendChild(delayedShell);
    });
    assert.equal(delayed.button, null, 'must wait for sidebar nav rather than flashing topbar button when sidebar is collapsed');
    assert.equal(Array.from(delayed.intervals.values())[0]?.ms, 500);
    {
        const sidebar = delayed.makeEl('aside', { className: 'bg-sidebar' });
        const nav = delayed.makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' }, _rect: { left: 12, right: 236, top: 64, bottom: 180, width: 224, height: 116 } });
        const plugBtn = delayed.makeEl('button', {
            textContent: '插件',
            _rect: { left: 20, right: 228, top: 106, bottom: 138, width: 208, height: 32 },
            _computedStyle: { color: 'rgb(180, 188, 204)', fontSize: '13px', fontWeight: '500', paddingLeft: '10px', paddingRight: '10px', gap: '8px', borderRadius: '8px' }
        });
        nav.appendChild(plugBtn);
        sidebar.appendChild(nav);
        delayedShell.appendChild(sidebar);
        Array.from(delayed.intervals.values())[0].fn();
        const mounted = delayed.body.querySelector('#ag-hub-launcher-btn');
        assert.ok(mounted, 'must mount once sidebar-navigation-items appears');
        assert.equal(mounted.dataset.agLauncherMode, 'sidebar');
        assert.equal(mounted.parentElement, nav);
        assert.equal(Array.from(delayed.intervals.values())[0]?.ms, 2500);

        // 4. Remount recovery: removing button must recover cleanly on next poll without duplicates
        mounted.remove();
        assert.equal(delayed.body.querySelector('#ag-hub-launcher-btn'), null);
        Array.from(delayed.intervals.values())[0].fn();
        assert.equal(delayed.body.querySelectorAll('#ag-hub-launcher-btn').length, 1);
    }

    // 4b. Exclude foreign [data-ob-owned] / #ag-weather-sidebar-btn even when plugins & automations are absent
    {
        const coexist = runInDom([], { short: '壁纸', open: '打开壁纸选择库', failure: '无法打开壁纸选择库。' }, (makeEl, body) => {
            const sidebar = makeEl('aside', { className: 'bg-sidebar' });
            const nav = makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' }, _rect: { left: 10, right: 220, top: 40, bottom: 200, width: 210, height: 160 } });
            const newChat = makeEl('button', { textContent: '新建会话', attrs: { 'data-testid': 'new-conversation-button' }, _rect: { left: 10, right: 220, top: 44, bottom: 76, width: 210, height: 32 }, _computedStyle: { color: 'rgb(240, 244, 248)', fontSize: '13px' } });
            const weatherBtn = makeEl('button', { id: 'ag-weather-sidebar-btn', textContent: '微气候', attrs: { 'data-ob-owned': '' }, _rect: { left: 10, right: 220, top: 80, bottom: 112, width: 210, height: 32 }, _computedStyle: { color: 'rgb(240, 244, 248)', fontSize: '13px' } });
            weatherBtn.hasAttribute = (k) => Object.prototype.hasOwnProperty.call(weatherBtn.attrs, k);
            nav.appendChild(newChat);
            nav.appendChild(weatherBtn);
            sidebar.appendChild(nav);
            body.appendChild(sidebar);
        });
        const nav = coexist.body.querySelector('[data-testid="sidebar-navigation-items"]');
        assert.equal(coexist.button.dataset.agLauncherMode, 'sidebar');
        assert.equal(nav.children.indexOf(coexist.button), 1, 'launcher must anchor before #ag-weather-sidebar-btn when plugins/automations are absent');
        assert.equal(nav.children[2].id, 'ag-weather-sidebar-btn', 'weather control must remain after launcher button without observer ping-pong');
    }

    // 5. Legacy non-sidebar topbar fallback: only when NO sidebar shell is present
    const topbarBtn = runInDom([
        { text: '文件', rect: { left: 90, right: 126, top: 4, bottom: 28, width: 36, height: 24 } },
        { text: '窗口', rect: { left: 170, right: 206, top: 4, bottom: 28, width: 36, height: 24 } },
        { text: '帮助', rect: { left: 210, right: 246, top: 4, bottom: 28, width: 36, height: 24 } }
    ], { short: '壁纸', open: '打开壁纸选择库', failure: '无法打开壁纸选择库。' });
    assert.ok(topbarBtn, 'legacy topbar launcher button must still mount when no sidebar shell exists');
    assert.equal(topbarBtn.dataset.agLauncherMode, 'topbar');
    assert.equal(topbarBtn.style.left, '254px', 'legacy topbar fallback must anchor after 帮助 so it never covers 帮助');
    assert.equal(topbarBtn.style.top, '4px');
    assert.equal(topbarBtn.style.height, '24px');
}

async function testMainProcess() {
    const hubDir = path.join(tmp, 'hub');
    const hubSession = require('../core/hub_session.js');
    const key = require('node:crypto').randomBytes(32);
    const serverAuth = hubSession.createHubAuth(key);
    const validConfig = JSON.stringify({ enabled: true, workshopId: '123', opacity: 0.68, blur: 0 });
    fs.mkdirSync(hubDir);
    fs.writeFileSync(path.join(hubDir, 'hub.js'), 'original hub asset');
    const script = path.join(hubDir, 'wallpaper_hub_server.js');
    const starter = path.join(hubDir, 'plugins', launcher, 'start-hub.js');
    fs.mkdirSync(path.dirname(starter), { recursive: true });
    fs.writeFileSync(starter, '');
    let stalledProbes = 0;
    let state = 'offline';
    const server = http.createServer((req, res) => {
        if (state === 'starting') {
            stalledProbes++;
            req.once('close', () => { state = 'ready'; });
            return;
        }
        if (state === 'foreign') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(validConfig);
            return;
        }
        const requestOrigin = 'http://' + req.headers.host;
        const nonce = req.headers['x-hub-nonce'];
        const response = req.url === '/_hub/challenge'
            ? serverAuth.challenge(requestOrigin, nonce)
            : serverAuth.launch(requestOrigin, nonce, Number(req.headers['x-hub-expires']), req.headers['x-hub-proof'],
                req.headers['x-hub-installation']);
        res.writeHead(response ? 200 : 401, { 'content-type': 'application/json' });
        res.end(JSON.stringify(response));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const hubOrigin = 'http://127.0.0.1:' + server.address().port;
    const runtimeDirectory = path.join(tmp, 'launcher-profile');
    fs.mkdirSync(path.join(runtimeDirectory, 'hub'), { recursive: true, mode: 0o700 });
    const mockedSession = {
        ...hubSession,
        createBrowserLaunchDocument: (origin, ticket) => hubSession.createBrowserLaunchDocument(origin, ticket, runtimeDirectory),
        clearBrowserLaunchDocuments: ticket => hubSession.clearBrowserLaunchDocuments(ticket, runtimeDirectory),
        loadHubKey: () => key,
        requestHubTicket(origin, identity, deadline, scope) {
            assert.equal(origin, hubOrigin);
            assert.equal(scope, 'a'.repeat(64));
            if (state === 'offline') return Promise.resolve({ status: 'offline' });
            return hubSession.requestHubTicket(origin, identity, deadline, scope);
        }
    };
    const isLaunchUrl = target => {
        const full = new URL(target);
        return full.origin === hubOrigin && full.pathname === '/candidates/b-select.html' &&
            full.search === '' && /^#launch=[a-f0-9]{64}$/.test(full.hash);
    };
    const isLaunchFile = target => {
        assert.equal(path.dirname(target), path.join(runtimeDirectory, 'hub', 'launch'));
        let launched;
        const document = fs.readFileSync(target, 'utf8');
        vm.runInNewContext(/<script>([\s\S]*)<\/script>/.exec(document)[1], {
            location: { replace: url => { launched = url; } }
        });
        assert.equal(target.includes(new URL(launched).hash.slice('#launch='.length)), false);
        return isLaunchUrl(launched);
    };
    let handler;
    let spawnCount = 0;
    let spawnError = false;
    let spawnExitCode = 0;
    let spawnStderr = '';
    let spawnStartsHub = true;
    const opened = [];
    const dialogs = [];
    const windows = [];
    const loggedErrors = [];
    class BrowserWindow extends EventEmitter {
        constructor(options) {
            super();
            this.options = options;
            this.webContents = new EventEmitter();
            this.webContents.setWindowOpenHandler = fn => { this.openHandler = fn; };
            windows.push(this);
        }
        isDestroyed() { return false; }
        isMinimized() { return true; }
        restore() { this.restored = true; }
        focus() { this.focused = true; }
        async loadURL(url) { this.url = url; }
    }
    const electron = {
        BrowserWindow,
        ipcMain: { handle(name, fn) { assert.equal(name, channel); handler = fn; } },
        shell: { async openPath(file) { opened.push(file); return ''; } },
        dialog: { async showMessageBox(options) { dialogs.push(options); } }
    };
    function register(openMode) {
        const source = fs.readFileSync(path.join(rootDir, 'plugins', launcher, 'main.js'), 'utf8');
        const sandbox = {
            module: {}, process: { ...process, getuid: () => 1000 }, Buffer, AbortSignal, URL,
            console: { error: (...args) => loggedErrors.push(args.join(' ')), log() {}, warn() {} },
            require(id) {
                if (id === 'electron') return electron;
                if (id === 'node:child_process') return {
                    spawn(command, [entry], options) {
                        spawnCount++;
                        assert.equal(command, process.execPath);
                        assert.equal(entry, process.platform === 'win32' ? starter : script);
                        assert.equal(options.cwd, hubDir);
                        assert.equal(options.shell, false);
                        assert.equal(options.windowsHide, true);
                        if (process.platform === 'win32') {
                            assert.deepEqual(Array.from(options.stdio), ['ignore', 'ignore', 'pipe']);
                        } else assert.equal(options.stdio, 'ignore');
                        assert.equal(options.detached, process.platform !== 'win32');
                        const child = new EventEmitter();
                        child.stderr = new EventEmitter();
                        child.unref = () => {};
                        queueMicrotask(() => {
                            if (spawnError) child.emit('error', new Error('test spawn failure'));
                            else if (spawnExitCode !== 0 && process.platform === 'win32') {
                                if (spawnStderr) child.stderr.emit('data', Buffer.from(spawnStderr));
                                child.emit('close', spawnExitCode);
                            } else {
                                if (spawnStartsHub) state = 'starting';
                                child.emit(process.platform === 'win32' ? 'close' : 'spawn', 0);
                            }
                        });
                        return child;
                    }
                };
                return require(id);
            }
        };
        vm.runInNewContext(source, sandbox);
        const runtime = { launcher: { hubDir, nodeExec: process.execPath } };
        return sandbox.module.exports({ openMode, hubOrigin }, mockedSession, {
            createWallpaperState: () => ({ readInstallation: () => runtime }), installationKey: () => 'a'.repeat(64)
        });
    }

    try {
        const { openWallpaperHub } = register('browser');
        const senderFrame = {};
        const event = { senderFrame, sender: { mainFrame: senderFrame } };
        assert.equal(handler(event, hubOrigin).error, 'invalid_invocation');
        assert.equal(handler({ ...event, senderFrame: {} }).error, 'invalid_invocation');
        const missing = await handler(event);
        assert.equal(missing.error, 'hub_script_missing');
        assert.equal(missing.message, dialogs.at(-1).message);
        fs.writeFileSync(script, '');
        const first = handler(event);
        assert.equal(openWallpaperHub(), first);
        const firstResult = await first;
        assert.equal(firstResult.ok, true);
        assert.equal(firstResult.url, hubOrigin);
        assert.equal(stalledProbes, 1, 'startup must recover from a probe deadline');
        assert.equal((await handler(event)).ok, true);
        assert.equal(spawnCount, 1);
        assert.equal(opened.length, 2);
        assert.ok(opened.every(isLaunchFile));
        assert.ok(opened[0] !== opened[1]);

        // Initial probe returning pending must retry and recover to ready
        state = 'starting';
        assert.equal((await handler(event)).ok, true);
        assert.equal(stalledProbes, 2, 'initial pending probe must retry and recover');

        // Running Hub opens even if local hub.js differs and wallpaper_hub_server.js is absent
        fs.writeFileSync(path.join(hubDir, 'hub.js'), 'modified local asset');
        fs.rmSync(script, { force: true });
        state = 'ready';
        assert.equal((await handler(event)).ok, true);
        fs.writeFileSync(script, '');

        state = 'foreign';
        assert.equal((await handler(event)).error, 'hub_port_in_use');
        assert.equal(opened.length, 4, 'The matching public JSON must not open a window');
        assert.equal(spawnCount, 1);
        state = 'offline';
        spawnError = true;
        assert.equal((await handler(event)).error, 'hub_start_failed');
        spawnError = false;
        if (process.platform === 'win32') {
            spawnExitCode = 42;
            spawnStderr = 'C:\\secret\\path\\leak.js failed';
            assert.equal((await handler(event)).error, 'hub_start_failed');
            assert.ok(loggedErrors.some(line => line.includes('STARTER_EXIT_42')));
            assert.ok(!loggedErrors.some(line => line.includes('C:\\secret\\path')));
            spawnExitCode = 1;
            spawnStderr = 'SPAWN_FAILED';
            assert.equal((await handler(event)).error, 'hub_start_failed');
            assert.ok(loggedErrors.some(line => line.includes('STARTER_EXIT_1:SPAWN_FAILED')));
            spawnExitCode = 0;
            spawnStderr = '';
        }
        spawnStartsHub = false;
        assert.equal((await handler(event)).error, 'hub_start_timeout');
        assert.equal(opened.length, 4);
        assert.ok(opened.every(isLaunchFile));

        state = 'ready';
        register('window');
        assert.equal((await handler(event)).mode, 'window');
        assert.equal((await handler(event)).url, hubOrigin);
        assert.equal(windows.length, 1);
        const [win] = windows;
        assert.ok(isLaunchUrl(win.url));
        assert.equal(win.restored && win.focused, true);
        assert.equal(win.options.webPreferences.sandbox, true);
        assert.equal(win.options.webPreferences.contextIsolation, true);
        assert.equal(win.options.webPreferences.nodeIntegration, false);
        for (const type of ['will-navigate', 'will-redirect']) {
            for (const [url, allowed] of [
                [hubOrigin + '/?view=hub', true], [hubOrigin.replace('127.0.0.1', 'localhost') + '/', false],
                ['http://localhost:3211/', false], ['https://example.invalid/', false]
            ]) {
                let denied = false;
                win.webContents.emit(type, { url, preventDefault() { denied = true; } });
                assert.equal(denied, !allowed);
            }
        }
        for (const allowedUrl of [hubOrigin + '/', hubOrigin + '/?view=hub']) {
            const res = win.openHandler({ url: allowedUrl });
            assert.equal(res.action, 'allow');
            assert.equal(res.overrideBrowserWindowOptions.webPreferences.sandbox, true);
            assert.equal(res.overrideBrowserWindowOptions.webPreferences.contextIsolation, true);
            assert.equal(res.overrideBrowserWindowOptions.webPreferences.nodeIntegration, false);
        }
        assert.equal(win.openHandler({ url: 'https://example.invalid/' }).action, 'deny');
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
}

async function testCli() {
    const toolkit = path.join(tmp, 'toolkit');
    fs.mkdirSync(toolkit);
    for (const rel of ['core', 'plugins', 'dicts', 'dicts_tw', 'theme-acrylic.css', 'localization_engine.js',
        'asar_transaction.mjs', 'package-lock.json', 'plugins.config.example.json']) {
        fs.cpSync(path.join(rootDir, rel), path.join(toolkit, rel), { recursive: true });
    }
    fs.symlinkSync(path.join(rootDir, 'node_modules'),
        path.join(toolkit, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    const shim = path.join(tmp, 'host.cjs');
    fs.writeFileSync(shim, [
        'const host = require(' + JSON.stringify(path.join(toolkit, 'core', 'host_env.js')) + ');',
        'host.checkIfAppIsRunning = () => false;',
        'host.closeAntigravityProcesses = () => { throw new Error("Unexpected process close"); };',
        'host.cleanElectronCache = () => {};',
        'host.resignAppOnMac = () => {};'
    ].join('\n'));
    fs.writeFileSync(path.join(toolkit, 'wallpaper_engine_reader.js'), 'exports.getActiveWallpaper = () => null;\n');
    const original = path.join(tmp, 'original');
    const sourceDist = path.join(original, 'dist');
    fs.mkdirSync(sourceDist, { recursive: true });
    fs.writeFileSync(path.join(original, 'package.json'), '{"name":"antigravity","version":"2.34.0"}');
    for (const rel of ['main.js', 'preload.js']) fs.writeFileSync(path.join(sourceDist, rel), '"use strict";\n');
    fs.writeFileSync(path.join(sourceDist, 'menu.js'), menuSource);
    const baseline = path.join(tmp, 'baseline.asar');
    await asar.createPackage(original, baseline);
    const userConfig = path.join(toolkit, 'plugins.config.json');
    const runCli = (installDir, args) => execFileSync(process.execPath,
        ['--require', shim, path.join(toolkit, 'localization_engine.js'),
            '--install-dir', installDir, '--confirm-unverified-baseline', ...args],
        { cwd: toolkit, env: { ...process.env, AG_BASELINE_STORE: path.join(tmp, 'store'),
            HOME: tmp, USERPROFILE: tmp, LOCALAPPDATA: tmp } }
    );

    const parseInjectedConfig = launcherMain => {
        const match = launcherMain.match(/\)\(([\s\S]*), require\('\.\/agWallpaperHubSession'\), require\('\.\/agWallpaperState'\)\);\s*$/);
        assert.ok(match, 'agWallpaperHubLauncher.js must load the packaged Hub session implementation.');
        return JSON.parse(match[1]);
    };

    for (const [args, configMode, button, menuItem, expectedMenuLabel, localeMode] of [
        [['--wallpaper'], undefined, true, true, '壁纸选择库...', 'zh-CN'],
        [['--wallpaper', '--only-skin'], undefined, true, true, 'Wallpaper Hub...', 'en'],
        [['--tw', '--wallpaper'], undefined, true, true, '桌布選擇庫...', 'zh-TW'],
        [['--wallpaper', '--only-skin', '--disable', launcher], undefined, false, false, null, null],
        [['--wallpaper'], 'example', true, true, '壁纸选择库...', 'zh-CN'],
        [['--wallpaper', '--disable', launcher], 'example', false, false, null, null],
        [['--wallpaper', '--enable', launcher], false, true, true, '壁纸选择库...', 'zh-CN'],
        [['--wallpaper', '--disable', launcher], true, false, false, null, null],
        [[], true, true, true, '壁纸选择库...', 'zh-CN']
    ]) {
        if (configMode === undefined) fs.rmSync(userConfig, { force: true });
        else if (configMode === 'example') fs.copyFileSync(path.join(toolkit, 'plugins.config.example.json'), userConfig);
        else fs.writeFileSync(userConfig, JSON.stringify({ enabled: { [launcher]: configMode } }));
        const app = fs.mkdtempSync(path.join(tmp, 'install-'));
        const resources = path.join(app, 'resources');
        fs.mkdirSync(resources);
        const appAsar = path.join(resources, 'app.asar');
        fs.copyFileSync(baseline, appAsar);
        runCli(app, args);
        const hasModule = asar.listPackage(appAsar).some(entry => entry.endsWith('/' + moduleName) ||
            entry.endsWith('\\' + moduleName));
        assert.equal(hasModule, button);
        const sessionModule = asar.listPackage(appAsar).some(entry => /[/\\]agWallpaperHubSession\.js$/.test(entry));
        assert.equal(sessionModule, button || args.includes('--wallpaper'));
        if (sessionModule) {
            assert.deepEqual(asar.extractFile(appAsar, 'dist/agWallpaperHubSession.js'),
                fs.readFileSync(path.join(toolkit, 'core', 'hub_session.js')));
        }
        const preload = asar.extractFile(appAsar, 'dist/preload.js').toString();
        const menu = asar.extractFile(appAsar, 'dist/menu.js').toString();
        assert.equal(preload.includes(styleId), button);
        assert.equal(menu.includes('AG WALLPAPER HUB MENU START'), menuItem);
        if (expectedMenuLabel) assert.ok(menu.includes(expectedMenuLabel), expectedMenuLabel);
        if (localeMode) {
            const launcherMain = asar.extractFile(appAsar, 'dist/' + moduleName).toString();
            const injectedConfig = parseInjectedConfig(launcherMain);
            const serialized = JSON.stringify(injectedConfig);
            if (localeMode === 'en') {
                assert.ok(preload.includes('"short":"Wallpaper"'), 'en preload must include short Wallpaper label');
                assert.ok(preload.includes('Open Wallpaper Hub'), 'en preload must include Open Wallpaper Hub');
                assert.ok(preload.includes('Could not open Wallpaper Hub.'), 'en preload must include English failure');
                assert.ok(!preload.includes('壁纸选择库'), 'en preload must not include zh-CN label');
                assert.ok(!preload.includes('桌布選擇庫'), 'en preload must not include zh-TW label');
                assert.equal(injectedConfig.title, 'Antigravity Wallpaper Hub');
                assert.equal(injectedConfig.messages.hubPortInUse, 'The service on port 3210 could not be verified as Antigravity Wallpaper Hub.');
                assert.doesNotMatch(serialized, /[\u4e00-\u9fff]/);
            } else if (localeMode === 'zh-CN') {
                assert.ok(preload.includes('"short":"壁纸"'), 'zh-CN preload must include short 壁纸 label');
                assert.equal(injectedConfig.title, 'Antigravity 壁纸选择库');
                assert.ok(injectedConfig.messages.hubScriptMissing.includes('壁纸选择库'));
            } else if (localeMode === 'zh-TW') {
                assert.ok(preload.includes('"short":"桌布"'), 'zh-TW preload must include short 桌布 label');
                assert.ok(preload.includes('開啟桌布選擇庫'), 'zh-TW preload must include 開啟桌布選擇庫');
                assert.ok(preload.includes('無法開啟桌布選擇庫。'), 'zh-TW preload must include 無法開啟桌布選擇庫。');
                assert.ok(!preload.includes('"short":"壁纸"'), 'zh-TW preload must not include simplified 壁纸');
                assert.equal(injectedConfig.title, 'Antigravity 桌布選擇庫');
                assert.ok(!serialized.includes('壁纸'), 'zh-TW config must not contain simplified 壁纸');
                assert.ok(!serialized.includes('文件'), 'zh-TW config must not contain simplified 文件');
            }
        }
        if (args.includes('--only-skin') && !menuItem) assert.equal(menu, menuSource);
    }

    // Broken plugins.config.json must throw explicitly instead of falling back silently
    fs.writeFileSync(userConfig, '{ broken json');
    assert.throws(() => pluginLoader.resolvePlugins(toolkit, {}), /Invalid plugins\.config\.json/);
    fs.rmSync(userConfig, { force: true });

    const legacy = path.join(tmp, 'legacy');
    const out = path.join(legacy, 'resources', 'app', 'out');
    const workbench = path.join(out, 'vs', 'code', 'electron-browser', 'workbench');
    fs.mkdirSync(workbench, { recursive: true });
    const html = path.join(workbench, 'workbench.html');
    fs.writeFileSync(html, '<body></body>');
    runCli(legacy, ['--wallpaper', '--enable', launcher]);
    assert.match(fs.readFileSync(html, 'utf8'), /ag_agent_hanhua\.js/);
    const generated = path.join(out, 'ag_agent_hanhua.js');
    assert.ok(!fs.readFileSync(generated, 'utf8').includes(channel));
    syntaxCheck(generated);
}

function testLabelAlignment() {
    const { LAUNCHER_LABELS, launcherLocale } = require('../plugins/wallpaper-hub-launcher/labels.js');
    const shape = value => Object.entries(value).map(([key, item]) =>
        typeof item === 'object' ? key + '{' + shape(item) + '}' : key).sort().join(',');
    assert.deepEqual(Object.keys(LAUNCHER_LABELS), ['zh-CN', 'zh-TW', 'en']);
    for (const locale of ['zh-TW', 'en']) {
        assert.equal(shape(LAUNCHER_LABELS[locale]), shape(LAUNCHER_LABELS['zh-CN']), locale + ' launcher labels must match zh-CN keys');
    }
    assert.doesNotMatch(JSON.stringify(LAUNCHER_LABELS.en), /[㐀-鿿]/);
    assert.doesNotMatch(JSON.stringify(LAUNCHER_LABELS['zh-TW']), /[壁纸选择库启动开关闭读端口]/, 'zh-TW labels must use Traditional characters');
    assert.equal(launcherLocale({ allConfigs: { 'i18n-zh': { locale: 'zh-TW' } } }), 'zh-TW');
    assert.equal(launcherLocale({ allConfigs: {} }), 'en');
}

try {
    fs.mkdirSync(distDir);
    testLabelAlignment();
    testInjection();
    testRendererPositioning();
    await testMainProcess();
    await testCli();
    console.log('Wallpaper Hub launcher regression: PASS');
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
