const mongoose = require('mongoose');

const questionSchema = new mongoose.Schema({
    questionId: {
        type: String,
        required: true,
        default: () => new mongoose.Types.ObjectId().toString(),
    },
    text: {
        type: String,
        required: true,
        trim: true,
    },
    options: [{
        type: String,
        required: true,
    }],
    correctOptionIndex: {
        type: Number,
        required: true,
        min: 0,
    },
    // Optional syllabus topic (from AI generation or the question bank); used for weak-topic reports.
    topic: { type: String, trim: true, default: '' },
});

const quizSchema = new mongoose.Schema({
    course: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Course',
        required: true,
    },
    faculty: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    title: {
        type: String,
        required: true,
        trim: true,
    },
    description: {
        type: String,
        trim: true,
        default: '',
    },
    timeLimitMinutes: {
        type: Number,
        required: true,
        min: 1,
    },
    isActive: {
        type: Boolean,
        default: false,
    },
    questions: [questionSchema],
    // Each student's attempt gets its own question order / option order (fairness).
    shuffleQuestions: { type: Boolean, default: true },
    shuffleOptions: { type: Boolean, default: true },
    // Idempotency link back to the originating AI draft (sparse partial unique index prevents duplicate quizzes on retry).
    sourceDraft: { type: mongoose.Schema.Types.ObjectId, ref: 'AIQuizDraft', default: undefined },
    // Tracks whether enrolled students have already been notified of publication (prevents duplicate notifications).
    notifiedAt: { type: Date, default: null },
}, { timestamps: true });

quizSchema.index({ course: 1, isActive: 1 });
quizSchema.index({ sourceDraft: 1 }, { unique: true, partialFilterExpression: { sourceDraft: { $type: 'objectId' } } });

module.exports = mongoose.model('Quiz', quizSchema);
