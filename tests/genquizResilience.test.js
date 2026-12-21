/**
 * GenQuiz client resilience (2026-12-22): a sleeping or restarting AI host must not
 * break AI Studio. Proxy 502/503/504 responses and dropped connections are retried;
 * real credential failures are still reported as such. No network, no database.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.GENQUIZ_SERVICE_TOKEN = 'x'.repeat(40);
const genquiz = require('../server/services/ai/genquizClient');

/** Stub that answers request N with responses[N] = [status, body, contentType]. */
const stub = async (responses) => {
    let n = 0;
    const server = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => {
            const [status, body, type = 'application/json'] = responses[Math.min(n, responses.length - 1)];
            n += 1;
            if (status === 'drop') { req.socket.destroy(); return; }
            res.writeHead(status, { 'Content-Type': type });
            res.end(typeof body === 'string' ? body : JSON.stringify(body));
        });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    process.env.GENQUIZ_SERVICE_URL = `http://127.0.0.1:${server.address().port}`;
    return { count: () => n, close: () => new Promise((r) => server.close(r)) };
};

test('a proxy 503 (HTML, service waking up) is retried and then succeeds', async () => {
    const s = await stub([[503, '<html>Service Unavailable</html>', 'text/html'], [200, { status: 'ok' }]]);
    try {
        const out = await genquiz.wake();
        assert.equal(out.status, 'ok');
        assert.equal(s.count(), 2);
    } finally { await s.close(); }
});

test('a dropped connection is retried for evidence checks', async () => {
    const s = await stub([['drop'], [200, { results: [] }]]);
    try {
        const out = await genquiz.checkEvidence('d1', []);
        assert.deepEqual(out.results, []);
        assert.equal(s.count(), 2);
    } finally { await s.close(); }
});

test('repeated proxy errors end as AI_UNAVAILABLE, not as a credentials error', async () => {
    const s = await stub([[502, '<html>Bad Gateway</html>', 'text/html']]);
    try {
        await assert.rejects(genquiz.checkEvidence('d1', []), (err) => {
            assert.equal(err.code, 'AI_UNAVAILABLE');
            assert.match(err.message, /starting up/);
            return true;
        });
    } finally { await s.close(); }
});

test('GenQuiz rejecting the service token is still reported as AI_AUTH_FAILED, without retries', async () => {
    const s = await stub([[401, { detail: 'Invalid service token' }]]);
    try {
        await assert.rejects(genquiz.providers(), { code: 'AI_AUTH_FAILED' });
        assert.equal(s.count(), 1);
    } finally { await s.close(); }
});

test('a GenQuiz 503 about a missing token is AI_AUTH_FAILED; other GenQuiz 503s are AI_UNAVAILABLE', async () => {
    let s = await stub([[503, { detail: 'Service token not configured' }]]);
    try { await assert.rejects(genquiz.providers(), { code: 'AI_AUTH_FAILED' }); } finally { await s.close(); }
    s = await stub([[503, { detail: 'Model is loading' }]]);
    try { await assert.rejects(genquiz.providers(), { code: 'AI_UNAVAILABLE' }); } finally { await s.close(); }
});
