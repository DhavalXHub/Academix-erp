const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
    recipient: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    type: {
        type: String,
        enum: [
            'assignment_created',
            'assignment_deadline_1day',
            'assignment_deadline_1hour',
            'quiz_created',
            'announcement',
            'general',
            'submission_graded',
            'message',
            'material_added',
            'course_announcement',
            'assignment_reminder',
            'quiz_result',
            'quiz_submission',
            'practice_nudge',
            // Used by doubts and mentorship (routes/facultyAddons.js); missing here made those
            // requests fail validation after the main record had already been saved.
            'doubt_created',
            'doubt_reply',
            'mentorship_meeting',
            'mentorship_note',
        ],
        required: true,
    },
    message: {
        type: String,
        required: true,
        trim: true,
    },
    linkAction: {
        type: String,
        trim: true,
        default: '',
    },
    isRead: {
        type: Boolean,
        default: false,
    },
}, { timestamps: true });

notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
