const mongoose = require('mongoose');

/**
 * AIQuizDraft — AI-generated question sets awaiting faculty review.
 *
 * Stored separately from Quiz so that nothing AI-generated reaches students until a
 * faculty member approves it. Approval copies the questions (in the exact existing
 * Quiz question schema) into a new, unpublished Quiz.
 */
const draftQuestionSchema = new mongoose.Schema({
    questionId: { type: String, required: true },
    text: { type: String, default: '' },
    options: [{ type: String }],
    correctOptionIndex: { type: Number, default: -1 },
    explanation: { type: String, default: '' },
    topic: { type: String, default: '' },
    difficulty: { type: String, default: '' },
    source: {
        page: { type: Number, default: null },
        section: { type: String, default: null },
        document: { type: String, default: null },
        evidence: { type: String, default: null },
        // Result of checking the evidence quote against the PDF text: exact | close | not_found | missing
        evidenceMatch: { type: String, default: null },
    },
    verificationStatus: { type: String, default: 'unverified' },
    verificationNotes: [{ type: String }],
    origin: { type: String, enum: ['ai', 'faculty'], default: 'ai' },
    edited: { type: Boolean, default: false },
}, { _id: false });

const aiQuizDraftSchema = new mongoose.Schema({
    faculty: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
    material: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseMaterial', default: null },
    materialTitle: { type: String, default: '' },
    genquizDocumentId: { type: String, default: null },

    params: {
        topic: { type: String, default: '' },
        difficulty: { type: String, enum: ['easy', 'medium', 'hard'], default: 'medium' },
        questionCount: { type: Number, min: 1, max: 50, default: 5 },
        provider: { type: String, default: 'groq' },
        cloudConsent: { type: Boolean, default: false },
    },

    status: {
        type: String,
        enum: ['generating', 'ready', 'failed', 'approved', 'discarded'],
        default: 'generating',
        index: true,
    },
    error: { type: String, default: null },
    questions: [draftQuestionSchema],

    generation: {
        model: { type: String, default: null },
        provider: { type: String, default: null },
        durationSeconds: { type: Number, default: null },
        requested: { type: Number, default: null },
        delivered: { type: Number, default: null },
        rejected: { type: Number, default: null },
        duplicates: { type: Number, default: null },
        droppedNonMcq: { type: Number, default: 0 },
        rounds: { type: Number, default: 1 }, // 1 = first call only; >1 = top-up rounds used
        notes: [{ type: String }],
        startedAt: { type: Date, default: null },
        finishedAt: { type: Date, default: null },
    },

    approvedAt: { type: Date, default: null },
    quiz: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz', default: null },
}, { timestamps: true });

aiQuizDraftSchema.index({ faculty: 1, course: 1, createdAt: -1 });

module.exports = mongoose.model('AIQuizDraft', aiQuizDraftSchema);
