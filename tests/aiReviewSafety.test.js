/**
 * Regression tests for the validation fixes of 2026-12-17:
 *   V1  a missing/invalid GenQuiz source_page stays null (never "page 0")
 *   V2  verification status is surfaced, and unverified questions are flagged for review
 *   L1  provider rate-limit errors are not retried, and already generated questions are kept
 *
 * Runs against a stub GenQuiz HTTP server; no database, no network, no Groq calls.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.env.GENQUIZ_SERVICE_TOKEN = 'x'.repeat(40);

const mapper = require('../server/services/ai/questionMapper');
const genquiz = require('../server/services/ai/genquizClient');
const AIQuizDraft = require('../server/models/AIQuizDraft');
const svc = require('../server/services/ai/aiAssessmentService');

const loadMeta = () => import(pathToFileURL(path.join(__dirname, '../client/src/utils/aiQuestionMeta.ts')).href);

const gq = (over = {}) => ({
    question_id: 'Q1',
    question: 'What does a Bluesnarfing attack do to a phone?',
    question_type: 'MCQ',
    options: { A: 'Copies data over Bluetooth', B: 'Sends spam', C: 'Drains battery', D: 'Reboots it' },
    correct_answer: 'A',
    explanation: 'Unauthorised access over Bluetooth.',
    source_page: 3,
    verification_status: 'source_only',
    ...over,
});

const RATE_LIMIT_DETAIL = 'Continuing quiz generation failed: Live LLM quiz generation failed: API Rate limit reached (groq). Please wait a moment before retrying.';

/** Stub GenQuiz: `routes` maps "METHOD path-prefix" to a handler returning [status, body]. */
const stubGenQuiz = async (routes) => {
    const hits = [];
    const server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
            // Health checks (the pre-generation wake-up) always succeed and are not counted.
            if (req.method === 'GET' && req.url === '/api/system/health') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'ok' }));
                return;
            }
            hits.push(`${req.method} ${req.url}`);
            const key = Object.keys(routes).find((k) => {
                const [m, p] = k.split(' ');
                return m === req.method && req.url.startsWith(p);
            });
            const [status, body] = key ? routes[key](raw ? JSON.parse(raw) : null, hits) : [404, { detail: 'not found' }];
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    process.env.GENQUIZ_SERVICE_URL = `http://127.0.0.1:${server.address().port}`;
    return { hits, close: () => new Promise((r) => server.close(r)) };
};

// ---------------------------------------------------------------- V1: source page
test('V1: null, missing or invalid source_page maps to null, never page 0', () => {
    for (const bad of [null, undefined, 0, '0', -1, '-2', 2.5, 'abc', '', true, NaN, Infinity]) {
        const q = mapper.fromGenQuiz(gq({ source_page: bad }));
        assert.equal(q.source.page, null, `source_page ${String(bad)} should map to null`);
    }
    assert.equal(mapper.fromGenQuiz(gq({ source_page: 7 })).source.page, 7);
    assert.equal(mapper.fromGenQuiz(gq({ source_page: '12' })).source.page, 12);
    const noPage = gq();
    delete noPage.source_page;
    assert.equal(mapper.fromGenQuiz(noPage).source.page, null);
});

test('V1: the review UI never treats page 0 (stored before the fix) as a source reference', async () => {
    const { validSourcePage } = await loadMeta();
    for (const bad of [0, null, undefined, -3, 1.5, 'x', '0', NaN]) assert.equal(validSourcePage(bad), null, String(bad));
    assert.equal(validSourcePage(1), 1);
    assert.equal(validSourcePage('20'), 20);
});

// ---------------------------------------------------------------- V2: verification status
test('V2: unverified and missing statuses are flagged for review; checked ones are not', async () => {
    const { verificationInfo } = await loadMeta();
    for (const st of ['unverified', undefined, null, '', 'something_new']) {
        const v = verificationInfo(st, 'ai');
        assert.equal(v.needsCheck, true, `status ${String(st)}`);
        assert.equal(v.tone, 'warn');
    }
    assert.equal(verificationInfo('unverified', 'ai').label, 'Unverified');
    assert.equal(verificationInfo('model_only', 'ai').needsCheck, true);
    assert.equal(verificationInfo('source_only', 'ai').needsCheck, false);
    assert.equal(verificationInfo('passed', 'ai').needsCheck, false);
    // Faculty-written questions were never machine-checked and carry no AI status.
    assert.equal(verificationInfo(undefined, 'faculty'), null);
});

