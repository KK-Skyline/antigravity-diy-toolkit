// Wallpaper Hub trilingual gate: aligned dictionaries, no unregistered CJK literals, template defaults match zh-CN.
// 壁纸选择库三语门禁：词典对齐、没有未登记的中文字面量、模板默认文案与简中词典一致。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const {
    HUB_LOCALES, HUB_LOCALE_IDS, normalizeHubLocale, resolveHubLocale, formatHubMessage
} = require(path.join(root, 'hub_i18n.js'));

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const failures = [];
const fail = message => failures.push(message);

// 1. Dictionaries: same keys, same placeholders, no empty strings.
// 1. 词典：key 一致、占位符一致、没有空串。
assert.deepEqual(HUB_LOCALE_IDS, ['zh-CN', 'zh-TW', 'en']);
const baseKeys = Object.keys(HUB_LOCALES['zh-CN']).sort();
const placeholders = text => (text.match(/\{\w+\}/g) || []).sort().join(',');
for (const locale of HUB_LOCALE_IDS) {
    const table = HUB_LOCALES[locale];
    const keys = Object.keys(table).sort();
    for (const key of baseKeys) if (!keys.includes(key)) fail(`${locale} is missing ${key}`);
    for (const key of keys) if (!baseKeys.includes(key)) fail(`${locale} has extra key ${key}`);
    for (const key of keys) {
        if (typeof table[key] !== 'string' || !table[key].trim()) fail(`${locale}.${key} is empty`);
        else if (HUB_LOCALES['zh-CN'][key] !== undefined && placeholders(table[key]) !== placeholders(HUB_LOCALES['zh-CN'][key])) {
            fail(`${locale}.${key} placeholders differ from zh-CN`);
        }
    }
    if (locale === 'en') {
        for (const key of keys) if (CJK.test(table[key])) fail(`en.${key} contains CJK text`);
    }
}
// Traditional strings must not fall back to the Simplified text where the two scripts differ.
// 繁中在简繁写法不同的地方不能直接沿用简中原文。
const simplifiedOnly = /[库纸选择应设锁启动画视频页网态调对饱边恢复数据载显关闭开]/;
for (const key of baseKeys) {
    if (simplifiedOnly.test(HUB_LOCALES['zh-TW'][key])) fail(`zh-TW.${key} still contains Simplified characters`);
}

// 2. Locale resolution order: manual choice, install locale, browser languages, then English.
// 2. 语言推导顺序：手动选择、安装语言、浏览器语言，最后英文。
assert.equal(normalizeHubLocale('zh-Hant-TW'), 'zh-TW');
assert.equal(normalizeHubLocale('zh_HK'), 'zh-TW');
assert.equal(normalizeHubLocale('zh-Hans-CN'), 'zh-CN');
assert.equal(normalizeHubLocale('zh'), 'zh-CN');
assert.equal(normalizeHubLocale('en-GB'), 'en');
assert.equal(normalizeHubLocale('ja-JP'), '');
assert.equal(normalizeHubLocale(null), '');
assert.equal(resolveHubLocale({ stored: 'en', install: 'zh-TW', languages: ['zh-CN'] }), 'en');
assert.equal(resolveHubLocale({ stored: 'bogus', install: 'zh-TW', languages: ['zh-CN'] }), 'zh-TW');
assert.equal(resolveHubLocale({ stored: null, install: '', languages: ['ja-JP', 'zh-HK'] }), 'zh-TW');
assert.equal(resolveHubLocale({ languages: ['fr-FR'] }), 'en');
assert.equal(resolveHubLocale(), 'en');
assert.equal(formatHubMessage('{count} / {missing}', { count: 3 }), '3 / {missing}');

