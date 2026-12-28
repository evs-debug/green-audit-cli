// Run: node test/fixFirst.test.js
// "What to fix first": built only from collected data, ranked by measured
// bytes within each group, no invented savings, page text escaped.
const assert = require('assert');
const { buildFixFirst, MIN_TRANSFER_BYTES, MIN_UNUSED_BYTES, MAX_URL_DISPLAY } = require('../src/fixFirst');
const { buildMarkdownReport, mdCode } = require('../src/report');
const { generateReport } = require('../src/htmlReport');
const { checkAuditValidity } = require('../src/auditValidity');

const KB = 1024;
function makeData(overrides = {}) {
  return {
    url: 'https://shop.example/', finalUrl: 'https://shop.example/', mainDocumentStatus: 200,
    pageTitle: 'Shop', challengePhrase: null, byteMethod: 'cdp-encoded-v1',
    loadTime: 900, totalBytes: 2000 * KB, scriptBytes: 600 * KB, imageBytes: 900 * KB,
    domNodeCount: 800, resourceCount: 60, scriptDuration: 0.3, jsHeapUsed: 5 * KB * KB,
    topResources: [
      { url: 'https://cdn.example/app.js', type: 'script', size: 300 * KB },
      { url: 'https://shop.example/hero.jpg', type: 'image', size: 700 * KB },
      { url: 'https://shop.example/font.woff2', type: 'font', size: 80 * KB },
      { url: 'https://shop.example/small.css', type: 'stylesheet', size: 20 * KB },
    ],
    jsWaste: [
      { url: 'https://cdn.example/vendor.js', totalScriptBytes: 400 * KB, usedBytes: 100 * KB, unusedBytes: 300 * KB, unusedPercent: 75 },
      { url: 'https://cdn.example/app.js', totalScriptBytes: 1000 * KB, usedBytes: 400 * KB, unusedBytes: 600 * KB, unusedPercent: 60 },
      { url: 'https://shop.example/', totalScriptBytes: 50 * KB, usedBytes: 20 * KB, unusedBytes: 30 * KB, unusedPercent: 60 },
      { url: '', totalScriptBytes: 30 * KB, usedBytes: 15 * KB, unusedBytes: 15 * KB, unusedPercent: 50 },
      { url: 'https://cdn.example/tiny.js', totalScriptBytes: 8 * KB, usedBytes: 1 * KB, unusedBytes: 7 * KB, unusedPercent: 87.5 },
    ],
    ...overrides,
  };
}
const data = makeData();
const fix = buildFixFirst(data, checkAuditValidity(data));

// --- Ranking: each group by its own measured bytes, largest first ---
assert.strictEqual(fix.skipped, null);
assert.deepStrictEqual(fix.transfers.map((t) => t.url),
  ['https://shop.example/hero.jpg', 'https://cdn.example/app.js', 'https://shop.example/font.woff2']);
assert.deepStrictEqual(fix.transfers.map((t) => t.bytes), [700 * KB, 300 * KB, 80 * KB], 'bytes are the measured transfer sizes');
assert.deepStrictEqual(fix.unusedJs.map((u) => u.unusedBytes), [600 * KB, 300 * KB, 30 * KB, 15 * KB]);

// Small items fall below the thresholds.
assert.ok(MIN_TRANSFER_BYTES > 20 * KB && MIN_UNUSED_BYTES > 7 * KB);
assert.ok(!fix.transfers.some((t) => t.url.endsWith('small.css')));
assert.ok(!fix.unusedJs.some((u) => u.url.endsWith('tiny.js')));

// A large script that also has unused code points to it; others don't.
assert.strictEqual(fix.transfers.find((t) => t.type === 'script').unusedPercent, 60);
assert.strictEqual(fix.transfers.find((t) => t.type === 'image').unusedPercent, null);

// Advice comes from the resource type only.
assert.match(fix.transfers[0].advice, /modern format/);
assert.match(fix.transfers[2].advice, /weight and character set/);

// Inline and URL-less code get plain labels, not shown as URLs.
const inline = fix.unusedJs.find((u) => u.url === 'https://shop.example/');
assert.deepStrictEqual([inline.label, inline.isUrl], ["Inline scripts in the page's HTML", false]);
const noUrl = fix.unusedJs.find((u) => u.url === '');
assert.deepStrictEqual([noUrl.label, noUrl.isUrl], ['Scripts without a URL (eval or injected code)', false]);