test('V2: the mapper keeps GenQuiz verification_status and defaults to unverified', () => {
    assert.equal(mapper.fromGenQuiz(gq({ verification_status: 'unverified' })).verificationStatus, 'unverified');
    assert.equal(mapper.fromGenQuiz(gq({ verification_status: 'passed' })).verificationStatus, 'passed');
    const none = gq();
    delete none.verification_status;
    assert.equal(mapper.fromGenQuiz(none).verificationStatus, 'unverified');
});

// ---------------------------------------------------------------- L1: rate limits
test('L1: rate-limit detection and retry-after parsing', () => {
    const { isRateLimitDetail, parseRetryAfterSeconds, rateLimitError } = genquiz._test;
    assert.equal(isRateLimitDetail(RATE_LIMIT_DETAIL), true);
    assert.equal(isRateLimitDetail('Rate limit reached for model `x` on requests per day (RPD): Limit 100, Used 100. Please try again in 7m32.5s.'), true);
    assert.equal(isRateLimitDetail('Quiz generation failed: JSON parsing failed'), false);
    assert.equal(parseRetryAfterSeconds('Please try again in 7m32.5s.'), 453);
    assert.equal(parseRetryAfterSeconds('try again in 1h2m'), 3720);
    assert.equal(parseRetryAfterSeconds('retry in 45s'), 45);
    assert.equal(parseRetryAfterSeconds('Please wait a moment before retrying.'), null);

    const daily = rateLimitError('requests per day (RPD): Limit 100. Please try again in 14h24m0s.');
    assert.equal(daily.statusCode, 429);
    assert.equal(daily.code, 'AI_RATE_LIMITED');
    assert.equal(daily.daily, true);
    assert.equal(daily.retryAfterSeconds, 51840);
    assert.match(daily.message, /daily rate limit/);
    assert.match(daily.message, /about 14 hours/);

    const generic = rateLimitError(RATE_LIMIT_DETAIL);
    assert.equal(generic.retryAfterSeconds, null);
    assert.match(generic.message, /Wait a few minutes/);
});

test('L1: a rate-limited generate request is sent once, not retried', async () => {
    const stub = await stubGenQuiz({ 'POST /api/quizzes/generate': () => [500, { detail: RATE_LIMIT_DETAIL }] });
    try {
        await assert.rejects(genquiz.generateQuiz({ document_id: 'd' }, 30000), (err) => {
            assert.equal(err.code, 'AI_RATE_LIMITED');
            assert.equal(err.statusCode, 429);
            return true;
        });
        assert.equal(stub.hits.length, 1);
    } finally { await stub.close(); }
});

test('L1: a rate-limited continue request is sent once, and a 429 status is handled the same', async () => {
    const stub = await stubGenQuiz({ 'POST /api/quizzes/': () => [429, { detail: 'Too Many Requests' }] });
    try {
        await assert.rejects(genquiz.continueQuiz('q1', 30000, undefined, 4), { code: 'AI_RATE_LIMITED' });
        assert.equal(stub.hits.length, 1);
    } finally { await stub.close(); }
});

test('L1: other fast 500s (e.g. malformed model output) are still retried once', async () => {
    const stub = await stubGenQuiz({ 'POST /api/quizzes/generate': () => [500, { detail: 'JSON parsing failed' }] });
    try {
        await assert.rejects(genquiz.generateQuiz({ document_id: 'd' }, 30000), { code: 'AI_UPSTREAM_ERROR' });
        assert.equal(stub.hits.length, 2);
    } finally { await stub.close(); }
});

/** Minimal stand-in for a Mongoose draft document so runGeneration can run without a DB. */
const fakeDraft = (questionCount) => {
    const d = {
        _id: '000000000000000000000001',
        status: 'generating',
        genquizDocumentId: 'doc-1',
        params: { questionCount, difficulty: 'medium', provider: 'groq', topic: '' },
        generation: { startedAt: new Date() },
        questions: [],
        error: null,
        saved: 0,
        set(k, v) { this[k] = v; },
        async save() { this.saved += 1; },
    };
    return d;
};

