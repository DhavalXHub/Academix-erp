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

const batchOf = (n, offset = 0) => Array.from({ length: n }, (_, i) => gq({
    question_id: `Q${offset + i + 1}`,
    question: `Distinct question number ${offset + i + 1} about Bluetooth attacks?`,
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
