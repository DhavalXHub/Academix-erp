/**
 * Generation quality eval — runs the real AI pipeline through the Academix gateway
 * (faculty login → upload PDF → generate → read draft) and measures what faculty get.
 *
 *   node tests/eval/generationEval.js <label> [--reps 2] [--counts 5,10] [--provider groq]
 *
 * Needs a RUNNING stack (Academix on BASE_URL + GenQuiz) and the seeded dev DB.
 * Sends the eval PDFs to the chosen provider (cloud consent is given explicitly).
 * Writes docs/ai/eval/<label>.json and docs/ai/eval/<label>_questions.md (for hand-checking).
 * Created drafts are discarded afterwards so they do not clutter AI Studio.
 *
 * "keySupported" is a heuristic, NOT correctness: the correct option shares more content
 * words with the cited evidence than any distractor does. Real correctness needs a human.
 */
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE_URL || 'http://localhost:5000';
const PASSWORD = 'password123'; // seed-only dev password from server/seedERP.js
const FACULTY = 'john.smith@academix.edu';
const PDFS = (process.env.EVAL_PDFS || [
    'D:/GenQuiz/sample_documents/attention_and_transformers.pdf',
    'D:/GenQuiz/sample_documents/bigdata_coursework_report.pdf',
].join(';')).split(';').filter(Boolean);

const args = process.argv.slice(2);
const label = args[0] && !args[0].startsWith('--') ? args[0] : `run-${Date.now()}`;
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const REPS = Number(opt('reps', 2));
const COUNTS = opt('counts', '5,10').split(',').map(Number);
const PROVIDER = opt('provider', 'groq');
const OUT_DIR = path.resolve(__dirname, '../../docs/ai/eval');

class Client {
    constructor() { this.cookies = {}; this.token = null; }
    cookieHeader() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '); }
    async req(method, url, { json, form } = {}) {
        const headers = { Cookie: this.cookieHeader() };
        if (this.token) headers.Authorization = `Bearer ${this.token}`;
        if (this.cookies.academix_csrf) headers['x-csrf-token'] = this.cookies.academix_csrf;
        let body;
        if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
        if (form) body = form;
        const res = await fetch(BASE + url, { method, headers, body });
        for (const c of res.headers.getSetCookie?.() || []) {
            const [kv] = c.split(';'); const i = kv.indexOf('=');
            this.cookies[kv.slice(0, i)] = kv.slice(i + 1);
        }
        return { status: res.status, data: await res.json().catch(() => null) };
    }
}

const STOP = new Set('the a an of to in and or for on with by is are was were be as at from that this it its which what how why when into than then their there these those not no can will has have had do does'.split(' '));
const words = (s) => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
const overlap = (a, b) => { let n = 0; for (const w of a) if (b.has(w)) n += 1; return a.size ? n / a.size : 0; };

