const crypto = require('crypto');
const mongoose = require('mongoose');
const QuizAttempt = require('../models/QuizAttempt');

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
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

const SUBMIT_GRACE_MS = 30 * 1000; // 30s network grace after server deadline

/** Convert stored original-order answers to the student's displayed option indices for resume. */
const toShownAnswers = (attempt, quiz) => {
    const raw = attempt.answers instanceof Map ? Object.fromEntries(attempt.answers) : (attempt.answers || {});
    const shown = {};
    for (const q of quiz.questions) {
        const id = String(q._id);
        const orig = raw[id];
        if (!Number.isInteger(orig)) continue;
        const p = getOptionOrder(attempt, q);
        if (p) {
            const idx = p.indexOf(orig);
            if (idx >= 0) shown[id] = idx;
        } else {
            shown[id] = orig;
        }
    }
    return shown;
};

/** Plain student-safe attempt copy with answers translated back into the student's shuffled order. */
const serializeActiveAttempt = (attempt, quiz) => {
    const out = attempt.toObject ? attempt.toObject({ flattenMaps: true }) : { ...attempt };
    out.answers = toShownAnswers(attempt, quiz);
    return out;
};

/** Map displayed shuffled indices submitted by the student back to original quiz option indices. */
const mapSubmittedAnswers = (quiz, attempt, answers) => {
    const recorded = {};
    const submitted = answers && typeof answers === 'object' ? answers : {};
    for (const q of quiz.questions) {
        const id = q._id.toString();
        const shown = submitted[id];
        if (!Number.isInteger(shown) || shown < 0 || shown >= q.options.length) continue;
        const p = getOptionOrder(attempt, q);
        recorded[id] = p ? p[shown] : shown;
    }
    return recorded;
};

/**
 * Start (or resume) a quiz attempt. Returns the attempt and the student's own view of
 * the quiz (shuffled per attempt, no answer key).
 */
