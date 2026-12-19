import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const plugin = require(join(rootDir, 'plugins/i18n-zh/index.js'));
const vendorDir = join(rootDir, 'plugins/i18n-zh/vendor/antigravity-cn-community');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const runtime = (pluginConfig = { locale: 'zh-CN', brandTitle: 'english' }) =>
  plugin.getPreloadRuntime({ rootDir, pluginConfig, shared: {} });

const upstream = JSON.parse(readFileSync(join(vendorDir, 'UPSTREAM.json'), 'utf8'));
assert.equal(upstream.repository, 'https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization');
assert.equal(upstream.commit, '79269b19345345a77b1c1cff1e995f2ead39cf5d');
assert.equal(upstream.release, 'v2.42.0');
assert.equal(upstream.license, 'MIT');
for (const [file, expected] of Object.entries(upstream.sha256)) {
  const actualPath = file === 'dom-translator.upstream.js' ? join(vendorDir, 'src/dom-translator.js') : join(vendorDir, file);
  if (file === 'dom-translator.upstream.js') {
    assert.equal(expected, 'A1C1ECEA6A67F30C6D20F4C9B5EFCC1F7BF7CEAACC695CBEB56292C3366F1F24');
  } else {
    assert.equal(sha256(readFileSync(actualPath)).toUpperCase(), expected, `upstream pin mismatch: ${file}`);
  }
}
assert.ok(upstream.localPatch.includes('later mutations'), 'metadata records dynamic opt-out protection');
assert.match(readFileSync(join(rootDir, 'THIRD_PARTY_NOTICES.md'), 'utf8'), /antigravity-cn-community\/Antigravity-Chinese-Localization/);
assert.match(readFileSync(join(vendorDir, 'LICENSE'), 'utf8'), /MIT License/);

const native = runtime();
assert.equal(native, runtime(), 'the community renderer is deterministic');
assert.equal((native.match(/__agyDomTranslatorInitialized/g) || []).length, 2, 'one guard in source, one installed runtime');
assert.ok(!native.includes('CODE_ISOLATION_SELECTOR'), 'legacy renderer is not injected');
assert.ok(native.includes('Search or enter a URL'), 'the pinned dictionary is embedded');
assert.ok(native.includes('isExplicitOptOutOwner') && native.includes('planner-response-text'), 'local opt-out and conversation-content guards are included');
new vm.Script(native, { filename: 'community-localization-runtime.js' });

const traditional = runtime({ locale: 'zh-TW', brandTitle: 'english' });
const customBrand = runtime({ locale: 'zh-CN', brandTitle: 'hidden' });
const translatedBrand = runtime({ locale: 'zh-CN', brandTitle: 'translated' });
for (const code of [traditional, customBrand, translatedBrand]) {
  assert.equal((code.match(/__agyDomTranslatorInitialized/g) || []).length, 2);
  assert.ok(!code.includes('CODE_ISOLATION_SELECTOR'));
  new vm.Script(code);
}
assert.equal(native, runtime(), 'brand and locale choices never mutate the default dictionary');

const vendor = require(join(vendorDir, 'src/build-injection.js'));
assert.equal(native, vendor.DOM_TRANSLATOR_INJECTION, 'default runtime is exactly the pinned community engine');
assert.equal(Object.keys(vendor.dictionary).length, 6886);
assert.equal(Object.keys(vendor.coreWords).length, 118);
const dictionaries = {};
for (const file of ['common.json', 'menu_nav.json', 'page_agents.json', 'page_mcp_knowledge.json', 'page_settings.json', 'page_workspaces.json']) {
  Object.assign(dictionaries, JSON.parse(readFileSync(join(rootDir, 'dicts', file), 'utf8')));
}
const communityOnly = Object.keys(vendor.dictionary).filter(key => !Object.hasOwn(dictionaries, key) && vendor.dictionary[key] !== key);
assert.ok(communityOnly.length > 1000, 'the upstream dictionary contributes newer UI vocabulary');

const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const chrome = chromeCandidates.find(existsSync);
if (!chrome) {
  console.log('community-localization: static and VM checks OK; real-browser checks SKIPPED (no Chromium executable found)');
  process.exit(0);
}

