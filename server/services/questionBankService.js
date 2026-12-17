/**
 * questionBankService — per-course bank of faculty-approved MCQs.
 *
 * Only the course's primary faculty can read or change its bank (same ownership rule as
 * quizzes). Questions enter the bank when an AI draft is approved, or when faculty add
 * them by hand. Quizzes are built by copying bank questions into the existing Quiz schema
 * and published through quizService (same notifications, results and one-attempt rule).
 */
const crypto = require('crypto');
const mongoose = require('mongoose');
const QuestionBankItem = require('../models/QuestionBankItem');
const Course = require('../models/Course');
const ApiError = require('../utils/ApiError');
const mapper = require('./ai/questionMapper');
const quizService = require('./quizService');

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const MAX_QUIZ_QUESTIONS = 50;

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const textKey = (text) => crypto.createHash('sha256').update(norm(text)).digest('hex');
const cleanDifficulty = (d) => (DIFFICULTIES.includes(String(d || '').toLowerCase()) ? String(d).toLowerCase() : '');

const assertOwnsCourse = async (userId, courseId) => {
    if (!isId(courseId)) throw ApiError.badRequest('Invalid course id.');
    const course = await Course.findById(courseId);
    if (!course) throw ApiError.notFound('Course not found.');
    if (!course.primaryFaculty || course.primaryFaculty.toString() !== String(userId)) {
        throw ApiError.forbidden('Only the course faculty can use its question bank.');
    }
    return course;
};

const loadOwnedItem = async (userId, itemId) => {
    if (!isId(itemId)) throw ApiError.badRequest('Invalid question id.');
    const item = await QuestionBankItem.findById(itemId);
    if (!item) throw ApiError.notFound('Question not found.');
    await assertOwnsCourse(userId, item.course);
    return item;
};

/** Validate + normalise editable fields coming from the browser. */
const readQuestionInput = (body) => {
    const q = {
        text: String(body?.text ?? '').trim().slice(0, 1000),
        options: Array.isArray(body?.options) ? body.options.slice(0, 6).map((o) => String(o ?? '').trim().slice(0, 500)) : [],
        correctOptionIndex: mapper.toOptionIndex(body?.correctOptionIndex),
        explanation: String(body?.explanation ?? '').trim().slice(0, 2000),
        topic: String(body?.topic ?? '').trim().slice(0, 200),
        difficulty: cleanDifficulty(body?.difficulty),
    };
    const issues = mapper.validateQuestion(q);
    if (issues.length) throw ApiError.badRequest(issues[0]);
    return q;
};

/**
 * Add approved questions to a course bank. Existing questions (same normalised text) are
 * left untouched. Returns the number of new bank items. Never throws for duplicates.
 */
const addQuestions = async (userId, courseId, questions, { origin = 'ai', sourceDraft = null, difficulty = '' } = {}) => {
    const ops = (questions || [])
        .filter((q) => !mapper.validateQuestion(q).length)
        .map((q) => ({
            updateOne: {
                filter: { course: courseId, textKey: textKey(q.text) },
                update: {
                    $setOnInsert: {
                        course: courseId,
                        createdBy: userId,
                        text: q.text,
                        options: q.options,
                        correctOptionIndex: q.correctOptionIndex,
                        explanation: q.explanation || '',
                        topic: String(q.topic || q.source?.section || '').slice(0, 200),
                        difficulty: cleanDifficulty(q.difficulty || difficulty),
                        source: { page: mapper.toSourcePage(q.source?.page), section: q.source?.section ?? null, document: q.source?.document ?? null },
                        origin,
                        sourceDraft,
                        textKey: textKey(q.text),
                    },
                },
                upsert: true,
            },
        }));
    if (!ops.length) return 0;
    const res = await QuestionBankItem.bulkWrite(ops, { ordered: false });
    return res.upsertedCount || 0;
};

