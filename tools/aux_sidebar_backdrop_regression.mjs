import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(ROOT, 'plugins', 'theme-studio', 'studio.css'), 'utf8');
const runtime = require(path.join(ROOT, 'plugins', 'readability-control', 'readability_runtime.js'));
const marker = '/* ---------- 10. Luminous Glass Side Panels (Left + Right) ---------- */';
const endMarker = '/* ---------- 11. Adaptive Transparent Acrylic Left Sidebar (Glass Mode) ---------- */';
const start = css.indexOf(marker);
const end = css.indexOf(endMarker);
assert.ok(start > 0, 'luminous side-panel section must exist');
assert.ok(end > start, 'adaptive transparent acrylic left sidebar section must exist');
const block = css.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
const adaptiveBlock = css.slice(end).replace(/\/\*[\s\S]*?\*\//g, '');
const cleanCss = css.replace(/\/\*[\s\S]*?\*\//g, '');
const rule = selector => {
  const at = block.indexOf(selector);
  assert.ok(at >= 0, `missing rule: ${selector}`);
  return block.slice(at, block.indexOf('}', at) + 1);
};
const studio = 'html[data-ag-style]:not([data-ag-style="native-baseline"])';
const rightSelector = `${studio} [data-testid="aux-pane-split"] > :nth-child(3)`;
const leftSelector = 'html[data-ag-style][data-ag-appearance]:not([data-ag-style="native-baseline"]) .agy-inset-shell .bg-sidebar:has([data-testid="sidebar-navigation-items"])';
const right = rule(rightSelector);
const left = rule(leftSelector);

// Nested conversations under project folders stay bare over the translucent
// pane. Only their transient hover/selected state may add the lighter glass.
const childRowMatches = [...cleanCss.matchAll(/([^{}]*\[data-ag-project-row\]\[data-sidebar-section-id\][^{}]*\[data-testid="conversation-row-sidebar"\])\s*\{([^{}]+)\}/g)];
assert.equal(childRowMatches.length, 1, 'one native-marker child-row base rule expected');
const childRowSelector = childRowMatches[0][1];
const childRow = childRowMatches[0][2];
for (const exclusion of [
  '[data-sidebar-row-folder-id]',
  '[data-sidebar-section-id="main-section-header"]',
  '[data-sidebar-section-id="section-coordinator"]',
  '[data-sidebar-section-id="pinned"]',
  '[data-sidebar-section-id="standalone"]',
  '[data-sidebar-section-id="all"]',
  '[data-sidebar-section-id^="convgroup:"]',
  '[data-sidebar-section-id^="status-"]',
  '[data-sidebar-section-id^="inbox-"]',
  '[data-sidebar-section-id^="location-"]',
]) {
  assert.ok(childRowSelector.includes(`:not(${exclusion})`), `child-row rule lost exclusion: ${exclusion}`);
}
assert.match(childRow, /--row-bg:\s*transparent\s*!important;/);
assert.match(childRow, /background-color:\s*transparent\s*!important;/);
assert.match(childRow, /background-image:\s*none\s*!important;/);
assert.doesNotMatch(childRow, /--ag-glass|rgba?\(|#[0-9a-f]{3,8}/i, 'normal child rows cannot paint a dark fill under their text');
const childRowHoverAt = cleanCss.indexOf(`${childRowSelector.trim()}:is(:hover, [data-selected="true"])`);
assert.ok(childRowHoverAt >= 0, 'missing child-row hover/selected rule');
const childRowHover = cleanCss.slice(childRowHoverAt, cleanCss.indexOf('}', childRowHoverAt) + 1);
assert.match(childRowHover, /background-color:\s*var\(--ag-glass-bg-hi,/);

// The native split owns three children in 2.41.3: chat, zero-width sash, right
// slot. Closed state keeps a zero-width third slot. Never paint a trailing item.
assert.match(block, /@media \(prefers-reduced-transparency: no-preference\) and \(prefers-contrast: no-preference\)\s*\{/);
assert.doesNotMatch(block, /:last-child|:first-child/, 'slot position must not depend on a trailing overlay or on a sole-chat assumption');
assert.doesNotMatch(block, /\[data-testid="aux-pane-split"\]\s*\{/, 'the whole split also contains chat');
assert.doesNotMatch(right, /\[\]|sidebar-toggle|conversation-view|conversation-list-sidebar|sidebar-navigation-items/);
assert.ok(left.includes(leftSelector), 'left rule must outrank the earlier material-glass fill in both solid and glass modes');
assert.match(right, new RegExp(studio.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\[data-testid="aux-pane-split"\\] > :nth-child\\(3\\)'));

// Translucency is intentional and independently lighter than the 78% readable
// surface and the rejected 98% right veil. Light themes use an even lighter veil.
assert.match(block, /--ag-pane-veil-a:\s*68%;/);
assert.match(block, /--ag-pane-veil-hi-a:\s*78%;/);
assert.match(block, /\[data-ag-appearance="light"\]\s*\{\s*--ag-pane-veil-a:\s*64%;\s*--ag-pane-veil-hi-a:\s*72%;\s*\}/);
assert.match(block, /--ag-pane-veil-tint:\s*var\(--ag-surface,\s*var\(--ag-ground,\s*#11161d\)\);/);
assert.match(block, /--ag-pane-veil-bg:\s*color-mix\(in srgb,\s*var\(--ag-pane-veil-tint\)\s*var\(--ag-pane-veil-a\),\s*transparent\);/);
assert.ok(68 < 78 && 64 < 78, 'both veils must be lighter than the readability surface');
assert.doesNotMatch(block, /--ag-read-surface|--ag-aux-mask-min-pct|98%/, 'panel veil must be independent of the readability slider and old opaque floor');
assert.match(right, /background-color:\s*var\(--ag-pane-veil-bg\)\s*!important;/);
assert.match(right, /background-image:\s*none\s*!important;/);
assert.match(left, /background:\s*var\(--ag-pane-veil-bg\)\s*!important;/);
assert.match(left, /--ag-glass-bg:\s*var\(--ag-pane-veil-bg\);/);
assert.match(left, /--ag-glass-bg-hi:\s*color-mix\(in srgb,\s*var\(--ag-pane-veil-tint\)\s*var\(--ag-pane-veil-hi-a\),\s*transparent\);/);
// Both section bars use the theme's native surface tone. No per-section
// project/conversation hue may remain; normal preferences thin the same veil.
assert.match(cleanCss, /--ag-section-header-bg:\s*var\(--ag-surface,\s*var\(--ag-ground,\s*#11161d\)\);/);
assert.match(cleanCss, /--ag-section-header-rim:\s*rgb\(var\(--ag-fg,\s*242 245 248\) \/ \.14\);/);
assert.match(cleanCss, /\[data-ag-appearance="light"\]\s*\{\s*--ag-section-header-rim:\s*rgb\(var\(--ag-fg,\s*29 29 31\) \/ \.12\);\s*--ag-section-sheen:\s*rgb\(255 255 255 \/ \.52\);\s*\}/);
assert.equal((cleanCss.match(/background-color:\s*var\(--ag-section-header-bg\)\s*!important;/g) || []).length, 2, 'both native section headers must use the neutral token');
assert.match(block, /--ag-section-header-bg:\s*var\(--ag-pane-veil-bg\);/, 'neutral headers must thin with the panel veil under normal preferences');
assert.doesNotMatch(cleanCss, /--ag-section-(?:project|conversation|veil-tint)|(?:project|conversation)-(?:accent|ink|base|tint|rim)/, 'no decorative section hue or old colored tint may remain');

// Keep the outer geometry, blur, shadows, and wallpaper controls native.
for (const pane of [left, right]) {
  assert.doesNotMatch(pane, /(?:^|[;{\s])(?:filter|backdrop-filter|opacity|position|z-index|display|transform|visibility|box-shadow|border-radius)\s*:/);
}
assert.doesNotMatch(block, /(?:^|[;{\s])(?:filter|backdrop-filter|position|z-index|display|transform|visibility|box-shadow|border-radius)\s*:/);
assert.doesNotMatch(block, /--ag-wp-bright|--ag-blur|--ag-sat|--ag-glass-intensity|--ag-scrim\s*:/);
assert.doesNotMatch(block, /background(?:-color)?:\s*(?:#[0-9a-f]{3,8}|rgba?\()/i);

// Lower opacity is paired with strongest theme ink on the actual rendered
// utility classes in both panels, plus the right search placeholder. The
// installed 2.41.3 utilities do not follow overridden host tokens by themselves.
const ink = rule(`${studio} :is([data-testid="aux-pane-split"] > :nth-child(3), .agy-inset-shell .bg-sidebar:has([data-testid="sidebar-navigation-items"])) :is(.text-secondary-foreground, .text-muted-foreground)`);
assert.match(ink, /color:\s*rgb\(var\(--ag-fg,\s*242 245 248\)\)\s*!important;/);
assert.ok(!/conversation-view|\.flex(?:[.\s{])/.test(ink), 'ink brightening stays inside the two side panes');
const placeholder = rule(`${studio} [data-testid="aux-pane-split"] > :nth-child(3) :is(input, textarea)::placeholder`);
assert.match(placeholder, /color:\s*rgb\(var\(--ag-fg,\s*242 245 248\)\)\s*!important;/);
assert.match(placeholder, /opacity:\s*1\s*!important;/);

// Every theme's strongest ink clears normal-text contrast over the composited
// veil on both extreme frames. This is deliberately a stricter compensation
// for the reduced opacity than the old muted-only calculation.
const themes = [...css.matchAll(/html\[data-ag-style="([^"]+)"\]\[data-ag-appearance="([^"]+)"\]\s*\{([^}]+)\}/g)];
assert.equal(themes.length, 12, 'expected six themes in both appearances');
const darkAlpha = Number(block.match(/--ag-pane-veil-a:\s*([\d.]+)%/)[1]) / 100;
const lightAlpha = Number(block.match(/\[data-ag-appearance="light"\]\s*\{\s*--ag-pane-veil-a:\s*([\d.]+)%/)[1]) / 100;
assert.ok(darkAlpha < 0.78 && darkAlpha >= 0.5, 'dark veil should be translucent but stable');
assert.ok(lightAlpha < 0.78 && lightAlpha >= 0.5, 'light veil should be translucent but stable');
const checks = [];
const headerChecks = [];
for (const match of themes) {
  const read = name => match[3].match(new RegExp('--' + name + ':\\s*([^;]+)'))?.[1];
  const alpha = match[2] === 'dark' ? darkAlpha : lightAlpha;
  const surface = runtime.parseRgb(read('ag-surface'), [0, 0, 0]);
  const ink = runtime.parseRgb(read('ag-fg'), [0, 0, 0]);
  for (const backdrop of [[0, 0, 0], [255, 255, 255]]) {
    const composite = surface.map((channel, index) => channel * alpha + backdrop[index] * (1 - alpha));
    const ratio = runtime.contrastRatio(ink, composite);
    assert.ok(ratio >= 4.5, `${match[1]}/${match[2]} ${Math.round(alpha * 100)}% ink over ${backdrop[0] ? 'white' : 'black'} frame: ${ratio.toFixed(3)} < 4.5`);
    checks.push(ratio);
  }
  // Both neutral headers resolve to the same surface/alpha as the panel.
  headerChecks.push(checks.at(-2), checks.at(-1));
}
console.log(`aux-sidebar-backdrop: OK (left+right theme veils dark ${Math.round(darkAlpha * 100)}% / light ${Math.round(lightAlpha * 100)}%, both section headers native-tone neutral glass, nested project conversations bare except hover/selection, strongest ink, ${themes.length} themes; panel/header minimum ${Math.min(...checks, ...headerChecks).toFixed(2)}:1)`);
assert.match(adaptiveBlock, /--ag-sb-bg/);
assert.match(adaptiveBlock, /backdrop-filter:\s*blur\(var\(--ag-sb-blur,\s*22px\)\)/);
for (const tok of ['--ag-sb-text', '--ag-sb-icon', '--ag-sb-pill-bg', '--ag-sb-folder-bg', '--ag-sb-tab-selected-bg']) {
  assert.ok(adaptiveBlock.includes(tok), `Section 11 must consume ${tok}`);
}
assert.match(cleanCss, /\[data-ag-material="glass"\][^\{]*\[data-ob-primary\][\s\S]*?--ag-comp-bg[\s\S]*?backdrop-filter:\s*blur\(var\(--ag-comp-blur,\s*16px\)\)/);
assert.match(cleanCss, /--color-foreground:\s*var\(--ag-sb-text,/, 'Section 11 must rebind --color-foreground to --ag-sb-text');
assert.match(cleanCss, /body\[data-has-browser-hole="true"\][\s\S]*?--ag-sb-text:\s*rgb\(var\(--ag-fg\)\)[\s\S]*?--ag-sb-pill-text:\s*rgb\(var\(--ag-fg\)\)[\s\S]*?--ag-sb-text-shadow:\s*none;/, 'Section 11 must restore safe theme ink and clear text-shadow when browser hole hides wallpaper');
assert.match(cleanCss, /\[data-ag-material="glass"\]\s+\[data-peek-surface="open"\][\s\S]*?background:\s*var\(--ag-popover-bg,\s*var\(--ag-popover\)\)[\s\S]*?--ag-sb-text:\s*rgb\(var\(--ag-fg\)\)/, 'Section 11 must match peek drawer fill to appearance-aware --ag-popover-bg when resetting ink in glass mode');
assert.match(cleanCss, /\[data-ag-style="native-baseline"\]\s+\[data-testid="conversation-view"\]::before,[\s\S]*?\[data-ag-material="solid"\]\s+\[data-testid="conversation-view"\]::before\s*\{[\s\S]*?content:\s*none\s*!important;/, 'studio.css must disable conversation-view::before in native-baseline and solid mode');
for (const [label, sheetPath] of [
  ['studio.css', path.join(ROOT, 'plugins', 'theme-studio', 'studio.css')],
  ['theme-acrylic.css', path.join(ROOT, 'theme-acrylic.css')]
]) {
  const sheet = fs.readFileSync(sheetPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(sheet, /\[data-testid="conversation-view"\]\s*\{[\s\S]*?position:\s*relative;[\s\S]*?z-index:\s*0;[\s\S]*?background:\s*none\s*!important;/, `${label} must keep conversation-view itself free of mask-image and background`);
  assert.match(sheet, /\[data-testid="conversation-view"\]::before\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?z-index:\s*-1;[\s\S]*?linear-gradient\(\s*90deg,[\s\S]*?12%,[\s\S]*?88%,[\s\S]*?min\(1180px,\s*100%\)\s+100%\s+no-repeat;[\s\S]*?mask-image:\s*linear-gradient\(\s*180deg,[\s\S]*?calc\(100%\s*-\s*156px\)[\s\S]*?transparent\s+calc\(100%\s*-\s*88px\)/, `${label} must paint the centered reading curtain on sibling ::before with smooth bottom mask-image fade`);
  assert.doesNotMatch(sheet, /center bottom 220px|center bottom 204px|16px no-repeat/, `${label} must not use stepped 16px horizontal louver bands`);
}
const readSheet = fs.readFileSync(path.join(ROOT, 'plugins', 'readability-control', 'readability.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
assert.match(readSheet, /\[data-testid="conversation-view"\]::before\s*\{[\s\S]*?linear-gradient\(\s*90deg,[\s\S]*?12%,[\s\S]*?88%,[\s\S]*?min\(1180px,\s*100%\)\s+100%\s+no-repeat/, 'readability.css must override centered conversation-view::before curtain');
assert.doesNotMatch(readSheet, /center bottom 220px|center bottom 204px|16px no-repeat/, 'readability.css must not use stepped 16px horizontal louver bands');
const acrylicSheet = fs.readFileSync(path.join(ROOT, 'theme-acrylic.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
assert.match(acrylicSheet, /\[data-peek-surface="open"\][\s\S]*?--ag-sb-text:\s*rgb\(var\(--ag-fg\)\);/, 'theme-acrylic.css peek mode must restore safe theme ink over dark --ag-popover');
assert.match(cleanCss, /\[data-ag-material="glass"\]\s+body\s+\.surface-composer:not\(\.agy-floating-composer-pill\):not\(\[data-mode="collapsed"\]\)\s+\.surface-composer-card[\s\S]*?--card:\s*transparent\s*!important;[\s\S]*?--editor:\s*transparent\s*!important;/, 'glass-mode composer rules must cover untracked .surface-composer .surface-composer-card and rebind --card/--editor transparent');
console.log('adaptive-acrylic-glass: OK (sidebar & composer true acrylic tokens + seamless centered ::before reading curtain verified)');
