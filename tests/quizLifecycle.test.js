const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const Quiz = require('../server/models/Quiz');
const QuizAttempt = require('../server/models/QuizAttempt');
const Course = require('../server/models/Course');
const Enrollment = require('../server/models/Enrollment');
const Notification = require('../server/models/Notification');
const AIQuizDraft = require('../server/models/AIQuizDraft');
const User = require('../server/models/User');
const quizService = require('../server/services/quizService');
const attemptService = require('../server/services/attemptService');
const aiAssessmentService = require('../server/services/ai/aiAssessmentService');
const notificationService = require('../server/services/notificationService');
const topicInsightsService = require('../server/services/topicInsightsService');

const stub = (obj, key, fn) => {
    const orig = obj[key];
    obj[key] = fn;
    return () => { obj[key] = orig; };
};

test('Quiz sourceDraft unique index uses partialFilterExpression so manual quizzes never collide', () => {
    const indexes = Quiz.schema.indexes();
    const entry = indexes.find(([keys]) => keys.sourceDraft === 1);
    assert.ok(entry, 'Expected sourceDraft index on Quiz schema');
    const [, opts] = entry;
    assert.equal(opts.unique, true);
    assert.deepEqual(opts.partialFilterExpression, { sourceDraft: { $type: 'objectId' } });
});

test('attemptService round-trips shuffled option selections for save/resume/submit', () => {
    const quiz = {
        questions: [
            { _id: 'q1', options: ['A', 'B', 'C', 'D'], correctOptionIndex: 2 },
            { _id: 'q2', options: ['X', 'Y', 'Z', 'W'], correctOptionIndex: 0 },
        ],
    };
    // q1 displayed order: [2, 0, 3, 1] -> C is shown at index 0, A at 1, D at 2, B at 3
    // q2 displayed order: [1, 3, 0, 2] -> Y is shown at 0, W at 1, X at 2, Z at 3
    const attempt = {
        optionOrders: new Map([
            ['q1', [2, 0, 3, 1]],
            ['q2', [1, 3, 0, 2]],
        ]),
        answers: new Map(),
    };
    const recorded = attemptService._test.mapSubmittedAnswers(quiz, attempt, { q1: 0, q2: 2, bad: 99 });
    assert.deepEqual(recorded, { q1: 2, q2: 0 });

    attempt.answers = new Map(Object.entries(recorded));
    const resumed = attemptService._test.toShownAnswers(attempt, quiz);
    assert.deepEqual(resumed, { q1: 0, q2: 2 });
});

test('quizService.updateQuiz saves before notifying and skips duplicate notifications', async () => {
    const events = [];
    const quizId = new mongoose.Types.ObjectId();
    const courseId = new mongoose.Types.ObjectId();
    const facultyId = new mongoose.Types.ObjectId();
    let notifiedAt = null;
    const quizDoc = {
        _id: quizId,
        course: courseId,
        faculty: facultyId,
        title: 'Midterm',
        timeLimitMinutes: 15,
        isActive: false,
        questions: [{ text: 'Q?', options: ['A', 'B'], correctOptionIndex: 0 }],
        save: async () => { events.push('save'); },
    };

    const restores = [
        stub(Quiz, 'findById', async () => quizDoc),
        stub(Quiz, 'updateOne', async (filter, update) => {
            events.push(`claim:${filter.notifiedAt === null ? 'ifNull' : 'reset'}`);
            if (filter.notifiedAt === null && notifiedAt === null) {
                notifiedAt = update.$set.notifiedAt;
                return { modifiedCount: 1 };
            }
            if (!('notifiedAt' in filter)) {
                notifiedAt = update.$set.notifiedAt;
                return { modifiedCount: 1 };
            }
            return { modifiedCount: 0 };
        }),
        stub(QuizAttempt, 'exists', async () => null),
        stub(Course, 'findById', () => ({ select: () => ({ lean: async () => ({ code: 'CS101', title: 'Intro' }) }) })),
        stub(Enrollment, 'find', async () => [{ student: new mongoose.Types.ObjectId() }]),
        stub(Notification, 'insertMany', async (docs) => {
            events.push(`notify:${docs[0]?.type}:${docs[0]?.linkAction}`);
            return docs;
        }),
    ];
    try {
        await quizService.updateQuiz(facultyId, quizId, { isActive: true });
        assert.equal(events[0], 'save', 'Quiz must be saved BEFORE publish notification claim');
        assert.equal(events[1], 'claim:ifNull', 'Expected atomic notifiedAt claim after save');
        assert.equal(events[2], `notify:quiz_created:/student/quizzes?course=${courseId}&quiz=${quizId}`);

        // Unpublish then re-publish must NOT send duplicate notifications.
        events.length = 0;
        await quizService.updateQuiz(facultyId, quizId, { isActive: false });
        await quizService.updateQuiz(facultyId, quizId, { isActive: true });
        assert.equal(events.filter((e) => e.startsWith('notify:')).length, 0);
        assert.ok(notifiedAt instanceof Date);
    } finally {
        restores.reverse().forEach((r) => r());
    }
});

