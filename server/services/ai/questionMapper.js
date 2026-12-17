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
    issues.push(...malformedIssues(q));
    return issues;
};

// Stock lead-ins the model repeats on every question; ignored when comparing questions.
const STOCK_STEM_RE = /^(?:according to|based on|as (?:described|stated|mentioned) in|from)\s+(?:the\s+)?(?:provided\s+|given\s+)?(?:text|document|passage|material|notes|excerpt|source)\s*,?\s*/i;
const STOP = new Set('a an the of to in on for and or is are was were be by with as at from that this which what how why does do its it their into than'.split(' '));

const contentWords = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
const jaccard = (a, b) => {
    if (!a.size || !b.size) return 0;
    let inter = 0;
    for (const w of a) if (b.has(w)) inter += 1;
    return inter / (a.size + b.size - inter);
};
const stem = (text) => String(text || '').trim().replace(STOCK_STEM_RE, '');
const correctText = (q) => (Array.isArray(q.options) ? String(q.options[q.correctOptionIndex] ?? '') : '');

/**
 * Are two questions the same question? Exact normalised text, a near-identical stem once
 * stock lead-ins are removed, or (catches rewording) the same correct answer backed by
 * the same evidence / a very similar stem. Different terms asked with the same wording
 * ("what is the function of tool X / tool Y") have different answers, so they are kept.
 */
const isDuplicatePair = (a, b) => {
    if (norm(a.text) && norm(a.text) === norm(b.text)) return true;
    const sa = contentWords(stem(a.text));
    const sb = contentWords(stem(b.text));
    if (jaccard(sa, sb) >= 0.9) return true;
    const ka = norm(correctText(a));
    if (ka.length < 12 || ka !== norm(correctText(b))) return false;
    const ea = a.source?.evidence;
    const eb = b.source?.evidence;
    if (ea && eb && jaccard(contentWords(ea), contentWords(eb)) >= 0.6) return true;
    return jaccard(sa, sb) >= 0.5;
};

/** Flag duplicate questions within a set (the later one of each pair). Returns Set of questionIds. */
const findDuplicates = (questions) => {
    const dups = new Set();
    const kept = [];
    for (const q of questions) {
        if (!norm(q.text)) continue;
        if (kept.some((k) => isDuplicatePair(k, q))) dups.add(q.questionId);
        else kept.push(q);
    }
    return dups;
};

// Malformed AI output seen in evaluation: a term compared with itself (eval Q29:
// "how does 'Bluesnarfing' differ from 'Bluesnarfing'") and placeholder wording.
const QUOTED_TERM_RE = /['"\u2018\u2019\u201c\u201d]([^'"\u2018\u2019\u201c\u201d]{2,60})['"\u2018\u2019\u201c\u201d]/g;
const COMPARISON_RE = /\b(?:differ|difference|different|compare|comparison|contrast|distinguish|versus|vs\.?|between)\b/i;
const PLACEHOLDER_RE = /\b(?:the other term|the latter term|the former term|term [XYZ]\b|concept [XYZ]\b|placeholder|lorem ipsum)|\[(?:insert|term|concept|blank)[^\]]*\]/i;

const malformedIssues = (q) => {
    const issues = [];
    const text = String(q.text || '');
    if (COMPARISON_RE.test(text)) {
        const terms = [...text.matchAll(QUOTED_TERM_RE)].map((m) => norm(m[1])).filter(Boolean);
        const unquoted = text.match(/\bbetween\s+(\w[\w-]*)\s+and\s+(\w[\w-]*)/i);
        if (new Set(terms).size < terms.length || (unquoted && norm(unquoted[1]) === norm(unquoted[2]))) {
            issues.push('The question compares a term with itself.');
        }
    }
    const all = [text, ...(Array.isArray(q.options) ? q.options : []), String(q.explanation || '')];
    if (all.some((t) => PLACEHOLDER_RE.test(String(t || '')))) {
        issues.push('The question or an option contains placeholder wording (e.g. "the other term").');
    }
    return issues;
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
    isDuplicatePair,
    malformedIssues,
    toSourcePage,
    sanitizeEditedQuestion,
    toAcademixQuestion,
    resolveAnswerIndex,
};
