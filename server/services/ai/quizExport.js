/**
 * quizExport.js — download an AI question set as a printable PDF or Word (.docx) file.
 *
 * Faculty-only (the route and loadOwnedDraft enforce ownership). The question paper comes
 * first; the answer key, with explanations and page references, is added on a new page
 * only when requested.
 *
 * The .docx is built directly (a minimal Office Open XML package in a stored ZIP), so no
 * new dependency is needed. PDFs use the existing pdfkit dependency.
 */
const PDFDocument = require('pdfkit');

const LETTERS = 'ABCDEFGHIJ';

const cleanText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** Collects what both formats print, from a draft (Mongoose doc or plain object). */
const buildExportModel = (draft, { includeAnswers = true } = {}) => {
    const course = draft.course && typeof draft.course === 'object' ? draft.course : null;
    const params = draft.params || {};
    const questions = (draft.questions || [])
        .filter((q) => cleanText(q.text) && Array.isArray(q.options) && q.options.length >= 2)
        .map((q, i) => {
            const page = Number(q.source?.page);
            return {
                number: i + 1,
                text: cleanText(q.text),
                options: q.options.map(cleanText),
                answerIndex: Number.isInteger(q.correctOptionIndex) ? q.correctOptionIndex : -1,
                explanation: cleanText(q.explanation),
                page: Number.isInteger(page) && page > 0 ? page : null,
                section: cleanText(q.source?.section) || null,
                topic: cleanText(q.topic) || null,
                unverified: q.verificationStatus && q.verificationStatus !== 'verified',
            };
        });
    const title = cleanText(params.topic) || cleanText(draft.materialTitle) || 'AI question set';
    const meta = [
        course ? `${cleanText(course.code)} ${cleanText(course.title)}`.trim() : null,
        params.difficulty ? `Difficulty: ${params.difficulty}` : null,
        `${questions.length} question${questions.length === 1 ? '' : 's'}`,
        draft.materialTitle ? `Source: ${cleanText(draft.materialTitle)}` : null,
    ].filter(Boolean);
    return { title, meta, questions, includeAnswers };
};

const answerLine = (q) => {
    if (q.answerIndex < 0 || q.answerIndex >= q.options.length) return 'No answer key set';
    return `${LETTERS[q.answerIndex]}. ${q.options[q.answerIndex]}`;
};

const sourceLine = (q) => {
    const parts = [q.page ? `page ${q.page}` : null, q.section].filter(Boolean);
    return parts.length ? `Source: ${parts.join(', ')}` : '';
};

const safeFileName = (title, ext) => {
    const base = cleanText(title).replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'question_set';
    return `${base}.${ext}`;
};

// ── PDF ────────────────────────────────────────────────────────────────────
// pdfkit's built-in Helvetica covers WinAnsi only; map common symbols and drop the rest
// so the file never shows garbled glyphs.
const PDF_MAP = { '≤': '<=', '≥': '>=', '≠': '!=', '→': '->', '←': '<-', '↔': '<->', '×': 'x', '÷': '/', '−': '-', '√': 'sqrt', '∞': 'infinity', 'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'λ': 'lambda', 'μ': 'mu', 'π': 'pi', 'σ': 'sigma', 'θ': 'theta', 'Ω': 'Omega', '✓': 'v', ' ': ' ' };
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const pdfSafe = (s) => Array.from(String(s)).map((ch) => {
    if (PDF_MAP[ch] !== undefined) return PDF_MAP[ch];
    const code = ch.codePointAt(0);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(ch)) return ch;
    return '?';
}).join('');

const buildPdf = (model) => new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: pdfSafe(model.title), Creator: 'Academix' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    doc.font('Helvetica-Bold').fontSize(16).text(pdfSafe(model.title), { align: 'center', width });
    doc.moveDown(0.3).font('Helvetica').fontSize(10).fillColor('#444444').text(pdfSafe(model.meta.join('  |  ')), { align: 'center', width });
    doc.moveDown(0.8).fillColor('#000000').fontSize(10).text('Name: ______________________________      Roll no.: ______________      Date: ____________', { width });
    doc.moveDown(1);

    model.questions.forEach((q) => {
        if (doc.y > doc.page.height - 160) doc.addPage();
        doc.font('Helvetica-Bold').fontSize(11).text(pdfSafe(`${q.number}. ${q.text}`), { width });
        doc.font('Helvetica').fontSize(10.5);
        q.options.forEach((opt, oi) => doc.text(pdfSafe(`${LETTERS[oi]}. ${opt}`), { indent: 18, width: width - 18 }));
        doc.moveDown(0.7);
    });

    if (model.includeAnswers) {
        doc.addPage();
        doc.font('Helvetica-Bold').fontSize(14).text('Answer key', { width });
        doc.moveDown(0.6);
        model.questions.forEach((q) => {
            if (doc.y > doc.page.height - 120) doc.addPage();
            doc.font('Helvetica-Bold').fontSize(10.5).text(pdfSafe(`${q.number}. ${answerLine(q)}`), { width });
            doc.font('Helvetica').fontSize(9.5).fillColor('#333333');
            if (q.explanation) doc.text(pdfSafe(q.explanation), { indent: 18, width: width - 18 });
            const src = [sourceLine(q), q.unverified ? 'Not independently verified - check against the source.' : ''].filter(Boolean).join('   ');
            if (src) doc.fillColor('#666666').text(pdfSafe(src), { indent: 18, width: width - 18 });
            doc.fillColor('#000000').moveDown(0.6);
        });
    }
    doc.end();
});