const withFakeModel = async (draft, fn) => {
    const orig = { findById: AIQuizDraft.findById, updateOne: AIQuizDraft.updateOne };
    AIQuizDraft.findById = () => {
        const p = Promise.resolve(draft);
        p.select = () => ({ lean: async () => ({ status: 'generating' }) });
        return p;
    };
    AIQuizDraft.updateOne = () => Promise.resolve();
    try { await fn(); } finally { Object.assign(AIQuizDraft, orig); }
};

const TOPICS = ['Bluesnarfing', 'Bluejacking', 'Bluebugging', 'phishing', 'keyloggers', 'spyware', 'trojans', 'worms', 'steganography', 'proxies'];
const batchOf = (n, offset = 0) => Array.from({ length: n }, (_, i) => gq({
    question_id: `Q${offset + i + 1}`,
    question: `Which statement correctly describes ${TOPICS[(offset + i) % TOPICS.length]} attacks?`,
    options: { A: `Correct description of ${TOPICS[(offset + i) % TOPICS.length]}`, B: 'Sends spam', C: 'Drains battery', D: 'Reboots it' },
}));

test('L1: a rate-limited top-up keeps the questions already generated and explains why', async () => {
    let continues = 0;
    const stub = await stubGenQuiz({
        'POST /api/quizzes/generate': () => [200, { quiz_id: 'quiz-1', questions: batchOf(4), model: 'm', provider: 'groq' }],
        'POST /api/quizzes/quiz-1/continue': () => { continues += 1; return [500, { detail: RATE_LIMIT_DETAIL }]; },
    });
    const draft = fakeDraft(10);
    try {
        await withFakeModel(draft, () => svc._test.runGeneration(draft._id));
        assert.equal(draft.status, 'ready');
        assert.equal(draft.questions.length, 4);
        assert.equal(continues, 1, 'the rate-limited top-up must not be retried');
        const note = draft.generation.notes.find((n) => n.startsWith('Top-up stopped:'));
        assert.ok(note, 'a top-up note is recorded');
        assert.match(note, /rate limit was reached/);
        assert.match(note, /The 4 questions already generated were kept\./);
        assert.equal(draft.saved, 1);
    } finally { await stub.close(); }
});

test('L1: a rate-limited first round fails the draft with a useful message after one request', async () => {
    const stub = await stubGenQuiz({ 'POST /api/quizzes/generate': () => [500, { detail: RATE_LIMIT_DETAIL }] });
    const draft = fakeDraft(5);
    try {
        await withFakeModel(draft, () => svc._test.runGeneration(draft._id));
        assert.equal(draft.status, 'failed');
        assert.match(draft.error, /rate limit was reached/);
        assert.equal(stub.hits.length, 1);
    } finally { await stub.close(); }
});

// ---------------------------------------------------------------- V3/V4/V5 (2026-12-17, second pass)
const mq = (text, options, correct, evidence, extra = {}) => ({
    questionId: `id-${Math.random()}`, text, options, correctOptionIndex: correct,
    source: { page: 5, evidence }, verificationStatus: 'source_only', verificationNotes: [], ...extra,
});

test('V4: a term compared with itself and placeholder wording are flagged (eval Q29)', () => {
    const q29 = mq("Based on the provided text, how does 'Bluesnarfing' differ from 'Bluesnarfing' in terms of the attacker's interaction with the device?",
        ['Bluesnarfing involves copying data, while the other term involves remotely accessing the phone without user\'s awareness', 'B', 'C', 'D'], 0, 'x');
    const issues = mapper.validateQuestion(q29);
    assert.ok(issues.some((i) => /compares a term with itself/.test(i)));
    assert.ok(issues.some((i) => /placeholder/.test(i)));
    const fine = mq("How does 'Bluesnarfing' differ from 'Bluejacking'?", ['Copies data', 'Sends messages', 'Drains battery', 'Reboots'], 0, 'x');
    assert.deepEqual(mapper.malformedIssues(fine), []);
    // Legitimate DSA wording is not a placeholder.
    assert.deepEqual(mapper.malformedIssues(mq('What is the first term of the sequence [1, 2, 4, 8]?', ['1', '2', '4', '8'], 0, 'x')), []);
});

