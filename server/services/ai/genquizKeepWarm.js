/**
 * Keeps the GenQuiz service awake while Academix itself is running.
 *
 * On Render's free tier GenQuiz sleeps after ~15 minutes without traffic and takes
 * about a minute to wake. The AI status check gives up after 10 s, so the first
 * visitor after a quiet period saw "AI service offline". Pinging GenQuiz's public
 * health endpoint on start and every 10 minutes keeps it warm for as long as
 * Academix is awake (Academix still sleeps normally when nobody uses it, and then
 * the pings stop too).
 */
const { getAiConfig } = require('../../config/aiConfig');

const INTERVAL_MS = 10 * 60 * 1000;
const WAKE_TIMEOUT_MS = 90 * 1000;

const ping = async (baseUrl) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WAKE_TIMEOUT_MS);
    try {
        const res = await fetch(`${baseUrl}/api/system/health`, { signal: controller.signal });
        return res.ok;
    } catch (_) {
        return false;
    } finally {
        clearTimeout(timer);
    }
};

const startGenquizKeepWarm = () => {
    const cfg = getAiConfig();
    if (!cfg.configured || process.env.AI_KEEP_WARM === 'false') return null;
    const run = () => ping(cfg.serviceUrl).then((ok) => {
        if (!ok) console.warn('[AI] GenQuiz keep-warm ping did not succeed; it will retry.');
    });
    run();
    const handle = setInterval(run, INTERVAL_MS);
    if (handle.unref) handle.unref();
    return handle;
};

module.exports = { startGenquizKeepWarm };
