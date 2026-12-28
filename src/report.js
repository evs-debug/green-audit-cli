const fs = require('fs');
const path = require('path');
const { saveHtmlReport } = require('./htmlReport');
const { reportBaseName } = require('./url');
const { loadConfig } = require('./config');
const { buildFixFirst, FIX_FIRST_NOTES } = require('./fixFirst');
const { checkAuditValidity } = require('./auditValidity');
const { formatRunSummary, formatGradeNote } = require('./aggregateRuns');

// Wraps page-controlled text in a code span whose fence is longer than any
// backtick run inside it, so the text can't close the span or inject markup.
function mdCode(text) {
  const s = String(text).replace(/[\r\n]+/g, ' ');
  const longest = Math.max(0, ...(s.match(/`+/g) || []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = s.startsWith('`') || s.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${s}${pad}${fence}`;
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

function buildFixFirstMarkdown(data, validity) {
  const fix = buildFixFirst(data, validity);
  const lines = ['## What to fix first', ''];
  if (fix.skipped) {
    lines.push(`Skipped. ${fix.skipped}`, '');
    return lines;
  }
  if (fix.transfers.length === 0 && fix.unusedJs.length === 0) {
    lines.push('No large transfers or large blocks of unused JavaScript stood out on this load.', '');
    return lines;
  }
  const label = (item) => (item.isUrl ? mdCode(item.label) : item.label);
  if (fix.transfers.length) {
    lines.push('### Largest transfers', '', `_${FIX_FIRST_NOTES.transfers}_`, '');
    fix.transfers.forEach((t, i) => {
      const unused = t.unusedPercent !== null ? ` ${t.unusedPercent.toFixed(0)}% of its code didn't run on load (see below).` : '';
      lines.push(`${i + 1}. **${kb(t.bytes)} transferred** [${t.type}] ${label(t)}  `);
      lines.push(`   ${t.advice}${unused}`);
    });
    lines.push('');
  }
  if (fix.unusedJs.length) {
    lines.push('### Unused JavaScript', '', `_${FIX_FIRST_NOTES.unusedJs}_`, '');
    fix.unusedJs.forEach((u, i) => {
      const of = Number.isFinite(u.totalBytes) ? ` of ${kb(u.totalBytes)}` : '';
      lines.push(`${i + 1}. **Up to ${kb(u.unusedBytes)}** of code unused on load (${u.unusedPercent.toFixed(0)}%${of}) ${label(u)}`);
    });
    lines.push('');
  }
  return lines;
}

function buildMarkdownReport(data, energyKwh, carbonGrams, grade, label, validity = checkAuditValidity(data),
  domLimit = loadConfig().dom.highComplexityNodes) {
  const lines = [];
  lines.push(`# Green Audit Report`);
  lines.push(`**URL:** ${data.url}`);
  lines.push(`**Final URL:** ${data.finalUrl || 'unknown'}`);
  lines.push(`**HTTP status:** ${data.mainDocumentStatus ?? 'unknown'}`);
  if (data.pageTitle) lines.push(`**Page title:** ${data.pageTitle}`);
  lines.push(`**Date:** ${new Date().toISOString()}`);
  lines.push(``);
  if (validity.suspect) {
    lines.push(`> ⚠️ **Unverified result:** ${validity.reasons.join('; ')}. The grade below may describe a block or challenge page, not the real site.`);
    lines.push(``);
  } else if (validity.possiblyIncomplete) {
    lines.push(`> ℹ️ **Possibly incomplete:** ${validity.reasons.join('; ')}.`);
    lines.push(``);
  }
  lines.push(`## Green Score: ${grade} — ${label}${formatGradeNote(validity, data.runStats)}`);
  lines.push(``);
  lines.push(...buildFixFirstMarkdown(data, validity));
  lines.push(`## Page Weight`);
  lines.push(`- Total transferred: ${(data.totalBytes / 1024).toFixed(1)} KB`);
  if (data.runStats) lines.push(`- Runs: ${formatRunSummary(data.runStats)}`);
  lines.push(`- JS: ${(data.scriptBytes / 1024).toFixed(1)} KB`);
  lines.push(`- Images: ${(data.imageBytes / 1024).toFixed(1)} KB`);
  lines.push(`- Requests: ${data.resourceCount}`);
  lines.push(`- Load time: ${data.loadTime} ms`);
  lines.push(``);
  lines.push(`## DOM Complexity`);
  lines.push(`- DOM nodes: ${data.domNodeCount}`);
  lines.push(`- ${data.domNodeCount > domLimit ? `⚠️ High DOM complexity (>${domLimit} nodes)` : '✅ DOM complexity OK'}`);
  lines.push(``);
  lines.push(`## JS Execution`);
  lines.push(`- Script duration: ${(data.scriptDuration * 1000).toFixed(0)} ms`);
  lines.push(`- JS heap used: ${(data.jsHeapUsed / 1024 / 1024).toFixed(2)} MB`);
  lines.push(``);
  lines.push(`## Unused JavaScript (dead code waste)`);
  if (data.jsWaste.length === 0) {
    lines.push(`No significant unused JS detected.`);
  } else {
    data.jsWaste.forEach((f, i) => {
      lines.push(`${i + 1}. **${f.unusedPercent.toFixed(1)}% unused** (${(f.unusedBytes / 1024).toFixed(1)} KB wasted) — \`${f.url}\``);
    });
  }
  lines.push(``);
  lines.push(`## Estimated Carbon Footprint`);
  lines.push(`- Energy per view: ${(energyKwh * 1000).toFixed(4)} Wh`);
  lines.push(`- CO2e per view: ${carbonGrams.toFixed(3)} g`);
  lines.push(``);
  lines.push(`## 🚨 Top Green Bottlenecks (largest assets)`);
  data.topResources.forEach((r, i) => {
    lines.push(`${i + 1}. [${r.type}] ${(r.size / 1024).toFixed(1)} KB — \`${r.url}\``);
  });
  lines.push(``);
  return lines.join('\n');
}

function saveReports(data, energyKwh, carbonGrams, grade, label, domLimit = loadConfig().dom.highComplexityNodes) {
  const dir = path.join(process.cwd(), 'reports');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);

  const baseName = reportBaseName(data.url);

  const jsonPath = path.join(dir, `${baseName}.json`);
  const mdPath = path.join(dir, `${baseName}.md`);

  const validity = checkAuditValidity(data);
  fs.writeFileSync(jsonPath, JSON.stringify({ data, energyKwh, carbonGrams, grade, label, validity }, null, 2));
  fs.writeFileSync(mdPath, buildMarkdownReport(data, energyKwh, carbonGrams, grade, label, validity, domLimit));

  const htmlPath = saveHtmlReport(data, energyKwh, carbonGrams, grade, label, baseName, domLimit);

  return { jsonPath, mdPath, htmlPath };
}

module.exports = { saveReports, buildMarkdownReport, mdCode };
