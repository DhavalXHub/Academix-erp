const mongoose = require('mongoose');

/**
 * One row per reminder slot that has been handled (sent or skipped).
 * The unique index makes the scheduler idempotent: a slot is claimed by inserting
 * its row, so restarts or several server instances never send the same reminder twice.
 * dueAt is part of the key so a deadline extension re-arms the reminders.
 */
const reminderLogSchema = new mongoose.Schema(
    {
        student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', required: true },
        offsetMinutes: { type: Number, required: true },
        dueAt: { type: Date, required: true },
        status: { type: String, enum: ['sent', 'skipped'], default: 'sent' },
    },
    { timestamps: true }
);

reminderLogSchema.index({ student: 1, assignment: 1, offsetMinutes: 1, dueAt: 1 }, { unique: true });
// Old rows are useless once the deadline has passed; let MongoDB clean them up after 60 days.
reminderLogSchema.index({ dueAt: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 });

module.exports = mongoose.model('ReminderLog', reminderLogSchema);
