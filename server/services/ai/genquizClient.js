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
                // Retry only on transient upstream failures.
                // ...but never after a slow failure, which would repeat minutes of model work.
                if (status >= 500 && attempt < retries && Date.now() - attemptStart < retry5xxWithinMs) {
                    lastErr = new ApiError(502, detail, 'AI_UPSTREAM_ERROR');
                    await sleep(800 * (attempt + 1));
                    continue;
                }
                if (status === 401 || status === 503) {
                    throw new ApiError(503, 'AI service rejected the gateway credentials.', 'AI_AUTH_FAILED');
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
            // Retry only when nothing could have started upstream (connection refused).
            if (attempt < retries && err.code === 'ECONNREFUSED') {
                await sleep(800 * (attempt + 1));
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
const providers = () => call('/api/integration/providers', { timeoutMs: 10000 });

const uploadPdf = (buffer, filename) => {
    const fd = new FormData();
    fd.append('file', new Blob([buffer], { type: 'application/pdf' }), filename || 'material.pdf');
    return call('/api/documents/upload', { method: 'POST', formData: fd, timeoutMs: 120000, retries: 1 });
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

const tutorAsk = (payload) => call('/api/integration/tutor/ask', {
    method: 'POST', json: payload, timeoutMs: 120000,
});

module.exports = { health, providers, uploadPdf, generateQuiz, continueQuiz, tutorAsk, _call: call };
