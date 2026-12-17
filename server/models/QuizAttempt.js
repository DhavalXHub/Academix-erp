const mongoose = require('mongoose');

/**
 * QuizAttempt — records a student's attempt at a quiz.
 * References User._id (not Student._id) for consistency.
 */
const quizAttemptSchema = new mongoose.Schema({
    quiz: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Quiz',
        required: true
    },
    student: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User', // Changed from 'Student' → 'User' for consistency
        required: true
    },
    // Map questionId -> selectedOptionIndex
    answers: {
        type: Map,
        of: Number,
        default: {}
    },
    score: {
        type: Number,
        default: 0
    },
    startTime: {
        type: Date,
        default: Date.now
    },
    endTime: {
        type: Date,
        default: null
    },
    submittedAuto: {
        type: Boolean,
        default: false
    },
    // Order this student sees: question _id strings. Empty = quiz order (older attempts).
    questionOrder: { type: [String], default: undefined },
    // questionId -> permutation: displayed option i is original option perm[i]. Missing = no shuffle.
    // Stored answers are always ORIGINAL option indexes, so scoring and reports are unchanged.
    optionOrders: { type: Map, of: [Number], default: undefined },
}, { timestamps: true });

// Ensure one attempt per student per quiz
quizAttemptSchema.index({ quiz: 1, student: 1 }, { unique: true });

module.exports = mongoose.model('QuizAttempt', quizAttemptSchema);
