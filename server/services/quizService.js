const mongoose = require('mongoose');
const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const { notifyCourseStudents } = require('./notificationService');
const ApiError = require('../utils/ApiError');

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));

/** Notify every enrolled student once that a quiz is open (they are the only ones who can take it). */
const notifyQuizPublished = async (quiz, course) => {
    let claimed = false;
    try {
        const now = new Date();
        const res = await Quiz.updateOne({ _id: quiz._id, notifiedAt: null }, { $set: { notifiedAt: now } });
        if (!res?.modifiedCount) return; // already notified (retry or republish)
        claimed = true;
        quiz.notifiedAt = now;
        const c = course || await Course.findById(quiz.course).select('title code').lean();
        const where = c ? ` in ${c.code ? `${c.code} — ` : ''}${c.title || ''}` : '';
        const link = `/student/quizzes?course=${quiz.course.toString()}&quiz=${quiz._id.toString()}`;
        await notifyCourseStudents(
            quiz.course.toString(), 'quiz_created',
            `📝 New quiz${where}: "${quiz.title}" (${quiz.questions.length} questions, ${quiz.timeLimitMinutes} min). Open Quizzes to attempt it.`,
            link, { enrolledOnly: true }
        );
    } catch (e) {
        if (claimed) {
            // Allow a subsequent retry to deliver notifications if insertMany failed.
            quiz.notifiedAt = null;
            await Quiz.updateOne({ _id: quiz._id }, { $set: { notifiedAt: null } }).catch(() => {});
        }
        console.error('[Quiz] Publish notification failed:', e.message); // never block publishing
    }
};

/**
 * Get quizzes for a course (role-aware).
 * All refs are now User._id — no Student/Faculty profile lookups needed.
 */
const getQuizzesByCourse = async (userId, userRole, courseId) => {
    if (!isId(courseId)) throw ApiError.badRequest('Invalid course id.');
    if (userRole === 'faculty') {
        const course = await Course.findById(courseId);
        if (!course || !course.primaryFaculty || course.primaryFaculty.toString() !== userId.toString()) {
            throw ApiError.forbidden('Not authorized to view quizzes for this course.');
        }
        return Quiz.find({ course: courseId }).sort({ createdAt: -1 });
    }

    if (userRole === 'student') {
        // Enrollment.student = User._id
        const isEnrolled = await Enrollment.exists({ student: userId, course: courseId, status: 'enrolled' });
        if (!isEnrolled) throw ApiError.forbidden('Must be enrolled to view quizzes.');
        // Omit correctOptionIndex to prevent cheating
        return Quiz.find({ course: courseId, isActive: true }, { 'questions.correctOptionIndex': 0 }).sort({ createdAt: -1 });
    }

    if (userRole === 'admin') {
        return Quiz.find({ course: courseId }).sort({ createdAt: -1 });
    }
};

/**
 * Create a quiz. Quiz.faculty = User._id.
 */
const createQuiz = async (userId, data) => {
    if (!isId(data?.courseId)) throw ApiError.badRequest('Invalid course id.');
    const course = await Course.findById(data.courseId);
    if (!course || !course.primaryFaculty || course.primaryFaculty.toString() !== userId.toString()) {
        throw ApiError.forbidden('Not authorized to create quizzes for this course.');
    }

    const isActive = Boolean(data.isActive);
    const questions = data.questions || [];
    if (isActive && !questions.length) {
        throw ApiError.badRequest('Add at least one question before publishing.');
    }

    const quiz = await Quiz.create({
        course: data.courseId,
        faculty: userId, // User._id directly
        title: data.title,
        description: data.description || '',
        timeLimitMinutes: data.timeLimitMinutes,
        isActive,
        questions,
        ...(data.sourceDraft ? { sourceDraft: data.sourceDraft } : {}),
        ...(typeof data.shuffleQuestions === 'boolean' ? { shuffleQuestions: data.shuffleQuestions } : {}),
        ...(typeof data.shuffleOptions === 'boolean' ? { shuffleOptions: data.shuffleOptions } : {}),
    });

    if (quiz.isActive) {
        await notifyQuizPublished(quiz, course);
    }

    return quiz;
};

/**
 * Update a quiz. Quiz.faculty = User._id — compare directly.
 */
const updateQuiz = async (userId, quizId, data) => {
    if (!isId(quizId)) throw ApiError.badRequest('Invalid quiz id.');
    const quiz = await Quiz.findById(quizId);
    if (!quiz) throw ApiError.notFound('Quiz not found');

    // Quiz.faculty = User._id — direct comparison
    if (quiz.faculty.toString() !== userId.toString()) {
        throw ApiError.forbidden('You can only update your own quizzes.');
    }

    const hasAttempts = await QuizAttempt.exists({ quiz: quizId });
    if (hasAttempts && data.questions) {
        throw ApiError.badRequest('Cannot modify questions after students have started attempts.');
    }

    if (data.title) quiz.title = data.title;
    if (data.description !== undefined) quiz.description = data.description;
    if (data.timeLimitMinutes) quiz.timeLimitMinutes = data.timeLimitMinutes;
    if (data.questions && !hasAttempts) quiz.questions = data.questions;
    let shouldNotify = false;
    if (data.isActive !== undefined) {
        if (data.isActive && !quiz.questions.length) {
            throw ApiError.badRequest('Add at least one question before publishing.');
        }
        shouldNotify = !quiz.isActive && Boolean(data.isActive);
        quiz.isActive = Boolean(data.isActive);
    }

    await quiz.save();
    if (shouldNotify) {
        await notifyQuizPublished(quiz);
    }
    return quiz;
};

/**
 * Delete a quiz and all its attempts.
 */
const deleteQuiz = async (userId, quizId) => {
    if (!isId(quizId)) throw ApiError.badRequest('Invalid quiz id.');
    const quiz = await Quiz.findById(quizId);
    if (!quiz) throw ApiError.notFound('Quiz not found');
    if (quiz.faculty.toString() !== userId.toString()) {
        throw ApiError.forbidden('You can only delete your own quizzes.');
    }

    await Quiz.findByIdAndDelete(quizId);
    await QuizAttempt.deleteMany({ quiz: quizId });
};

module.exports = {
    getQuizzesByCourse,
    createQuiz,
    updateQuiz,
    deleteQuiz,
};