// Long URLs are shortened for display; the full URL is kept.
const longUrl = 'https://cdn.example/' + 'x'.repeat(300) + '.js';
const longFix = buildFixFirst(makeData({ topResources: [{ url: longUrl, type: 'script', size: 100 * KB }], jsWaste: [] }));
assert.strictEqual(longFix.transfers[0].label.length, MAX_URL_DISPLAY);
assert.strictEqual(longFix.transfers[0].url, longUrl);

// --- Unverified results are skipped; missing data doesn't crash ---
const blocked = makeData({ mainDocumentStatus: 403 });
const blockedFix = buildFixFirst(blocked, checkAuditValidity(blocked));
assert.match(blockedFix.skipped, /unverified/);
assert.deepStrictEqual([blockedFix.transfers, blockedFix.unusedJs], [[], []]);
assert.deepStrictEqual(buildFixFirst(makeData({ topResources: undefined, jsWaste: undefined })),
  { skipped: null, transfers: [], unusedJs: [] });

// --- Markdown ---
const md = buildMarkdownReport(data, 0.001, 0.7, 'B', 'Good');
assert.ok(md.indexOf('## What to fix first') > md.indexOf('## Green Score'), 'section follows the grade');
assert.ok(md.indexOf('## What to fix first') < md.indexOf('## Page Weight'));
assert.match(md, /1\. \*\*700\.0 KB transferred\*\* \[image\] `https:\/\/shop\.example\/hero\.jpg`/);
assert.match(md, /60% of its code didn't run on load/);
assert.match(md, /1\. \*\*Up to 600\.0 KB\*\* of code unused on load \(60% of 1000\.0 KB\) `https:\/\/cdn\.example\/app\.js`/);
assert.match(md, /Some of it may be needed later/, 'notes that unused code may be needed after load');
assert.match(md, /isn't computed/);
assert.match(md, /doesn't estimate it/);
assert.doesNotMatch(md, /\bsav(e|es|ing|ings)\b[^.\n]*\d+(\.\d+)? ?KB/i, 'no computed savings figure is claimed');

assert.match(buildMarkdownReport(blocked, 0, 0.7, 'B', 'Good'), /## What to fix first\n\nSkipped\. The result is unverified/);
assert.match(buildMarkdownReport(makeData({ topResources: [], jsWaste: [] }), 0, 0.1, 'A', 'Excellent'),
  /## What to fix first\n\nNo large transfers or large blocks of unused JavaScript stood out/);

// Code spans can't be closed by backticks in page-controlled text.
assert.strictEqual(mdCode('a.js'), '`a.js`');
assert.strictEqual(mdCode('a`b'), '``a`b``');
assert.strictEqual(mdCode('`a``'), '``` `a`` ```');
assert.strictEqual(mdCode('a\nb'), '`a b`');
const evilMd = buildMarkdownReport(makeData({
  topResources: [{ url: 'https://x.example/`<img src=x onerror=alert(1)>`.png', type: 'image', size: 100 * KB }],
}), 0, 0.7, 'B', 'Good');
assert.match(evilMd, /``https:\/\/x\.example\/`<img src=x onerror=alert\(1\)>`\.png``/);

// --- HTML ---
const html = generateReport(data, 0.001, 0.7, 'B', 'Good');
assert.match(html, /<div class="glass-card fix-first">\s*<h3 class="serif">What to fix first<\/h3>/);
assert.ok(html.indexOf('fix-first">') < html.indexOf('<div class="details-layout">'));
assert.match(html, /<strong>700\.0 KB transferred<\/strong> <span class="fix-type">image<\/span>/);
assert.match(html, /<strong>Up to 600\.0 KB<\/strong> of code unused on load \(60% of 1000\.0 KB\)/);
assert.match(html, /Some of it may be needed later/);
assert.match(generateReport(blocked, 0, 0.7, 'B', 'Good'), /fix-note">Skipped\. The result is unverified/);

const evilUrl = 'https://x.example/"><script>alert(1)</script>.js';
const evilHtml = generateReport(makeData({
  topResources: [{ url: evilUrl, type: '<b>script</b>', size: 100 * KB }],
  jsWaste: [{ url: evilUrl, totalScriptBytes: 100 * KB, usedBytes: 0, unusedBytes: 100 * KB, unusedPercent: 100 }],
}), 0, 0.7, 'B', 'Good');
const section = evilHtml.slice(evilHtml.indexOf('fix-first">'), evilHtml.indexOf('<div class="details-layout">'));
assert.doesNotMatch(section, /<script>|<b>/, 'URLs and types are escaped');
assert.match(section, /title="https:\/\/x\.example\/&quot;&gt;&lt;script&gt;/, 'the title attribute is escaped too');

console.log('✅ fix-first tests passed');
