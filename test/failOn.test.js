// Run: node test/failOn.test.js
// --fail-on parsing, exit-code decisions, and that the CLI rejects a bad
// grade before auditing anything (no browser, no network).
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const {
  parseFailOnArg, evaluateFailOn, EXIT_OK, EXIT_ERROR, EXIT_GRADE, EXIT_UNVERIFIED,
} = require('../src/failOn');

// --- Argument parsing ---
assert.deepStrictEqual(parseFailOnArg(['https://bbc.com']), { failOn: null, args: ['https://bbc.com'] });
assert.deepStrictEqual(parseFailOnArg(['--fail-on', 'C', 'https://bbc.com']), { failOn: 'C', args: ['https://bbc.com'] },
  'the grade before the URL must not be taken as the URL');
assert.deepStrictEqual(parseFailOnArg(['batch', 'sites.txt', '--fail-on=d', '--no-open']),
  { failOn: 'D', args: ['batch', 'sites.txt', '--no-open'] }, 'lowercase is accepted');
for (const bad of [['--fail-on', 'E'], ['--fail-on', 'Z'], ['--fail-on', 'AB'], ['--fail-on', '3'], ['--fail-on'], ['--fail-on=']]) {
  assert.throws(() => parseFailOnArg(bad), /--fail-on must be one of A, B, C, D, F/, `should reject ${bad.join(' ')}`);
}

// --- Exit codes ---
const verified = { suspect: false, possiblyIncomplete: false, reasons: [] };
const r = (url, grade, validity = verified) => ({ url, grade, validity });

assert.strictEqual(evaluateFailOn([r('a', 'F')], null).code, EXIT_OK, 'no --fail-on: never fails');
assert.strictEqual(evaluateFailOn([r('a', 'B')], 'C').code, EXIT_OK, 'better than the threshold passes');
assert.strictEqual(evaluateFailOn([r('a', 'C')], 'C').code, EXIT_GRADE, 'the threshold letter itself fails');
assert.strictEqual(evaluateFailOn([r('a', 'F')], 'C').code, EXIT_GRADE, 'worse than the threshold fails');
assert.strictEqual(evaluateFailOn([r('a', 'A')], 'A').code, EXIT_GRADE, '--fail-on A fails every grade');
assert.strictEqual(evaluateFailOn([r('a', 'D')], 'F').code, EXIT_OK);

// An unverified A must not pass, and gets its own code.
const suspect = { suspect: true, possiblyIncomplete: false, reasons: ['HTTP 403'] };
const unverifiedA = evaluateFailOn([r('blocked', 'A', suspect)], 'C');
assert.strictEqual(unverifiedA.code, EXIT_UNVERIFIED);
assert.match(unverifiedA.messages[0], /blocked: unverified result/);

// "Possibly incomplete" still counts by its grade.
const incomplete = { suspect: false, possiblyIncomplete: true, reasons: ['few nodes'] };
assert.strictEqual(evaluateFailOn([r('thin', 'B', incomplete)], 'C').code, EXIT_OK);

// Batch: the worst outcome wins (grade failure, then error, then unverified).
const failing = r('heavy', 'D');
const errored = { url: 'down', error: 'boom' };
const unverified = r('blocked', 'A', suspect);
const ok = r('light', 'A');
assert.strictEqual(evaluateFailOn([ok, unverified, errored, failing], 'C').code, EXIT_GRADE);
assert.strictEqual(evaluateFailOn([ok, unverified, errored], 'C').code, EXIT_ERROR);
assert.strictEqual(evaluateFailOn([ok, unverified], 'C').code, EXIT_UNVERIFIED);
assert.strictEqual(evaluateFailOn([ok, r('fine', 'B')], 'C').code, EXIT_OK);
assert.deepStrictEqual(evaluateFailOn([ok, unverified, errored, failing], 'C').messages, [
  'heavy: grade D is C or worse', 'down: audit failed', "blocked: unverified result, can't confirm the grade",
]);

// --- CLI: an invalid grade stops before auditing ---
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ga-fail-on-'));
const cli = (...argv) => spawnSync(process.execPath, [path.join(__dirname, '..', 'index.js'), ...argv], { encoding: 'utf8', cwd: tmp });

const single = cli('--fail-on', 'E', 'https://example.com');
assert.strictEqual(single.status, 1);
assert.match(single.stderr, /--fail-on must be one of A, B, C, D, F/);
assert.doesNotMatch(single.stdout, /Auditing/, 'must not start the audit');

// Batch: the grade is checked before the input file is even read.
const batch = cli('batch', 'no-such-file.txt', '--fail-on', 'Z');
assert.strictEqual(batch.status, 1);
assert.match(batch.stderr, /--fail-on must be one of/);
assert.doesNotMatch(batch.stdout + batch.stderr, /Input file not found/);

// Batch end to end: an unparseable URL fails without launching a browser, and
// --fail-on turns that into a non-zero exit.
fs.writeFileSync(path.join(tmp, 'urls.txt'), ':::not a url:::\n');
const batchError = cli('batch', 'urls.txt', '--fail-on', 'C', '--no-history');
assert.strictEqual(batchError.status, EXIT_ERROR);
assert.match(batchError.stdout, /--fail-on C: failed \(exit code 1\)/);
assert.strictEqual(cli('batch', 'urls.txt', '--no-history').status, EXIT_OK, 'without --fail-on, batch exit is unchanged');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('✅ fail-on tests passed');