test('V5: reworded repeats (same answer + same evidence) are duplicates; same stock wording is not (eval Q16/Q21, Q37/Q41)', () => {
    const ans = 'It creates a svchost.exe file in the Windows start-up folder to allow full control of the device.';
    const q16 = mq('According to the provided text, what is the primary mechanism by which the Brador Trojan affects the Windows CE operating system?', [ans, 'b', 'c', 'd'], 0,
        'Brador Trojan: It affects the Windows CE OS by creating a svchost.exe file in the Windows start-up folder which allows full control of the device.');
    const q21 = mq('According to the provided text, what is the primary mechanism by which the Brador Trojan compromises a device running Windows CE?', ['b', ans, 'c', 'd'], 1,
        'd. Brador Trojan: It affects the Windows CE OS by creating a svchost.exe file in the Windows start-up folder which allows full control of the device.');
    const q37 = mq("According to the provided text, what is the specific function of the tool 'CowPatty' in the context of wireless network security?",
        ['It is a brute force tool for cracking WPA-PSK.', 'b', 'c', 'd'], 0, 'CowPatty: This tool is used as a brute force tool for cracking WPA-PSK.');
    const q41 = mq("According to the provided text, what is the primary function of the tool 'Airsnort' in the context of wireless network security?",
        ['It is used to sniff and crack WEP keys.', 'b', 'c', 'd'], 0, 'Airsnort: This tool is very easy and is usually used to sniff and crack WEP keys');
    assert.deepEqual([...mapper.findDuplicates([q16, q21])], [q21.questionId]);
    assert.equal(mapper.findDuplicates([q37, q41]).size, 0);
    assert.equal(mapper.isDuplicatePair(q16, q37), false);
    // Exact text duplicates are still caught.
    assert.equal(mapper.findDuplicates([q37, { ...q37, questionId: 'other' }]).size, 1);
});

test('V3: evidence check marks quotes missing from the PDF unverified and corrects wrong pages', async () => {
    const stub = await stubGenQuiz({
        'POST /api/integration/evidence/check': (body) => [200, { results: body.items.map((it, i) => [
            { match: 'not_found', pages: [], share: 0.4, page_ok: null },
            { match: 'exact', pages: [20], share: 1, page_ok: false },
            { match: 'exact', pages: [5], share: 1, page_ok: true },
            { match: 'close', pages: [7], share: 0.85, page_ok: null },
        ][i]) }],
    });
    try {
        const qs = [mq('Q one?', ['a', 'b'], 0, 'misquote'), mq('Q two?', ['a', 'b'], 0, 'quote'), mq('Q three?', ['a', 'b'], 0, 'quote'),
            mq('Q four?', ['a', 'b'], 0, 'quote', { source: { page: null, evidence: 'quote' } })];
        const notes = await svc._test.applyEvidenceCheck('ab'.repeat(32), qs);
        assert.equal(qs[0].verificationStatus, 'unverified');
        assert.equal(qs[0].source.evidenceMatch, 'not_found');
        assert.match(qs[0].verificationNotes[0], /not found in the PDF/);
        assert.equal(qs[1].source.page, 20);
        assert.match(qs[1].verificationNotes[0], /Cited page 5 corrected to page 20/);
        assert.equal(qs[2].source.page, 5);
        assert.equal(qs[2].verificationStatus, 'source_only');
        assert.equal(qs[3].source.page, 7);
        assert.ok(notes.some((n) => /1 quote was not found/.test(n)));
        assert.ok(notes.some((n) => /2 page references corrected/.test(n)));
    } finally { await stub.close(); }
});

test('V3: an unavailable evidence check never fails generation', async () => {
    const stub = await stubGenQuiz({});
    try {
        const qs = [mq('Q one?', ['a', 'b'], 0, 'quote')];
        const notes = await svc._test.applyEvidenceCheck('ab'.repeat(32), qs);
        assert.equal(qs[0].verificationStatus, 'source_only');
        assert.match(notes[0], /Evidence check unavailable/);
    } finally { await stub.close(); }
});

