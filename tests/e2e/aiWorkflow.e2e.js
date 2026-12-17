/**
 * End-to-end check of the Academix AI assessment workflow against a RUNNING stack:
 *   Academix API (BASE_URL, default http://localhost:5000) + GenQuiz integration service.
 *
 * Uses a LOCAL dev database only (MONGO_URI must point at 127.0.0.1/localhost) and the
 * seed accounts from server/seedERP.js.
 *
 *   MONGO_URI=mongodb://127.0.0.1:27017/academix_ai_dev node tests/e2e/aiWorkflow.e2e.js
 *
 * Optional: AI_E2E_PROVIDER=groq|local|demo (default groq, sent with cloud consent).
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const BASE = process.env.BASE_URL || 'http://localhost:5000';
const PROVIDER = process.env.AI_E2E_PROVIDER || 'groq';

// Quizzes this run creates. They are unpublished (not deleted) when the run ends, so
// demo students never see test quizzes; attempts and results are kept.
const createdQuizIds = [];
let cleanupClient = null;
const unpublishCreated = async () => {
    if (!cleanupClient) return 0;
    let n = 0;
    for (const id of createdQuizIds) {
        try {
            const r = await cleanupClient.req('PUT', `/api/v1/quizzes/${id}`, { json: { isActive: false } });
            if (r.status === 200) n += 1;
            else console.warn(`   cleanup: could not unpublish quiz ${id} (HTTP ${r.status})`);
        } catch (e) { console.warn(`   cleanup: could not unpublish quiz ${id}: ${e.message}`); }
    }
    return n;
};
const SAMPLE_PDF = process.env.AI_E2E_PDF || 'D:/GenQuiz/sample_documents/attention_and_transformers.pdf';
const PASSWORD = 'password123'; // seed-only dev password from server/seedERP.js

if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(process.env.MONGO_URI || '')) {
    console.error('Refusing to run: MONGO_URI must point at a local dev database.');
    process.exit(2);
}

const results = [];
const check = async (name, fn) => {
    try { await fn(); results.push(['PASS', name]); console.log('PASS', name); } catch (e) {
        results.push(['FAIL', name, e.message]); console.log('FAIL', name, '-', e.message);
    }
};

class Client {
    constructor() { this.cookies = {}; this.token = null; }
    cookieHeader() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '); }
    async req(method, url, { json, form } = {}) {
        const headers = { Cookie: this.cookieHeader() };
        if (this.token) headers.Authorization = `Bearer ${this.token}`;
        if (this.cookies.academix_csrf) headers['x-csrf-token'] = this.cookies.academix_csrf;
        let body;
        if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
        if (form) body = form;
        const res = await fetch(BASE + url, { method, headers, body });
        for (const c of res.headers.getSetCookie?.() || []) {
            const [kv] = c.split(';'); const i = kv.indexOf('=');
            this.cookies[kv.slice(0, i)] = kv.slice(i + 1);
        }
        const data = await res.json().catch(() => null);
        return { status: res.status, data };
    }
    async login(email, role) {
        await this.req('GET', '/health');
        const r = await this.req('POST', '/api/v1/auth/login', { json: { email, password: PASSWORD, role } });
        assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.data?.error)}`);
        this.token = r.data.data.accessToken;
        return r.data.data.user;
    }
}

const waitForDraft = async (client, id, timeoutMs = 300000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const r = await client.req('GET', `/api/v1/ai/drafts/${id}`);
        if (r.data?.data?.draft?.status !== 'generating') return r;
        await new Promise((res) => setTimeout(res, 2000));
    }
    throw new Error('draft generation timed out');
};

(async () => {
    await mongoose.connect(process.env.MONGO_URI);
    const User = require('../../server/models/User');
    const Course = require('../../server/models/Course');
    const Enrollment = require('../../server/models/Enrollment');
    const CourseMaterial = require('../../server/models/CourseMaterial');
    const { ensureUploadDir } = require('../../server/utils/uploadStorage');

    const facultyUser = await User.findOne({ email: 'john.smith@academix.edu' });
    const course = await Course.findOne({ primaryFaculty: facultyUser._id });
    const otherCourse = await Course.findOne({ primaryFaculty: { $ne: facultyUser._id, $exists: true } });
    const enrollment = await Enrollment.findOne({ course: course._id, status: 'enrolled' }).populate('student');
    const studentEmail = enrollment.student.email;
    const notEnrolled = await User.findOne({
        role: 'student',
        _id: { $nin: (await Enrollment.find({ course: course._id })).map((e) => e.student) },
    });

    // Course material stored as a legacy local upload (avoids touching Cloudinary in tests).
    const dir = ensureUploadDir('ai-e2e');
    fs.copyFileSync(SAMPLE_PDF, path.join(dir, 'attention.pdf'));
    const material = await CourseMaterial.findOneAndUpdate(
        { course: course._id, title: 'AI E2E — Transformers notes' },
        {
            course: course._id, faculty: facultyUser._id, title: 'AI E2E — Transformers notes',
            fileUrl: '/uploads/ai-e2e/attention.pdf', fileName: 'attention.pdf', mimeType: 'application/pdf', fileSize: fs.statSync(SAMPLE_PDF).size,
        },
        { upsert: true, new: true }
    );

    const faculty = new Client();
    const student = new Client();
    const outsider = new Client();
    const otherFaculty = new Client();
    await faculty.login(facultyUser.email, 'faculty');
    cleanupClient = faculty;
    await student.login(studentEmail, 'student');
    if (notEnrolled) await outsider.login(notEnrolled.email, 'student');
    await otherFaculty.login('priya.singh@academix.edu', 'faculty');

    let draftId; let quizId;

    await check('unauthenticated AI request is rejected (401)', async () => {
        const r = await new Client().req('GET', '/api/v1/ai/status');
        assert.equal(r.status, 401);
    });
    await check('AI status reports service online with providers', async () => {
        const r = await faculty.req('GET', '/api/v1/ai/status');
        assert.equal(r.status, 200);
        assert.equal(r.data.data.serviceOnline, true);
        assert.ok(r.data.data.providers.length > 0);
    });
    await check('faculty lists PDF materials for own course', async () => {
        const r = await faculty.req('GET', `/api/v1/ai/courses/${course._id}/materials`);
        assert.equal(r.status, 200);
        assert.ok(r.data.data.materials.some((m) => String(m._id) === String(material._id)));
    });
    await check('faculty cannot use AI on a course they do not teach (403)', async () => {
        const r = await faculty.req('POST', '/api/v1/ai/drafts', { json: { courseId: otherCourse._id, materialId: material._id, provider: 'demo', questionCount: 2 } });
        assert.equal(r.status, 403);
    });
    await check('student cannot create AI drafts (403)', async () => {
        const r = await student.req('POST', '/api/v1/ai/drafts', { json: { courseId: course._id, materialId: material._id, provider: 'demo' } });
        assert.equal(r.status, 403);
    });
    await check('cloud provider without consent is rejected (400)', async () => {
        const r = await faculty.req('POST', '/api/v1/ai/drafts', { json: { courseId: course._id, materialId: material._id, provider: 'groq', questionCount: 3 } });
        assert.equal(r.status, 400);
        assert.equal(r.data.error.code, 'AI_CLOUD_CONSENT_REQUIRED');
    });
    await check('invalid question count is rejected (400)', async () => {
        const r = await faculty.req('POST', '/api/v1/ai/drafts', { json: { courseId: course._id, materialId: material._id, provider: 'local', questionCount: 500 } });
        assert.equal(r.status, 400);
    });

    let genSeconds;
    await check(`faculty generates 5 MCQs from course material (${PROVIDER})`, async () => {
        const t0 = Date.now();
        const r = await faculty.req('POST', '/api/v1/ai/drafts', {
            json: { courseId: course._id, materialId: material._id, topic: 'Self-attention and multi-head attention', difficulty: 'medium', questionCount: 5, provider: PROVIDER, cloudConsent: true },
        });
        assert.equal(r.status, 202, JSON.stringify(r.data?.error));
        draftId = r.data.data.draft._id;
        const done = await waitForDraft(faculty, draftId);
        genSeconds = (Date.now() - t0) / 1000;
        const d = done.data.data.draft;
        assert.equal(d.status, 'ready', d.error);
        assert.ok(d.questions.length >= 3, `only ${d.questions.length} questions`);
        for (const q of d.questions) {
            assert.ok(q.options.length >= 2);
            assert.ok(q.correctOptionIndex >= 0 && q.correctOptionIndex < q.options.length);
        }
        console.log(`   generated ${d.questions.length} questions in ${genSeconds.toFixed(1)}s; with page refs: ${d.questions.filter((q) => q.source?.page).length}`);
    });
    await check('another faculty member cannot read the draft (403)', async () => {
        const r = await otherFaculty.req('GET', `/api/v1/ai/drafts/${draftId}`);
        assert.equal(r.status, 403);
    });
    await check('faculty edits a question and removes another', async () => {
        const d = (await faculty.req('GET', `/api/v1/ai/drafts/${draftId}`)).data.data.draft;
        const qs = d.questions.slice(0, d.questions.length - 1);
        qs[0] = { ...qs[0], text: `${qs[0].text} (edited by faculty)` };
        const r = await faculty.req('PUT', `/api/v1/ai/drafts/${draftId}/questions`, { json: { questions: qs } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.draft.questions.length, d.questions.length - 1);
        assert.equal(r.data.data.draft.questions[0].edited, true);
    });
    await check('invalid edit is saved but blocks approval', async () => {
        const d = (await faculty.req('GET', `/api/v1/ai/drafts/${draftId}`)).data.data.draft;
        const bad = d.questions.map((q, i) => (i === 1 ? { ...q, correctOptionIndex: 9 } : q));
        await faculty.req('PUT', `/api/v1/ai/drafts/${draftId}/questions`, { json: { questions: bad } });
        const r = await faculty.req('POST', `/api/v1/ai/drafts/${draftId}/approve`, { json: { title: 'AI Quiz', timeLimitMinutes: 10, confirmReviewed: true } });
        assert.equal(r.status, 400);
        assert.equal(r.data.error.code, 'AI_DRAFT_INVALID');
        await faculty.req('PUT', `/api/v1/ai/drafts/${draftId}/questions`, { json: { questions: d.questions } });
    });
    await check('faculty regenerates a single question', async () => {
        const d = (await faculty.req('GET', `/api/v1/ai/drafts/${draftId}`)).data.data.draft;
        const target = d.questions[d.questions.length - 1];
        const r = await faculty.req('POST', `/api/v1/ai/drafts/${draftId}/questions/${target.questionId}/regenerate`);
        assert.equal(r.status, 200, JSON.stringify(r.data?.error));
        const after = r.data.data.draft.questions;
        assert.equal(after.length, d.questions.length);
        assert.ok(!after.some((q) => q.questionId === target.questionId));
    });
    await check('approval requires explicit review confirmation', async () => {
        const r = await faculty.req('POST', `/api/v1/ai/drafts/${draftId}/approve`, { json: { title: 'AI Quiz', timeLimitMinutes: 10 } });
        assert.equal(r.status, 400);
        assert.equal(r.data.error.code, 'AI_REVIEW_REQUIRED');
    });
    await check('approval creates an UNPUBLISHED quiz in the existing schema', async () => {
        const r = await faculty.req('POST', `/api/v1/ai/drafts/${draftId}/approve`, { json: { title: 'AI E2E: Attention Mechanisms', timeLimitMinutes: 10, confirmReviewed: true } });
        assert.equal(r.status, 201, JSON.stringify(r.data?.error));
        const quiz = r.data.data.quiz;
        quizId = quiz._id;
        createdQuizIds.push(quizId);
        assert.equal(quiz.isActive, false);
        for (const q of quiz.questions) {
            assert.deepEqual(Object.keys(q).filter((k) => k !== '_id').sort(), ['correctOptionIndex', 'options', 'questionId', 'text', 'topic']);
        }
    });
    await check('double approval is rejected (no duplicate quiz)', async () => {
        const r = await faculty.req('POST', `/api/v1/ai/drafts/${draftId}/approve`, { json: { title: 'dup', timeLimitMinutes: 10, confirmReviewed: true } });
        assert.ok([400, 409].includes(r.status));
    });
    await check('students cannot see the quiz before it is published', async () => {
        const r = await student.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.equal(r.status, 200);
        assert.ok(!r.data.data.quizzes.some((q) => q._id === quizId));
    });
    await check('faculty publishes via the existing quiz endpoint', async () => {
        const r = await faculty.req('PUT', `/api/v1/quizzes/${quizId}`, { json: { isActive: true } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.quiz.isActive, true);
    });
    await check('publishing notifies enrolled students only (bell notification names the quiz)', async () => {
        const Notification = require('../../server/models/Notification');
        const title = 'AI E2E: Attention Mechanisms';
        const mine = await Notification.findOne({ recipient: enrollment.student._id, type: 'quiz_created', message: { $regex: title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } }).sort({ createdAt: -1 }).lean();
        assert.ok(mine, 'enrolled student has no quiz_created notification');
        assert.ok(Date.now() - new Date(mine.createdAt).getTime() < 60000, 'notification is not from this publish');
        if (notEnrolled) {
            const theirs = await Notification.findOne({ recipient: notEnrolled._id, type: 'quiz_created', createdAt: { $gte: new Date(Date.now() - 60000) } }).lean();
            assert.ok(!theirs, 'non-enrolled student was notified');
        }
    });
    let studentQuiz;
    await check('enrolled student sees the published quiz without answer keys', async () => {
        const r = await student.req('GET', `/api/v1/quizzes/course/${course._id}`);
        studentQuiz = r.data.data.quizzes.find((q) => q._id === quizId);
        assert.ok(studentQuiz);
        assert.ok(studentQuiz.questions.every((q) => q.correctOptionIndex === undefined));
    });
    await check('non-enrolled student cannot list course quizzes (403)', async () => {
        if (!notEnrolled) return;
        const r = await outsider.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.equal(r.status, 403);
    });
    await check('student attempts and is scored by the existing engine', async () => {
        const s = await student.req('POST', `/api/v1/attempts/${quizId}/start`);
        assert.ok([200, 201].includes(s.status), JSON.stringify(s.data?.error));
        // Security: an in-progress attempt must not leak the answer key through the history endpoint.
        const mine = await student.req('GET', '/api/v1/attempts/my-attempts');
        const inProgress = (mine.data.data.attempts || []).find((a) => String(a.quiz?._id) === quizId);
        assert.ok(inProgress, 'in-progress attempt not listed');
        assert.ok(inProgress.quiz.questions.every((q) => q.correctOptionIndex === undefined), 'answer key leaked via my-attempts');
        const dbQuiz = await require('../../server/models/Quiz').findById(quizId).lean();
        const answers = {};
        // Answer from the student's own (possibly shuffled) view, like a real student would.
        const shown = new Map((s.data.data.quiz?.questions || []).map((q) => [String(q._id), q.options]));
        dbQuiz.questions.forEach((q, i) => {
            const opts = shown.get(String(q._id)) || q.options;
            const correctShown = opts.indexOf(q.options[q.correctOptionIndex]);
            answers[String(q._id)] = i === 0 ? (correctShown + 1) % opts.length : correctShown;
        });
        const r = await student.req('POST', `/api/v1/attempts/${quizId}/submit`, { json: { answers } });
        assert.ok([200, 201].includes(r.status), JSON.stringify(r.data?.error));
        const attempt = r.data.data.attempt || r.data.data;
        console.log('   score:', attempt.score, '/', attempt.totalQuestions ?? attempt.maxScore ?? dbQuiz.questions.length);
        assert.equal(attempt.score, dbQuiz.questions.length - 1);
        // Instant result: per-question outcome without revealing the correct option.
        assert.equal(attempt.questions.length, dbQuiz.questions.length);
        assert.equal(attempt.questions.filter((q) => q.isCorrect).length, attempt.score);
        assert.ok(attempt.questions.every((q) => q.correctOptionIndex === undefined));
        assert.equal(attempt.percentage, Math.round((attempt.score / dbQuiz.questions.length) * 100));
    });
    await check('student gets a result notification', async () => {
        const Notification = require('../../server/models/Notification');
        const n = await Notification.findOne({ recipient: enrollment.student._id, type: 'quiz_result', createdAt: { $gte: new Date(Date.now() - 120000) } }).lean();
        assert.ok(n && /scored/.test(n.message));
    });
    await check('one-attempt restriction still enforced', async () => {
        const r = await student.req('POST', `/api/v1/attempts/${quizId}/start`);
        assert.equal(r.status, 400, `second start returned ${r.status}`);
    });
    await check('result persisted in student attempts', async () => {
        const r = await student.req('GET', '/api/v1/attempts/my-attempts');
        assert.equal(r.status, 200);
        const list = r.data.data.attempts || r.data.data;
        assert.ok(list.some((a) => String(a.quiz?._id || a.quiz) === quizId));
    });
    await check('faculty sees the attempt', async () => {
        const r = await faculty.req('GET', `/api/v1/attempts/quiz/${quizId}`);
        assert.equal(r.status, 200);
        const rep = r.data.data;
        assert.ok(rep.attempts.length >= 1);
        assert.ok(rep.stats.submitted >= 1 && rep.stats.enrolled >= rep.stats.submitted);
        assert.equal(rep.stats.notAttempted, rep.notAttempted.length);
        assert.equal(rep.questionStats.length, rep.quiz.totalQuestions);
    });
    await check('another faculty member cannot read the class results (403)', async () => {
        const r = await otherFaculty.req('GET', `/api/v1/attempts/quiz/${quizId}`);
        assert.equal(r.status, 403);
    });
    await check('faculty uploads a PDF directly, approves and publishes in one step', async () => {
        const fs = require('fs');
        const fd = new FormData();
        fd.append('courseId', String(course._id));
        fd.append('difficulty', 'easy');
        fd.append('questionCount', '2');
        fd.append('provider', PROVIDER);
        fd.append('cloudConsent', 'true');
        fd.append('file', new Blob([fs.readFileSync(SAMPLE_PDF)], { type: 'application/pdf' }), 'uploaded-notes.pdf');
        const c = await faculty.req('POST', '/api/v1/ai/drafts', { form: fd });
        assert.equal(c.status, 202, JSON.stringify(c.data?.error));
        const d = (await waitForDraft(faculty, c.data.data.draft._id)).data.data.draft;
        assert.equal(d.status, 'ready', d.error);
        assert.ok(d.questions.length >= 1);
        const r = await faculty.req('POST', `/api/v1/ai/drafts/${d._id}/approve`, { json: { title: 'AI E2E: Uploaded PDF quiz', timeLimitMinutes: 5, confirmReviewed: true, publish: true } });
        assert.equal(r.status, 201, JSON.stringify(r.data?.error));
        createdQuizIds.push(r.data.data.quiz._id);
        assert.equal(r.data.data.quiz.isActive, true);
        const list = await student.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.ok(list.data.data.quizzes.some((q) => q._id === r.data.data.quiz._id), 'student cannot see the published quiz');
    });

    // ── Tutor ──
    await check('faculty can stop a running generation; others cannot', async () => {
        const r = await faculty.req('POST', '/api/v1/ai/drafts', {
            json: { courseId: course._id, materialId: material._id, provider: 'local', questionCount: 2 },
        });
        assert.equal(r.status, 202, JSON.stringify(r.data?.error));
        const id = r.data.data.draft._id;
        const other = await otherFaculty.req('POST', `/api/v1/ai/drafts/${id}/cancel`);
        assert.equal(other.status, 403);
        const stop = await faculty.req('POST', `/api/v1/ai/drafts/${id}/cancel`);
        assert.equal(stop.status, 200, JSON.stringify(stop.data?.error));
        assert.equal(stop.data.data.draft.status, 'failed');
        assert.match(stop.data.data.draft.error, /Stopped by you/);
        const again = await faculty.req('POST', `/api/v1/ai/drafts/${id}/cancel`);
        assert.equal(again.status, 400);
        // A late result from the AI service must not overwrite the stop.
        await new Promise((res) => setTimeout(res, 3000));
        const after = await faculty.req('GET', `/api/v1/ai/drafts/${id}`);
        assert.equal(after.data.data.draft.status, 'failed');
        const del = await faculty.req('DELETE', `/api/v1/ai/drafts/${id}`);
        assert.equal(del.status, 200);
    });
    await check('tutor answers from course material with page citations', async () => {
        const r = await student.req('POST', '/api/v1/ai/tutor/ask', { json: { courseId: course._id, question: 'Why is the dot product scaled by the square root of d_k?' } });
        assert.equal(r.status, 200, JSON.stringify(r.data?.error));
        const a = r.data.data;
        console.log(`   mode=${a.mode} citations=${a.citations} pages=${a.sources.map((s) => s.page)} latency=${a.latencySeconds}s`);
        assert.equal(a.insufficientEvidence, false);
        assert.ok(a.citations.length > 0);
        assert.ok(a.sources[0].page);
    });
    await check('tutor refuses when the material has no evidence', async () => {
        const r = await student.req('POST', '/api/v1/ai/tutor/ask', { json: { courseId: course._id, question: 'What is the capital city of Australia and its population?' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.insufficientEvidence, true);
    });
    await check('tutor enforces enrollment (403 for non-enrolled student)', async () => {
        if (!notEnrolled) return;
        const r = await outsider.req('POST', '/api/v1/ai/tutor/ask', { json: { courseId: course._id, question: 'What is attention?' } });
        assert.equal(r.status, 403);
    });

    await check('cleanup: the quizzes this run created are unpublished and hidden from students', async () => {
        const n = await unpublishCreated();
        assert.equal(n, createdQuizIds.length);
        const list = await student.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.ok(!list.data.data.quizzes.some((q) => createdQuizIds.includes(q._id)), 'a test quiz is still visible to students');
    });
    createdQuizIds.length = 0;

    await mongoose.disconnect();
    const failed = results.filter((r) => r[0] === 'FAIL');
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
    process.exit(failed.length ? 1 : 0);
})().catch(async (e) => { console.error(e); await unpublishCreated(); await mongoose.disconnect(); process.exit(1); });
