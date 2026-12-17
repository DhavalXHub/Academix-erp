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
export const verificationInfo = (status?: string | null, origin?: string): VerificationInfo | null => {
    if (origin === 'faculty') return null;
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
