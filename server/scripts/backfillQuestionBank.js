/**
 * One-off, idempotent: copy questions from already-approved AI drafts into each course's
 * question bank (new approvals do this automatically). Safe to run repeatedly — existing
 * bank questions (same normalised text) are left untouched.
 *
 *   MONGO_URI=... node server/scripts/backfillQuestionBank.js
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const mongoose = require('mongoose');
const AIQuizDraft = require('../models/AIQuizDraft');
const { addQuestions } = require('../services/questionBankService');

(async () => {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not set.');
    await mongoose.connect(process.env.MONGO_URI);
    const drafts = await AIQuizDraft.find({ status: 'approved' }).lean();
    let added = 0;
    for (const d of drafts) {
        added += await addQuestions(d.faculty, d.course, d.questions, { origin: 'ai', sourceDraft: d._id, difficulty: d.params?.difficulty });
    }
    console.log(`Approved drafts: ${drafts.length}. New bank questions: ${added}.`);
    await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
