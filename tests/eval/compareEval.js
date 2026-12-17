/**
 * Compare eval results with identical settings. Merges several result files into one
 * "improved" set (e.g. a run split over two Groq quota windows) and prints it next to
 * the baseline. Quota-blocked runs are reported separately and excluded from rates.
 *
 *   node tests/eval/compareEval.js baseline final-rerun-a final-rerun-b
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'docs', 'ai', 'eval');
const [baseLabel, ...improved] = process.argv.slice(2);
if (!baseLabel || !improved.length) {
    console.error('Usage: node tests/eval/compareEval.js <baseline-label> <label> [<label> ...]');
    process.exit(2);
}
const load = (l) => JSON.parse(fs.readFileSync(path.join(DIR, `${l}.json`), 'utf8')).runs;
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const stats = (runs) => {
    const blocked = runs.filter((r) => r.quotaBlocked || (!r.delivered && /rate limit/i.test(String(r.error || ''))));
    const ok = runs.filter((r) => !blocked.includes(r) && (r.status === 'ready' || r.status === 'failed'));
    const sum = (k) => ok.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    return {
        'Runs (completed / quota-blocked / total)': `${ok.length} / ${blocked.length} / ${runs.length}`,
        'Delivered / requested': `${sum('delivered')} / ${sum('requested')} (${pct(sum('delivered'), sum('requested'))})`,
        'Complete runs': `${ok.filter((r) => r.delivered >= r.requested).length} / ${ok.length}`,
        'Avg / max seconds': `${Math.round(sum('seconds') / (ok.length || 1))} / ${Math.max(0, ...ok.map((r) => r.seconds))}`,
        'Evidence supports key (heuristic)': pct(sum('keySupported'), sum('keyJudged')),
        'With valid page': pct(sum('withPage'), sum('delivered')),
        'Quote not in PDF': r0(ok, 'quoteNotInPdf'),
        'Blocked for approval (issues)': String(sum('invalidForApproval')),
    };
};
const r0 = (ok, k) => (ok.some((r) => k in r) ? String(ok.reduce((a, r) => a + (Number(r[k]) || 0), 0)) : 'not measured');
const settings = (runs) => [...new Set(runs.map((r) => `${r.pdf}×${r.requested}`))].sort().join(', ');

const base = load(baseLabel);
const imp = improved.flatMap(load);
if (settings(base) !== settings(imp)) {
    console.warn(`WARNING: settings differ.\n  baseline: ${settings(base)}\n  improved: ${settings(imp)}`);
}
const a = stats(base);
const b = stats(imp);
console.log(`| Metric | ${baseLabel} | ${improved.join(' + ')} |\n|---|---|---|`);
for (const k of Object.keys(a)) console.log(`| ${k} | ${a[k]} | ${b[k]} |`);