const startQuiz = async (userId, quizId) => {
    if (!isId(quizId)) throw ApiError.badRequest('Invalid quiz id.');
    const quiz = await Quiz.findById(quizId);
    if (!quiz || !quiz.isActive) throw ApiError.notFound('Active quiz not found.');

    // Enrollment check using User._id directly
    const isEnrolled = await Enrollment.exists({ student: userId, course: quiz.course, status: 'enrolled' });
    if (!isEnrolled) throw ApiError.forbidden('You must be enrolled to take this quiz.');

    // Enforce 1 attempt per student
    let attempt = await QuizAttempt.findOne({ quiz: quizId, student: userId });
    if (attempt) {
        if (attempt.endTime) throw ApiError.badRequest('You have already completed this quiz.');
        return { attempt: serializeActiveAttempt(attempt, quiz), quiz: buildStudentQuiz(quiz, attempt) }; // Resume in-progress attempt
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

    return { attempt: serializeActiveAttempt(attempt, quiz), quiz: buildStudentQuiz(quiz, attempt) };
};

/**
 * Save in-progress answers while the attempt is open and within the server deadline.
 * Persisted answers survive page refreshes and are scored automatically if time runs out.
 */
const saveAnswers = async (userId, quizId, answers) => {
    if (!isId(quizId)) throw ApiError.badRequest('Invalid quiz id.');
    const attempt = await QuizAttempt.findOne({ quiz: quizId, student: userId });
    if (!attempt) throw ApiError.notFound('Active attempt not found. Please start the quiz first.');
    if (attempt.endTime) throw ApiError.badRequest('Quiz has already been submitted.');

    const quiz = await Quiz.findById(quizId);
    if (!quiz) throw ApiError.notFound('Quiz not found.');

    const deadline = attempt.startTime.getTime() + quiz.timeLimitMinutes * 60000;
    if (Date.now() > deadline + SUBMIT_GRACE_MS) {
        throw ApiError.badRequest('Time limit exceeded.');
    }

    const mapped = mapSubmittedAnswers(quiz, attempt, answers);
    const dotSet = {};
    for (const [qId, origIdx] of Object.entries(mapped)) {
        dotSet[`answers.${qId}`] = origIdx;
    }
    if (Object.keys(dotSet).length) {
        const updated = await QuizAttempt.findOneAndUpdate(
            { _id: attempt._id, endTime: null },
            { $set: dotSet },
            { new: true }
        );
        if (!updated) throw ApiError.badRequest('Quiz has already been submitted.');
    }

    return { savedAt: new Date().toISOString(), savedCount: Object.keys(mapped).length };
};

/**
 * Submit a quiz attempt with answers (atomically guarded against double-submit).
 * If the server deadline has passed, previously saved answers are scored and finalized.
 */
const submitQuiz = async (userId, quizId, answers, opts = {}) => {
    if (!isId(quizId)) throw ApiError.badRequest('Invalid quiz id.');
    const attempt = await QuizAttempt.findOne({ quiz: quizId, student: userId });
    if (!attempt) throw ApiError.notFound('Active attempt not found. Please start the quiz first.');
    if (attempt.endTime) throw ApiError.badRequest('Quiz has already been submitted.');

    const quiz = await Quiz.findById(quizId);
    if (!quiz) throw ApiError.notFound('Quiz not found.');

    // Enforce server-authoritative deadline with a short network grace window.
    const now = Date.now();
    const deadline = attempt.startTime.getTime() + quiz.timeLimitMinutes * 60000;
    const isExpired = now > deadline + SUBMIT_GRACE_MS;

    let recordedAnswers = {};
    if (isExpired) {
        // Never accept newly-posted answers after deadline + grace; score what was already saved.
        const saved = attempt.answers instanceof Map ? Object.fromEntries(attempt.answers) : (attempt.answers || {});
        for (const q of quiz.questions) {
            const orig = saved[q._id.toString()];
            if (Number.isInteger(orig) && orig >= 0 && orig < q.options.length) {
                recordedAnswers[q._id.toString()] = orig;
            }
        }
    } else {
        recordedAnswers = mapSubmittedAnswers(quiz, attempt, answers);
    }

    let score = 0;
    for (const q of quiz.questions) {
        const answerVal = recordedAnswers[q._id.toString()];
        if (answerVal !== undefined && answerVal === q.correctOptionIndex) {
            score += 1;
        }
    }

    const submittedAuto = Boolean(isExpired || opts.autoSubmit);
    const finalEndTime = new Date(isExpired ? Math.min(now, deadline) : now);
    const finalized = await QuizAttempt.findOneAndUpdate(
        { _id: attempt._id, endTime: null },
        { $set: { answers: recordedAnswers, score, endTime: finalEndTime, submittedAuto } },
        { new: true }
    );
    if (!finalized) {
        throw ApiError.badRequest('Quiz has already been submitted.');
    }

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
    try {
        await require('./topicInsightsService').nudgeWeakTopics(userId, quiz.course);
    } catch (e) {
        console.error('[Quiz] Weak-topic nudge failed:', e.message);
    }

    return {
        score,
        maxMarks: totalQuestions,
        totalQuestions,
        percentage,
        expired: isExpired,
        submittedAuto,
        attemptId: finalized._id,
        submittedAt: finalized.endTime,
        timeTakenSeconds: Math.max(0, Math.round((finalized.endTime.getTime() - finalized.startTime.getTime()) / 1000)),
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
const getQuizAttemptsForFaculty = async (userId, quizId, userRole = 'faculty') => {
    if (!isId(quizId)) throw ApiError.badRequest('Invalid quiz id.');
    const quiz = await Quiz.findById(quizId);
    if (!quiz) throw ApiError.notFound('Quiz not found.');
    // Quiz.faculty = User._id — direct comparison; admins may inspect any quiz report.
    if (userRole !== 'admin' && quiz.faculty.toString() !== userId.toString()) {
        throw ApiError.forbidden('Unauthorized to view this quiz.');
    }

    return QuizAttempt.find({ quiz: quizId })
        .populate('student', 'name email') // User fields directly
        .sort({ score: -1 });
};

const answersMapToObj = (a) => (a?.answers instanceof Map ? Object.fromEntries(a.answers) : (a?.answers || {}));

/**
 * Full class report for the quiz owner: quiz info, every attempt (with score/counts and
 * per-question breakdown including correct answers for faculty review), enrolled students
 * who have not attempted, and summary statistics.
 */
const getQuizReportForFaculty = async (userId, quizId, userRole = 'faculty') => {
    const rawAttempts = await getQuizAttemptsForFaculty(userId, quizId, userRole); // ownership check inside
    const quiz = await Quiz.findById(quizId).select('title course isActive timeLimitMinutes questions createdAt').lean();
    const course = await Course.findById(quiz.course).select('title code').lean();
    const enrolledIds = await Enrollment.distinct('student', { course: quiz.course, status: 'enrolled' });
    const attemptedIds = new Set(rawAttempts.map((a) => String(a.student?._id || a.student)));
    const notAttempted = await User.find({ _id: { $in: enrolledIds.filter((id) => !attemptedIds.has(String(id))) } })
        .select('name email').sort({ name: 1 }).lean();

    const total = quiz.questions.length;
    const attempts = rawAttempts.map((doc) => {
        const plain = doc.toObject ? doc.toObject({ flattenMaps: true }) : { ...doc };
        const ans = answersMapToObj(doc);
        const done = !!plain.endTime;
        const autoSubmitted = Boolean(plain.submittedAuto);
        let correctCount = 0;
        let incorrectCount = 0;
        let unansweredCount = 0;
        const questionResults = quiz.questions.map((q, i) => {
            const rawSel = ans[String(q._id)];
            const selectedIndex = Number.isInteger(rawSel) ? rawSel : null;
            const isCorrect = selectedIndex !== null && selectedIndex === q.correctOptionIndex;
            if (selectedIndex === null) unansweredCount += 1;
            else if (isCorrect) correctCount += 1;
            else incorrectCount += 1;
            return {
                number: i + 1,
                questionId: String(q._id),
                text: q.text,
                options: q.options,
                topic: q.topic || '',
                selectedIndex,
                correctOptionIndex: q.correctOptionIndex,
                isCorrect,
            };
        });
        const score = done ? plain.score : correctCount;
        const timeTakenSeconds = done
            ? Math.max(0, Math.round((new Date(plain.endTime).getTime() - new Date(plain.startTime).getTime()) / 1000))
            : null;
        return {
            ...plain,
            answers: ans,
            maxMarks: total,
            totalQuestions: total,
            percentage: done && total ? Math.round((score / total) * 100) : 0,
            correctCount: done ? correctCount : 0,
            incorrectCount: done ? incorrectCount : 0,
            unansweredCount: done ? unansweredCount : total - Object.keys(ans).length,
            submittedAuto: autoSubmitted,
            submissionMode: !done ? 'in_progress' : autoSubmitted ? 'auto_expired' : 'manual',
            timeTakenSeconds,
            ...(done ? { questionResults } : {}),
        };
    });

    const done = attempts.filter((a) => a.endTime);
    const scores = done.map((a) => a.score);
    const avg = scores.length ? scores.reduce((x, y) => x + y, 0) / scores.length : 0;
    // Per-question correctness helps faculty spot confusing or wrongly keyed questions.
    const questionStats = quiz.questions.map((q, i) => {
        const answered = done.filter((a) => a.answers[String(q._id)] !== undefined);
        const correct = answered.filter((a) => a.answers[String(q._id)] === q.correctOptionIndex).length;
        return { number: i + 1, text: q.text, answered: answered.length, correct, correctRate: done.length ? Math.round((correct / done.length) * 100) : 0 };
    });

    return {
        quiz: { _id: quiz._id, title: quiz.title, isActive: quiz.isActive, timeLimitMinutes: quiz.timeLimitMinutes, totalQuestions: total, maxMarks: total, course },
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
    saveAnswers,
    submitQuiz,
    getMyAttempts,
    getQuizAttemptsForFaculty,
    getQuizReportForFaculty,
    _test: { buildQuestionResults, sanitizeAttemptForStudent, buildShuffle, buildStudentQuiz, toShownAnswers, mapSubmittedAnswers, POSITIONAL_OPTION },
};
