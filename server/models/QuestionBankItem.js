const mongoose = require('mongoose');

/**
 * QuestionBankItem — a reusable, faculty-approved MCQ for one course.
 * Filled automatically when an AI draft is approved, or added by faculty directly.
 * Quizzes copy questions out of the bank (the Quiz schema is unchanged).
 */
const questionBankItemSchema = new mongoose.Schema({
    course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true, maxlength: 1000 },
    options: { type: [String], required: true },
    correctOptionIndex: { type: Number, required: true, min: 0 },
    explanation: { type: String, default: '', maxlength: 2000 },
    topic: { type: String, trim: true, default: '', maxlength: 200 },
    difficulty: { type: String, enum: ['easy', 'medium', 'hard', ''], default: '' },
    source: {
        page: { type: Number, default: null },
        section: { type: String, default: null },
        document: { type: String, default: null },
    },
    origin: { type: String, enum: ['ai', 'faculty'], default: 'ai' },
    sourceDraft: { type: mongoose.Schema.Types.ObjectId, ref: 'AIQuizDraft', default: null },
    retired: { type: Boolean, default: false },
    timesUsed: { type: Number, default: 0 },
    // Normalised text hash: the same question is stored once per course.
    textKey: { type: String, required: true },
}, { timestamps: true });

questionBankItemSchema.index({ course: 1, textKey: 1 }, { unique: true });
questionBankItemSchema.index({ course: 1, retired: 1, topic: 1 });

module.exports = mongoose.model('QuestionBankItem', questionBankItemSchema);
