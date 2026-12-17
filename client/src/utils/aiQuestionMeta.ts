/**
 * Display helpers for AI-generated question metadata (source page, verification status).
 * Kept free of imports so it can be unit-tested directly by Node (tests/aiQuestionMeta.test.js).
 */

/** A source page is a positive integer; anything else (null, 0, NaN, "abc") is no page. */
export const validSourcePage = (page: unknown): number | null => {
    if (typeof page === 'number') return Number.isInteger(page) && page >= 1 ? page : null;
    if (typeof page === 'string' && /^\s*\d+\s*$/.test(page)) {
        const n = Number(page);
        return n >= 1 ? n : null;
    }
    return null;
};

/** Human-readable duration from seconds: "14 h 9 min", "7 min", "45 s". */
export const formatDuration = (seconds: number | null | undefined): string => {
    if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return 'soon';
    const s = Math.round(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    if (h) return m ? `${h} h ${m} min` : `${h} h`;
    if (s >= 60) return `${Math.round(s / 60)} min`;
    return `${s} s`;
};

/** One line describing the provider's remaining quota, or null when nothing is known yet. */
export const quotaLine = (q: {
    observed?: boolean; daily_limit_reached?: boolean; daily_limit_kind?: string | null; daily_limit_resets_in_s?: number | null;
    requests_remaining_today?: number | null; requests_limit_per_day?: number | null; requests_reset_s?: number | null;
} | null | undefined): { text: string; warn: boolean } | null => {
    if (!q) return null;
    if (q.daily_limit_reached) {
        return { text: `Daily ${q.daily_limit_kind === 'tokens per day' ? 'token' : 'request'} limit reached. Generation will fail until it resets in about ${formatDuration(q.daily_limit_resets_in_s)}.`, warn: true };
    }
    if (!q.observed || q.requests_remaining_today == null) return null;
    const left = q.requests_remaining_today;
    const of = q.requests_limit_per_day != null ? ` of ${q.requests_limit_per_day}` : '';
    // A 10-question quiz takes roughly 10–15 requests (generation, verification, top-ups).
    return {
        text: `${left}${of} requests left today (as of the last AI call). A 10-question quiz uses about 10–15 requests and roughly 30–40k tokens; the daily token limit can run out first.`,
        warn: left < 15,
    };
};

export type VerificationTone = 'ok' | 'info' | 'warn';

export interface VerificationInfo {
    label: string;
    detail: string;
    tone: VerificationTone;
    /** True when the answer key was not checked against the material. */
    needsCheck: boolean;
}

/**
 * Plain-language meaning of GenQuiz's verification_status (see GenQuiz answer_verifier.py).
 * Returns null for questions written by faculty, which were never machine-checked.
 */
export const verificationInfo = (status?: string | null, origin?: string, evidenceMatch?: string | null): VerificationInfo | null => {
    if (origin === 'faculty') return null;
    if (evidenceMatch === 'not_found') {
        return {
            label: 'Quote not in PDF',
            detail: 'The evidence quote does not appear in the PDF, so the citation is unsupported. Check the question and its answer against the material before approving.',
            tone: 'warn', needsCheck: true,
        };
    }
    switch (status) {
        case 'passed':
            return {
                label: 'Source + AI check',
                detail: 'The evidence quote overlaps the material and a second AI check agreed with the answer key. Automated checks can still be wrong.',
                tone: 'ok', needsCheck: false,
            };
        case 'source_only':
            return {
                label: 'Evidence matched',
                detail: 'The evidence quote overlaps the material by wording. No second check ran, so confirm the quote and the answer key.',
                tone: 'info', needsCheck: false,
            };
        case 'model_only':
            return {
                label: 'No evidence: check',
                detail: 'No usable evidence quote. Only an AI check agreed with the answer key. Check it against the material before approving.',
                tone: 'warn', needsCheck: true,
            };
        default:
            return {
                label: 'Unverified',
                detail: 'The answer key could not be checked against the material. Check the question and its answer carefully before approving.',
                tone: 'warn', needsCheck: true,
            };
    }
};
