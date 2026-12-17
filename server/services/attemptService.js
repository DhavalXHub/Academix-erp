const crypto = require('crypto');
const QuizAttempt = require('../models/QuizAttempt');
const Quiz = require('../models/Quiz');
const Enrollment = require('../models/Enrollment');
const ApiError = require('../utils/ApiError');
const Course = require('../models/Course');
const User = require('../models/User');
const { createDirectNotification } = require('./notificationService');

/** Tell the quiz owner's open pages that a result came in (live faculty results). */
const emitToFaculty = (facultyId, payload) => {
    try {
        const { getIO } = require('../socketServer');
        getIO().to(`user_${facultyId}`).emit('quiz_attempt_submitted', payload);
    } catch (_) { /* sockets optional */ }
};

/**
 * Per-question outcome for the student. The correct option is NOT revealed, so a finished
 * student cannot pass the answer key to classmates who have not attempted yet.
 */
const buildQuestionResults = (quiz, answers) => quiz.questions.map((q, i) => {
    const selected = answers[q._id.toString()];
    return {
        number: i + 1,
        questionId: q._id,
        text: q.text,
        options: q.options,
        topic: q.topic || '',
        selectedIndex: selected === undefined ? null : selected,
        isCorrect: selected !== undefined && selected === q.correctOptionIndex,
    };
});

/** Strip answer keys from populated quiz questions in student-facing attempt data. */
const sanitizeAttemptForStudent = (attempt) => {
    const a = attempt.toObject ? attempt.toObject({ flattenMaps: true }) : attempt;
    if (a.quiz && Array.isArray(a.quiz.questions)) {
        const answers = a.answers instanceof Map ? Object.fromEntries(a.answers) : (a.answers || {});
        const finished = !!a.endTime;
        a.totalQuestions = a.quiz.questions.length;
        a.quiz.questions = a.quiz.questions.map((q, i) => {
            const selected = answers[String(q._id)];
            const out = { _id: q._id, questionId: q.questionId, text: q.text, options: q.options, topic: q.topic || '' };
            if (finished) {
                out.number = i + 1;
                out.selectedIndex = selected === undefined ? null : selected;
                out.isCorrect = selected !== undefined && selected === q.correctOptionIndex;
            }
            return out;
        });
    }
    return a;
};

// ── Per-student shuffling ────────────────────────────────────────────────────
// Options like "All of the above" or "Both A and B" depend on their position, so a
// question containing one keeps its option order.
const POSITIONAL_OPTION = /\b(all|none|both|neither)\s+of\s+(the\s+)?(above|these|them)\b|^\s*(both|neither)\b|\b[a-f]\s*(and|&|,)\s*[a-f]\b|^\s*only\s+[a-f]\b/i;

const permutation = (n) => {
    const a = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
};

const isPerm = (p, n) => Array.isArray(p) && p.length === n && [...p].sort((x, y) => x - y).every((v, i) => v === i);

const buildShuffle = (quiz) => {
    const ids = quiz.questions.map((q) => String(q._id));
    const questionOrder = quiz.shuffleQuestions !== false ? permutation(ids.length).map((i) => ids[i]) : ids;
    const optionOrders = {};
    if (quiz.shuffleOptions !== false) {
        for (const q of quiz.questions) {
            if (q.options.length > 1 && !q.options.some((o) => POSITIONAL_OPTION.test(String(o)))) {
                optionOrders[String(q._id)] = permutation(q.options.length);
            }
        }
    }
    return { questionOrder, optionOrders };
};

const getOptionOrder = (attempt, q) => {
    const raw = attempt.optionOrders instanceof Map ? attempt.optionOrders.get(String(q._id)) : attempt.optionOrders?.[String(q._id)];
    const p = raw ? Array.from(raw) : null;
    return isPerm(p, q.options.length) ? p : null;
};

/** The quiz exactly as this student sees it: their order, no answer key. */
const buildStudentQuiz = (quiz, attempt) => {
    const byId = new Map(quiz.questions.map((q) => [String(q._id), q]));
    const order = (attempt.questionOrder || []).filter((id) => byId.has(id));
    for (const id of byId.keys()) if (!order.includes(id)) order.push(id); // questions added after start
    return {
        _id: quiz._id,
        course: quiz.course,
        title: quiz.title,
        description: quiz.description,
        timeLimitMinutes: quiz.timeLimitMinutes,
        isActive: quiz.isActive,
        questions: order.map((id) => {
            const q = byId.get(id);
            const p = getOptionOrder(attempt, q);
            return { _id: q._id, questionId: q.questionId, text: q.text, options: p ? p.map((i) => q.options[i]) : q.options };
        }),
    };
};

