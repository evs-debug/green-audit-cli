const fs = require('fs');
const path = require('path');
const { saveHtmlReport } = require('./htmlReport');
const { reportBaseName } = require('./url');
const { loadConfig } = require('./config');
const { checkAuditValidity } = require('./auditValidity');
const { formatRunSummary, formatGradeNote } = require('./aggregateRuns');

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

module.exports = { saveReports, buildMarkdownReport };
