#!/usr/bin/env node
// Compares the CLI's page weight with Lighthouse's total-byte-weight audit.
// Usage: node scripts/validate-against-lighthouse.js validation-sites.txt
// Writes validation/results.csv and validation/summary.md; re-running skips
// sites already in results.csv.

const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const { analyzePage } = require('../src/analyze');
const { aggregateRuns } = require('../src/aggregateRuns');
const { checkAuditValidity } = require('../src/auditValidity');
const { BYTE_METHOD } = require('../src/transferBytes');
const { parseInputFile } = require('../src/batch');
const { normalizeUrl } = require('../src/url');
const {
  RUNS, COLUMNS, runMedian, compareSite, exclusionReasons, formatCsvRow, parseCsv, buildSummary,
} = require('./validationStats');

const PAUSE_MS = 2000;
const OUT_DIR = path.join(process.cwd(), 'validation');
const CSV_PATH = path.join(OUT_DIR, 'results.csv');
const SUMMARY_PATH = path.join(OUT_DIR, 'summary.md');

// Matches the CLI's puppeteer defaults: 800x600 at DPR 1, Chrome's own UA.
const LIGHTHOUSE_FLAGS = {
  output: 'json',
  logLevel: 'error',
  onlyAudits: ['total-byte-weight', 'network-requests'],
  formFactor: 'desktop',
  screenEmulation: { mobile: false, width: 800, height: 600, deviceScaleFactor: 1, disabled: false },
  emulatedUserAgent: false,
  throttlingMethod: 'provided',
};
const CHROME_FLAGS = ['--headless=new'];

const activeChromes = new Set();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isNetworkUrl = (url) => !/^(data|blob):/i.test(url || '');
const shortError = (msg) => String(msg).split('\n')[0].slice(0, 160);
const fmtKB = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

async function runLighthouse(url, { lighthouse, chromeLauncher, chromePath }) {
  const chrome = await chromeLauncher.launch({ chromePath, chromeFlags: CHROME_FLAGS });
  activeChromes.add(chrome);
  try {
    const { lhr } = await lighthouse(url, { ...LIGHTHOUSE_FLAGS, port: chrome.port });
    const meta = {
      lhVersion: lhr.lighthouseVersion,
      chromeVersion: (lhr.environment.hostUserAgent.match(/Chrome\/([\d.]+)/) || [])[1] || '',
    };
    if (lhr.runtimeError) return { error: lhr.runtimeError.code, ...meta };
    const bytes = lhr.audits['total-byte-weight'] && lhr.audits['total-byte-weight'].numericValue;
    if (!Number.isFinite(bytes)) return { error: 'no total-byte-weight value', ...meta };
    const items = (lhr.audits['network-requests'] && lhr.audits['network-requests'].details && lhr.audits['network-requests'].details.items) || [];
    return { bytes, finalUrl: lhr.finalDisplayedUrl, requests: items.filter((i) => isNetworkUrl(i.url)).length, ...meta };
  } catch (err) {
    return { error: shortError(err.message) };
  } finally {
    activeChromes.delete(chrome);
    await Promise.resolve(chrome.kill()).catch(() => {});
  }
}

async function runCli(url) {
  try {
    return { data: await analyzePage(url) };
  } catch (err) {
    return { error: shortError(err.message) };
  }
}

async function measureSite(url, deps, log) {
  const cliRuns = [];
  const lhRuns = [];
  let first = true;
  for (let i = 0; i < RUNS; i++) {
    // Alternate which tool goes first so neither always loads second.
    const order = i % 2 === 0 ? ['cli', 'lh'] : ['lh', 'cli'];
    for (const tool of order) {
      if (!first) await sleep(PAUSE_MS);
      first = false;
      if (tool === 'cli') {
        const r = await runCli(url);
        cliRuns.push(r);
        const suspect = r.data && checkAuditValidity(r.data).suspect;
        log(`  run ${i + 1}/${RUNS} CLI:        ${r.error ? `failed (${r.error})` : fmtKB(r.data.totalBytes)}${suspect ? ' (suspect)' : ''}`);
      } else {
        const r = await runLighthouse(url, deps);
        lhRuns.push(r);
        log(`  run ${i + 1}/${RUNS} Lighthouse: ${r.error ? `failed (${r.error})` : fmtKB(r.bytes)}`);
      }
    }
  }
  return buildRow(url, cliRuns, lhRuns);
}