/**
 * Start (or resume) a quiz attempt. Returns the attempt and the student's own view of
 * the quiz (shuffled per attempt, no answer key).
 */
const startQuiz = async (userId, quizId) => {
    const quiz = await Quiz.findById(quizId);
    if (!quiz || !quiz.isActive) throw ApiError.notFound('Active quiz not found.');

    // Enrollment check using User._id directly
    const isEnrolled = await Enrollment.exists({ student: userId, course: quiz.course, status: 'enrolled' });
    if (!isEnrolled) throw ApiError.forbidden('You must be enrolled to take this quiz.');

    // Enforce 1 attempt per student
    let attempt = await QuizAttempt.findOne({ quiz: quizId, student: userId });
    if (attempt) {
        if (attempt.endTime) throw ApiError.badRequest('You have already completed this quiz.');
        return { attempt, quiz: buildStudentQuiz(quiz, attempt) }; // Resume in-progress attempt
    }

    try {
        attempt = await QuizAttempt.create({
            quiz: quizId,
            student: userId, // User._id
            startTime: Date.now(),
            endTime: null,
            answers: {},
            score: 0,
            ...buildShuffle(quiz),
        });
    } catch (e) {
        // Two tabs starting at once: the unique index lets only one win; resume it.
        if (e?.code !== 11000) throw e;
        attempt = await QuizAttempt.findOne({ quiz: quizId, student: userId });
    }

    return { attempt, quiz: buildStudentQuiz(quiz, attempt) };
};

/**
 * Submit a quiz attempt with answers.
 */
const submitQuiz = async (userId, quizId, answers) => {
    const attempt = await QuizAttempt.findOne({ quiz: quizId, student: userId });
    if (!attempt) throw ApiError.notFound('Active attempt not found. Please start the quiz first.');
    if (attempt.endTime) throw ApiError.badRequest('Quiz has already been submitted.');

    const quiz = await Quiz.findById(quizId);
    if (!quiz) throw ApiError.notFound('Quiz not found.');

    // Check time limit with a small grace period (2 minutes)
    const now = Date.now();
    const elapsedTimeMin = (now - attempt.startTime.getTime()) / 60000;
    if (elapsedTimeMin > quiz.timeLimitMinutes + 2) {
        attempt.endTime = now;
        await attempt.save();
        throw ApiError.badRequest('Time limit exceeded. Your previous answers have been submitted automatically.');
    }

    // Calculate score
    let score = 0;
    const recordedAnswers = {};

    // answers: { questionId: selectedIndex } where the index is the position the student SAW.
    // Convert back to the original option index so scoring/reports stay in quiz order.
    const submitted = answers && typeof answers === 'object' ? answers : {};
    for (const q of quiz.questions) {
        const shown = submitted[q._id.toString()];
        if (!Number.isInteger(shown) || shown < 0 || shown >= q.options.length) continue;
        const p = getOptionOrder(attempt, q);
        recordedAnswers[q._id.toString()] = p ? p[shown] : shown;
    }

    for (const q of quiz.questions) {
        const answerVal = recordedAnswers[q._id.toString()];
        if (answerVal !== undefined && answerVal === q.correctOptionIndex) {
            score += 1;
        }
    }

    attempt.answers = recordedAnswers;
    attempt.score = score;
    attempt.endTime = now;

    await attempt.save();

    const totalQuestions = quiz.questions.length;
    const percentage = totalQuestions ? Math.round((score / totalQuestions) * 100) : 0;

    // Side effects must never fail the submission itself.
    try {
        const student = await User.findById(userId).select('name').lean();
        emitToFaculty(quiz.faculty.toString(), {
            quizId: quiz._id, title: quiz.title, studentName: student?.name || 'A student', score, totalQuestions,
        });
        await createDirectNotification(
            userId, 'quiz_result',
            `✅ Result: you scored ${score}/${totalQuestions} (${percentage}%) in "${quiz.title}".`,
            '/student/quizzes'
        );
    } catch (e) {
        console.error('[Quiz] Post-submit notify failed:', e.message);
    }
    // Weak-topic practice nudge (at most once per topic; never fails the submission).
    await require('./topicInsightsService').nudgeWeakTopics(userId, quiz.course);

    return {
        score,
        totalQuestions,
        percentage,
        attemptId: attempt._id,
        submittedAt: attempt.endTime,
        timeTakenSeconds: Math.round((attempt.endTime - attempt.startTime.getTime()) / 1000),
        questions: buildQuestionResults(quiz, recordedAnswers),
    };
};