// 3. Server template: every translatable node is registered and its default equals zh-CN.
// 3. 服务端模板：可翻译节点都已登记，且默认文案等于简中词典。
const serverSource = fs.readFileSync(path.join(root, 'wallpaper_hub_server.js'), 'utf8');
const template = serverSource.match(/function renderDashboardHtml\([^)]*\) \{\s*return `([\s\S]*?<\/html>)`;/)?.[1];
assert.ok(template, 'renderDashboardHtml template not found');
assert.match(serverSource, /HUB_STATIC_FILES = new Set\(\[[^\]]*'\/hub_i18n\.js'[^\]]*'\/hub_i18n\.css'|HUB_STATIC_FILES = new Set\(\[[^\]]*'\/hub_i18n\.css'[^\]]*'\/hub_i18n\.js'/);
assert.match(template, /data-install-locale="\$\{HUB_UI_LOCALES\.has\(installLocale\) \? installLocale : ''\}"/,
    'install locale must be limited to the fixed locale ids');
assert.ok(template.indexOf('src="/hub_i18n.js"') < template.indexOf('src="/hub.js"'), 'hub_i18n.js must load before hub.js');

const usedKeys = new Set();
const useKey = (key, where) => {
    usedKeys.add(key);
    if (!Object.prototype.hasOwnProperty.call(HUB_LOCALES['zh-CN'], key)) fail(`${where} uses unknown key ${key}`);
};
const attr = (tag, name) => tag.match(new RegExp('\\s' + name + '="([^"]*)"'))?.[1];
const tokens = template.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '').split(/(<[^>]+>)/);
const nativeLanguageNames = new Set(['简', '繁', 'EN']);
for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];
    if (!token.startsWith('<')) {
        if (CJK.test(token)) fail(`template text is not registered: ${token.trim().slice(0, 60)}`);
        continue;
    }
    const textKey = attr(token, 'data-i18n');
    if (textKey) {
        useKey(textKey, 'template');
        const text = (tokens[i + 1] || '').trim();
        if (text !== HUB_LOCALES['zh-CN'][textKey]) fail(`template default for ${textKey} is "${text}", expected zh-CN text`);
        if (!/^<\//.test(tokens[i + 2] || '')) fail(`element with data-i18n="${textKey}" must contain plain text only`);
        tokens[i + 1] = '';
    }
    if (attr(token, 'data-lang')) {
        if (!nativeLanguageNames.has((tokens[i + 1] || '').trim())) fail('language switcher labels must stay native names');
        tokens[i + 1] = '';
    }
    for (const name of ['placeholder', 'title', 'aria-label']) {
        const key = attr(token, 'data-i18n-' + name);
        if (!key) continue;
        useKey(key, 'template');
        const value = attr(token, name);
        if (value !== HUB_LOCALES['zh-CN'][key]) fail(`template ${name} for ${key} must default to the zh-CN text`);
        token = token.replace(new RegExp('\\s' + name + '="[^"]*"'), '');
    }
    if (CJK.test(token)) fail(`template attribute is not registered: ${token.slice(0, 80)}`);
}
for (const name of ['placeholder', 'title', 'aria-label']) {
    for (const tag of template.match(new RegExp('<[^>]*\\s' + name + '="[^"]*"[^>]*>', 'g')) || []) {
        if (CJK.test(attr(tag, name)) && !attr(tag, 'data-i18n-' + name)) fail(`${name} without data-i18n-${name}: ${tag.slice(0, 80)}`);
    }
}

