/**
 * One-off, idempotent: copy questions from already-approved AI drafts into each course's
 * question bank (new approvals do this automatically), then tag older quiz questions with the
 * matching bank topic. Safe to run repeatedly — existing
 * bank questions (same normalised text) are left untouched.
 *
 *   MONGO_URI=... node server/scripts/backfillQuestionBank.js
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const mongoose = require('mongoose');
const AIQuizDraft = require('../models/AIQuizDraft');
const Quiz = require('../models/Quiz');
const QuestionBankItem = require('../models/QuestionBankItem');
const { addQuestions, _test: { textKey } } = require('../services/questionBankService');

(async () => {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not set.');
    await mongoose.connect(process.env.MONGO_URI);
    const drafts = await AIQuizDraft.find({ status: 'approved' }).lean();
    let added = 0;
    for (const d of drafts) {
        added += await addQuestions(d.faculty, d.course, d.questions, { origin: 'ai', sourceDraft: d._id, difficulty: d.params?.difficulty });
    }
    console.log(`Approved drafts: ${drafts.length}. New bank questions: ${added}.`);

    // Give older quiz questions a topic (for weak-topic insights) from the matching bank question.
    // Only fills EMPTY topics; never changes text, options or answer keys.
    let tagged = 0;
    for (const quiz of await Quiz.find({ 'questions.topic': { $in: ['', null] } })) {
        const items = await QuestionBankItem.find({ course: quiz.course, topic: { $ne: '' } }).select('textKey topic').lean();
        const topicByKey = new Map(items.map((i) => [i.textKey, i.topic]));
        let changed = false;
        for (const q of quiz.questions) {
            const t = !q.topic && topicByKey.get(textKey(q.text));
            if (t) { q.topic = t; changed = true; tagged += 1; }
        }
        if (changed) await quiz.save();
    }
    console.log(`Quiz questions given a topic: ${tagged}.`);
    await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
