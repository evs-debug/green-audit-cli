// Run: node test/url.test.js
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { normalizeUrl, reportBaseName } = require('../src/url');

// --- already-prefixed URLs pass through unchanged ---
assert.strictEqual(normalizeUrl('https://example.com'), 'https://example.com');
assert.strictEqual(normalizeUrl('http://example.com'), 'http://example.com');
assert.strictEqual(normalizeUrl('HTTPS://example.com'), 'HTTPS://example.com', 'protocol check should be case-insensitive');

// --- bare domains get https:// prefixed ---
assert.strictEqual(normalizeUrl('example.com'), 'https://example.com/');
assert.strictEqual(normalizeUrl('www.example.com'), 'https://www.example.com/');

// --- whitespace is trimmed before processing ---
assert.strictEqual(normalizeUrl('  example.com  '), 'https://example.com/');
assert.strictEqual(normalizeUrl('  https://example.com  '), 'https://example.com');

// --- empty / whitespace-only input throws ---
assert.throws(() => normalizeUrl(''), /URL is required/);
assert.throws(() => normalizeUrl('   '), /URL is required/);

// --- unparseable input throws a descriptive error ---
assert.throws(() => normalizeUrl(':::not a url:::'), /Invalid URL/);

// --- report filenames ---
const fixedDate = new Date('2026-01-02T03:04:05.678Z');
assert.strictEqual(reportBaseName('https://example.com/', fixedDate), 'example-com--2026-01-02T03-04-05-678Z',
  'short URLs keep the readable slug with no hash');

const longA = 'https://example.com/search?q=' + 'a'.repeat(300);
const longB = longA + 'b';
const nameA = reportBaseName(longA, fixedDate);
assert.ok(Buffer.byteLength(`${nameA}.html`) < 255, 'long URLs must give a filename under the 255-byte limit');
assert.match(nameA, /^example-com-search-q-a+-[0-9a-f]{8}-2026-01-02T03-04-05-678Z$/);
assert.notStrictEqual(nameA, reportBaseName(longB, fixedDate), 'URLs sharing a long prefix must not collide');
assert.strictEqual(nameA, reportBaseName(longA, fixedDate), 'same URL gives the same name');

// End to end: saving reports for a very long URL used to throw ENAMETOOLONG.
const { saveReports } = require('../src/report');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'green-audit-url-'));
const cwd = process.cwd();
const log = console.log;
process.chdir(tmp);
console.log = () => {};
try {
  const paths = saveReports({
    url: longA, totalBytes: 1024, scriptBytes: 0, imageBytes: 0, resourceCount: 1, loadTime: 1,
    domNodeCount: 10, scriptDuration: 0, jsHeapUsed: 0, jsWaste: [], topResources: [],
  }, 0, 0, 'A', 'Excellent');
  for (const p of Object.values(paths)) assert.ok(fs.existsSync(p), `${p} should exist`);
  const bases = Object.values(paths).map((p) => path.basename(p).replace(/\.\w+$/, ''));
  assert.strictEqual(new Set(bases).size, 1, 'json, md and html share one base name');
} finally {
  console.log = log;
  process.chdir(cwd);
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('✅ url tests passed');
