const mongoose = require('mongoose');

/**
 * A student's own reminder schedule for one assignment.
 * offsetsMinutes: how long before the deadline to remind (e.g. 2880 = 2 days).
 * No document → the institution's default schedule applies.
 */
const assignmentReminderSchema = new mongoose.Schema(
    {
        student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', required: true },
        offsetsMinutes: { type: [Number], default: [] },
        // Students who opt out of reminders entirely keep an empty list with muted=true.
        muted: { type: Boolean, default: false },
    },
    { timestamps: true }
);

assignmentReminderSchema.index({ student: 1, assignment: 1 }, { unique: true });

module.exports = mongoose.model('AssignmentReminder', assignmentReminderSchema);
