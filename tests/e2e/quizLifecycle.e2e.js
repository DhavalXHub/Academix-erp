/**
 * Full end-to-end API QA harness for Scenarios 1–6 (publish, draft, student visibility,
 * notifications, deep-links, instructions/timer, answer save & resume across shuffled options,
 * double-submit atomicity, server deadline expiry auto-scoring, RBAC/ownership, failure modes).
 *
 * Uses a LOCAL dev database only (MONGO_URI must point at 127.0.0.1/localhost) and the
 * seed accounts from server/seedERP.js. Does NOT touch MongoDB Atlas or spend Groq quota.
 *
 *   MONGO_URI=mongodb://127.0.0.1:27018/academix_qa_test BASE_URL=http://127.0.0.1:5056 node tests/e2e/quizLifecycle.e2e.js
 */
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5056';
const MONGO_URI = process.env.MONGO_URI || '';
const PASSWORD = 'password123';
const SAMPLE_PDF = process.env.AI_E2E_PDF || 'D:/GenQuiz/sample_documents/attention_and_transformers.pdf';

if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(MONGO_URI)) {
    console.error('Refusing to run: MONGO_URI must point at a local dev database.');
    process.exit(2);
}

const results = [];
const check = async (name, fn) => {
    try {
        await fn();
        results.push(['PASS', name]);
        console.log('PASS', name);
    } catch (e) {
        results.push(['FAIL', name, e.message]);
        console.log('FAIL', name, '-', e.message);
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
            const [kv] = c.split(';');
            const i = kv.indexOf('=');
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

const waitForDraft = async (client, id, timeoutMs = 240000) => { // Groq free tier: ~1,000 output tokens/min
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const r = await client.req('GET', `/api/v1/ai/drafts/${id}`);
        if (r.data?.data?.draft?.status !== 'generating') return r;
        await new Promise((res) => setTimeout(res, 500));
    }
    throw new Error('draft generation timed out');
};

(async () => {
    await mongoose.connect(MONGO_URI);
    const User = require('../../server/models/User');
    const Course = require('../../server/models/Course');
    const Enrollment = require('../../server/models/Enrollment');
    const Quiz = require('../../server/models/Quiz');
    const QuizAttempt = require('../../server/models/QuizAttempt');
    const Notification = require('../../server/models/Notification');
    const CourseMaterial = require('../../server/models/CourseMaterial');
    const { ensureUploadDir } = require('../../server/utils/uploadStorage');

    const facultyUser = await User.findOne({ email: 'john.smith@academix.edu' });
    const adminUser = await User.findOne({ role: 'admin' });
    const course = await Course.findOne({ primaryFaculty: facultyUser._id });
    assert.ok(course, 'Expected at least one course owned by john.smith@academix.edu');
    const otherCourse = await Course.findOne({ primaryFaculty: { $ne: facultyUser._id, $exists: true } });
    const enrollment = await Enrollment.findOne({ course: course._id, status: 'enrolled' }).populate('student');
    assert.ok(enrollment, 'Expected at least one enrolled student');
    const studentUser = enrollment.student;
    const outsider = await User.findOne({
        role: 'student',
        _id: { $nin: (await Enrollment.find({ course: course._id })).map((e) => e.student) },
    });

    const uploadDir = ensureUploadDir('qa-e2e');
    fs.copyFileSync(SAMPLE_PDF, path.join(uploadDir, 'transformers.pdf'));
    await CourseMaterial.findOneAndUpdate(
        { course: course._id, title: 'QA Transformers Notes' },
        {
            course: course._id,
            faculty: facultyUser._id,
            title: 'QA Transformers Notes',
            fileUrl: '/uploads/qa-e2e/transformers.pdf',
            fileName: 'transformers.pdf',
            mimeType: 'application/pdf',
            fileSize: fs.statSync(SAMPLE_PDF).size,
            isVisible: true,
        },
        { upsert: true, new: true }
    );

    const faculty = new Client();
    const student = new Client();
    const outsiderClient = new Client();
    const admin = new Client();
    const anon = new Client();

    await faculty.login(facultyUser.email, 'faculty');
    await student.login(studentUser.email, 'student');
    if (outsider) await outsiderClient.login(outsider.email, 'student');
    if (adminUser) await admin.login(adminUser.email, 'admin');

    let draftId;
    let publishedQuizId;
    let draftQuizId;
    let expiryQuizId;
    const pdfBytes = fs.readFileSync(SAMPLE_PDF);

    // Scenario 1: AI Studio upload -> generate 5 -> edit -> save/reopen -> approve & publish -> duplicate retry -> notification
    await check('S1.1 Upload PDF and generate 5 MCQs via GenQuiz gateway', async () => {
        const fd = new FormData();
        fd.append('courseId', course._id.toString());
        fd.append('topic', 'Transformers QA');
        fd.append('difficulty', 'medium');
        fd.append('questionCount', '5');
        fd.append('provider', 'groq');
        fd.append('cloudConsent', 'true');
        fd.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'qa.pdf');
        const r = await faculty.req('POST', '/api/v1/ai/drafts', { form: fd });
        assert.equal(r.status, 202, JSON.stringify(r.data));
        draftId = r.data.data.draft._id;
        const done = await waitForDraft(faculty, draftId);
        assert.equal(done.data.data.draft.status, 'ready', JSON.stringify(done.data.data.draft));
        assert.equal(done.data.data.draft.questions.length, 5);
    });

    await check('S1.2 Edit question, save, and reopen draft preserving edits', async () => {
        const g = await faculty.req('GET', `/api/v1/ai/drafts/${draftId}`);
        const qs = g.data.data.draft.questions;
        qs[0].text = 'Edited QA: Which mechanism allows parallel token attention?';
        qs[0].correctOptionIndex = 0;
        const put = await faculty.req('PUT', `/api/v1/ai/drafts/${draftId}/questions`, { json: { questions: qs } });
        assert.equal(put.status, 200, JSON.stringify(put.data));
        const reopen = await faculty.req('GET', `/api/v1/ai/drafts/${draftId}`);
        assert.equal(reopen.data.data.draft.questions[0].text, 'Edited QA: Which mechanism allows parallel token attention?');
    });

    await check('S1.3 Approve & publish creates exactly one quiz + deep-linked notification', async () => {
        const payload = {
            title: 'QA AI Published Quiz',
            description: 'Read carefully before starting.',
            timeLimitMinutes: 15,
            confirmReviewed: true,
            publish: true,
        };
        const r = await faculty.req('POST', `/api/v1/ai/drafts/${draftId}/approve`, { json: payload });
        assert.equal(r.status, 201, JSON.stringify(r.data));
        publishedQuizId = r.data.data.quiz._id;
        assert.equal(r.data.data.quiz.isActive, true);

        // Retry same approve request must be idempotent/locked (never creates a second quiz)
        const r2 = await faculty.req('POST', `/api/v1/ai/drafts/${draftId}/approve`, { json: payload });
        assert.ok([200, 201, 400, 409].includes(r2.status), `unexpected retry status ${r2.status}`);
        const count = await Quiz.countDocuments({ sourceDraft: draftId });
        assert.equal(count, 1);

        // Appears in Faculty Quiz Management
        const list = await faculty.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.ok(list.data.data.quizzes.some((q) => q._id === publishedQuizId));

        // Notification deep-link points directly to course + quiz
        const notifs = await Notification.find({ recipient: studentUser._id, type: 'quiz_created', linkAction: new RegExp(publishedQuizId) }).lean();
        assert.equal(notifs.length, 1);
        assert.equal(notifs[0].linkAction, `/student/quizzes?course=${course._id}&quiz=${publishedQuizId}`);
    });

    // Scenario 1.4: Unpublish + re-publish must NOT send duplicate notifications
    await check('S1.4 Unpublish and republish never duplicates quiz_created notification', async () => {
        await faculty.req('PUT', `/api/v1/quizzes/${publishedQuizId}`, { json: { isActive: false } });
        await faculty.req('PUT', `/api/v1/quizzes/${publishedQuizId}`, { json: { isActive: true } });
        const notifs = await Notification.find({ recipient: studentUser._id, type: 'quiz_created', linkAction: new RegExp(publishedQuizId) }).lean();
        assert.equal(notifs.length, 1);
    });

    // Scenario 2: Student visibility, no answer-key leak, save progress, refresh resume with shuffled options, submit, double-submit block
    let studentQuizView;
    let chosenAnswers = {};
    let expectedScore = 0;

    await check('S2.1 Student sees published quiz WITHOUT answer key', async () => {
        const list = await student.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.equal(list.status, 200);
        const q = list.data.data.quizzes.find((x) => x._id === publishedQuizId);
        assert.ok(q, 'Published quiz missing for enrolled student');
        q.questions.forEach((item) => assert.equal(item.correctOptionIndex, undefined));
    });

    await check('S2.2 Start quiz, save answers, refresh preserves answers and startTime', async () => {
        const s1 = await student.req('POST', `/api/v1/attempts/${publishedQuizId}/start`, { json: {} });
        assert.equal(s1.status, 201, JSON.stringify(s1.data));
        studentQuizView = s1.data.data.quiz;
        const origQuiz = await Quiz.findById(publishedQuizId).lean();
        const startTime1 = s1.data.data.attempt.startTime;

        // Answer first 3 questions correctly by matching displayed text against DB key, last 2 wrong
        studentQuizView.questions.forEach((sq, idx) => {
            const orig = origQuiz.questions.find((oq) => String(oq._id) === String(sq._id));
            const rightText = orig.options[orig.correctOptionIndex];
            const rightIdx = sq.options.indexOf(rightText);
            if (idx < 3) {
                chosenAnswers[sq._id] = rightIdx;
                expectedScore += 1;
            } else {
                chosenAnswers[sq._id] = (rightIdx + 1) % sq.options.length;
            }
        });

        const patch = await student.req('PATCH', `/api/v1/attempts/${publishedQuizId}/answers`, { json: { answers: chosenAnswers } });
        assert.equal(patch.status, 200, JSON.stringify(patch.data));

        // Simulate browser refresh by calling start again
        const s2 = await student.req('POST', `/api/v1/attempts/${publishedQuizId}/start`, { json: {} });
        assert.equal(s2.status, 201);
        assert.equal(s2.data.data.attempt.startTime, startTime1);
        assert.deepEqual(s2.data.data.attempt.answers, chosenAnswers);

        // Verify my-attempts hides answer keys while in progress
        const mine = await student.req('GET', '/api/v1/attempts/my-attempts');
        const active = mine.data.data.attempts.find((a) => String(a.quiz?._id || a.quiz) === publishedQuizId);
        active.quiz.questions.forEach((item) => assert.equal(item.correctOptionIndex, undefined));
    });

    await check('S2.3 Submit quiz computes server score; concurrent double-submit cannot duplicate', async () => {
        const [sub1, sub2] = await Promise.all([
            student.req('POST', `/api/v1/attempts/${publishedQuizId}/submit`, { json: { answers: chosenAnswers } }),
            student.req('POST', `/api/v1/attempts/${publishedQuizId}/submit`, { json: { answers: chosenAnswers } }),
        ]);
        const statuses = [sub1.status, sub2.status].sort();
        assert.deepEqual(statuses, [200, 400], `expected [200, 400], got ${statuses}`);
        const okRes = sub1.status === 200 ? sub1 : sub2;
        assert.equal(okRes.data.data.score, expectedScore);
        assert.equal(okRes.data.data.totalQuestions, 5);
        assert.equal(await QuizAttempt.countDocuments({ quiz: publishedQuizId, student: studentUser._id }), 1);

        // Faculty and Admin can both view the complete report including per-question student breakdown & correct keys
        const facReport = await faculty.req('GET', `/api/v1/attempts/quiz/${publishedQuizId}`);
        assert.equal(facReport.status, 200);
        assert.equal(facReport.data.data.stats.submitted, 1);
        assert.equal(facReport.data.data.quiz.maxMarks, 5);
        const facAttempt = facReport.data.data.attempts.find((a) => String(a.student?._id) === String(studentUser._id));
        assert.ok(facAttempt, 'Submitted attempt missing from faculty report');
        assert.equal(facAttempt.correctCount, expectedScore);
        assert.equal(facAttempt.incorrectCount, 5 - expectedScore);
        assert.equal(facAttempt.unansweredCount, 0);
        assert.equal(facAttempt.submissionMode, 'manual');
        assert.equal(facAttempt.questionResults.length, 5);
        assert.ok(facAttempt.questionResults.every((q) => Number.isInteger(q.correctOptionIndex)), 'Faculty review must include correctOptionIndex');
        if (adminUser) {
            const admReport = await admin.req('GET', `/api/v1/attempts/quiz/${publishedQuizId}`);
            assert.equal(admReport.status, 200, `admin report returned ${admReport.status}`);
        }
    });

    // Scenario 3: Draft workflow
    await check('S3 Draft quiz is invisible to students, notifies once published later', async () => {
        const cr = await faculty.req('POST', '/api/v1/quizzes', {
            json: {
                courseId: course._id,
                title: 'QA Draft Quiz',
                timeLimitMinutes: 10,
                isActive: false,
                questions: [{ text: 'Draft Q1?', options: ['A', 'B', 'C', 'D'], correctOptionIndex: 1 }],
            },
        });
        assert.equal(cr.status, 201);
        draftQuizId = cr.data.data.quiz._id;

        const stuList = await student.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.ok(!stuList.data.data.quizzes.some((q) => q._id === draftQuizId));
        const stuStart = await student.req('POST', `/api/v1/attempts/${draftQuizId}/start`, { json: {} });
        assert.equal(stuStart.status, 404);
        assert.equal(await Notification.countDocuments({ recipient: studentUser._id, linkAction: new RegExp(draftQuizId) }), 0);

        const pub = await faculty.req('PUT', `/api/v1/quizzes/${draftQuizId}`, { json: { isActive: true } });
        assert.equal(pub.status, 200);
        const stuList2 = await student.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.ok(stuList2.data.data.quizzes.some((q) => q._id === draftQuizId));
        assert.equal(await Notification.countDocuments({ recipient: studentUser._id, linkAction: new RegExp(draftQuizId) }), 1);
    });

    // Scenario 4: Time expiry auto-scores saved answers and blocks late tampering
    await check('S4 Expired attempt auto-scores previously saved answers and clamps endTime', async () => {
        const cr = await faculty.req('POST', '/api/v1/quizzes', {
            json: {
                courseId: course._id,
                title: 'QA Expiry Quiz',
                timeLimitMinutes: 1,
                isActive: true,
                questions: [
                    { text: 'Expiry Q1?', options: ['Alpha', 'Beta'], correctOptionIndex: 1 },
                    { text: 'Expiry Q2?', options: ['Gamma', 'Delta'], correctOptionIndex: 0 },
                ],
            },
        });
        assert.equal(cr.status, 201);
        expiryQuizId = cr.data.data.quiz._id;

        const s = await student.req('POST', `/api/v1/attempts/${expiryQuizId}/start`, { json: {} });
        const sq = s.data.data.quiz;
        const orig = await Quiz.findById(expiryQuizId).lean();
        const q1View = sq.questions.find((x) => x.text === 'Expiry Q1?');
        const q2View = sq.questions.find((x) => x.text === 'Expiry Q2?');
        const q1Orig = orig.questions.find((x) => x.text === 'Expiry Q1?');
        const q2Orig = orig.questions.find((x) => x.text === 'Expiry Q2?');
        const right1 = q1View.options.indexOf(q1Orig.options[1]);
        const right2 = q2View.options.indexOf(q2Orig.options[0]);

        await student.req('PATCH', `/api/v1/attempts/${expiryQuizId}/answers`, { json: { answers: { [q1View._id]: right1 } } });
        // Backdate startTime beyond 1m + 30s grace
        await QuizAttempt.updateOne({ quiz: expiryQuizId, student: studentUser._id }, { $set: { startTime: new Date(Date.now() - 5 * 60 * 1000) } });

        // Late submit tries to include q2 right answer -> must be ignored; q1 saved answer MUST score 1/2
        const late = await student.req('POST', `/api/v1/attempts/${expiryQuizId}/submit`, { json: { answers: { [q1View._id]: right1, [q2View._id]: right2 } } });
        assert.equal(late.status, 200, JSON.stringify(late.data));
        assert.equal(late.data.data.expired, true);
        assert.equal(late.data.data.submittedAuto, true);
        assert.equal(late.data.data.score, 1);
        assert.equal(late.data.data.timeTakenSeconds, 60);

        const expRep = await faculty.req('GET', `/api/v1/attempts/quiz/${expiryQuizId}`);
        assert.equal(expRep.status, 200);
        assert.equal(expRep.data.data.attempts[0].submissionMode, 'auto_expired');
        assert.equal(expRep.data.data.attempts[0].unansweredCount, 1);
    });

    // Scenario 5: Authorization checks
    await check('S5 Unauthenticated, student publish, outsider access, and cross-faculty checks denied', async () => {
        assert.equal((await anon.req('GET', `/api/v1/quizzes/course/${course._id}`)).status, 401);
        assert.equal((await student.req('POST', '/api/v1/quizzes', { json: { courseId: course._id, title: 'Hack', timeLimitMinutes: 5 } })).status, 403);
        assert.equal((await student.req('POST', `/api/v1/ai/drafts/${draftId}/approve`, { json: {} })).status, 403);
        assert.equal((await student.req('GET', `/api/v1/attempts/quiz/${publishedQuizId}`)).status, 403);
        if (outsider) {
            assert.equal((await outsiderClient.req('GET', `/api/v1/quizzes/course/${course._id}`)).status, 403);
            assert.equal((await outsiderClient.req('POST', `/api/v1/attempts/${publishedQuizId}/start`, { json: {} })).status, 403);
        }
        if (otherCourse) {
            assert.equal((await faculty.req('GET', `/api/v1/quizzes/course/${otherCourse._id}`)).status, 403);
        }
    });

    // Scenario 6: Invalid PDF upload, AI Tutor grounded citation, empty quiz publish blocked
    await check('S6.1 Invalid non-PDF upload rejected cleanly', async () => {
        const fd = new FormData();
        fd.append('courseId', course._id.toString());
        fd.append('topic', 'Bad');
        fd.append('difficulty', 'easy');
        fd.append('questionCount', '3');
        fd.append('provider', 'groq');
        fd.append('cloudConsent', 'true');
        fd.append('file', new Blob(['not a real pdf'], { type: 'application/pdf' }), 'fake.pdf');
        const r = await faculty.req('POST', '/api/v1/ai/drafts', { form: fd });
        assert.equal(r.status, 400, JSON.stringify(r.data));
    });

    await check('S6.2 Empty quiz cannot be published via API', async () => {
        const r = await faculty.req('POST', '/api/v1/quizzes', {
            json: { courseId: course._id, title: 'Empty', timeLimitMinutes: 5, isActive: true, questions: [] },
        });
        assert.equal(r.status, 400);
    });

    await check('S6.3 AI Tutor answers with grounded citation for enrolled student', async () => {
        const r = await student.req('POST', '/api/v1/ai/tutor/ask', { json: { courseId: course._id, question: 'What is self-attention?' } });
        assert.equal(r.status, 200, JSON.stringify(r.data));
        assert.ok(r.data.data.sources.length > 0, 'Expected grounded sources');
        assert.ok(r.data.data.answer.length > 0);
    });

    if (process.env.STUB_CONTROL_URL) {
        const setStubMode = async (mode) => {
            await fetch(`${process.env.STUB_CONTROL_URL}/__qa/mode`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode }),
            });
        };
        const fdForStub = () => {
            const fd = new FormData();
            fd.append('courseId', course._id.toString());
            fd.append('topic', 'Failure Mode QA');
            fd.append('difficulty', 'easy');
            fd.append('questionCount', '3');
            fd.append('provider', 'groq');
            fd.append('cloudConsent', 'true');
            fd.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'fail.pdf');
            return fd;
        };

        await check('S6.4 GenQuiz rate limit (429), service unavailable (503), and invalid service token produce safe errors', async () => {
            try {
                await setStubMode('ratelimit');
                const r429 = await faculty.req('POST', '/api/v1/ai/drafts', { form: fdForStub() });
                assert.equal(r429.status, 202);
                const d429 = await waitForDraft(faculty, r429.data.data.draft._id);
                assert.equal(d429.data.data.draft.status, 'failed');
                assert.match(d429.data.data.draft.error, /rate limit/i);

                const tut429 = await student.req('POST', '/api/v1/ai/tutor/ask', { json: { courseId: course._id, question: 'Rate limit test?' } });
                assert.equal(tut429.status, 429);

                await setStubMode('badauth');
                const tutAuth = await student.req('POST', '/api/v1/ai/tutor/ask', { json: { courseId: course._id, question: 'Auth fail test?' } });
                assert.equal(tutAuth.status, 503);
                assert.equal(tutAuth.data?.error?.code, 'AI_AUTH_FAILED');

                await setStubMode('unavailable');
                const st = await faculty.req('GET', '/api/v1/ai/status');
                assert.equal(st.status, 200);
                assert.equal(st.data.data.serviceOnline, false);
            } finally {
                await setStubMode('normal');
            }
        });
    }

    await check('S6.5 Existing seeded non-AI quizzes and core ERP routes (courses, assignments, attendance) work', async () => {
        const facCourses = await faculty.req('GET', '/api/v1/enrollments/teaching');
        assert.equal(facCourses.status, 200);
        assert.ok(facCourses.data.data.courses.length >= 1);

        const stuCourses = await student.req('GET', '/api/v1/enrollments/my-courses');
        assert.equal(stuCourses.status, 200);
        assert.ok(stuCourses.data.data.enrollments.length >= 1);

        const assignRes = await student.req('GET', `/api/v1/assignments/course/${course._id}`);
        assert.equal(assignRes.status, 200);

        const attRes = await student.req('GET', '/api/v1/attendance/my-records');
        assert.equal(attRes.status, 200);

        const list = await faculty.req('GET', `/api/v1/quizzes/course/${course._id}`);
        assert.equal(list.status, 200);
        const seededNonAi = list.data.data.quizzes.find((q) => !q.sourceDraft && q._id !== draftQuizId && q._id !== expiryQuizId);
        assert.ok(seededNonAi, 'Expected existing seeded non-AI quiz in Quiz Management alongside AI quiz');
    });

    const failed = results.filter((r) => r[0] === 'FAIL');
    console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
    await mongoose.disconnect();
    process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
