/**
 * genquizClient.js — Server-to-server client for the GenQuiz FastAPI service.
 *
 * The browser never talks to GenQuiz. Every call carries the shared service token
 * and has a hard timeout. Errors are normalised into ApiError instances with
 * messages that are safe to show to faculty (no stack traces, no secrets).
 */
const ApiError = require('../../utils/ApiError');
const http = require('http');
const https = require('https');
const { getAiConfig } = require('../../config/aiConfig');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * JSON/GET requests go through node:http(s) rather than global fetch: Node's built-in
 * fetch (undici) silently gives up after 300 s waiting for response headers and reports
 * it as a network error. Local-model generation on CPU routinely takes longer than that,
 * so only our own timeout (and the caller's cancel signal) may end a request.
 */
const nodeRequest = (url, { method, headers, body, signal }) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method, headers, signal }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
});

const cancelledError = () => new ApiError(409, 'Generation was stopped.', 'AI_CANCELLED');

// Provider rate limits (e.g. Groq's per-minute and per-day caps) arrive from GenQuiz as a
// 500 whose detail says so. Retrying the whole request cannot succeed against a daily cap
// and only spends more of the allowance, so these are never retried here.
const RATE_LIMIT_RE = /rate[ _-]?limit|too many requests|\b429\b|(?:requests|tokens) per (?:day|minute)|\b(?:RPD|TPD|RPM|TPM)\b|quota/i;
const DAILY_RE = /per day|daily|\bRPD\b|\bTPD\b|quota/i;

/** Seconds from "try again in 1h2m3.5s" / "retry in 45s" / "try again in 7m32s", else null. */
const parseRetryAfterSeconds = (text) => {
    const m = String(text || '').match(/(?:try again|retry)\s+in\s+((?:\d+(?:\.\d+)?\s*(?:h|m|s|ms)\s*)+)/i);
    if (!m) return null;
    let secs = 0;
    for (const [, n, unit] of m[1].matchAll(/(\d+(?:\.\d+)?)\s*(ms|h|m|s)/gi)) {
        const v = Number(n);
        const u = unit.toLowerCase();
        secs += u === 'h' ? v * 3600 : u === 'm' ? v * 60 : u === 'ms' ? v / 1000 : v;
    }
    return secs > 0 ? Math.ceil(secs) : null;
};

const formatWait = (secs) => {
    if (secs < 90) return `${secs} seconds`;
    const mins = Math.ceil(secs / 60);
    if (mins < 90) return `${mins} minutes`;
    return `${Math.round(mins / 60)} hours`;
};

const isRateLimitDetail = (detail) => RATE_LIMIT_RE.test(String(detail || ''));

const rateLimitError = (detail) => {
    const daily = DAILY_RE.test(String(detail || ''));
    const retryAfterSeconds = parseRetryAfterSeconds(detail);
    const when = retryAfterSeconds
        ? `Try again in about ${formatWait(retryAfterSeconds)}.`
        : daily
            ? 'The daily limit resets within 24 hours.'
            : 'Wait a few minutes and try again. If it keeps happening, the provider\'s daily limit is probably used up (it resets within 24 hours).';
    const err = new ApiError(429, `The AI provider's ${daily ? 'daily ' : ''}rate limit was reached. ${when}`, 'AI_RATE_LIMITED');
    err.retryAfterSeconds = retryAfterSeconds;
    err.daily = daily;
    return err;
};