// ── DOCX ───────────────────────────────────────────────────────────────────
const xmlEscape = (s) => String(s)
    // Characters XML 1.0 does not allow at all.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const run = (text, { bold = false, size = 22, color = null } = {}) => (
    `<w:r><w:rPr>${bold ? '<w:b/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}<w:sz w:val="${size}"/></w:rPr>`
    + `<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`
);
const para = (runs, { align = null, indent = 0, after = 80, pageBreakBefore = false, keepNext = false } = {}) => (
    `<w:p><w:pPr>${keepNext ? '<w:keepNext/>' : ''}${pageBreakBefore ? '<w:pageBreakBefore/>' : ''}`
    + `<w:spacing w:after="${after}"/>${indent ? `<w:ind w:left="${indent}"/>` : ''}${align ? `<w:jc w:val="${align}"/>` : ''}</w:pPr>`
    + `${Array.isArray(runs) ? runs.join('') : runs}</w:p>`
);

const buildDocumentXml = (model) => {
    const body = [];
    body.push(para(run(model.title, { bold: true, size: 32 }), { align: 'center', after: 60 }));
    body.push(para(run(model.meta.join('  |  '), { size: 20, color: '555555' }), { align: 'center', after: 240 }));
    body.push(para(run('Name: ______________________________      Roll no.: ______________      Date: ____________', { size: 20 }), { after: 240 }));
    model.questions.forEach((q) => {
        body.push(para(run(`${q.number}. ${q.text}`, { bold: true }), { after: 60, keepNext: true }));
        q.options.forEach((opt, oi) => {
            const last = oi === q.options.length - 1;
            body.push(para(run(`${LETTERS[oi]}. ${opt}`), { indent: 360, after: last ? 200 : 40, keepNext: !last }));
        });
    });
    if (model.includeAnswers) {
        body.push(para(run('Answer key', { bold: true, size: 28 }), { pageBreakBefore: true, after: 160 }));
        model.questions.forEach((q) => {
            body.push(para(run(`${q.number}. ${answerLine(q)}`, { bold: true, size: 21 }), { after: 40, keepNext: true }));
            if (q.explanation) body.push(para(run(q.explanation, { size: 19, color: '333333' }), { indent: 360, after: 40 }));
            const src = [sourceLine(q), q.unverified ? 'Not independently verified - check against the source.' : ''].filter(Boolean).join('   ');
            if (src) body.push(para(run(src, { size: 18, color: '666666' }), { indent: 360, after: 40 }));
            body.push(para('', { after: 80 }));
        });
    }
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + body.join('')
        + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>'
        + '</w:body></w:document>';
};

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '</Types>';
const ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    + '</Relationships>';
const coreXml = (title) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<dc:title>${xmlEscape(title)}</dc:title><dc:creator>Academix</dc:creator>`
    + `<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created>`
    + '</cp:coreProperties>';

// CRC-32 (IEEE), table-driven; independent of the Node version's zlib.
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
};

/** Minimal ZIP writer (stored entries, no compression) — enough for an OOXML package. */
const zipStored = (files) => {
    const locals = [];
    const centrals = [];
    let offset = 0;
    files.forEach(({ name, data }) => {
        const nameBuf = Buffer.from(name, 'utf8');
        const crc = crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);            // version needed
        local.writeUInt16LE(0x0800, 6);        // UTF-8 names
        local.writeUInt16LE(0, 8);             // stored
        local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12); // DOS time/date (1980-01-01)
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
        locals.push(local, nameBuf, data);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(0, 10);
        central.writeUInt16LE(0, 12); central.writeUInt16LE(0x21, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);
        offset += 30 + nameBuf.length + data.length;
    });
    const centralBuf = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, centralBuf, end]);
};

const buildDocx = (model) => zipStored([
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(ROOT_RELS, 'utf8') },
    { name: 'docProps/core.xml', data: Buffer.from(coreXml(model.title), 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(buildDocumentXml(model), 'utf8') },
]);

const FORMATS = {
    pdf: { ext: 'pdf', mime: 'application/pdf' },
    docx: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
};

/** Returns { buffer, fileName, mime } for a draft in the requested format. */
const exportDraft = async (draft, format, options) => {
    const fmt = FORMATS[format];
    if (!fmt) throw new Error(`Unsupported format: ${format}`);
    const model = buildExportModel(draft, options);
    const buffer = format === 'pdf' ? await buildPdf(model) : buildDocx(model);
    return { buffer, fileName: safeFileName(model.title, fmt.ext), mime: fmt.mime, questionCount: model.questions.length };
};

module.exports = { exportDraft, buildExportModel, buildDocumentXml, safeFileName, pdfSafe, crc32, FORMATS };
