// Run: node test/validationStats.test.js
// Fake numbers only -- no network, no Chrome, no Lighthouse.
const assert = require('assert');
const {
  RUNS, COLUMNS, median, runMedian, pearson, ranks, spearman, compareSite, computeStats,
  exclusionReasons, formatCsvRow, parseCsv, buildSummary,
} = require('../scripts/validationStats');
const { buildRow, LIGHTHOUSE_FLAGS } = require('../scripts/validate-against-lighthouse');

const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
const KB = 1024;

// --- medians ---
assert.strictEqual(median([3, 1, 2]), 2);
assert.strictEqual(median([4, 1, 3, 2]), 2.5, 'statistic median averages the middle two');
assert.strictEqual(median([]), null);
assert.strictEqual(runMedian([4, 1, 3, 2]), 3, 'run median is the heavier middle run, like aggregateRuns');
assert.strictEqual(runMedian([5, 7]), 7);
assert.strictEqual(runMedian([2, 9, 4]), 4);

// --- Pearson ---
close(pearson([1, 2, 3], [2, 4, 6]), 1, 'perfect positive');
close(pearson([1, 2, 3], [3, 2, 1]), -1, 'perfect negative');
// Hand-computed: x=[1,2,3,4], y=[2,1,4,3] -> sxy=3, sxx=5, syy=5 -> r=0.6
close(pearson([1, 2, 3, 4], [2, 1, 4, 3]), 0.6, 'hand-computed r');
assert.strictEqual(pearson([1, 2], [1, 2]), null, 'n < 3 -> n/a');
assert.strictEqual(pearson([5, 5, 5], [1, 2, 3]), null, 'no variation -> n/a');

// --- ranks and Spearman ---
assert.deepStrictEqual(ranks([10, 30, 20]), [1, 3, 2]);
assert.deepStrictEqual(ranks([10, 20, 20, 40]), [1, 2.5, 2.5, 4], 'ties share their average rank');
close(spearman([1, 2, 3, 4], [10, 100, 1000, 10000]), 1, 'monotonic -> 1');
close(spearman([1, 2, 3, 4], [40, 30, 20, 10]), -1, 'reversed -> -1');

// --- per-site comparison (relative to Lighthouse) ---
let c = compareSite(1200, 1000);
close(c.ratio, 1.2, 'ratio'); close(c.pctDiff, 20, 'abs pct'); close(c.signedPctDiff, 20, 'signed');
c = compareSite(750, 1000);
close(c.pctDiff, 25, 'abs pct below'); close(c.signedPctDiff, -25, 'signed below');

// --- computeStats ---
// Constant ratio 1.1: log Pearson = 1 and Spearman = 1, yet every site differs by 10%.
let s = computeStats([
  { url: 'a', cli: 110, lh: 100 }, { url: 'b', cli: 1100, lh: 1000 }, { url: 'c', cli: 11000, lh: 10000 },
]);
assert.strictEqual(s.n, 3);
close(s.meanAbsPctDiff, 10, 'MAPD');
close(s.medianRatio, 1.1, 'median ratio');
close(s.pearsonLog, 1, 'log Pearson');
close(s.spearman, 1, 'Spearman');
assert.deepStrictEqual(s.disagreements, []);

// Pearson is on log(bytes): lh = 80000 / cli is an exact line in log space
// (r = -1) but not in raw bytes (r ~ -0.84).
s = computeStats([
  { url: 'a', cli: 100, lh: 800 }, { url: 'b', cli: 200, lh: 400 },
  { url: 'c', cli: 400, lh: 200 }, { url: 'd', cli: 800, lh: 100 },
]);
close(s.pearsonLog, -1, 'log-linear relationship');
assert.ok(pearson([100, 200, 400, 800], [800, 400, 200, 100]) > -0.9, 'raw-byte Pearson differs');

// Perfect agreement.
s = computeStats([{ url: 'a', cli: 5, lh: 5 }, { url: 'b', cli: 50, lh: 50 }, { url: 'c', cli: 500, lh: 500 }]);
close(s.meanAbsPctDiff, 0, 'MAPD zero'); close(s.medianRatio, 1, 'ratio one');

// 25% threshold is "more than": exactly 25% is not a disagreement.
s = computeStats([
  { url: 'exact25', cli: 1250, lh: 1000 },
  { url: 'over', cli: 1260, lh: 1000 },
  { url: 'under', cli: 740, lh: 1000 },
  { url: 'fine', cli: 1000, lh: 1000 },
]);
assert.deepStrictEqual(s.disagreements.map((d) => d.url), ['over', 'under']);
close(s.disagreements[1].signedPctDiff, -26, 'signed disagreement');
close(s.medianRatio, (1 + 1.25) / 2, 'even-n median ratio averages the middle two');

