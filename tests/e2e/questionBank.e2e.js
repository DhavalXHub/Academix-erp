/**
 * End-to-end check of the question bank and per-student shuffling against a RUNNING
 * Academix API (no GenQuiz/Groq needed). Local dev DB + seed accounts only.
 *
 *   MONGO_URI=mongodb://127.0.0.1:27017/academix_ai_dev node tests/e2e/questionBank.e2e.js
 *
 * Everything it creates is tagged "[E2E-BANK]" and removed at the end.
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const BASE = process.env.BASE_URL || 'http://localhost:5000';
const PASSWORD = 'password123'; // seed-only dev password from server/seedERP.js
const TAG = '[E2E-BANK]';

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
    { text: `${TAG} Which attack tricks users into revealing passwords through fake emails?`, options: ['Phishing', 'Spoofing', 'Sniffing', 'Flooding'], correctOptionIndex: 0, topic: 'Social engineering', difficulty: 'easy' },
    { text: `${TAG} What does a proxy server primarily hide from the destination server?`, options: ['The file size', "The client's IP address", 'The HTTP method', 'The server port'], correctOptionIndex: 1, topic: 'Tools and methods', difficulty: 'medium' },
    { text: `${TAG} Which law governs cybercrime in India?`, options: ['IT Act 2000', 'Copyright Act 1957', 'Contract Act 1872', 'All of the above'], correctOptionIndex: 0, topic: 'Cyber law', difficulty: 'medium' },
    { text: `${TAG} A keylogger is best described as which kind of tool?`, options: ['A firewall', 'Monitoring malware that records keystrokes', 'An encryption library', 'A backup utility'], correctOptionIndex: 1, topic: 'Tools and methods', difficulty: 'hard' },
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

    const facultyUser = await User.findOne({ email: 'john.smith@academix.edu' });
    const course = await Course.findOne({ primaryFaculty: facultyUser._id });
    const enrolled = await Enrollment.find({ course: course._id, status: 'enrolled' }).populate('student').limit(2);
    assert.ok(enrolled.length === 2, 'need two enrolled students');

    const faculty = new Client();
    const otherFaculty = new Client();
    const s1 = new Client();
    const s2 = new Client();
    await faculty.login('john.smith@academix.edu', 'faculty');
    await otherFaculty.login('priya.singh@academix.edu', 'faculty');
    await s1.login(enrolled[0].student.email, 'student');
    await s2.login(enrolled[1].student.email, 'student');

    const ids = [];
    let quizId;

    try {
        await check('faculty adds questions to the course bank', async () => {
            for (const q of QUESTIONS) {
                const r = await faculty.req('POST', `/api/v1/question-bank/courses/${course._id}/items`, q);
                assert.equal(r.status, 201, JSON.stringify(r.data?.error));
                ids.push(r.data.data.item._id);
            }
        });
        await check('the same question cannot be added twice (409)', async () => {
            const r = await faculty.req('POST', `/api/v1/question-bank/courses/${course._id}/items`, { ...QUESTIONS[0], text: QUESTIONS[0].text.toUpperCase() });
            assert.equal(r.status, 409);
        });
        await check('invalid question is rejected (400)', async () => {
            const r = await faculty.req('POST', `/api/v1/question-bank/courses/${course._id}/items`, { text: `${TAG} Bad question`, options: ['only one'], correctOptionIndex: 0 });
            assert.equal(r.status, 400);
        });
        await check('bank lists items with topic facets', async () => {
            const r = await faculty.req('GET', `/api/v1/question-bank/courses/${course._id}`);
            assert.equal(r.status, 200);
            const mine = r.data.data.items.filter((i) => i.text.startsWith(TAG));
            assert.equal(mine.length, QUESTIONS.length);
            assert.ok(r.data.data.facets.topics.some((t) => t.name === 'Tools and methods' && t.count >= 2));
        });
        await check('another faculty member cannot read or edit this bank (403)', async () => {
            assert.equal((await otherFaculty.req('GET', `/api/v1/question-bank/courses/${course._id}`)).status, 403);
            assert.equal((await otherFaculty.req('PUT', `/api/v1/question-bank/items/${ids[0]}`, QUESTIONS[0])).status, 403);
        });
        await check('students cannot use the bank (403)', async () => {
            assert.equal((await s1.req('GET', `/api/v1/question-bank/courses/${course._id}`)).status, 403);
        });
        await check('faculty edits a bank question', async () => {
            const r = await faculty.req('PUT', `/api/v1/question-bank/items/${ids[1]}`, { ...QUESTIONS[1], difficulty: 'hard' });
            assert.equal(r.status, 200, JSON.stringify(r.data?.error));
            assert.equal(r.data.data.item.difficulty, 'hard');
        });
        await check('retired questions cannot be put into a quiz', async () => {
            await faculty.req('PATCH', `/api/v1/question-bank/items/${ids[3]}/retire`, { retired: true });
            const r = await faculty.req('POST', `/api/v1/question-bank/courses/${course._id}/quizzes`, { itemIds: ids, title: `${TAG} quiz`, timeLimitMinutes: 10, publish: false });
            assert.equal(r.status, 400);
            await faculty.req('PATCH', `/api/v1/question-bank/items/${ids[3]}/retire`, { retired: false });
        });
        await check('faculty builds and publishes a quiz from the bank', async () => {
            const r = await faculty.req('POST', `/api/v1/question-bank/courses/${course._id}/quizzes`, { itemIds: ids, title: `${TAG} Cyber basics`, timeLimitMinutes: 10, publish: true, shuffle: true });
            assert.equal(r.status, 201, JSON.stringify(r.data?.error));
            quizId = r.data.data.quiz._id;
            const quiz = await Quiz.findById(quizId).lean();
            assert.equal(quiz.questions.length, 4);
            assert.equal(quiz.isActive, true);
            assert.equal(quiz.questions[0].topic, 'Social engineering');
            const used = await QuestionBankItem.findById(ids[0]).lean();
            assert.equal(used.timesUsed, 1);
        });

        let view1;
        let view2;
        await check('each student gets the quiz without answer keys, in their own stored order', async () => {
            const a = await s1.req('POST', `/api/v1/attempts/${quizId}/start`);
            const b = await s2.req('POST', `/api/v1/attempts/${quizId}/start`);
            assert.equal(a.status, 201, JSON.stringify(a.data?.error));
            assert.equal(b.status, 201);
            view1 = a.data.data.quiz;
            view2 = b.data.data.quiz;
            for (const v of [view1, view2]) {
                assert.equal(v.questions.length, 4);
                assert.ok(v.questions.every((q) => q.correctOptionIndex === undefined));
            }
            const att = await QuizAttempt.findOne({ quiz: quizId, student: enrolled[0].student._id }).lean();
            assert.equal(att.questionOrder.length, 4);
            // The "All of the above" question keeps its option order.
            const law = view1.questions.find((q) => q.text.includes('governs cybercrime'));
            assert.deepEqual(law.options, QUESTIONS[2].options);
        });
        await check('resuming returns the same order', async () => {
            const again = await s1.req('POST', `/api/v1/attempts/${quizId}/start`);
            assert.deepEqual(again.data.data.quiz.questions.map((q) => [q._id, q.options]), view1.questions.map((q) => [q._id, q.options]));
        });

        const answerFor = (view, correctAll) => {
            const answers = {};
            for (const q of view.questions) {
                const orig = QUESTIONS.find((x) => x.text === q.text);
                const correctText = orig.options[orig.correctOptionIndex];
                const correctShown = q.options.indexOf(correctText);
                answers[q._id] = correctAll ? correctShown : (correctShown + 1) % q.options.length;
            }
            return answers;
        };
        await check('a student answering correctly in their shuffled order scores full marks', async () => {
            const r = await s1.req('POST', `/api/v1/attempts/${quizId}/submit`, { answers: answerFor(view1, true) });
            assert.equal(r.status, 200, JSON.stringify(r.data?.error));
            assert.equal(r.data.data.score, 4);
            assert.ok(r.data.data.questions.every((q) => q.isCorrect));
        });
        await check('a student answering wrongly in their shuffled order scores zero', async () => {
            const r = await s2.req('POST', `/api/v1/attempts/${quizId}/submit`, { answers: answerFor(view2, false) });
            assert.equal(r.status, 200);
            assert.equal(r.data.data.score, 0);
        });
        await check('stored answers use original option positions (reports stay correct)', async () => {
            const att = await QuizAttempt.findOne({ quiz: quizId, student: enrolled[0].student._id }).lean();
            const quiz = await Quiz.findById(quizId).lean();
            for (const q of quiz.questions) assert.equal(att.answers[String(q._id)], q.correctOptionIndex);
            const rep = await faculty.req('GET', `/api/v1/attempts/quiz/${quizId}`);
            assert.equal(rep.data.data.stats.submitted, 2);
            assert.equal(rep.data.data.stats.highestScore, 4);
            assert.ok(rep.data.data.questionStats.every((qs) => qs.correctRate === 50));
        });
        await check("student's review matches what they answered", async () => {
            const r = await s1.req('GET', '/api/v1/attempts/my-attempts');
            const att = r.data.data.attempts.find((a) => String(a.quiz?._id) === String(quizId));
            assert.ok(att.quiz.questions.every((q) => q.isCorrect === true && q.correctOptionIndex === undefined));
        });
    } finally {
        // Nudges this run caused (they can also bundle a student's real weak topics), so remove
        // both the notification and the "already nudged" record, or the real nudge is lost.
        const testStudents = enrolled.map((e) => e.student._id);
        await mongoose.connection.db.collection('weaktopicnudges').deleteMany({ student: { $in: testStudents }, createdAt: { $gte: startedAt } });
        await mongoose.connection.db.collection('notifications').deleteMany({ recipient: { $in: testStudents }, type: 'practice_nudge', createdAt: { $gte: startedAt } });
        if (quizId) {
            await QuizAttempt.deleteMany({ quiz: quizId });
            await Quiz.deleteOne({ _id: quizId });
        }
        await QuestionBankItem.deleteMany({ course: course._id, text: { $regex: '^\\[E2E-BANK\\]' } });
        await mongoose.connection.db.collection('notifications').deleteMany({ message: { $regex: 'E2E-BANK' } });
        await mongoose.disconnect();
    }

    const passed = results.filter(Boolean).length;
    console.log(`\n${passed}/${results.length} checks passed`);
    process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