test('quizService resets notifiedAt if notification delivery fails so retry can recover', async () => {
    const quizId = new mongoose.Types.ObjectId();
    const courseId = new mongoose.Types.ObjectId();
    const facultyId = new mongoose.Types.ObjectId();
    let notifiedAt = null;
    let shouldFail = true;
    let notifyCalls = 0;
    const quizDoc = {
        _id: quizId, course: courseId, faculty: facultyId, title: 'Retry Quiz',
        timeLimitMinutes: 10, isActive: false,
        questions: [{ text: 'Q?', options: ['A', 'B'], correctOptionIndex: 0 }],
        save: async () => {},
    };
    const restores = [
        stub(Quiz, 'findById', async () => quizDoc),
        stub(Quiz, 'updateOne', async (filter, update) => {
            if (filter.notifiedAt === null) {
                if (notifiedAt === null) { notifiedAt = update.$set.notifiedAt; return { modifiedCount: 1 }; }
                return { modifiedCount: 0 };
            }
            notifiedAt = update.$set.notifiedAt;
            return { modifiedCount: 1 };
        }),
        stub(QuizAttempt, 'exists', async () => null),
        stub(Course, 'findById', () => ({ select: () => ({ lean: async () => ({ code: 'CS101', title: 'Intro' }) }) })),
        stub(Enrollment, 'find', async () => [{ student: new mongoose.Types.ObjectId() }]),
        stub(Notification, 'insertMany', async (docs) => {
            notifyCalls += 1;
            if (shouldFail) throw new Error('transient DB blip');
            return docs;
        }),
    ];
    try {
        await quizService.updateQuiz(facultyId, quizId, { isActive: true });
        assert.equal(notifyCalls, 1);
        assert.equal(notifiedAt, null, 'notifiedAt must be cleared after notification failure');

        shouldFail = false;
        await quizService.updateQuiz(facultyId, quizId, { isActive: false });
        await quizService.updateQuiz(facultyId, quizId, { isActive: true });
        assert.equal(notifyCalls, 2);
        assert.ok(notifiedAt instanceof Date);
    } finally {
        restores.reverse().forEach((r) => r());
    }
});

test('quizService blocks publishing quizzes with zero questions', async () => {
    const courseId = new mongoose.Types.ObjectId();
    const facultyId = new mongoose.Types.ObjectId();
    const restores = [
        stub(Course, 'findById', async () => ({ _id: courseId, primaryFaculty: facultyId })),
    ];
    try {
        await assert.rejects(
            () => quizService.createQuiz(facultyId, { courseId, title: 'Empty', timeLimitMinutes: 10, isActive: true, questions: [] }),
            /at least one question/i
        );
    } finally {
        restores.reverse().forEach((r) => r());
    }
});