// Empty and tiny inputs.
s = computeStats([]);
assert.deepStrictEqual(s, { n: 0, meanAbsPctDiff: null, medianRatio: null, pearsonLog: null, spearman: null, disagreements: [] });
s = computeStats([{ url: 'a', cli: 1, lh: 2 }, { url: 'b', cli: 3, lh: 4 }]);
assert.strictEqual(s.pearsonLog, null); assert.strictEqual(s.spearman, null);

// --- exclusion rules ---
assert.deepStrictEqual(exclusionReasons({ cliValid: 3, lhValid: 3 }), []);
assert.deepStrictEqual(exclusionReasons({ cliValid: 2, lhValid: 2 }), [], '2 of 3 is enough');
assert.deepStrictEqual(exclusionReasons({ cliError: 'All 3 run(s) failed: boom', cliValid: 0, lhValid: 3 }),
  ['cli: all runs failed (All 3 run(s) failed: boom)']);
assert.deepStrictEqual(exclusionReasons({ cliSuspect: true, cliValid: 0, lhValid: 3 }),
  ['cli: result flagged suspect (looks like a block page)']);
assert.deepStrictEqual(exclusionReasons({ cliValid: 1, lhValid: 3 }), ['cli: 1/3 valid runs']);
assert.deepStrictEqual(exclusionReasons({ cliValid: 3, lhValid: 0, lhErrors: ['NO_FCP', 'NO_FCP', 'timeout'] }),
  ['lighthouse: all runs failed (NO_FCP; timeout)']);
assert.deepStrictEqual(exclusionReasons({ cliValid: 1, lhValid: 1, lhErrors: ['ERRORED_DOCUMENT_REQUEST', 'NO_FCP'] }),
  ['cli: 1/3 valid runs', 'lighthouse: 1/3 valid runs (ERRORED_DOCUMENT_REQUEST; NO_FCP)'], 'every applicable rule listed');

// --- buildRow with fake per-tool runs ---
const cliRun = (bytes, extra = {}) => ({
  data: { url: 'https://x.example', finalUrl: 'https://www.x.example/', mainDocumentStatus: 200, challengePhrase: null,
    totalBytes: bytes, resourceCount: 42, domNodeCount: 900, ...extra },
});
const lhRun = (bytes, extra = {}) => ({ bytes, finalUrl: 'https://www.x.example/', requests: 40, lhVersion: '13.5.0', chromeVersion: '140.0.0.0', ...extra });

let row = buildRow('https://x.example',
  [cliRun(1000 * KB), cliRun(1100 * KB), cliRun(1050 * KB)],
  [lhRun(1000 * KB), lhRun(900 * KB), lhRun(950 * KB)]);
assert.strictEqual(row.status, 'included');
assert.strictEqual(row.cli_median, 1050 * KB);
assert.strictEqual(row.lh_median, 950 * KB);
assert.strictEqual(row.ratio, (1050 / 950).toFixed(4));
assert.strictEqual(row.cli_final_url, 'https://www.x.example/');
assert.strictEqual(row.cli_requests, 42);
assert.strictEqual(row.lh_requests, 40);
assert.strictEqual(row.lh_version, '13.5.0');
assert.strictEqual(row.chrome_version, '140.0.0.0');

// A suspect CLI run is left blank and out of the median; a failed LH run likewise.
row = buildRow('https://x.example',
  [cliRun(1000 * KB), cliRun(150 * KB, { mainDocumentStatus: 403 }), cliRun(1200 * KB)],
  [lhRun(1000 * KB), { error: 'NO_FCP' }, lhRun(1100 * KB)]);
assert.strictEqual(row.status, 'included');
assert.strictEqual(row.cli_run2, '');
assert.strictEqual(row.cli_valid_runs, 2);
assert.strictEqual(row.cli_median, 1200 * KB, 'heavier of two valid CLI runs');
assert.strictEqual(row.lh_run2, '');
assert.strictEqual(row.lh_valid_runs, 2);
assert.strictEqual(row.lh_median, 1100 * KB, 'heavier of two valid LH runs');

// Every CLI run is a block page: excluded, no CLI median.
row = buildRow('https://blocked.example',
  [1, 2, 3].map(() => cliRun(150 * KB, { mainDocumentStatus: 403 })),
  [lhRun(5000 * KB), lhRun(5100 * KB), lhRun(5200 * KB)]);
assert.strictEqual(row.status, 'excluded');
assert.match(row.reason, /cli: result flagged suspect/);
assert.strictEqual(row.cli_median, undefined);
assert.strictEqual(row.ratio, undefined);

// Both tools fail entirely: excluded with both reasons, still a complete row.
row = buildRow('https://down.example',
  [{ error: 'Could not load' }, { error: 'Could not load' }, { error: 'Could not load' }],
  [{ error: 'PROTOCOL_TIMEOUT' }, { error: 'PROTOCOL_TIMEOUT' }, { error: 'PROTOCOL_TIMEOUT' }]);