const listItems = async (userId, courseId, query = {}) => {
    await assertOwnsCourse(userId, courseId);
    const filter = { course: courseId };
    if (query.includeRetired !== 'true') filter.retired = false;
    if (query.topic) filter.topic = String(query.topic).slice(0, 200);
    if (DIFFICULTIES.includes(query.difficulty)) filter.difficulty = query.difficulty;
    let items = await QuestionBankItem.find(filter).sort({ createdAt: -1 }).limit(1000).lean();
    if (query.q) {
        const needle = norm(query.q);
        items = items.filter((i) => norm(i.text).includes(needle) || norm(i.topic).includes(needle));
    }
    const all = await QuestionBankItem.find({ course: courseId, retired: false }).select('topic difficulty').lean();
    const topics = {};
    const difficulties = { easy: 0, medium: 0, hard: 0, unset: 0 };
    for (const i of all) {
        const t = i.topic || 'Untagged';
        topics[t] = (topics[t] || 0) + 1;
        difficulties[i.difficulty || 'unset'] += 1;
    }
    return {
        items: items.map(({ textKey: _k, ...rest }) => rest),
        facets: {
            total: all.length,
            topics: Object.entries(topics).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
            difficulties,
        },
    };
};

const createItem = async (userId, courseId, body) => {
    await assertOwnsCourse(userId, courseId);
    const q = readQuestionInput(body);
    try {
        const item = await QuestionBankItem.create({ ...q, course: courseId, createdBy: userId, origin: 'faculty', textKey: textKey(q.text) });
        return item;
    } catch (e) {
        if (e?.code === 11000) throw ApiError.conflict('This question is already in the bank.');
        throw e;
    }
};

const updateItem = async (userId, itemId, body) => {
    const item = await loadOwnedItem(userId, itemId);
    const q = readQuestionInput(body);
    Object.assign(item, q, { textKey: textKey(q.text) });
    try {
        await item.save();
    } catch (e) {
        if (e?.code === 11000) throw ApiError.conflict('Another question in the bank already has this text.');
        throw e;
    }
    return item;
};

const setRetired = async (userId, itemId, retired) => {
    const item = await loadOwnedItem(userId, itemId);
    item.retired = retired === true;
    await item.save();
    return item;
};

/** Build a quiz from chosen bank questions (in the given order) via the existing quiz flow. */
const createQuizFromBank = async (userId, courseId, body) => {
    await assertOwnsCourse(userId, courseId);
    const ids = Array.isArray(body?.itemIds) ? [...new Set(body.itemIds.map(String))] : [];
    if (!ids.length) throw ApiError.badRequest('Choose at least one question.');
    if (ids.length > MAX_QUIZ_QUESTIONS) throw ApiError.badRequest(`A quiz can have at most ${MAX_QUIZ_QUESTIONS} questions.`);
    if (!ids.every(isId)) throw ApiError.badRequest('Invalid question id.');

    const title = String(body?.title || '').trim();
    const timeLimitMinutes = Number(body?.timeLimitMinutes);
    if (title.length < 3 || title.length > 150) throw ApiError.badRequest('Quiz title must be 3–150 characters.');
    if (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1 || timeLimitMinutes > 300) {
        throw ApiError.badRequest('Time limit must be between 1 and 300 minutes.');
    }

    const found = await QuestionBankItem.find({ _id: { $in: ids }, course: courseId, retired: false }).lean();
    if (found.length !== ids.length) throw ApiError.badRequest('Some questions are not in this course bank or are retired.');
    const byId = new Map(found.map((i) => [String(i._id), i]));
    const questions = ids.map((id) => {
        const i = byId.get(id);
        return { questionId: id, text: i.text, options: i.options, correctOptionIndex: i.correctOptionIndex, topic: i.topic || '' };
    });

    const quiz = await quizService.createQuiz(userId, {
        courseId: String(courseId),
        title,
        description: String(body?.description || '').trim().slice(0, 1000),
        timeLimitMinutes,
        isActive: body?.publish === true,
        questions,
        shuffleQuestions: body?.shuffle !== false,
        shuffleOptions: body?.shuffle !== false,
    });
    await QuestionBankItem.updateMany({ _id: { $in: ids } }, { $inc: { timesUsed: 1 } });
    return quiz;
};

module.exports = { addQuestions, listItems, createItem, updateItem, setRetired, createQuizFromBank, _test: { textKey, norm } };
