/**
 * aiConfig.js — Feature flags and settings for Academix AI (GenQuiz integration).
 *
 * All AI features are OFF unless the GenQuiz service token is configured, so an
 * Academix deployment without the AI service behaves exactly as before.
 */

const bool = (value, fallback) => {
    if (value === undefined || value === null || value === '') return fallback;
    return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};

const list = (value, fallback) => String(value || fallback)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

const CLOUD_PROVIDERS = new Set(['groq', 'openai']);

const getAiConfig = () => {
    const serviceToken = process.env.GENQUIZ_SERVICE_TOKEN || '';
    const configured = serviceToken.length >= 32;
    return {
        configured,
        serviceUrl: (process.env.GENQUIZ_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/$/, ''),
        serviceToken,
        assessmentEnabled: configured && bool(process.env.AI_ASSESSMENT_ENABLED, true),
        tutorEnabled: configured && bool(process.env.AI_TUTOR_ENABLED, false),
        // Cloud inference must be explicitly allowed by the institution AND consented per request.
        allowCloud: bool(process.env.AI_ALLOW_CLOUD_INFERENCE, true),
        providers: list(process.env.AI_ALLOWED_PROVIDERS, 'groq,local,demo'),
        // Set true only when GenQuiz's local model runs on a GPU; on CPU it is too slow to be the default.
        localAccelerated: bool(process.env.AI_LOCAL_ACCELERATED, false),
        tutorProvider: (process.env.AI_TUTOR_PROVIDER || 'groq').toLowerCase(),
        // Hosts Express may download course material from (SSRF allowlist).
        downloadHosts: list(process.env.AI_ALLOWED_DOWNLOAD_HOSTS, 'res.cloudinary.com'),
        maxPdfBytes: Number(process.env.AI_MAX_PDF_MB || 20) * 1024 * 1024,
        maxQuestions: Math.min(Number(process.env.AI_MAX_QUESTIONS || 20), 50),
        // Questions asked per GenQuiz call. openai/gpt-oss-120b (8,000 tokens/min, no output cap)
        // returns 10 MCQs in ~4 s, so one call is enough. qwen/qwen3.8-27b on this Groq account is
        // capped at 1,000 output tokens/min (~250 per MCQ), so its top-ups are limited to 3.
        generationBatchSize: Math.min(Math.max(Number(process.env.AI_GENERATION_BATCH_SIZE || 10), 1), 20),
        // Models with that 1000-OTPM cap (qwen on Groq's free tier) get smaller top-up rounds.
        cappedModelBatchSize: 3,
        cappedModelPattern: /qwen/i,
        generationTimeoutMs: Number(process.env.AI_GENERATION_TIMEOUT_MS || 10 * 60 * 1000),
        maxConcurrentJobsPerUser: Number(process.env.AI_MAX_CONCURRENT_JOBS || 2),
    };
};

const isCloudProvider = (provider) => CLOUD_PROVIDERS.has(String(provider || '').toLowerCase());

module.exports = { getAiConfig, isCloudProvider };