const keySupported = (q) => {
    const ev = words(q.source?.evidence);
    if (!ev.size || q.correctOptionIndex < 0) return null; // cannot judge
    const scores = q.options.map((o) => overlap(words(o), ev));
    const best = scores[q.correctOptionIndex];
    return scores.every((s, i) => i === q.correctOptionIndex || s < best);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = async (client) => {
    client.token = null;
    await client.req('GET', '/health');
    const r = await client.req('POST', '/api/v1/auth/login', { json: { email: FACULTY, password: PASSWORD, role: 'faculty' } });
    if (r.status !== 200) throw new Error(`login failed: ${JSON.stringify(r.data?.error)}`);
    client.token = r.data.data.accessToken;
};

const runOne = async (client, courseId, pdf, count) => {
    await login(client); // access tokens last ~15 min; long eval runs must not expire mid-way
    const fd = new FormData();
    fd.append('courseId', courseId);
    fd.append('difficulty', 'medium');
    fd.append('questionCount', String(count));
    fd.append('provider', PROVIDER);
    fd.append('cloudConsent', 'true');
    fd.append('file', new Blob([fs.readFileSync(pdf)], { type: 'application/pdf' }), path.basename(pdf));
    const t0 = Date.now();
    const c = await client.req('POST', '/api/v1/ai/drafts', { form: fd });
    if (c.status !== 202) return { pdf: path.basename(pdf), requested: count, status: 'error', error: c.data?.error?.message || `HTTP ${c.status}` };
    const id = c.data.data.draft._id;
    let d;
    for (;;) {
        await sleep(2000);
        let poll = await client.req('GET', `/api/v1/ai/drafts/${id}`);
        if (poll.status === 401) { await login(client); poll = await client.req('GET', `/api/v1/ai/drafts/${id}`); }
        d = poll.data?.data?.draft;
        if (!d || d.status !== 'generating') break;
        if (Date.now() - t0 > 12 * 60 * 1000) break;
    }
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    const qs = d?.questions || [];
    const judged = qs.map(keySupported).filter((v) => v !== null);
    const sections = new Set(qs.map((q) => q.source?.section).filter(Boolean));
    const result = {
        pdf: path.basename(pdf),
        requested: count,
        delivered: qs.length,
        status: d?.status,
        error: d?.error || null,
        seconds,
        rounds: d?.generation?.rounds ?? 1,
        duplicates: d?.generation?.duplicates ?? null,
        distinctSections: sections.size,
        keySupported: judged.filter(Boolean).length,
        keyJudged: judged.length,
        withPage: qs.filter((q) => Number.isInteger(q.source?.page) && q.source.page >= 1).length,
        quoteNotInPdf: qs.filter((q) => q.source?.evidenceMatch === 'not_found').length,
        unverified: qs.filter((q) => (q.verificationStatus || 'unverified') === 'unverified' || q.source?.evidenceMatch === 'not_found').length,
        // A run refused by the provider's quota measures nothing about generation quality.
        quotaBlocked: !qs.length && /rate limit/i.test(String(d?.error || '')),
        invalidForApproval: qs.filter((q) => (q.issues || []).length).length,
        notes: d?.generation?.notes || [],
        questions: qs.map((q) => ({
            text: q.text, options: q.options, correct: q.correctOptionIndex,
            page: q.source?.page, section: q.source?.section, evidence: q.source?.evidence, evidenceMatch: q.source?.evidenceMatch || null,
            keySupported: keySupported(q),
        })),
    };
    await client.req('DELETE', `/api/v1/ai/drafts/${id}`);
    return result;
};

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');

(async () => {
    const client = new Client();
    await login(client);
    const courses = await client.req('GET', '/api/v1/enrollments/teaching');
    const list = courses.data?.data?.courses || courses.data?.data || [];
    const courseId = String((Array.isArray(list) ? list[0] : null)?._id || process.env.EVAL_COURSE_ID || '');
    if (!courseId) throw new Error('No course found for the faculty account (set EVAL_COURSE_ID).');

    const runs = [];
    for (let rep = 1; rep <= REPS; rep += 1) {
        for (const pdf of PDFS) {
            for (const count of COUNTS) {
                const r = await runOne(client, courseId, pdf, count);
                r.rep = rep;
                runs.push(r);
                console.log(`${r.pdf.padEnd(34)} ask ${String(count).padStart(2)} → got ${String(r.delivered ?? 0).padStart(2)}  ${String(r.seconds).padStart(5)} s  rounds ${r.rounds}  sections ${r.distinctSections}  key-supported ${r.keySupported}/${r.keyJudged}  ${r.status}${r.error ? ' — ' + r.error : ''}`);
            }
        }
    }

    const ok = runs.filter((r) => (r.status === 'ready' || r.status === 'failed') && !r.quotaBlocked);
    const sum = (k) => ok.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const summary = {
        label, provider: PROVIDER, date: new Date().toISOString(), runs: runs.length,
        requested: sum('requested'), delivered: sum('delivered'),
        deliveryRate: pct(sum('delivered'), sum('requested')),
        fullRuns: `${ok.filter((r) => r.delivered >= r.requested).length}/${runs.length}`,
        failedRuns: runs.filter((r) => r.status !== 'ready').length,
        avgSeconds: Math.round((sum('seconds') / (ok.length || 1)) * 10) / 10,
        maxSeconds: Math.max(0, ...ok.map((r) => r.seconds)),
        duplicates: sum('duplicates'),
        keySupportedRate: pct(sum('keySupported'), sum('keyJudged')),
        withPageRate: pct(sum('withPage'), sum('delivered')),
        invalidForApproval: sum('invalidForApproval'),
        quotaBlockedRuns: runs.filter((r) => r.quotaBlocked).length,
        quoteNotInPdf: sum('quoteNotInPdf'),
        unverified: sum('unverified'),
        batchSize: Number(process.env.AI_GENERATION_BATCH_SIZE || 3),
    };
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, `${label}.json`), JSON.stringify({ summary, runs }, null, 2));

    const md = [`# Questions from eval "${label}" (${PROVIDER})`, '', 'Mark each question ✅ correct / ❌ wrong answer key / ⚠️ unclear.', ''];
    let n = 0;
    for (const r of runs) {
        for (const q of r.questions || []) {
            n += 1;
            md.push(`## ${n}. ${q.text}`, '');
            q.options.forEach((o, i) => md.push(`- ${i === q.correct ? '**' : ''}${'ABCDEF'[i]}. ${o}${i === q.correct ? '** ← key' : ''}`));
            md.push('', `_Source: ${r.pdf}, p. ${q.page ?? '?'} · ${q.section || 'no section'} · evidence supports key: ${q.keySupported === null ? 'n/a' : q.keySupported ? 'yes' : 'no'}_`, '', '');
        }
    }
    fs.writeFileSync(path.join(OUT_DIR, `${label}_questions.md`), md.join('\n'));

    console.log('\nSUMMARY', JSON.stringify(summary, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
