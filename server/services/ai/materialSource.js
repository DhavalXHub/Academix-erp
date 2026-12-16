/**
 * materialSource.js — Safely obtain the PDF bytes of a course material.
 *
 * SSRF protections:
 *   - Only https:// URLs on an explicit host allowlist (default: res.cloudinary.com).
 *   - No credentials in URL, no non-default ports, no redirects followed.
 *   - Size capped while streaming; content must start with %PDF.
 * Legacy local uploads (/uploads/...) are resolved via the existing path-traversal-safe helper.
 */
const fs = require('fs');
const ApiError = require('../../utils/ApiError');
const { getAiConfig } = require('../../config/aiConfig');
const { resolveUploadedFilePath, getUploadRoots } = require('../../utils/uploadStorage');
const path = require('path');

const assertAllowedUrl = (rawUrl, allowedHosts) => {
    let url;
    try { url = new URL(rawUrl); } catch (_) {
        throw ApiError.badRequest('Material URL is invalid.', 'AI_MATERIAL_URL');
    }
    if (url.protocol !== 'https:') throw ApiError.badRequest('Only HTTPS material sources are allowed.', 'AI_MATERIAL_URL');
    if (url.username || url.password) throw ApiError.badRequest('Material URL must not contain credentials.', 'AI_MATERIAL_URL');
    if (url.port && url.port !== '443') throw ApiError.badRequest('Material URL port is not allowed.', 'AI_MATERIAL_URL');
    const host = url.hostname.toLowerCase();
    if (!allowedHosts.includes(host)) {
        throw ApiError.badRequest(`Material host "${host}" is not an approved source.`, 'AI_MATERIAL_HOST');
    }
    return url;
};

const readCapped = async (res, maxBytes) => {
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared && declared > maxBytes) throw ApiError.badRequest('Material is too large for AI processing.', 'AI_MATERIAL_SIZE');
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
        total += chunk.length;
        if (total > maxBytes) throw ApiError.badRequest('Material is too large for AI processing.', 'AI_MATERIAL_SIZE');
        chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
};

const assertPdf = (buffer) => {
    if (!buffer || buffer.length < 5 || buffer.subarray(0, 4).toString('latin1') !== '%PDF') {
        throw ApiError.badRequest('Only PDF materials can be used for AI generation.', 'AI_MATERIAL_NOT_PDF');
    }
    return buffer;
};

const isPdfMaterial = (m) => !m.isExternalLink && (
    String(m.mimeType || '').toLowerCase() === 'application/pdf'
    || /\.pdf$/i.test(m.fileName || '')
    || /\.pdf(\?|$)/i.test(m.fileUrl || '')
);

const fetchMaterialPdf = async (material) => {
    const cfg = getAiConfig();
    if (!isPdfMaterial(material)) {
        throw ApiError.badRequest('Only uploaded PDF materials can be used for AI generation.', 'AI_MATERIAL_NOT_PDF');
    }
    const fileUrl = String(material.fileUrl || '');

    // Legacy local upload path
    if (fileUrl.startsWith('/uploads/') || fileUrl.startsWith('uploads/')) {
        const filePath = resolveUploadedFilePath(fileUrl);
        const inRoot = getUploadRoots().some((root) => filePath.startsWith(root + path.sep));
        if (!inRoot || !fs.existsSync(filePath)) throw ApiError.notFound('Material file is not available.');
        const stat = fs.statSync(filePath);
        if (stat.size > cfg.maxPdfBytes) throw ApiError.badRequest('Material is too large for AI processing.', 'AI_MATERIAL_SIZE');
        return assertPdf(fs.readFileSync(filePath));
    }

    const url = assertAllowedUrl(fileUrl, cfg.downloadHosts);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
        const res = await fetch(url, { redirect: 'error', signal: controller.signal });
        if (!res.ok) throw new ApiError(502, `Could not download material (HTTP ${res.status}).`, 'AI_MATERIAL_DOWNLOAD');
        return assertPdf(await readCapped(res, cfg.maxPdfBytes));
    } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError(502, 'Could not download the material file.', 'AI_MATERIAL_DOWNLOAD');
    } finally {
        clearTimeout(timer);
    }
};

module.exports = { fetchMaterialPdf, assertAllowedUrl, assertPdf, isPdfMaterial };