const call = async (path, { method = 'GET', json, formData, timeoutMs = 60000, retries = 0, signal, retry5xxWithinMs = Infinity } = {}) => {
    const cfg = getAiConfig();
    if (!cfg.configured) {
        throw new ApiError(503, 'AI service is not configured on this server.', 'AI_NOT_CONFIGURED');
    }

    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        if (signal?.aborted) throw cancelledError();
        const controller = new AbortController();
        let timedOut = false;
        const attemptStart = Date.now();
        const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
        const onCancel = () => controller.abort();
        signal?.addEventListener('abort', onCancel, { once: true });
        try {
            const headers = { 'X-Service-Token': cfg.serviceToken };
            let status;
            let text;
            if (formData) {
                const res = await fetch(`${cfg.serviceUrl}${path}`, {
                    method, headers, body: formData, signal: controller.signal, redirect: 'error',
                });
                status = res.status;
                text = await res.text();
            } else {
                let body;
                if (json !== undefined) {
                    body = Buffer.from(JSON.stringify(json));
                    headers['Content-Type'] = 'application/json';
                    headers['Content-Length'] = body.length;
                }
                ({ status, text } = await nodeRequest(`${cfg.serviceUrl}${path}`, {
                    method, headers, body, signal: controller.signal,
                }));
            }
            let data = null;
            try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }

            if (status < 200 || status >= 300) {
                const detail = typeof data?.detail === 'string'
                    ? data.detail
                    : Array.isArray(data?.detail) ? data.detail.map((d) => d.msg).join('; ') : `HTTP ${status}`;
                // A provider rate limit is not transient on our timescale: fail fast, no retry.
                if ((status >= 500 || status === 429) && isRateLimitDetail(detail)) {
                    throw rateLimitError(detail);
                }
                // A 502/503/504 without a GenQuiz error body comes from the hosting proxy while the
                // service is waking up, restarting or deploying. Nothing ran upstream, so retry it.
                const fromGenQuiz = !!data && data.detail !== undefined;
                if ([502, 503, 504].includes(status) && !fromGenQuiz) {
                    lastErr = new ApiError(503, 'The AI service is starting up or briefly unavailable. Wait a minute and try again.', 'AI_UNAVAILABLE');
                    if (attempt < retries) { await sleep(3000 * (attempt + 1)); continue; }
                    throw lastErr;
                }
                // Retry only on transient upstream failures.
                // ...but never after a slow failure, which would repeat minutes of model work.
                if (status >= 500 && attempt < retries && Date.now() - attemptStart < retry5xxWithinMs) {
                    lastErr = new ApiError(502, detail, 'AI_UPSTREAM_ERROR');
                    await sleep(800 * (attempt + 1));
                    continue;
                }
                if (status === 401 || (status === 503 && /token|credential|not configured|unauthori[sz]ed/i.test(String(detail)))) {
                    throw new ApiError(503, 'AI service rejected the gateway credentials.', 'AI_AUTH_FAILED');
                }
                if (status === 503) {
                    throw new ApiError(503, `The AI service is unavailable: ${String(detail).slice(0, 200)}`, 'AI_UNAVAILABLE');
                }
                const mapped = status === 404 ? 404 : status === 400 || status === 422 ? 400 : 502;
                throw new ApiError(mapped, `AI service: ${String(detail).slice(0, 400)}`, 'AI_UPSTREAM_ERROR');
            }
            return data;
        } catch (err) {
            if (err instanceof ApiError) throw err;
            const aborted = err.name === 'AbortError' || err.code === 'ABORT_ERR';
            if (aborted && signal?.aborted && !timedOut) throw cancelledError();
            if (aborted) {
                const mins = Math.round(timeoutMs / 60000);
                throw new ApiError(504, mins >= 1
                    ? `The AI service did not finish within ${mins} minute${mins === 1 ? '' : 's'}. The local model is slow on CPU: try fewer questions or a cloud provider.`
                    : 'AI service timed out.', 'AI_TIMEOUT');
            }
            lastErr = new ApiError(503, 'AI service is unreachable. Is GenQuiz running?', 'AI_UNAVAILABLE');
            // Retry when nothing could have started upstream: connection refused, or the
            // connection dropped/failed quickly (typical while a sleeping host is waking).
            const quick = Date.now() - attemptStart < 15000;
            const transient = err.code === 'ECONNREFUSED'
                || (quick && ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_SOCKET'].includes(err.code || err.cause?.code))
                || (quick && /socket hang up|fetch failed/i.test(String(err.message)));
            if (attempt < retries && transient) {
                await sleep(2000 * (attempt + 1));
                continue;
            }
            throw lastErr;
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onCancel);
        }
    }
    throw lastErr;
};

const health = () => call('/api/system/health', { timeoutMs: 5000 });
/** Wake a sleeping GenQuiz host (free hosting tiers take ~1 minute) before long work. */
const wake = () => call('/api/system/health', { timeoutMs: 90000, retries: 2 });
const providers = () => call('/api/integration/providers', { timeoutMs: 10000 });

const uploadPdf = (buffer, filename) => {
    const fd = new FormData();
    fd.append('file', new Blob([buffer], { type: 'application/pdf' }), filename || 'material.pdf');
    return call('/api/documents/upload', { method: 'POST', formData: fd, timeoutMs: 120000, retries: 2 });
};

// A quick upstream failure (e.g. malformed LLM output) is retried once; a slow one is
// not, since that would run the whole (possibly many-minute) generation again.
const generateQuiz = (payload, timeoutMs, signal) => call('/api/quizzes/generate', {
    method: 'POST', json: payload, timeoutMs, retries: 1, signal, retry5xxWithinMs: 60000,
});

/**
 * Ask GenQuiz to top up a partially delivered quiz. GenQuiz keeps the existing questions,
 * excludes them from the prompt (no duplicates) and targets under-covered sections.
 * Returns the full quiz (existing + new questions).
 */
const continueQuiz = (quizId, timeoutMs, signal, additionalCount) => {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(quizId || ''))) {
        throw new ApiError(502, 'AI service returned an invalid quiz id.', 'AI_UPSTREAM_ERROR');
    }
    return call(`/api/quizzes/${quizId}/continue`, {
        method: 'POST',
        json: additionalCount ? { additional_count: additionalCount } : {},
        timeoutMs, retries: 1, signal, retry5xxWithinMs: 60000,
    });
};

/** Check evidence quotes against the stored PDF text (no LLM call). items: [{evidence, page}] */
const checkEvidence = (documentId, items) => call('/api/integration/evidence/check', {
    method: 'POST', json: { document_id: documentId, items }, timeoutMs: 60000, retries: 1,
});

const tutorAsk = (payload) => call('/api/integration/tutor/ask', {
    method: 'POST', json: payload, timeoutMs: 120000, retries: 1, retry5xxWithinMs: 15000,
});

module.exports = {
    health, wake, providers, uploadPdf, generateQuiz, continueQuiz, checkEvidence, tutorAsk, _call: call,
    _test: { isRateLimitDetail, parseRetryAfterSeconds, rateLimitError },
};
