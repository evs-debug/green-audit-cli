# Page weight validation: green-audit CLI vs Lighthouse

Generated 2026-10-09T05:09:12.472Z by `node scripts/validate-against-lighthouse.js validation-sites.txt`.
Sites measured: 13 of 16; included in statistics: 13; excluded: 0.

## Setup
- Each tool: median of 3 runs per site, runs alternating between the tools (CLI then Lighthouse, Lighthouse then CLI, ...), one page load at a time with a 2 s pause.
- Both tools: the same headless Chrome binary, a fresh profile for every run, no network throttling, an 800×600 viewport at device scale factor 1, and Chrome's own headless user agent. This is a headless-vs-headless comparison; neither number is what a regular browser window would report.
- CLI: transferred bytes from Chrome DevTools Protocol events (byte method `cdp-encoded-v1`); suspect runs excluded from its median.
- Lighthouse: the `total-byte-weight` audit (`numericValue`), with `network-requests` used only for the diagnostic request count.
- The tools stop measuring at different points: the CLI measures at network idle (at most 2 open connections) plus about 1.5 s; Lighthouse waits for its own network-quiet signal (1 s of quiet, up to 45 s). Pages that keep loading (video, lazy content) can differ for that reason alone.
- Neither tool is ground truth. Differences are reported relative to Lighthouse: (CLI − Lighthouse) / Lighthouse.
- Versions: Node v24.18.0; Lighthouse 13.5.0; Chrome 150.0.0.0.

## Results

| Site | CLI (KB) | Lighthouse (KB) | CLI / Lighthouse | Difference relative to Lighthouse |
|---|---|---|---|---|
| https://example.com | 2.1 | 2.1 | 1.000 | +0.0% |
| https://info.cern.ch | 2.5 | 2.5 | 1.000 | +0.0% |
| https://news.ycombinator.com | 11.2 | 11.2 | 1.000 | -0.0% |
| https://en.wikipedia.org/wiki/India | 965.3 | 1012.8 | 0.953 | -4.7% |
| https://www.python.org | 484.8 | 484.9 | 1.000 | -0.0% |
| https://github.com | 4046.3 | 4935.8 | 0.820 | -18.0% |
| https://stackoverflow.com | 235.0 | 1476.8 | 0.159 | -84.1% |
| https://www.mozilla.org | 782.0 | 782.1 | 1.000 | -0.0% |
| https://www.bbc.com | 3494.5 | 4010.1 | 0.871 | -12.9% |
| https://www.theguardian.com | 946.5 | 1012.8 | 0.935 | -6.5% |
| https://www.amazon.in | 2384.4 | 10099.4 | 0.236 | -76.4% |
| https://www.flipkart.com | 4335.8 | 4654.5 | 0.932 | -6.8% |
| https://www.youtube.com | 3648.2 | 3655.2 | 0.998 | -0.2% |

## Statistics (n = 13)
- Mean absolute difference relative to Lighthouse: 16.1%
- Median CLI / Lighthouse ratio: 0.953
- Pearson correlation of log(bytes): 0.979
- Spearman rank correlation: 0.879

Sizes span several orders of magnitude, so the log correlation can be high even when per-site differences are large; the per-site differences above are the more informative figures.

## Sites differing by more than 25% relative to Lighthouse
- https://stackoverflow.com: -84.1% (ratio 0.159)
- https://www.amazon.in: -76.4% (ratio 0.236)

## Excluded sites
- None.
