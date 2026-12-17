const test = require('node:test');
const assert = require('node:assert/strict');

const mapper = require('../server/services/ai/questionMapper');
const { assertAllowedUrl, assertPdf, isPdfMaterial } = require('../server/services/ai/materialSource');
const { _test: svc } = require('../server/services/ai/aiAssessmentService');

const gq = (over = {}) => ({
    question_id: 'Q1',
    question: 'Why is the dot product scaled by sqrt(d_k)?',
    question_type: 'MCQ',
    options: { A: 'Speed', B: 'Avoid tiny softmax gradients', C: 'Normalise V', D: 'Positivity' },
    correct_answer: 'B',
    explanation: 'Large dot products saturate softmax.',
    topic: 'Attention',
    difficulty: 'Medium',
    source_page: 1,
    source_section: '2. Self-Attention',
    evidence: 'prevents the dot products from growing excessively large',
    verification_status: 'source_only',
    ...over,
});

test('fromGenQuiz maps lettered options to the Academix index schema', () => {
    const q = mapper.fromGenQuiz(gq());
    assert.deepEqual(q.options, ['Speed', 'Avoid tiny softmax gradients', 'Normalise V', 'Positivity']);
    assert.equal(q.correctOptionIndex, 1);
    assert.equal(q.source.page, 1);
    assert.deepEqual(mapper.validateQuestion(q), []);
    // Existing Quiz schema fields plus the optional `topic` (used for weak-topic reports).
    assert.deepEqual(Object.keys(mapper.toAcademixQuestion(q)).sort(), ['correctOptionIndex', 'options', 'questionId', 'text', 'topic']);
});

test('fromGenQuiz resolves answers given as option text or "Option C"', () => {
    assert.equal(mapper.fromGenQuiz(gq({ correct_answer: 'Normalise V' })).correctOptionIndex, 2);
    assert.equal(mapper.fromGenQuiz(gq({ correct_answer: 'Option C' })).correctOptionIndex, 2);
    assert.equal(mapper.fromGenQuiz(gq({ correct_answer: 'd)' })).correctOptionIndex, 3);
});

test('unresolvable answer key is flagged, not silently guessed', () => {
    const q = mapper.fromGenQuiz(gq({ correct_answer: 'Z' }));
    assert.equal(q.correctOptionIndex, -1);
    assert.ok(mapper.validateQuestion(q).includes('Select the correct answer.'));
});

test('non-MCQ questions are dropped', () => {
    assert.equal(mapper.fromGenQuiz(gq({ question_type: 'Short Answer', options: null })), null);
});

test('validateQuestion rejects duplicate/empty options and short text', () => {
    const issues = mapper.validateQuestion({ text: 'Hi', options: ['a', 'A', ''], correctOptionIndex: 0 });
    assert.ok(issues.includes('Question text is too short.'));
    assert.ok(issues.includes('Options cannot be empty.'));
    assert.ok(issues.includes('Options must be distinct.'));
});

test('findDuplicates detects near-identical question text', () => {
    const a = mapper.fromGenQuiz(gq());
    const b = mapper.fromGenQuiz(gq({ question: 'why is the dot-product scaled by sqrt(d_k)' }));
    assert.equal(mapper.findDuplicates([a, b]).size, 1);
});

test('SSRF guard only allows https on allowlisted hosts', () => {
    const hosts = ['res.cloudinary.com'];
    assert.ok(assertAllowedUrl('https://res.cloudinary.com/demo/raw/upload/x.pdf', hosts));
    for (const bad of [
        'http://res.cloudinary.com/x.pdf',
        'https://169.254.169.254/latest/meta-data',
        'https://localhost/x.pdf',
        'https://res.cloudinary.com.evil.com/x.pdf',
        'https://user:pw@res.cloudinary.com/x.pdf',
        'https://res.cloudinary.com:8443/x.pdf',
        'file:///etc/passwd',
    ]) {
        assert.throws(() => assertAllowedUrl(bad, hosts), undefined, bad);
    }
});

test('assertPdf requires the %PDF magic header', () => {
    assert.ok(assertPdf(Buffer.from('%PDF-1.7 ...')));
    assert.throws(() => assertPdf(Buffer.from('<html>')));
});

test('isPdfMaterial excludes external links and non-PDF files', () => {
    assert.equal(isPdfMaterial({ mimeType: 'application/pdf', fileUrl: 'x' }), true);
    assert.equal(isPdfMaterial({ isExternalLink: true, fileUrl: 'https://x/y.pdf' }), false);
    assert.equal(isPdfMaterial({ mimeType: 'video/mp4', fileName: 'a.mp4' }), false);
});

test('cloud providers require explicit consent and institutional permission', () => {
    const cfg = { providers: ['groq', 'local', 'demo'], allowCloud: true };
    assert.throws(() => svc.assertProviderAllowed(cfg, 'groq', false), /Confirm/);
    assert.doesNotThrow(() => svc.assertProviderAllowed(cfg, 'groq', true));
    assert.doesNotThrow(() => svc.assertProviderAllowed(cfg, 'local', false));
    assert.throws(() => svc.assertProviderAllowed({ ...cfg, allowCloud: false }, 'groq', true), /disabled/);
    assert.throws(() => svc.assertProviderAllowed(cfg, 'openai', true), /not enabled/);
});

test('parseParams validates difficulty and count bounds', () => {
    const cfg = { providers: ['local'], allowCloud: true, maxQuestions: 20 };
    assert.throws(() => svc.parseParams({ difficulty: 'insane', questionCount: 5, provider: 'local' }, cfg));
    assert.throws(() => svc.parseParams({ difficulty: 'easy', questionCount: 21, provider: 'local' }, cfg));
    const p = svc.parseParams({ difficulty: 'Hard', questionCount: '5', provider: 'local', topic: ' Attention ' }, cfg);
    assert.equal(p.difficulty, 'hard');
    assert.equal(p.questionCount, 5);
    assert.equal(p.topic, 'Attention');
});
