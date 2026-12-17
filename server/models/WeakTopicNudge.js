const mongoose = require('mongoose');

/** One row per (student, course, topic) once a "practice this topic" notification was sent — prevents repeats. */
const weakTopicNudgeSchema = new mongoose.Schema({
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
    topicKey: { type: String, required: true },
    topic: { type: String, required: true },
    percent: { type: Number, required: true },
}, { timestamps: true });

weakTopicNudgeSchema.index({ student: 1, course: 1, topicKey: 1 }, { unique: true });

module.exports = mongoose.model('WeakTopicNudge', weakTopicNudgeSchema);