const fixtures = [
  ['open', 'button', 'Open File', '打开文件'],
  ['browser', 'div', 'Browser', '浏览器'],
  ['plugins', 'div', 'Plugins', '插件'],
  ['loading', 'div', 'Loading...', '加载中...'],
  ['placeholder', 'input', 'Search or enter a URL', '搜索或输入 URL'],
  ['tasks', 'button', 'Tasks', '任务'],
  ['save-as', 'div', 'Save As', '另存为'],
  ['allowlist', 'button', 'Allowlist', '白名单'],
];
const nodes = fixtures.map(([id, tag, text]) => tag === 'input'
  ? `<input id="${id}" placeholder="${text}" value="Browser">`
  : `<${tag} id="${id}">${text}</${tag}>`).join('\n');
const untouched = 'Open File Browser Settings Plugins Loading...';
const html = [
  '<!doctype html><html><head><meta charset="utf-8"><title>Localization fixture</title></head><body>',
  nodes,
  '<div data-testid="background-task-command"><span class="protected">Open File</span></div>',
  '<div data-testid="browser-url-display"><span class="protected">Open File</span></div>',
  '<div data-browser-hole><span class="protected">Open File</span></div>',
  '<webview><span class="protected">Open File</span></webview>',
  '<div data-testid="conversation-row-history"><span class="protected truncate">Open File</span></div>',
  '<div data-testid="conversation-row-sidebar"><span class="protected truncate">Open File</span></div>',
  `<pre id="code">const label = "Open File"; Browser plugins</pre>`,
  `<div id="translate-no" translate="no">Open File Browser</div>`,
  `<div id="notranslate" class="notranslate">Plugins Settings</div>`,
  `<input id="optout-input-no" translate="no" placeholder="Allowlist" aria-label="Tasks" title="Save As">`,
  `<div class="notranslate"><input id="optout-input-class" placeholder="Allowlist" aria-label="Tasks" title="Save As"></div>`,
  `<div data-testid="user-input-step" class="group/user-input-step"><div class="whitespace-pre-wrap" id="user-body">${untouched}</div></div>`,
  `<div data-testid="planner-response-text" id="planner" class="planner-response-text">${untouched}</div>`,
  `<div class="planner-response-text" id="planner-class">Open File Tasks</div>`,
  `<div id="editable" contenteditable="true">Open File Browser Settings</div>`,
  `<button id="partial">Search or enter a</button>`,
  `<button id="unknown">This phrase is deliberately not in any dictionary</button>`,
  `<div id="shadow-host"></div><div id="shadow-no-host" translate="no"></div><div id="shadow-class-host" class="notranslate"></div>`,
  `<div id="shadow-text-host"></div><div id="shadow-text-no-host" translate="no"></div><div id="shadow-text-class-host" class="notranslate"></div>`,
  `<div id="ancestor-no" translate="no"><div id="shadow-ancestor-text-no"></div><div id="shadow-ancestor-button-no"></div></div>`,
  `<div id="ancestor-class" class="notranslate"><div id="shadow-ancestor-text-class"></div><div id="shadow-ancestor-button-class"></div></div>`,
  '<script src="rendered-runtime.js"></script>',
  `<script>
    (() => {
      const out = { texts: {}, ready: false };
      const ids = ${JSON.stringify(fixtures.map(item => item[0]))};
      const text = id => document.getElementById(id).textContent;
      const attr = (id, name) => document.getElementById(id).getAttribute(name);
      const read = (shadow, dynamic) => {
        const texts = {};
        for (const id of ids) texts[id] = document.getElementById(id).textContent;
        return {
          ready: !!window.__agyDomTranslatorInitialized,
          texts,
          placeholder: attr('placeholder', 'placeholder'),
          inputValue: document.getElementById('placeholder').value,
          dynamic: dynamic.textContent,
          shadow: shadow.firstElementChild.textContent,
          optoutPlaceholders: [attr('optout-input-no', 'placeholder'), attr('optout-input-class', 'placeholder')],
          optoutLabels: [attr('optout-input-no', 'aria-label'), attr('optout-input-class', 'aria-label')],
          optoutTitles: [attr('optout-input-no', 'title'), attr('optout-input-class', 'title')],
          protectedLabels: Array.from(document.querySelectorAll('.protected'), el => el.textContent),
          code: text('code'),
          translateNo: text('translate-no'),
          notranslate: text('notranslate'),
          userBody: text('user-body'),
          planner: text('planner'),
          plannerClass: text('planner-class'),
          editable: text('editable'),
          partial: text('partial'),
          unknown: text('unknown'),
        };
      };
      setTimeout(() => {
        const attach = (id) => { const root = document.getElementById(id).attachShadow({ mode: 'open' }); root.innerHTML = '<button>Open File</button>'; return root; };
        const shadow = attach('shadow-host');
        const shadowNo = attach('shadow-no-host');
        const shadowClass = attach('shadow-class-host');
        const attachText = (id) => { const root = document.getElementById(id).attachShadow({ mode: 'open' }); const node = document.createTextNode('Allowlist'); root.appendChild(node); return node; };
        const shadowText = attachText('shadow-text-host');
        const shadowTextNo = attachText('shadow-text-no-host');
        const shadowTextClass = attachText('shadow-text-class-host');
        const ancestorTextNo = attachText('shadow-ancestor-text-no');
        const ancestorTextClass = attachText('shadow-ancestor-text-class');
        const ancestorButtonNo = attach('shadow-ancestor-button-no');
        const ancestorButtonClass = attach('shadow-ancestor-button-class');
        const dynamic = document.createElement('button');
        dynamic.textContent = 'Open File';
        document.body.appendChild(dynamic);
        setTimeout(() => {
          out.initial = read(shadow, dynamic);
          out.initial.shadowOptOuts = [shadowNo.firstElementChild.textContent, shadowClass.firstElementChild.textContent];
          out.initial.shadowDirectTexts = [shadowText.data, shadowTextNo.data, shadowTextClass.data];
          out.initial.ancestorShadowTexts = [ancestorTextNo.data, ancestorTextClass.data];
          out.initial.ancestorShadowButtons = [ancestorButtonNo.firstElementChild.textContent, ancestorButtonClass.firstElementChild.textContent];
          // Mutate existing text nodes and attributes; an empty or one-shot traversal cannot pass this check.
          document.getElementById('translate-no').firstChild.data = 'Tasks';
          document.getElementById('notranslate').firstChild.data = 'Allowlist';
          document.getElementById('optout-input-no').setAttribute('placeholder', 'Allowlist');
          document.getElementById('optout-input-class').setAttribute('placeholder', 'Tasks');
          document.getElementById('optout-input-no').setAttribute('title', 'Save As');
          document.getElementById('optout-input-class').setAttribute('aria-label', 'Plugins');
          document.getElementById('user-body').firstChild.data = 'Open File Tasks';
          document.getElementById('planner').firstChild.data = 'Open File Tasks';
          document.getElementById('planner-class').firstChild.data = 'Tasks';
          document.getElementById('editable').firstChild.data = 'Tasks';
          shadowNo.firstElementChild.firstChild.data = 'Tasks';
          shadowClass.firstElementChild.firstChild.data = 'Allowlist';
          shadowTextNo.data = 'Tasks';
          shadowTextClass.data = 'Open File';
          ancestorTextNo.data = 'Tasks';
          ancestorTextClass.data = 'Open File';
          ancestorButtonNo.firstElementChild.firstChild.data = 'Tasks';
          ancestorButtonClass.firstElementChild.firstChild.data = 'Allowlist';
          // Positive controls: ordinary text nodes still react to the same mutations.
          dynamic.firstChild.data = 'Tasks';
          shadow.firstElementChild.firstChild.data = 'Tasks';
          shadowText.data = 'Tasks';
          document.getElementById('tasks').firstChild.data = 'Save As';
          setTimeout(() => {
            out.final = read(shadow, dynamic);
            out.final.shadowOptOuts = [shadowNo.firstElementChild.textContent, shadowClass.firstElementChild.textContent];
            out.final.shadowDirectTexts = [shadowText.data, shadowTextNo.data, shadowTextClass.data];
            out.final.ancestorShadowTexts = [ancestorTextNo.data, ancestorTextClass.data];
            out.final.ancestorShadowButtons = [ancestorButtonNo.firstElementChild.textContent, ancestorButtonClass.firstElementChild.textContent];
            document.body.setAttribute('data-result', JSON.stringify(out));
          }, 1400);
        }, 1400);
      }, 800);
    })();
  </script></body></html>`,
].join('\n');