// 4. Client script: no CJK outside comments; every literal key exists.
// 4. 前端脚本：注释之外没有中文；所有字面量 key 都存在。
const hubSource = fs.readFileSync(path.join(root, 'hub.js'), 'utf8');
for (const file of ['hub.js', 'hub_i18n.js']) {
    try { new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file }); }
    catch (error) { fail(`${file} does not parse: ${error.message}`); }
}
const hubCode = hubSource
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map(line => line.replace(/(^|[^:'"\\])\/\/.*$/, '$1'))
    .join('\n');
hubCode.split('\n').forEach((line, index) => {
    if (CJK.test(line)) fail(`hub.js line ${index + 1} has an unregistered literal: ${line.trim().slice(0, 80)}`);
});
const keyPrefixes = [...new Set(baseKeys.map(key => key.split('.')[0]))].join('|');
for (const [, key] of hubCode.matchAll(/data-i18n="([\w.]+)"/g)) useKey(key, 'hub.js');
for (const [, key] of hubCode.matchAll(new RegExp(`['"]((?:${keyPrefixes})\\.[\\w.]+)['"]`, 'g'))) useKey(key, 'hub.js');

for (const file of ['b-select.js', 'shared/kit.js']) {
    const source = fs.readFileSync(path.join(root, 'design/hub-redesign', file), 'utf8');
    for (const [, key] of source.matchAll(/\bt\('([\w.]+)'/g)) useKey(key, file);
}

// Server error codes are mapped by prefix, so only error.* may look unused.
// 服务端错误按 code 前缀映射，只有 error.* 允许看起来未被引用。
for (const key of baseKeys) {
    if (!usedKeys.has(key) && !key.startsWith('error.')) fail(`unused key ${key}`);
}
// Only codes that carry user-facing text reach the page; bare protocol codes do not.
// 只有带用户文案的 code 会到达页面；纯协议码不会。
for (const [, code] of serverSource.matchAll(/code: '([A-Z_]+)', error:/g)) {
    if (!Object.prototype.hasOwnProperty.call(HUB_LOCALES['zh-CN'], 'error.' + code)) fail(`server code ${code} has no error.${code} translation`);
}

// 5. CLI help: three locales document the same flags, and every documented flag is one the installer reads.
// 5. CLI 帮助：三种语言列出的参数一致，且都是安装器真实读取的参数。
const { CLI_HELP, resolveCliLocale } = require(path.join(root, 'core', 'cli_help.js'));
const flagsIn = text => [...new Set(text.match(/(?<![\w-])--[a-z][a-z0-9-]*/g))].sort().join(' ');
assert.deepEqual(Object.keys(CLI_HELP), ['zh-CN', 'zh-TW', 'en']);
for (const locale of ['zh-TW', 'en']) {
    if (flagsIn(CLI_HELP[locale]) !== flagsIn(CLI_HELP['zh-CN'])) fail(`CLI help ${locale} documents different flags than zh-CN`);
}
if (CJK.test(CLI_HELP.en)) fail('English CLI help contains CJK text');
if (simplifiedOnly.test(CLI_HELP['zh-TW'])) fail('zh-TW CLI help still contains Simplified characters');
const engineSource = fs.readFileSync(path.join(root, 'localization_engine.js'), 'utf8') + serverSource;
for (const flag of flagsIn(CLI_HELP.en).split(' ')) {
    if (['--help', '--lang'].includes(flag)) continue;
    if (!engineSource.includes(`'${flag}'`)) fail(`CLI help documents ${flag}, which neither localization_engine.js nor wallpaper_hub_server.js reads`);
}
assert.equal(resolveCliLocale(['--help', '--lang', 'zh-TW'], 'en-US'), 'zh-TW');
assert.equal(resolveCliLocale(['--help', '--lang=en', '--tw'], 'zh-CN'), 'en');
assert.equal(resolveCliLocale(['--tw', '--help'], 'en-US'), 'zh-TW');
assert.equal(resolveCliLocale(['--only-skin', '--help'], 'zh-CN'), 'en');
assert.equal(resolveCliLocale(['--help'], 'zh-Hant-HK'), 'zh-TW');
assert.equal(resolveCliLocale(['--help'], 'de-DE'), 'en');

if (failures.length) {
    console.error('Wallpaper Hub i18n regression: FAIL');
    for (const message of failures) console.error('  - ' + message);
    process.exit(1);
}
console.log(`Wallpaper Hub i18n regression: PASS (${baseKeys.length} keys x ${HUB_LOCALE_IDS.length} locales)`);