test('attemptService.submitQuiz scores saved answers on expiry and prevents double submission', async () => {
    const quizId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const facultyId = new mongoose.Types.ObjectId();
    const courseId = new mongoose.Types.ObjectId();
    const q1Id = new mongoose.Types.ObjectId();
    const q2Id = new mongoose.Types.ObjectId();
    const started = new Date(Date.now() - 10 * 60 * 1000); // 10 min ago on a 2 min quiz
    let endTimeState = null;

    const attemptDoc = {
        _id: new mongoose.Types.ObjectId(),
        quiz: quizId,
        student: userId,
        startTime: started,
        endTime: null,
        optionOrders: new Map(),
        answers: new Map([[String(q1Id), 1]]), // saved answer is correct
    };
    const quizDoc = {
        _id: quizId,
        course: courseId,
        faculty: facultyId,
        title: 'Timed Quiz',
        timeLimitMinutes: 2,
        questions: [
            { _id: q1Id, text: 'Q1', options: ['a', 'b'], correctOptionIndex: 1, topic: 'T1' },
            { _id: q2Id, text: 'Q2', options: ['c', 'd'], correctOptionIndex: 0, topic: 'T2' },
        ],
    };

    const restores = [
        stub(QuizAttempt, 'findOne', async () => ({ ...attemptDoc, endTime: endTimeState })),
        stub(Quiz, 'findById', async () => quizDoc),
        stub(QuizAttempt, 'findOneAndUpdate', async (filter, update) => {
            if (filter.endTime === null && endTimeState === null) {
                endTimeState = update.$set.endTime;
                return { ...attemptDoc, ...update.$set };
            }
            return null;
        }),
        stub(User, 'findById', () => ({ select: () => ({ lean: async () => ({ name: 'Student' }) }) })),
        stub(Notification, 'create', async (doc) => doc),
        stub(topicInsightsService, 'nudgeWeakTopics', async () => { throw new Error('nudge boom'); }),
    ];
    try {
        // Post-expiry body tries to sneak in q2=0, which must be IGNORED; saved q1=1 must still score 1/2.
        const res = await attemptService.submitQuiz(userId, quizId, { [String(q1Id)]: 1, [String(q2Id)]: 0 });
        assert.equal(res.expired, true);
        assert.equal(res.submittedAuto, true);
        assert.equal(res.score, 1);
        assert.equal(res.maxMarks, 2);
        assert.equal(res.totalQuestions, 2);
        assert.equal(res.timeTakenSeconds, 120); // clamped to 2-minute deadline

        // Second submission is rejected cleanly.
        await assert.rejects(() => attemptService.submitQuiz(userId, quizId, {}), /already been submitted/i);
    } finally {
        restores.reverse().forEach((r) => r());
    }
});

test('attemptService.getQuizReportForFaculty includes counts, submission mode, and per-question review with correct keys', async () => {
    const quizId = new mongoose.Types.ObjectId();
    const courseId = new mongoose.Types.ObjectId();
    const facultyId = new mongoose.Types.ObjectId();
    const student1Id = new mongoose.Types.ObjectId();
    const q1Id = new mongoose.Types.ObjectId();
    const q2Id = new mongoose.Types.ObjectId();
    const q3Id = new mongoose.Types.ObjectId();
    const tStart = new Date(Date.now() - 90000);
    const tEnd = new Date();

    const quizDoc = {
        _id: quizId,
        course: courseId,
        faculty: facultyId,
        title: 'Report Quiz',
        isActive: true,
        timeLimitMinutes: 15,
        questions: [
            { _id: q1Id, text: 'Q1', options: ['a', 'b'], correctOptionIndex: 1, topic: 'T1' },
            { _id: q2Id, text: 'Q2', options: ['c', 'd'], correctOptionIndex: 0, topic: 'T2' },
            { _id: q3Id, text: 'Q3', options: ['e', 'f'], correctOptionIndex: 0, topic: 'T3' },
        ],
    };
    const attemptRow = {
        _id: new mongoose.Types.ObjectId(),
        quiz: quizId,
        student: { _id: student1Id, name: 'Alice', email: 'alice@test.edu' },
        answers: new Map([[String(q1Id), 1], [String(q2Id), 1]]), // q1 right, q2 wrong, q3 skipped
        score: 1,
        startTime: tStart,
        endTime: tEnd,
        submittedAuto: true,
        toObject() {
            return {
                _id: this._id,
                quiz: this.quiz,
                student: this.student,
                answers: Object.fromEntries(this.answers),
                score: this.score,
                startTime: this.startTime,
                endTime: this.endTime,
                submittedAuto: this.submittedAuto,
            };
        },
    };

    const restores = [
        stub(Quiz, 'findById', (id) => {
            assert.equal(String(id), String(quizId));
            return {
                then: (resolve) => resolve(quizDoc),
                select: () => ({ lean: async () => quizDoc }),
            };
        }),
        stub(QuizAttempt, 'find', () => ({ populate: () => ({ sort: async () => [attemptRow] }) })),
        stub(Course, 'findById', () => ({ select: () => ({ lean: async () => ({ code: 'CS101', title: 'DSA' }) }) })),
        stub(Enrollment, 'distinct', async () => [student1Id]),
        stub(User, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [] }) }) })),
    ];
    try {
        const rep = await attemptService.getQuizReportForFaculty(facultyId, quizId, 'faculty');
        assert.equal(rep.quiz.maxMarks, 3);
        assert.equal(rep.attempts.length, 1);
        const a = rep.attempts[0];
        assert.equal(a.correctCount, 1);
        assert.equal(a.incorrectCount, 1);
        assert.equal(a.unansweredCount, 1);
        assert.equal(a.percentage, 33);
        assert.equal(a.submittedAuto, true);
        assert.equal(a.submissionMode, 'auto_expired');
        assert.equal(a.questionResults.length, 3);
        assert.equal(a.questionResults[0].correctOptionIndex, 1);
        assert.equal(a.questionResults[1].isCorrect, false);
        assert.equal(a.questionResults[2].selectedIndex, null);
    } finally {
        restores.reverse().forEach((r) => r());
    }
});

