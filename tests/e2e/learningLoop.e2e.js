/**
 * Block C end-to-end: weak-topic insights, practice nudge (once), and "Explain" access rules,
 * against a RUNNING Academix API. Local dev DB + seed accounts only. Cleans up after itself.
 *
 *   MONGO_URI=mongodb://127.0.0.1:27017/academix_ai_dev node tests/e2e/learningLoop.e2e.js
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const BASE = process.env.BASE_URL || 'http://localhost:5000';
const PASSWORD = 'password123'; // seed-only dev password
const TAG = '[E2E-LOOP]';
const ALPHA = 'E2E Loop Alpha';
const BETA = 'E2E Loop Beta';

if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(process.env.MONGO_URI || '')) {
    console.error('Refusing to run: MONGO_URI must point at a local dev database.');
    process.exit(2);
}

const results = [];
const check = async (name, fn) => {
    try { await fn(); results.push(true); console.log('PASS', name); } catch (e) {
        results.push(false); console.log('FAIL', name, '-', e.message);
    }
};

class Client {
    constructor() { this.cookies = {}; this.token = null; }
    cookieHeader() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '); }
    async req(method, url, json) {
        const headers = { Cookie: this.cookieHeader() };
        if (this.token) headers.Authorization = `Bearer ${this.token}`;
        if (this.cookies.academix_csrf) headers['x-csrf-token'] = this.cookies.academix_csrf;
        if (json !== undefined) headers['Content-Type'] = 'application/json';
        const res = await fetch(BASE + url, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined });
        for (const c of res.headers.getSetCookie?.() || []) {
            const [kv] = c.split(';'); const i = kv.indexOf('=');
            this.cookies[kv.slice(0, i)] = kv.slice(i + 1);
        }
        return { status: res.status, data: await res.json().catch(() => null) };
    }
    async login(email, role) {
        await this.req('GET', '/health');
        const r = await this.req('POST', '/api/v1/auth/login', { email, password: PASSWORD, role });
        assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.data?.error)}`);
        this.token = r.data.data.accessToken;
    }
}

const QUESTIONS = [
    { text: `${TAG} Which attack uses fake emails to steal passwords?`, options: ['Phishing', 'Sniffing', 'Flooding', 'Fuzzing'], correctOptionIndex: 0, topic: ALPHA },
    { text: `${TAG} What is a common sign of a phishing email?`, options: ['Urgent request for credentials', 'A known sender address', 'No links at all', 'Plain text only'], correctOptionIndex: 0, topic: ALPHA },
    { text: `${TAG} What does a proxy server hide from the destination?`, options: ['File size', "The client's IP address", 'HTTP method', 'Server port'], correctOptionIndex: 1, topic: BETA },
    { text: `${TAG} Which tool records keystrokes?`, options: ['Firewall', 'Keylogger', 'Router', 'Compiler'], correctOptionIndex: 1, topic: BETA },
];

(async () => {
    await mongoose.connect(process.env.MONGO_URI);
    const startedAt = new Date();
    const User = require('../../server/models/User');
    const Course = require('../../server/models/Course');
    const Enrollment = require('../../server/models/Enrollment');
    const QuestionBankItem = require('../../server/models/QuestionBankItem');
    const Quiz = require('../../server/models/Quiz');
    const QuizAttempt = require('../../server/models/QuizAttempt');
    const Notification = require('../../server/models/Notification');
    const WeakTopicNudge = require('../../server/models/WeakTopicNudge');

    const facultyUser = await User.findOne({ email: 'john.smith@academix.edu' });
    const course = await Course.findOne({ primaryFaculty: facultyUser._id });
    const enrolled = await Enrollment.find({ course: course._id, status: 'enrolled' }).populate('student').limit(2);
    assert.ok(enrolled.length === 2, 'need two enrolled students');
    const s1Id = enrolled[0].student._id;

    const faculty = new Client();
    const otherFaculty = new Client();
    const s1 = new Client();
    const s2 = new Client();
    await faculty.login('john.smith@academix.edu', 'faculty');
    await otherFaculty.login('priya.singh@academix.edu', 'faculty');
    await s1.login(enrolled[0].student.email, 'student');
    await s2.login(enrolled[1].student.email, 'student');

    const ids = [];
    const quizIds = [];
    const nudgeCount = () => Notification.countDocuments({ recipient: s1Id, type: 'practice_nudge', message: { $regex: BETA } });

    // Answer by option TEXT from the student's (shuffled) view.
    const answerQuiz = async (client, quizId, rightFor) => {
        const st = await client.req('POST', `/api/v1/attempts/${quizId}/start`);
        assert.equal(st.status, 201, JSON.stringify(st.data?.error));
        const answers = {};
        for (const q of st.data.data.quiz.questions) {
            const orig = QUESTIONS.find((x) => x.text === q.text);
            const correctShown = q.options.indexOf(orig.options[orig.correctOptionIndex]);
            answers[q._id] = rightFor(orig) ? correctShown : (correctShown + 1) % q.options.length;
        }
        const r = await client.req('POST', `/api/v1/attempts/${quizId}/submit`, { answers });
        assert.equal(r.status, 200, JSON.stringify(r.data?.error));
        return r.data.data;
    };

    try {
        for (const q of QUESTIONS) {
            const r = await faculty.req('POST', `/api/v1/question-bank/courses/${course._id}/items`, q);
            assert.equal(r.status, 201, JSON.stringify(r.data?.error));
            ids.push(r.data.data.item._id);
        }
        const mk = await faculty.req('POST', `/api/v1/question-bank/courses/${course._id}/quizzes`, { itemIds: ids, title: `${TAG} Topics quiz`, timeLimitMinutes: 10, publish: true });
        assert.equal(mk.status, 201, JSON.stringify(mk.data?.error));
        quizIds.push(mk.data.data.quiz._id);

        let submitResult;
        await check('result rows carry the question topic', async () => {
            submitResult = await answerQuiz(s1, quizIds[0], (q) => q.topic === ALPHA);
            assert.equal(submitResult.score, 2);
            assert.ok(submitResult.questions.every((q) => [ALPHA, BETA].includes(q.topic)));
        });
        await check('student sees own topic scores: Alpha 100%, Beta 0% weak', async () => {
            const r = await s1.req('GET', `/api/v1/insights/me/topics?courseId=${course._id}`);
            assert.equal(r.status, 200, JSON.stringify(r.data?.error));
            const topics = r.data.data.courses[0].topics;
            const a = topics.find((t) => t.topic === ALPHA);
            const b = topics.find((t) => t.topic === BETA);
            assert.deepEqual([a.correct, a.total, a.percent, a.weak], [2, 2, 100, false]);
            assert.deepEqual([b.correct, b.total, b.percent, b.weak], [0, 2, 0, true]);
        });
        await check("another student does not see this student's topics", async () => {
            const r = await s2.req('GET', `/api/v1/insights/me/topics?courseId=${course._id}`);
            assert.equal(r.status, 200);
            const all = r.data.data.courses.flatMap((c) => c.topics.map((t) => t.topic));
            assert.ok(!all.includes(ALPHA) && !all.includes(BETA));
        });
        await check('class view: owner sees Beta weak (1 of 1); others get 403', async () => {
            const r = await faculty.req('GET', `/api/v1/insights/courses/${course._id}/topics`);
            assert.equal(r.status, 200, JSON.stringify(r.data?.error));
            const b = r.data.data.topics.find((t) => t.topic === BETA);
            assert.deepEqual([b.percent, b.weak, b.weakStudents, b.students], [0, true, 1, 1]);
            assert.equal((await otherFaculty.req('GET', `/api/v1/insights/courses/${course._id}/topics`)).status, 403);
            assert.equal((await s1.req('GET', `/api/v1/insights/courses/${course._id}/topics`)).status, 403);
        });
        await check('practice nudge sent once for the weak topic, not for the strong one', async () => {
            assert.equal(await nudgeCount(), 1);
            assert.equal(await Notification.countDocuments({ recipient: s1Id, type: 'practice_nudge', message: { $regex: ALPHA } }), 0);
            const n = await Notification.findOne({ recipient: s1Id, type: 'practice_nudge', message: { $regex: BETA } }).lean();
            assert.equal(n.linkAction, '/student/quizzes?tab=topics');
        });
        await check('still weak after another quiz: no repeat nudge', async () => {
            const mk2 = await faculty.req('POST', `/api/v1/question-bank/courses/${course._id}/quizzes`, { itemIds: ids.slice(2), title: `${TAG} Beta again`, timeLimitMinutes: 10, publish: true });
            assert.equal(mk2.status, 201);
            quizIds.push(mk2.data.data.quiz._id);
            await answerQuiz(s1, quizIds[1], () => false);
            assert.equal(await nudgeCount(), 1);
        });

        const wrongQ = submitResult?.questions.find((q) => !q.isCorrect);
        const rightQ = submitResult?.questions.find((q) => q.isCorrect);
        await check('Explain: needs a submitted attempt (403 before submitting)', async () => {
            const r = await s2.req('POST', '/api/v1/ai/tutor/explain', { quizId: quizIds[0], questionId: wrongQ.questionId });
            assert.equal(r.status, 403);
        });
        await check('Explain: not offered for a correct answer (400) or bad ids (400)', async () => {
            assert.equal((await s1.req('POST', '/api/v1/ai/tutor/explain', { quizId: quizIds[0], questionId: rightQ.questionId })).status, 400);
            assert.equal((await s1.req('POST', '/api/v1/ai/tutor/explain', { quizId: 'x', questionId: 'y' })).status, 400);
        });
        await check('Explain: faculty cannot call the student endpoint (403)', async () => {
            assert.equal((await faculty.req('POST', '/api/v1/ai/tutor/explain', { quizId: quizIds[0], questionId: wrongQ.questionId })).status, 403);
        });
        await check('Explain: wrong answer returns a grounded tutor reply with sources', async () => {
            const r = await s1.req('POST', '/api/v1/ai/tutor/explain', { quizId: quizIds[0], questionId: wrongQ.questionId });
            assert.equal(r.status, 200, JSON.stringify(r.data?.error));
            const d = r.data.data;
            console.log(`   mode=${d.mode} fallback=${!!d.fallback} insufficientEvidence=${d.insufficientEvidence} sources=${d.sources.length}`);
            assert.ok(typeof d.answer === 'string' && d.answer.length > 0);
            assert.ok(Array.isArray(d.sources));
            assert.equal(d.topic, BETA);
        });
    } finally {
        // Nudges this run caused (they can also bundle a student's real weak topics), so remove
        // both the notification and the "already nudged" record, or the real nudge is lost.
        const testStudents = enrolled.map((e) => e.student._id);
        await mongoose.connection.db.collection('weaktopicnudges').deleteMany({ student: { $in: testStudents }, createdAt: { $gte: startedAt } });
        await mongoose.connection.db.collection('notifications').deleteMany({ recipient: { $in: testStudents }, type: 'practice_nudge', createdAt: { $gte: startedAt } });
        await QuizAttempt.deleteMany({ quiz: { $in: quizIds } });
        await Quiz.deleteMany({ _id: { $in: quizIds } });
        await QuestionBankItem.deleteMany({ course: course._id, text: { $regex: '^\\[E2E-LOOP\\]' } });
        await WeakTopicNudge.deleteMany({ topic: { $in: [ALPHA, BETA] } });
        await Notification.deleteMany({ message: { $regex: 'E2E-LOOP|E2E Loop' } });
        await mongoose.disconnect();
    }

    const passed = results.filter(Boolean).length;
    console.log(`\n${passed}/${results.length} checks passed`);
    process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
