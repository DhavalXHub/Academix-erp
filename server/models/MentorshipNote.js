const mongoose = require('mongoose');

const mentorshipNoteSchema = new mongoose.Schema(
    {
        mentor: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        student: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        note: {
            type: String,
            required: true,
            trim: true,
        },
        gpa: {
            type: Number,
            default: null, // null = no data at the time of the note
        },
        attendanceRate: {
            type: Number,
            default: null, // null = no data at the time of the note
        },
        backlogsCount: {
            type: Number,
            default: null, // null = no data at the time of the note
        },
    },
    { timestamps: true }
);

module.exports = mongoose.model('MentorshipNote', mentorshipNoteSchema);
