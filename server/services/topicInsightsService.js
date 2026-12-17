/**
 * Topic-level learning insights built from SUBMITTED quiz attempts and each question's `topic`.
 *  - Student: their own score per topic (never anyone else's).
 *  - Faculty: class view per topic for a course they own.
 *  - Practice nudge: one notification per weak topic per student, never repeated.
 * Questions without a topic (older quizzes) are counted as "untagged" and left out of topic scores.
 */
const mongoose = require('mongoose');
const Course = require('../models/Course');
const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const WeakTopicNudge = require('../models/WeakTopicNudge');
const ApiError = require('../utils/ApiError');
const { createDirectNotification } = require('./notificationService');

const WEAK_PERCENT = 40;          // below this a topic is "weak"
const MIN_QUESTIONS_FOR_NUDGE = 2; // don't nudge on a single question

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
const topicKey = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
const answersOf = (a) => (a.answers instanceof Map ? Object.fromEntries(a.answers) : (a.answers || {}));

/**
 * Pure: per-topic correct/total over attempts. Each attempt needs `quiz.questions` (with
 * correctOptionIndex and topic) and `answers` keyed by question id. Unanswered counts as wrong.
 */
const topicStats = (attempts) => {
    const byKey = new Map();
    let untagged = 0;
    for (const a of attempts) {
        const answers = answersOf(a);
        for (const q of a.quiz?.questions || []) {
            const key = topicKey(q.topic);
            if (!key) { untagged += 1; continue; }
            const row = byKey.get(key) || { topic: String(q.topic).trim(), correct: 0, total: 0 };
            row.total += 1;
            if (answers[String(q._id)] === q.correctOptionIndex) row.correct += 1;
            byKey.set(key, row);
        }
    }
    const topics = [...byKey.values()]
        .map((r) => ({ ...r, percent: Math.round((r.correct / r.total) * 100), weak: (r.correct / r.total) * 100 < WEAK_PERCENT }))
        .sort((x, y) => x.percent - y.percent || y.total - x.total || x.topic.localeCompare(y.topic));
    return { topics, untagged };
};

const submittedAttempts = (filter) => QuizAttempt.find({ ...filter, endTime: { $ne: null } })
    .populate({ path: 'quiz', select: 'course title questions.topic questions.correctOptionIndex questions._id' })
    .lean();

/** Student: own topic scores, grouped by course. */
const getMyTopics = async (userId, courseId) => {
    if (courseId && !isId(courseId)) throw ApiError.badRequest('Invalid course id.');
    const attempts = (await submittedAttempts({ student: userId })).filter((a) => a.quiz
        && (!courseId || String(a.quiz.course) === String(courseId)));
    const byCourse = new Map();
    for (const a of attempts) {
        const id = String(a.quiz.course);
        if (!byCourse.has(id)) byCourse.set(id, []);
        byCourse.get(id).push(a);
    }
    const courses = await Course.find({ _id: { $in: [...byCourse.keys()] } }).select('code title').lean();
    const info = new Map(courses.map((c) => [String(c._id), c]));
    return {
        weakPercent: WEAK_PERCENT,
        courses: [...byCourse.entries()].map(([id, list]) => ({
            courseId: id,
            code: info.get(id)?.code || '',
            title: info.get(id)?.title || 'Course',
            quizzesTaken: list.length,
            ...topicStats(list),
        })),
    };
};

/** Faculty (course owner): class view per topic. */
const getClassTopics = async (userId, courseId) => {
    if (!isId(courseId)) throw ApiError.badRequest('Invalid course id.');
    const course = await Course.findById(courseId).select('primaryFaculty code title').lean();
    if (!course) throw ApiError.notFound('Course not found.');
    if (String(course.primaryFaculty) !== String(userId)) throw ApiError.forbidden('Only the course faculty can see class topic insights.');

    const quizIds = await Quiz.find({ course: courseId }).distinct('_id');
    const attempts = await submittedAttempts({ quiz: { $in: quizIds } });
    const { topics, untagged } = topicStats(attempts);

    // How many students are weak in each topic (their own % below the threshold).
    const byStudent = new Map();
    for (const a of attempts) {
        const id = String(a.student);
        if (!byStudent.has(id)) byStudent.set(id, []);
        byStudent.get(id).push(a);
    }
    const weakCount = new Map();
    const seenCount = new Map();
    for (const list of byStudent.values()) {
        for (const t of topicStats(list).topics) {
            const k = topicKey(t.topic);
            seenCount.set(k, (seenCount.get(k) || 0) + 1);
            if (t.weak) weakCount.set(k, (weakCount.get(k) || 0) + 1);
        }
    }
    return {
        weakPercent: WEAK_PERCENT,
        students: byStudent.size,
        attempts: attempts.length,
        untagged,
        topics: topics.map((t) => ({
            ...t,
            students: seenCount.get(topicKey(t.topic)) || 0,
            weakStudents: weakCount.get(topicKey(t.topic)) || 0,
        })),
    };
};

/**
 * After a submission: notify the student once about topics that are now weak in this course.
 * Duplicate-safe via the unique (student, course, topicKey) index. Never throws.
 */
const nudgeWeakTopics = async (userId, courseId) => {
    try {
        const quizIds = await Quiz.find({ course: courseId }).distinct('_id');
        const attempts = await submittedAttempts({ student: userId, quiz: { $in: quizIds } });
        const weak = topicStats(attempts).topics.filter((t) => t.weak && t.total >= MIN_QUESTIONS_FOR_NUDGE);
        const fresh = [];
        for (const t of weak) {
            try {
                await WeakTopicNudge.create({ student: userId, course: courseId, topicKey: topicKey(t.topic), topic: t.topic, percent: t.percent });
                fresh.push(t);
            } catch (e) {
                if (e?.code !== 11000) throw e; // already nudged for this topic
            }
        }
        if (!fresh.length) return [];
        const names = fresh.slice(0, 3).map((t) => `${t.topic} (${t.percent}%)`).join(', ');
        const more = fresh.length > 3 ? ` and ${fresh.length - 3} more` : '';
        await createDirectNotification(
            userId, 'practice_nudge',
            `📚 Topics to revise: ${names}${more}. Open your weak topics to see where to focus and ask the AI Tutor.`,
            '/student/quizzes?tab=topics'
        );
        return fresh;
    } catch (e) {
        console.error('[Insights] nudge failed:', e.message);
        return [];
    }
};

module.exports = { getMyTopics, getClassTopics, nudgeWeakTopics, topicStats, WEAK_PERCENT, _test: { topicStats, topicKey } };