test('attemptService.getQuizAttemptsForFaculty allows admin role', async () => {
    const quizId = new mongoose.Types.ObjectId();
    const otherFaculty = new mongoose.Types.ObjectId();
    const adminId = new mongoose.Types.ObjectId();
    const restores = [
        stub(Quiz, 'findById', async () => ({ _id: quizId, faculty: otherFaculty })),
        stub(QuizAttempt, 'find', () => ({ populate: () => ({ sort: async () => [{ _id: 'a1' }] }) })),
    ];
    try {
        await assert.rejects(() => attemptService.getQuizAttemptsForFaculty(adminId, quizId, 'faculty'), /Unauthorized/i);
        const rows = await attemptService.getQuizAttemptsForFaculty(adminId, quizId, 'admin');
        assert.equal(rows.length, 1);
    } finally {
        restores.reverse().forEach((r) => r());
    }
});

test('aiAssessmentService.approveDraft recovers idempotently when quiz already exists for draft', async () => {
    const draftId = new mongoose.Types.ObjectId();
    const courseId = new mongoose.Types.ObjectId();
    const facultyId = new mongoose.Types.ObjectId();
    const existingQuiz = { _id: new mongoose.Types.ObjectId(), title: 'Saved Earlier', isActive: true };
    let linkedQuizId = null;

    const draftObj = {
        _id: draftId,
        course: courseId,
        faculty: facultyId,
        status: 'ready',
        params: { difficulty: 'medium' },
        questions: [{
            questionId: 'q1',
            text: 'Which protocol encrypts HTTPS traffic?',
            options: ['TLS', 'FTP', 'Telnet', 'ICMP'],
            correctOptionIndex: 0,
        }],
        save: async function () { linkedQuizId = this.quiz; },
    };

    const restores = [
        stub(AIQuizDraft, 'findById', async () => draftObj),
        stub(AIQuizDraft, 'findOneAndUpdate', async () => draftObj),
        stub(Quiz, 'findOne', async (q) => (String(q.sourceDraft) === String(draftId) ? existingQuiz : null)),
        stub(quizService, 'createQuiz', async () => { throw new Error('must not create duplicate quiz'); }),
    ];
    try {
        const res = await aiAssessmentService.approveDraft(facultyId, draftId, {
            title: 'Saved Earlier',
            timeLimitMinutes: 15,
            confirmReviewed: true,
            publish: true,
        });
        assert.equal(res.quiz._id, existingQuiz._id);
        assert.equal(linkedQuizId, existingQuiz._id);
    } finally {
        restores.reverse().forEach((r) => r());
    }
});

test('ConfirmDialog mounts enqueue effect once and advances activeRef before resolving', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../client/src/components/ConfirmDialog.tsx'), 'utf8');
    assert.match(src, /activeRef\s*=\s*useRef/);
    assert.match(src, /\}, \[\]\);/, 'enqueue effect must mount once with [] deps to prevent stale-closure deadlock');
    assert.ok(src.indexOf('activeRef.current = next;') < src.indexOf('prev.resolve(ok);'), 'activeRef must advance before resolving');
});