/**
 * Get all quiz attempts for the logged-in student.
 */
const getMyAttempts = async (userId) => {
    const attempts = await QuizAttempt.find({ student: userId }) // User._id directly
        .populate('quiz', 'title course timeLimitMinutes questions')
        .sort({ startTime: -1 });
    // Never send answer keys to students (previously an in-progress attempt exposed correctOptionIndex).
    return attempts.map(sanitizeAttemptForStudent);
};

/**
 * Get all attempts for a specific quiz (faculty view).
 * Quiz.faculty = User._id — compare directly.
 */
const getQuizAttemptsForFaculty = async (userId, quizId) => {
    const quiz = await Quiz.findById(quizId);
    if (!quiz) throw ApiError.notFound('Quiz not found.');
    // Quiz.faculty = User._id — direct comparison
    if (quiz.faculty.toString() !== userId.toString()) {
        throw ApiError.forbidden('Unauthorized to view this quiz.');
    }

    return QuizAttempt.find({ quiz: quizId })
        .populate('student', 'name email') // User fields directly
        .sort({ score: -1 });
};

/**
 * Full class report for the quiz owner: quiz info, every attempt, enrolled students who have
 * not attempted, and summary statistics.
 */
const getQuizReportForFaculty = async (userId, quizId) => {
    const attempts = await getQuizAttemptsForFaculty(userId, quizId); // ownership check inside
    const quiz = await Quiz.findById(quizId).select('title course isActive timeLimitMinutes questions createdAt').lean();
    const course = await Course.findById(quiz.course).select('title code').lean();
    const enrolledIds = await Enrollment.distinct('student', { course: quiz.course, status: 'enrolled' });
    const attemptedIds = new Set(attempts.map((a) => String(a.student?._id || a.student)));
    const notAttempted = await User.find({ _id: { $in: enrolledIds.filter((id) => !attemptedIds.has(String(id))) } })
        .select('name email').sort({ name: 1 }).lean();

    const total = quiz.questions.length;
    const done = attempts.filter((a) => a.endTime);
    const scores = done.map((a) => a.score);
    const avg = scores.length ? scores.reduce((x, y) => x + y, 0) / scores.length : 0;
    // Per-question correctness helps faculty spot confusing or wrongly keyed questions.
    const questionStats = quiz.questions.map((q, i) => {
        const answered = done.filter((a) => a.answers && a.answers.get && a.answers.get(String(q._id)) !== undefined);
        const correct = answered.filter((a) => a.answers.get(String(q._id)) === q.correctOptionIndex).length;
        return { number: i + 1, text: q.text, answered: answered.length, correct, correctRate: done.length ? Math.round((correct / done.length) * 100) : 0 };
    });

    return {
        quiz: { _id: quiz._id, title: quiz.title, isActive: quiz.isActive, timeLimitMinutes: quiz.timeLimitMinutes, totalQuestions: total, course },
        attempts,
        notAttempted,
        stats: {
            enrolled: enrolledIds.length,
            submitted: done.length,
            inProgress: attempts.length - done.length,
            notAttempted: notAttempted.length,
            averageScore: Math.round(avg * 100) / 100,
            averagePercentage: total ? Math.round((avg / total) * 100) : 0,
            highestScore: scores.length ? Math.max(...scores) : 0,
            lowestScore: scores.length ? Math.min(...scores) : 0,
            passCount: done.filter((a) => total && a.score / total >= 0.4).length,
        },
        questionStats,
    };
};

module.exports = {
    startQuiz,
    submitQuiz,
    getMyAttempts,
    getQuizAttemptsForFaculty,
    getQuizReportForFaculty,
    _test: { buildQuestionResults, sanitizeAttemptForStudent, buildShuffle, buildStudentQuiz, POSITIONAL_OPTION },
};