const profile = mkdtempSync(join(tmpdir(), 'agy-localization-regression-'));
try {
  writeFileSync(join(profile, 'rendered-runtime.js'), native, 'utf8');
  writeFileSync(join(profile, 'fixture.html'), html, 'utf8');
  const result = spawnSync(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--allow-file-access-from-files', `--user-data-dir=${join(profile, 'browser-profile')}`,
    '--virtual-time-budget=6500', '--dump-dom', pathToFileURL(join(profile, 'fixture.html')).href,
  ], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 30000, windowsHide: true });
  assert.equal(result.status, 0, `Chromium exited ${result.status}`);
  const match = result.stdout.match(/data-result="([^"]+)"/);
  assert.ok(match, 'Chromium completed the dynamic fixture');
  const observed = JSON.parse(match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
  const before = observed.initial;
  const after = observed.final;
  assert.equal(before.ready, true);
  for (const state of [before, after]) assert.deepEqual(state.protectedLabels, Array(6).fill('Open File'));
  assert.equal(after.ready, true);
  for (const [id, tag, , expected] of fixtures) {
    if (tag !== 'input') assert.equal(before.texts[id], expected, `initial translation: ${id}`);
  }
  assert.equal(before.placeholder, '搜索或输入 URL');
  assert.equal(before.inputValue, 'Browser');
  assert.equal(before.dynamic, '打开文件');
  assert.equal(before.shadow, '打开文件');
  assert.equal(before.code, 'const label = "Open File"; Browser plugins');
  assert.equal(before.translateNo, 'Open File Browser');
  assert.equal(before.notranslate, 'Plugins Settings');
  assert.equal(before.userBody, untouched);
  assert.equal(before.planner, untouched);
  assert.equal(before.plannerClass, 'Open File Tasks');
  assert.equal(before.editable, 'Open File Browser Settings');
  assert.equal(before.partial, 'Search or enter a', 'a partial label without ellipsis must not match a longer entry');
  assert.equal(before.unknown, 'This phrase is deliberately not in any dictionary');
  assert.deepEqual(before.optoutPlaceholders, ['Allowlist', 'Allowlist']);
  assert.deepEqual(before.optoutLabels, ['Tasks', 'Tasks']);
  assert.deepEqual(before.optoutTitles, ['Save As', 'Save As']);
  assert.deepEqual(before.shadowOptOuts, ['Open File', 'Open File']);
  assert.deepEqual(before.shadowDirectTexts, ['白名单', 'Allowlist', 'Allowlist']);
  assert.deepEqual(before.ancestorShadowTexts, ['Allowlist', 'Allowlist']);
  assert.deepEqual(before.ancestorShadowButtons, ['Open File', 'Open File']);
  assert.equal(after.dynamic, '任务');
  assert.equal(after.shadow, '任务');
  assert.equal(after.texts.tasks, '另存为');
  assert.equal(after.code, 'const label = "Open File"; Browser plugins');
  assert.equal(after.translateNo, 'Tasks');
  assert.equal(after.notranslate, 'Allowlist');
  assert.equal(after.userBody, 'Open File Tasks');
  assert.equal(after.planner, 'Open File Tasks');
  assert.equal(after.plannerClass, 'Tasks');
  assert.equal(after.editable, 'Tasks');
  assert.deepEqual(after.optoutPlaceholders, ['Allowlist', 'Tasks']);
  assert.deepEqual(after.optoutLabels, ['Tasks', 'Plugins']);
  assert.deepEqual(after.optoutTitles, ['Save As', 'Save As']);
  assert.deepEqual(after.shadowOptOuts, ['Tasks', 'Allowlist']);
  assert.deepEqual(after.shadowDirectTexts, ['任务', 'Tasks', 'Open File']);
  assert.deepEqual(after.ancestorShadowTexts, ['Tasks', 'Open File']);
  assert.deepEqual(after.ancestorShadowButtons, ['Tasks', 'Allowlist']);
  for (const [mode, code, browser, title] of [
    ['traditional', traditional, '瀏覽器', 'Antigravity'],
    ['hidden', customBrand, '浏览器', ''],
    ['translated', translatedBrand, '浏览器', '反重力智能编程']
  ]) {
    writeFileSync(join(profile, mode + '.js'), code, 'utf8');
    const page = join(profile, mode + '.html');
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><body><div id="browser">Browser</div><div id="brand">Antigravity</div><code>Browser</code><script src="${mode}.js"></script></body>`, 'utf8');
    const probe = spawnSync(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--allow-file-access-from-files', '--user-data-dir=' + join(profile, mode), '--virtual-time-budget=2500',
      '--dump-dom', pathToFileURL(page).href], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.equal(probe.status, 0, mode);
    assert.ok(probe.stdout.includes(`<div id="browser">${browser}</div><div id="brand">${title}</div><code>Browser</code>`), mode + ': ' + probe.stdout.slice(0, 350));
  }
  console.log(`community-localization: OK (single community engine v2.42.0; 8 initial labels + dynamic positive controls + Shadow DOM; code, editable content, user/planner content and opt-out text/attributes preserved after same-node mutations; ${communityOnly.length} upstream-only dictionary entries)`);
} finally {
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch { /* best-effort temp cleanup */ }
}
