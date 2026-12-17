const test = require('node:test');
const assert = require('node:assert/strict');
const { exportDraft, buildExportModel, buildDocumentXml, safeFileName, pdfSafe, crc32 } = require('../server/services/ai/quizExport');

const draft = {
    materialTitle: 'CCM_Unit1.pdf',
    course: { code: 'CS501', title: 'Cloud Computing' },
    params: { topic: 'Virtualization <basics> & more', difficulty: 'medium' },
    questions: [
        { questionId: 'q1', text: 'What does a hypervisor do?', options: ['Runs VMs', 'Compiles code', 'Stores files', 'Routes packets'], correctOptionIndex: 0, explanation: 'It manages virtual machines.', source: { page: 3, section: 'Intro' }, verificationStatus: 'verified' },
        { questionId: 'q2', text: 'Latency ≤ 10 ms → which tier?', options: ['Edge', 'Core'], correctOptionIndex: 1, explanation: '', source: { page: 0 }, verificationStatus: 'unverified' },
        { questionId: 'q3', text: '', options: ['a', 'b'], correctOptionIndex: 0 }, // blank: skipped
    ],
};

test('crc32 matches the standard check value', () => {
    assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('export model skips blank questions and never shows page 0', () => {
    const m = buildExportModel(draft);
    assert.equal(m.questions.length, 2);
    assert.equal(m.questions[0].page, 3);
    assert.equal(m.questions[1].page, null);
    assert.ok(m.meta.some((x) => x.includes('CS501')));
});

test('Word XML escapes text and includes the answer key only when asked', () => {
    const withKey = buildDocumentXml(buildExportModel(draft, { includeAnswers: true }));
    assert.ok(withKey.includes('Virtualization &lt;basics&gt; &amp; more'));
    assert.ok(withKey.includes('Answer key'));
    assert.ok(withKey.includes('A. Runs VMs'));
    const noKey = buildDocumentXml(buildExportModel(draft, { includeAnswers: false }));
    assert.ok(!noKey.includes('Answer key'));
    assert.ok(!noKey.includes('It manages virtual machines.'));
});

test('docx is a ZIP package with the required Office parts', async () => {
    const file = await exportDraft(draft, 'docx', { includeAnswers: true });
    assert.equal(file.buffer.readUInt32LE(0), 0x04034b50);
    const text = file.buffer.toString('latin1');
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']) assert.ok(text.includes(part), part);
    assert.equal(file.fileName, 'Virtualization_basics_more.docx');
    assert.equal(file.questionCount, 2);
});

test('pdf export produces a PDF and maps unsupported symbols', async () => {
    const file = await exportDraft(draft, 'pdf', { includeAnswers: true });
    assert.equal(file.buffer.subarray(0, 5).toString(), '%PDF-');
    assert.equal(pdfSafe('a ≤ b → c 漢'), 'a <= b -> c ?');
    assert.equal(file.mime, 'application/pdf');
});

test('file names are safe', () => {
    assert.equal(safeFileName('../../etc/passwd', 'pdf'), 'etcpasswd.pdf');
    assert.equal(safeFileName('', 'docx'), 'question_set.docx');
});