assert.strictEqual(row.status, 'excluded');
assert.strictEqual(row.reason, 'cli: all runs failed (All 3 run(s) failed: Could not load); lighthouse: all runs failed (PROTOCOL_TIMEOUT)');
assert.strictEqual(row.cli_valid_runs, 0);
assert.strictEqual(row.lh_valid_runs, 0);

// --- Lighthouse settings match the CLI's page setup ---
assert.deepStrictEqual(LIGHTHOUSE_FLAGS.screenEmulation, { mobile: false, width: 800, height: 600, deviceScaleFactor: 1, disabled: false });
assert.strictEqual(LIGHTHOUSE_FLAGS.emulatedUserAgent, false);
assert.strictEqual(LIGHTHOUSE_FLAGS.throttlingMethod, 'provided');
assert.ok(LIGHTHOUSE_FLAGS.onlyAudits.includes('total-byte-weight'));

// --- CSV round trip, quoting, interrupted last line ---
assert.strictEqual(RUNS, 3);
assert.deepStrictEqual(COLUMNS, [
  'url', 'status', 'reason',
  'cli_run1', 'cli_run2', 'cli_run3', 'cli_median', 'cli_valid_runs',
  'lh_run1', 'lh_run2', 'lh_run3', 'lh_median', 'lh_valid_runs',
  'ratio', 'pct_diff',
  'cli_final_url', 'cli_requests', 'lh_final_url', 'lh_requests',
  'lh_version', 'chrome_version', 'measured_at',
]);
const sample = {
  url: 'https://a.example/?q=1,2', status: 'excluded', reason: 'lighthouse: "odd" error,\nsecond line',
  cli_run1: 100, cli_median: 100, cli_valid_runs: 1,
};
const line = formatCsvRow(sample);
assert.ok(!line.includes('\n'), 'one row is one line');
const text = COLUMNS.join(',') + '\n' + line + '\n';
const parsed = parseCsv(text);
assert.strictEqual(parsed.length, 1);
assert.strictEqual(parsed[0].url, 'https://a.example/?q=1,2');
assert.strictEqual(parsed[0].reason, 'lighthouse: "odd" error, second line');
assert.strictEqual(parsed[0].cli_run2, '');
assert.strictEqual(parsed[0].cli_valid_runs, '1');
assert.strictEqual(parseCsv(text + 'https://partial.example,incl').length, 1, 'partly written last line ignored');
assert.deepStrictEqual(parseCsv(''), []);
assert.deepStrictEqual(parseCsv(COLUMNS.join(',') + '\n'), []);

// --- summary.md wording ---
const rows = parseCsv([
  COLUMNS.join(','),
  formatCsvRow({ url: 'https://a.example', status: 'included', cli_median: 1100 * KB, lh_median: 1000 * KB, lh_version: '13.5.0', chrome_version: '140.0.0.0' }),
  formatCsvRow({ url: 'https://b.example', status: 'included', cli_median: 700 * KB, lh_median: 1000 * KB }),
  formatCsvRow({ url: 'https://c.example', status: 'included', cli_median: 3000 * KB, lh_median: 3100 * KB }),
  formatCsvRow({ url: 'https://nyt.example', status: 'excluded', reason: 'cli: result flagged suspect (looks like a block page)' }),
].join('\n') + '\n');
const md = buildSummary(rows, { command: 'node scripts/validate-against-lighthouse.js sites.txt', node: 'v24.18.0', byteMethod: 'cdp-encoded-v1', generatedAt: '2026-10-09T00:00:00.000Z', totalSites: 5 });
assert.match(md, /Sites measured: 4 of 5; included in statistics: 3; excluded: 1\./);
assert.match(md, /\| Site \| CLI \(KB\) \| Lighthouse \(KB\) \| CLI \/ Lighthouse \| Difference relative to Lighthouse \|/);
assert.match(md, /\| https:\/\/a\.example \| 1100\.0 \| 1000\.0 \| 1\.100 \| \+10\.0% \|/);
assert.match(md, /\| https:\/\/b\.example \| 700\.0 \| 1000\.0 \| 0\.700 \| -30\.0% \|/);
assert.match(md, /## Statistics \(n = 3\)/);
assert.match(md, /Mean absolute difference relative to Lighthouse: 14\.4%/);
assert.match(md, /## Sites differing by more than 25% relative to Lighthouse\n- https:\/\/b\.example: -30\.0% \(ratio 0\.700\)/);
assert.match(md, /- https:\/\/nyt\.example: cli: result flagged suspect/);
assert.match(md, /800×600 viewport at device scale factor 1, and Chrome's own headless user agent/);
assert.match(md, /headless-vs-headless comparison/);
assert.match(md, /stop measuring at different points/);
assert.match(md, /Lighthouse 13\.5\.0; Chrome 140\.0\.0\.0/);
assert.doesNotMatch(md, /\berror\b/i, 'differences are never called "error"');

console.log('✅ validation statistics tests passed');