test('V2/V3: a quote missing from the PDF is flagged in the review UI', async () => {
    const { verificationInfo } = await loadMeta();
    const v = verificationInfo('source_only', 'ai', 'not_found');
    assert.equal(v.needsCheck, true);
    assert.equal(v.label, 'Quote not in PDF');
});

test('L6: quota line shows remaining requests and a daily-limit warning', async () => {
    const { quotaLine } = await loadMeta();
    assert.equal(quotaLine(null), null);
    assert.equal(quotaLine({ observed: false }), null);
    const ok = quotaLine({ observed: true, requests_remaining_today: 41, requests_limit_per_day: 100 });
    assert.match(ok.text, /41 of 100 requests left today/);
    assert.equal(ok.warn, false);
    assert.equal(quotaLine({ observed: true, requests_remaining_today: 9, requests_limit_per_day: 100 }).warn, true);
    const blocked = quotaLine({ daily_limit_reached: true, daily_limit_resets_in_s: 50976 });
    assert.equal(blocked.warn, true);
    assert.match(blocked.text, /resets in about 14 h 10 min/);
});

test('V4: generation drops malformed questions and records it', async () => {
    const bad = gq({ question_id: 'B1', question: "How does 'Bluesnarfing' differ from 'Bluesnarfing'?" });
    const stub = await stubGenQuiz({
        'POST /api/quizzes/generate': () => [200, { quiz_id: 'quiz-2', questions: [...batchOf(2), bad], model: 'm', provider: 'groq' }],
        'POST /api/integration/evidence/check': (body) => [200, { results: body.items.map(() => ({ match: 'exact', pages: [3], share: 1, page_ok: true })) }],
    });
    const draft = fakeDraft(2);
    try {
        await withFakeModel(draft, () => svc._test.runGeneration(draft._id));
        assert.equal(draft.status, 'ready');
        assert.equal(draft.questions.length, 2);
        assert.ok(draft.questions.every((q) => !/differ from/.test(q.text)));
        assert.ok(draft.generation.notes.some((n) => /Removed 1 malformed question/.test(n)));
        assert.ok(draft.questions.every((q) => q.source.evidenceMatch === 'exact'));
    } finally { await stub.close(); }
});

// ---------------------------------------------------------------- Finalization pass (2026-12-17)
test('Final pass: isDuplicatePair catches reworded same-evidence duplicate (eval Q42/Q44) without false positives', () => {
    const ev = 'Unlike viruses or worms, Trojans do not replicate themselves but they can be equally destructive.';
    const q42 = mq('Based on the text, how does a Trojan Horse differ from viruses or worms in terms of replication?',
        ['Faster', 'Trojans do not replicate themselves, whereas viruses and worms do.', 'Host file', 'Standalone'], 1, ev);
    const q44 = mq('Based on the text, what is the primary characteristic of a Trojan Horse regarding its replication capabilities compared to viruses or worms?',
        ['Faster', 'Trojans do not replicate themselves but can be equally destructive.', 'Host file', 'Wireless'], 1, ev);
    assert.equal(mapper.isDuplicatePair(q42, q44), true);
    assert.deepEqual([...mapper.findDuplicates([q42, q44])], [q44.questionId]);

    // Same evidence, clearly distinct questions/answers must NOT be flagged.
    const a = mq('What is the primary goal of a Smurf attack?', ['Floods via spoofed broadcast ping', 'Encrypts disk', 'Logs keys', 'Hijacks DNS'], 0,
        'Smurf attack floods a target system via spoofed broadcast ping messages. Nuke sends fragmented packets.');
    const b = mq('What does a Nuke attack send?', ['Sends fragmented or invalid packets', 'Encrypts disk', 'Logs keys', 'Hijacks DNS'], 0,
        'Smurf attack floods a target system via spoofed broadcast ping messages. Nuke sends fragmented packets.');
    assert.equal(mapper.isDuplicatePair(a, b), false);

    // Same stock wording for different tools (eval Q37 vs Q41) stays distinct.
    const q37 = mq("According to the provided text, what is the specific function of the tool 'CowPatty' in the context of wireless network security?",
        ['Sniff WEP', 'It is a brute force tool for cracking WPA-PSK.', 'Scan beacons', 'Display SSIDs'], 1,
        'CowPatty: This tool is used as a brute force tool for cracking WPA-PSK.');
    const q41 = mq("According to the provided text, what is the primary function of the tool 'Airsnort' in the context of wireless network security?",
        ['Display SSIDs', 'Crack WPA-PSK', 'It is used to sniff and crack WEP keys.', 'Scan beacons'], 2,
        'Airsnort: This tool is very easy and is usually used to sniff and crack WEP keys');
    assert.equal(mapper.isDuplicatePair(q37, q41), false);
});

