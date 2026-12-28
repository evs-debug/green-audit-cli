// src/fixFirst.js
//
// Builds the "What to fix first" list from data the audit already collects:
// the largest transfers (topResources, compressed bytes over the network) and
// unused JavaScript (jsWaste, uncompressed code from Chrome's coverage API).
// The two are kept as separate groups because their byte counts aren't
// comparable, and no saving is claimed beyond what was measured.

const MIN_TRANSFER_BYTES = 50 * 1024;
const MIN_UNUSED_BYTES = 10 * 1024;
const MAX_URL_DISPLAY = 120;

const ADVICE = {
  script: 'Check whether all of this script is needed on this page, and whether it can be split or loaded later.',
  image: "Check that it's sized to how it's displayed and served in a modern format such as WebP or AVIF.",
  media: 'Check whether it needs to load before the visitor presses play.',
  font: 'Check whether every weight and character set in this font is used.',
  stylesheet: 'Check for CSS rules this page never uses.',
  document: "This is the page's HTML. Check for large inline scripts, styles or data.",
};
const DEFAULT_ADVICE = 'Check whether this request is needed on this page.';

const FIX_FIRST_NOTES = {
  transfers: "Sizes are what each file transferred on this load. The actual saving depends on the change, so the tool doesn't estimate it.",
  unusedJs: "Sizes are uncompressed code that didn't run during the initial load. Some of it may be needed later, for example for menus, forms or other interactions, so check before removing it. The transfer saving after compression is smaller and isn't computed.",
};

function shortUrl(url) {
  if (!url) return '(no URL)';
  return url.length > MAX_URL_DISPLAY ? `${url.slice(0, MAX_URL_DISPLAY - 1)}…` : url;
}

// Coverage reports inline <script> blocks under the page's own URL, and
// eval'd or injected code with an empty URL.
function scriptLabel(url, data) {
  if (!url) return { label: 'Scripts without a URL (eval or injected code)', isUrl: false };
  if (url === data.url || url === data.finalUrl) return { label: "Inline scripts in the page's HTML", isUrl: false };
  return { label: shortUrl(url), isUrl: true };
}

/**
 * @returns {{ skipped: string | null,
 *   transfers: { url: string, label: string, isUrl: boolean, type: string, bytes: number, advice: string, unusedPercent: number | null }[],
 *   unusedJs: { url: string, label: string, isUrl: boolean, unusedBytes: number, totalBytes: number, unusedPercent: number }[] }}
 */
function buildFixFirst(data, validity) {
  if (validity && validity.suspect) {
    return { skipped: 'The result is unverified, so these numbers may describe a block page rather than the real site.', transfers: [], unusedJs: [] };
  }
  const jsWaste = Array.isArray(data.jsWaste) ? data.jsWaste : [];
  const unusedByUrl = new Map(jsWaste.map((f) => [f.url, f]));

  const transfers = (Array.isArray(data.topResources) ? data.topResources : [])
    .filter((r) => r.size >= MIN_TRANSFER_BYTES)
    .sort((a, b) => b.size - a.size)
    .map((r) => {
      const unused = r.type === 'script' ? unusedByUrl.get(r.url) : undefined;
      return {
        url: r.url,
        label: shortUrl(r.url),
        isUrl: Boolean(r.url),
        type: r.type,
        bytes: r.size,
        advice: ADVICE[r.type] || DEFAULT_ADVICE,
        unusedPercent: unused ? unused.unusedPercent : null,
      };
    });

  const unusedJs = jsWaste
    .filter((f) => f.unusedBytes >= MIN_UNUSED_BYTES)
    .sort((a, b) => b.unusedBytes - a.unusedBytes)
    .map((f) => ({
      url: f.url,
      ...scriptLabel(f.url, data),
      unusedBytes: f.unusedBytes,
      totalBytes: f.totalScriptBytes,
      unusedPercent: f.unusedPercent,
    }));

  return { skipped: null, transfers, unusedJs };
}

module.exports = { buildFixFirst, FIX_FIRST_NOTES, MIN_TRANSFER_BYTES, MIN_UNUSED_BYTES, MAX_URL_DISPLAY };
