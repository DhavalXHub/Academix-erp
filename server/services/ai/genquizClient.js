/**
 * genquizClient.js — Server-to-server client for the GenQuiz FastAPI service.
 *
 * The browser never talks to GenQuiz. Every call carries the shared service token
 * and has a hard timeout. Errors are normalised into ApiError instances with
 * messages that are safe to show to faculty (no stack traces, no secrets).
 */
const ApiError = require('../../utils/ApiError');
const { getAiConfig } = require('../../config/aiConfig');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const call = async (path, { method = 'GET', json, formData, timeoutMs = 60000, retries = 0 } = {}) => {
    const cfg = getAiConfig();
    if (!cfg.configured) {
        throw new ApiError(503, 'AI service is not configured on this server.', 'AI_NOT_CONFIGURED');
    }

    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const headers = { 'X-Service-Token': cfg.serviceToken };
            let body;
            if (json !== undefined) {
                headers['Content-Type'] = 'application/json';
                body = JSON.stringify(json);
            } else if (formData) {
                body = formData;
            }
            const res = await fetch(`${cfg.serviceUrl}${path}`, {
                method, headers, body, signal: controller.signal, redirect: 'error',
            });
            const text = await res.text();
            let data = null;
            try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }

            if (!res.ok) {
                const detail = typeof data?.detail === 'string'
                    ? data.detail
                    : Array.isArray(data?.detail) ? data.detail.map((d) => d.msg).join('; ') : `HTTP ${res.status}`;
                // Retry only on transient upstream failures.
                if (res.status >= 500 && attempt < retries) {
                    lastErr = new ApiError(502, detail, 'AI_UPSTREAM_ERROR');
                    await sleep(800 * (attempt + 1));
                    continue;
                }
                if (res.status === 401 || res.status === 503) {
                    throw new ApiError(503, 'AI service rejected the gateway credentials.', 'AI_AUTH_FAILED');
                }
                const status = res.status === 404 ? 404 : res.status === 400 || res.status === 422 ? 400 : 502;
                throw new ApiError(status, `AI service: ${String(detail).slice(0, 400)}`, 'AI_UPSTREAM_ERROR');
            }
            return data;
        } catch (err) {
            if (err instanceof ApiError) throw err;
            lastErr = err.name === 'AbortError'
                ? new ApiError(504, 'AI service timed out.', 'AI_TIMEOUT')
                : new ApiError(503, 'AI service is unreachable. Is GenQuiz running?', 'AI_UNAVAILABLE');
            if (attempt < retries && err.name !== 'AbortError') {
                await sleep(800 * (attempt + 1));
                continue;
            }
            throw lastErr;
        } finally {
            clearTimeout(timer);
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

const generateQuiz = (payload, timeoutMs) => call('/api/quizzes/generate', {
    method: 'POST', json: payload, timeoutMs, retries: 1,
});

const tutorAsk = (payload) => call('/api/integration/tutor/ask', {
    method: 'POST', json: payload, timeoutMs: 120000,
});

module.exports = { health, providers, uploadPdf, generateQuiz, tutorAsk };