test('Final pass: resolveAnswerIndex rejects unrelated prose starting with "A ", repairs minor option/type formatting', () => {
    assert.equal(mapper.resolveAnswerIndex('A virus replicates itself', ['A', 'B', 'C', 'D'], ['Option one', 'Option two', 'Option three', 'Option four']), -1);
    assert.equal(mapper.resolveAnswerIndex('Option C', ['A', 'B', 'C', 'D'], ['w', 'x', 'y', 'z']), 2);
    assert.equal(mapper.resolveAnswerIndex('B - Avoid tiny gradients', ['A', 'B', 'C', 'D'], ['w', 'Avoid tiny gradients', 'y', 'z']), 1);
    assert.equal(mapper.resolveAnswerIndex('B: some label', ['A', 'B', 'C', 'D'], ['w', 'x', 'y', 'z']), 1);

    const repaired = mapper.fromGenQuiz(gq({
        question_type: 'mcq',
        options: { 'a)': 'Alpha', 'Option B': 'Beta', 'C.': 'Gamma', D: 'Delta' },
        correct_answer: 'b)',
    }));
    assert.ok(repaired);
    assert.deepEqual(repaired.options, ['Alpha', 'Beta', 'Gamma', 'Delta']);
    assert.equal(repaired.correctOptionIndex, 1);
});

test('Final pass: sanitizeEditedQuestion never turns null/empty/false answer index into option A (0)', () => {
    for (const bad of [null, undefined, '', ' ', false, true, 'abc', 1.5]) {
        const out = mapper.sanitizeEditedQuestion({ text: 'Valid question text?', options: ['A', 'B'], correctOptionIndex: bad }, null);
        assert.equal(out.correctOptionIndex, -1, `expected -1 for ${String(bad)}`);
    }
    const ok = mapper.sanitizeEditedQuestion({ text: 'Valid question text?', options: ['A', 'B'], correctOptionIndex: '1' }, null);
    assert.equal(ok.correctOptionIndex, 1);
});

test('Final pass: approveDraft controller reports published vs unpublished accurately', async () => {
    const aiController = require('../server/controllers/aiController');
    const origApprove = svc.approveDraft;
    const callApprove = async (isActive) => {
        svc.approveDraft = async () => ({ draft: {}, quiz: { _id: 'q1', isActive } });
        let body = null;
        await new Promise((resolve, reject) => {
            const res = {
                status() { return this; },
                json(payload) { body = payload; resolve(); return this; },
            };
            aiController.approveDraft({ user: { id: 'u1' }, params: { id: 'd1' }, body: { publish: isActive } }, res, reject);
        });
        return body;
    };
    try {
        assert.match((await callApprove(true)).message, /published/i);
        assert.match((await callApprove(false)).message, /unpublished/i);
    } finally {
        svc.approveDraft = origApprove;
    }
});

test('Release: isDocMissingError detects ephemeral-disk 404s for auto-reindex', () => {
    assert.equal(svc._test.isDocMissingError({ statusCode: 404, message: 'AI service: Document abcdef not indexed' }), true);
    assert.equal(svc._test.isDocMissingError({ statusCode: 404, message: 'Document not found' }), true);
    assert.equal(svc._test.isDocMissingError({ statusCode: 404, message: 'Route not found' }), false);
    assert.equal(svc._test.isDocMissingError({ statusCode: 500, message: 'Document abc not indexed' }), false);
});
