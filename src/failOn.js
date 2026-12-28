// src/failOn.js
//
// --fail-on <grade>: turns an audit into a CI gate. The process exits
// non-zero when a grade is the given letter or worse, and an unverified
// result never counts as a pass.

const GRADE_ORDER = ['A', 'B', 'C', 'D', 'F'];

const EXIT_OK = 0;
const EXIT_ERROR = 1;
const EXIT_GRADE = 2;
const EXIT_UNVERIFIED = 3;

/**
 * Pulls `--fail-on G` / `--fail-on=G` out of argv, like parseRunsArg, so the
 * grade isn't mistaken for the URL. Throws on a missing or unknown grade.
 * @returns {{ failOn: string | null, args: string[] }}
 */
function parseFailOnArg(argv) {
  const args = [];
  let seen = false;
  let raw;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fail-on') {
      seen = true;
      raw = argv[i + 1];
      i++;
    } else if (a.startsWith('--fail-on=')) {
      seen = true;
      raw = a.slice('--fail-on='.length);
    } else {
      args.push(a);
    }
  }
  if (!seen) return { failOn: null, args };
  const grade = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!GRADE_ORDER.includes(grade)) {
    throw new Error(`--fail-on must be one of ${GRADE_ORDER.join(', ')}`);
  }
  return { failOn: grade, args };
}

function isAtOrWorse(grade, failOn) {
  return GRADE_ORDER.indexOf(grade) >= GRADE_ORDER.indexOf(failOn);
}

/**
 * Decides the exit code for a set of results ({ url, grade, validity } or
 * { url, error }). With several results the worst outcome wins: a failing
 * grade, then an audit error, then an unverified result.
 * @returns {{ code: number, messages: string[] }}
 */
function evaluateFailOn(results, failOn) {
  if (!failOn) return { code: EXIT_OK, messages: [] };
  const failed = [], errored = [], unverified = [];
  for (const r of results) {
    if (r.error) errored.push(r);
    else if (r.validity && r.validity.suspect) unverified.push(r);
    else if (isAtOrWorse(r.grade, failOn)) failed.push(r);
  }

  const messages = [
    ...failed.map((r) => `${r.url}: grade ${r.grade} is ${failOn} or worse`),
    ...errored.map((r) => `${r.url}: audit failed`),
    ...unverified.map((r) => `${r.url}: unverified result, can't confirm the grade`),
  ];
  let code = EXIT_OK;
  if (failed.length) code = EXIT_GRADE;
  else if (errored.length) code = EXIT_ERROR;
  else if (unverified.length) code = EXIT_UNVERIFIED;
  return { code, messages };
}

module.exports = {
  GRADE_ORDER, EXIT_OK, EXIT_ERROR, EXIT_GRADE, EXIT_UNVERIFIED,
  parseFailOnArg, evaluateFailOn,
};
