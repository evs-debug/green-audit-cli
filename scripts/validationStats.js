// scripts/validationStats.js
//
// Pure helpers for scripts/validate-against-lighthouse.js: agreement
// statistics, exclusion rules, results.csv I/O and summary.md rendering.
// No network, no Chrome.

const RUNS = 3;
const DISAGREEMENT_PCT = 25;

const COLUMNS = [
  'url', 'status', 'reason',
  ...Array.from({ length: RUNS }, (_, i) => `cli_run${i + 1}`), 'cli_median', 'cli_valid_runs',
  ...Array.from({ length: RUNS }, (_, i) => `lh_run${i + 1}`), 'lh_median', 'lh_valid_runs',
  'ratio', 'pct_diff',
  'cli_final_url', 'cli_requests', 'lh_final_url', 'lh_requests',
  'lh_version', 'chrome_version', 'measured_at',
];

// --- statistics -------------------------------------------------------------

function mean(xs) {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Ordinary median (average of the two middle values for even n). */
function median(xs) {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Same rule as src/aggregateRuns.js: the middle run, or the heavier middle run for even n. */
function runMedian(xs) {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Pearson r, or null when n < 3 or either side has no variation. */
function pearson(xs, ys) {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** 1-based ranks; tied values share their average rank. */
function ranks(xs) {
  const order = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const r = new Array(xs.length);
  for (let start = 0; start < order.length;) {
    let end = start;
    while (end + 1 < order.length && order[end + 1].v === order[start].v) end++;
    const avg = (start + end) / 2 + 1;
    for (let k = start; k <= end; k++) r[order[k].i] = avg;
    start = end + 1;
  }
  return r;
}

function spearman(xs, ys) {
  return pearson(ranks(xs), ranks(ys));
}

/** Difference relative to Lighthouse, for one site. */
function compareSite(cli, lh) {
  return {
    ratio: cli / lh,
    pctDiff: (Math.abs(cli - lh) / lh) * 100,
    signedPctDiff: ((cli - lh) / lh) * 100,
  };
}

/**
 * @param {{ url: string, cli: number, lh: number }[]} sites  included sites, bytes > 0
 */
function computeStats(sites) {
  const per = sites.map((s) => ({ ...s, ...compareSite(s.cli, s.lh) }));
  return {
    n: per.length,
    meanAbsPctDiff: per.length ? mean(per.map((s) => s.pctDiff)) : null,
    medianRatio: median(per.map((s) => s.ratio)),
    pearsonLog: pearson(per.map((s) => Math.log(s.cli)), per.map((s) => Math.log(s.lh))),
    spearman: spearman(per.map((s) => s.cli), per.map((s) => s.lh)),
    disagreements: per
      .filter((s) => s.pctDiff > DISAGREEMENT_PCT)
      .map(({ url, ratio, pctDiff, signedPctDiff }) => ({ url, ratio, pctDiff, signedPctDiff })),
  };
}

// --- exclusion --------------------------------------------------------------

const uniq = (xs) => [...new Set(xs)];

/**
 * Reasons a site is left out of the statistics ([] = included).
 * @param {{ cliError?: string, cliSuspect?: boolean, cliValid: number, lhValid: number, lhErrors?: string[], runs?: number }} r
 */
function exclusionReasons({ cliError, cliSuspect, cliValid, lhValid, lhErrors = [], runs = RUNS }) {
  const reasons = [];
  if (cliError) {
    reasons.push(`cli: all runs failed (${cliError})`);
  } else if (cliSuspect) {
    reasons.push('cli: result flagged suspect (looks like a block page)');
  } else if (cliValid < 2) {
    reasons.push(`cli: ${cliValid}/${runs} valid runs`);
  }
  if (lhValid === 0) {
    reasons.push(`lighthouse: all runs failed (${uniq(lhErrors).join('; ') || 'unknown error'})`);
  } else if (lhValid < 2) {
    reasons.push(`lighthouse: ${lhValid}/${runs} valid runs (${uniq(lhErrors).join('; ')})`);
  }
  return reasons;
}

// --- CSV --------------------------------------------------------------------

function csvField(value) {
  const s = value === undefined || value === null ? '' : String(value).replace(/[\r\n]+/g, ' ');
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function formatCsvRow(row) {
  return COLUMNS.map((c) => csvField(row[c])).join(',');
}

function parseCsvLine(line) {
  const out = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * Parses results.csv. Rows are appended one complete line at a time, so a
 * last line without a trailing newline is an interrupted write and is dropped.
 */
function parseCsv(text) {
  if (!text) return [];
  const complete = text.endsWith('\n') ? text : text.slice(0, text.lastIndexOf('\n') + 1);
  const lines = complete.split('\n').filter((l) => l.trim() !== '');
  if (lines.length === 0) return [];
  const header = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const fields = parseCsvLine(line);
    return Object.fromEntries(header.map((h, i) => [h, fields[i] ?? '']));
  });
}

// --- summary.md -------------------------------------------------------------

const kb = (bytes) => (Number(bytes) / 1024).toFixed(1);
const pct = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}%`;
const fixed = (x, d) => (x === null || x === undefined ? 'n/a' : x.toFixed(d));

function includedSites(rows) {
  return rows
    .filter((r) => r.status === 'included')
    .map((r) => ({ url: r.url, cli: Number(r.cli_median), lh: Number(r.lh_median) }));
}

/**
 * @param {object[]} rows  parsed results.csv rows
 * @param {{ command: string, node: string, byteMethod: string, generatedAt: string, totalSites?: number }} meta
 */
function buildSummary(rows, meta) {
  const sites = includedSites(rows);
  const stats = computeStats(sites);
  const excluded = rows.filter((r) => r.status === 'excluded');
  const versions = (col) => uniq(rows.map((r) => r[col]).filter(Boolean)).join(', ') || 'unknown';
  const lines = [];

  lines.push('# Page weight validation: green-audit CLI vs Lighthouse');
  lines.push('');
  lines.push(`Generated ${meta.generatedAt} by \`${meta.command}\`.`);
  lines.push(`Sites measured: ${rows.length}${meta.totalSites ? ` of ${meta.totalSites}` : ''}; included in statistics: ${stats.n}; excluded: ${excluded.length}.`);
  lines.push('');
  lines.push('## Setup');
  lines.push(`- Each tool: median of ${RUNS} runs per site, runs alternating between the tools (CLI then Lighthouse, Lighthouse then CLI, ...), one page load at a time with a 2 s pause.`);
  lines.push('- Both tools: the same headless Chrome binary, a fresh profile for every run, no network throttling, an 800×600 viewport at device scale factor 1, and Chrome\'s own headless user agent. This is a headless-vs-headless comparison; neither number is what a regular browser window would report.');
  lines.push(`- CLI: transferred bytes from Chrome DevTools Protocol events (byte method \`${meta.byteMethod}\`); suspect runs excluded from its median.`);
  lines.push('- Lighthouse: the `total-byte-weight` audit (`numericValue`), with `network-requests` used only for the diagnostic request count.');
  lines.push('- The tools stop measuring at different points: the CLI measures at network idle (at most 2 open connections) plus about 1.5 s; Lighthouse waits for its own network-quiet signal (1 s of quiet, up to 45 s). Pages that keep loading (video, lazy content) can differ for that reason alone.');
  lines.push('- Neither tool is ground truth. Differences are reported relative to Lighthouse: (CLI − Lighthouse) / Lighthouse.');
  lines.push(`- Versions: Node ${meta.node}; Lighthouse ${versions('lh_version')}; Chrome ${versions('chrome_version')}.`);
  lines.push('');
  lines.push('## Results');
  lines.push('');
  if (sites.length) {
    lines.push('| Site | CLI (KB) | Lighthouse (KB) | CLI / Lighthouse | Difference relative to Lighthouse |');
    lines.push('|---|---|---|---|---|');
    for (const s of sites) {
      const c = compareSite(s.cli, s.lh);
      lines.push(`| ${s.url} | ${kb(s.cli)} | ${kb(s.lh)} | ${c.ratio.toFixed(3)} | ${pct(c.signedPctDiff)} |`);
    }
  } else {
    lines.push('No sites included yet.');
  }
  lines.push('');
  lines.push(`## Statistics (n = ${stats.n})`);
  lines.push(`- Mean absolute difference relative to Lighthouse: ${stats.meanAbsPctDiff === null ? 'n/a' : `${stats.meanAbsPctDiff.toFixed(1)}%`}`);
  lines.push(`- Median CLI / Lighthouse ratio: ${fixed(stats.medianRatio, 3)}`);
  lines.push(`- Pearson correlation of log(bytes): ${fixed(stats.pearsonLog, 3)}`);
  lines.push(`- Spearman rank correlation: ${fixed(stats.spearman, 3)}`);
  lines.push('');
  lines.push('Sizes span several orders of magnitude, so the log correlation can be high even when per-site differences are large; the per-site differences above are the more informative figures.');
  lines.push('');
  lines.push(`## Sites differing by more than ${DISAGREEMENT_PCT}% relative to Lighthouse`);
  if (stats.disagreements.length) {
    for (const d of stats.disagreements) lines.push(`- ${d.url}: ${pct(d.signedPctDiff)} (ratio ${d.ratio.toFixed(3)})`);
  } else {
    lines.push('- None.');
  }
  lines.push('');
  lines.push('## Excluded sites');
  if (excluded.length) {
    for (const r of excluded) lines.push(`- ${r.url}: ${r.reason}`);
  } else {
    lines.push('- None.');
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  RUNS, DISAGREEMENT_PCT, COLUMNS,
  median, runMedian, pearson, ranks, spearman, compareSite, computeStats,
  exclusionReasons, formatCsvRow, parseCsv, buildSummary,
};
