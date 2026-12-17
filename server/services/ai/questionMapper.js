/**
 * questionMapper.js — Converts GenQuiz output into the existing Academix MCQ schema
 * and validates questions before they can be approved.
 *
 * Academix question schema (models/Quiz.js) is preserved exactly:
 *   { questionId, text, options: [String], correctOptionIndex: Number }
 * AI-only metadata (explanation, citations, quality flags) lives on the AI draft.
 */
const crypto = require('crypto');

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * A source page is a positive integer or null. GenQuiz sends null when it rejects the model's
 * page; Number(null) is 0, so a plain numeric cast would invent a "page 0" reference.
 */
const toSourcePage = (page) => {
    if (page === null || page === undefined || typeof page === 'boolean') return null;
    if (typeof page === 'string' && !/^\s*\d+\s*$/.test(page)) return null;
    const n = Number(page);
    return Number.isInteger(n) && n >= 1 ? n : null;
};

/** Resolve a GenQuiz correct_answer ("B", "b)", "Option B", or the option text) to an index. */
const resolveAnswerIndex = (answer, optionKeys, optionValues) => {
    const raw = String(answer || '').trim();
    const target = norm(raw);
    if (!target) return -1;
    // Exact option text wins first, so an option like "A stack" is not read as letter A.
    const exact = optionValues.findIndex((v) => norm(v) === target);
    if (exact >= 0) return exact;
    const letter = raw.match(/^(?:option\s*)?\(?([A-F])\)?(?:[.):]|$|\s+[-–:]?\s*\S)/i);
    if (letter) {
        const idx = optionKeys.indexOf(letter[1].toUpperCase());
        if (idx >= 0) return idx;
    }
    return -1;
};

/** Map a single GenQuiz GeneratedQuestion. Returns null for non-MCQ questions. */
const fromGenQuiz = (q) => {
    if (!q || q.question_type !== 'MCQ' || !q.options || typeof q.options !== 'object') return null;
    const keys = Object.keys(q.options)
        .map((k) => String(k).trim().toUpperCase())
        .filter((k) => LETTERS.includes(k))
        .sort();
    const values = keys.map((k) => String(q.options[k] ?? q.options[k.toLowerCase()] ?? '').trim());
    const correctOptionIndex = resolveAnswerIndex(q.correct_answer, keys, values);

    return {
        questionId: crypto.randomUUID(),
        text: String(q.question || '').trim(),
        options: values,
        correctOptionIndex,
        explanation: String(q.explanation || '').trim(),
        topic: q.topic || '',
        difficulty: q.difficulty || '',
        source: {
            page: toSourcePage(q.source_page),
            section: q.source_section || null,
            document: q.source_document || null,
            evidence: q.evidence ? String(q.evidence).slice(0, 600) : null,
        },
        verificationStatus: q.verification_status || 'unverified',
        verificationNotes: Array.isArray(q.verification_notes) ? q.verification_notes.slice(0, 5) : [],
        origin: 'ai',
        edited: false,
    };
};

/**
 * Validate a question for approval. Returns a list of human-readable issues
 * (empty list = valid). Checks correctness of structure, not only JSON shape.
 */
const validateQuestion = (q) => {
    const issues = [];
    if (!q || typeof q !== 'object') return ['Question is malformed.'];
    const text = String(q.text || '').trim();
    if (text.length < 8) issues.push('Question text is too short.');
    if (text.length > 1000) issues.push('Question text is too long (max 1000 characters).');
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) {
        issues.push('A question needs between 2 and 6 options.');
    } else {
        const opts = q.options.map((o) => String(o || '').trim());
        if (opts.some((o) => !o)) issues.push('Options cannot be empty.');
        if (opts.some((o) => o.length > 500)) issues.push('An option is too long (max 500 characters).');
        if (new Set(opts.map(norm)).size !== opts.length) issues.push('Options must be distinct.');
        const idx = Number(q.correctOptionIndex);
        if (!Number.isInteger(idx) || idx < 0 || idx >= opts.length) {
            issues.push('Select the correct answer.');
        }
    }
    return issues;
};

/** Flag duplicate questions (by normalised text) within a set. Returns Set of duplicate questionIds. */
const findDuplicates = (questions) => {
    const seen = new Map();
    const dups = new Set();
    for (const q of questions) {
        const key = norm(q.text);
        if (!key) continue;
        if (seen.has(key)) dups.add(q.questionId);
        else seen.set(key, q.questionId);
    }
    return dups;
};

/** Sanitise faculty-edited question input coming from the browser. */
const sanitizeEditedQuestion = (input, existing) => ({
    ...(existing || {}),
    questionId: existing?.questionId || crypto.randomUUID(),
    text: String(input?.text ?? '').trim().slice(0, 1000),
    options: Array.isArray(input?.options) ? input.options.slice(0, 6).map((o) => String(o ?? '').trim().slice(0, 500)) : [],
    correctOptionIndex: Number.isInteger(Number(input?.correctOptionIndex)) ? Number(input.correctOptionIndex) : -1,
    explanation: String(input?.explanation ?? existing?.explanation ?? '').trim().slice(0, 2000),
    edited: existing
        ? existing.edited || existing.text !== String(input?.text ?? '').trim()
            || JSON.stringify(existing.options) !== JSON.stringify(input?.options)
            || existing.correctOptionIndex !== Number(input?.correctOptionIndex)
        : true,
    origin: existing?.origin || 'faculty',
});

/** Strip AI metadata to the exact Academix Quiz question schema. */
const toAcademixQuestion = (q) => ({
    questionId: q.questionId,
    text: q.text,
    options: q.options,
    correctOptionIndex: q.correctOptionIndex,
    topic: String(q.topic || q.source?.section || '').slice(0, 200),
});

module.exports = {
    fromGenQuiz,
    validateQuestion,
    findDuplicates,
    toSourcePage,
    sanitizeEditedQuestion,
    toAcademixQuestion,
    resolveAnswerIndex,
};
