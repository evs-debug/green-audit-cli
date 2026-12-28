// Run: node test/readme-node-version.test.js
// The README's minimum Node version must match what the installed puppeteer
// declares in engines.node, so a puppeteer upgrade can't leave it stale.
const assert = require('assert');
const fs = require('fs'), path = require('path');

const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
const stated = readme.match(/^- Node\.js \(v(\d+(?:\.\d+){0,2}) or newer/m);
assert.ok(stated, 'README Requirements should state "Node.js (vX.Y or newer"');

const engines = require('puppeteer/package.json').engines.node;
const required = engines.match(/^>=\s*(\d+(?:\.\d+){0,2})$/);
assert.ok(required, `unexpected puppeteer engines.node format: ${engines}`);

const parts = (v) => [...v.split('.').map(Number), 0, 0].slice(0, 3);
assert.deepStrictEqual(parts(stated[1]), parts(required[1]),
  `README says Node ${stated[1]}+, but puppeteer requires ${engines}`);

console.log('✅ README Node version test passed');