function buildRow(url, cliRuns, lhRuns) {
  const row = { url, measured_at: new Date().toISOString() };

  let cli = null, cliError;
  try {
    cli = aggregateRuns(cliRuns, { requested: RUNS });
  } catch (err) {
    cliError = shortError(err.message);
  }
  const cliSuspect = cli ? checkAuditValidity(cli).suspect : false;
  const cliValid = cli ? cli.runStats.valid : 0;
  if (cli) {
    cli.runStats.samples.forEach((s, i) => {
      row[`cli_run${i + 1}`] = s.error || s.suspect ? '' : s.totalBytes;
    });
    row.cli_valid_runs = cliValid;
    row.cli_final_url = cli.finalUrl || '';
    row.cli_requests = cli.resourceCount;
    if (!cliSuspect && cliValid > 0) row.cli_median = cli.totalBytes;
  } else {
    row.cli_valid_runs = 0;
  }

  const lhOk = lhRuns.filter((r) => !r.error);
  lhRuns.forEach((r, i) => { row[`lh_run${i + 1}`] = r.error ? '' : Math.round(r.bytes); });
  row.lh_valid_runs = lhOk.length;
  const withMeta = lhRuns.find((r) => r.lhVersion);
  row.lh_version = withMeta ? withMeta.lhVersion : '';
  row.chrome_version = withMeta ? withMeta.chromeVersion : '';
  if (lhOk.length) {
    const lhMedian = runMedian(lhOk.map((r) => r.bytes));
    const medianRun = lhOk.find((r) => r.bytes === lhMedian);
    row.lh_median = Math.round(lhMedian);
    row.lh_final_url = medianRun.finalUrl || '';
    row.lh_requests = medianRun.requests;
  }

  const reasons = exclusionReasons({
    cliError, cliSuspect, cliValid,
    lhValid: lhOk.length, lhErrors: lhRuns.filter((r) => r.error).map((r) => r.error),
  });
  if (reasons.length) {
    row.status = 'excluded';
    row.reason = reasons.join('; ');
  } else {
    const { ratio, pctDiff } = compareSite(Number(row.cli_median), Number(row.lh_median));
    row.status = 'included';
    row.reason = '';
    row.ratio = ratio.toFixed(4);
    row.pct_diff = pctDiff.toFixed(2);
  }
  return row;
}

function readExistingRows() {
  if (!fs.existsSync(CSV_PATH)) return [];
  const text = fs.readFileSync(CSV_PATH, 'utf8');
  // Drop a partly written last line so the next append starts cleanly.
  if (text && !text.endsWith('\n')) {
    fs.writeFileSync(CSV_PATH, text.slice(0, text.lastIndexOf('\n') + 1));
  }
  return parseCsv(fs.readFileSync(CSV_PATH, 'utf8'));
}

function appendRow(row) {
  if (!fs.existsSync(CSV_PATH) || fs.readFileSync(CSV_PATH, 'utf8') === '') {
    fs.writeFileSync(CSV_PATH, COLUMNS.join(',') + '\n');
  }
  fs.appendFileSync(CSV_PATH, formatCsvRow(row) + '\n');
}

function writeSummary(totalSites, command) {
  const rows = parseCsv(fs.readFileSync(CSV_PATH, 'utf8'));
  fs.writeFileSync(SUMMARY_PATH, buildSummary(rows, {
    command,
    node: process.version,
    byteMethod: BYTE_METHOD,
    generatedAt: new Date().toISOString(),
    totalSites,
  }));
}

async function main() {
  const inputFile = process.argv[2];
  if (!inputFile) {
    console.log('Usage: node scripts/validate-against-lighthouse.js <sites.txt>');
    process.exit(1);
  }
  const command = `node scripts/validate-against-lighthouse.js ${inputFile}`;
  const urls = [...new Set(parseInputFile(inputFile).map(normalizeUrl))];

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const done = new Set(readExistingRows().map((r) => r.url));
  const todo = urls.filter((u) => !done.has(u));
  console.log(`${urls.length} site(s) in ${inputFile}; ${done.size} already in ${path.relative(process.cwd(), CSV_PATH)}; ${todo.length} to measure.`);
  if (done.size) console.log('(Delete a row from results.csv to re-measure that site.)');

  const { default: lighthouse } = await import('lighthouse');
  const chromeLauncher = await import('chrome-launcher');
  const chromePath = await puppeteer.executablePath();
  const deps = { lighthouse, chromeLauncher, chromePath };

  const started = Date.now();
  for (const [i, url] of todo.entries()) {
    console.log(`\n[${i + 1}/${todo.length}] ${url}`);
    const row = await measureSite(url, deps, (line) => console.log(line));
    appendRow(row);
    writeSummary(urls.length, command);
    const result = row.status === 'included'
      ? `CLI ${fmtKB(row.cli_median)} vs Lighthouse ${fmtKB(row.lh_median)} (ratio ${Number(row.ratio).toFixed(3)})`
      : `excluded: ${row.reason}`;
    const elapsedMin = ((Date.now() - started) / 60000).toFixed(1);
    console.log(`  -> ${result}  [${elapsedMin} min elapsed]`);
  }

  if (fs.existsSync(CSV_PATH)) writeSummary(urls.length, command);
  console.log(`\nDone. ${path.relative(process.cwd(), CSV_PATH)} and ${path.relative(process.cwd(), SUMMARY_PATH)} are up to date.`);
}

if (require.main === module) {
  process.on('SIGINT', async () => {
    console.log('\nInterrupted; closing Chrome. Re-run to resume.');
    await Promise.all([...activeChromes].map((c) => Promise.resolve(c.kill()).catch(() => {})));
    process.exit(130);
  });

  main().catch((err) => {
    console.error(`\n❌ Validation failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { buildRow, LIGHTHOUSE_FLAGS };
