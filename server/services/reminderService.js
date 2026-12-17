/**
 * Assignment deadline reminders.
 *
 * Every enrolled student who has not submitted gets reminders before the deadline:
 *  - their own schedule if they set one for that assignment (e.g. 2 days, 24 hours, 2 hours before), or
 *  - the default schedule (REMINDER_DEFAULT_OFFSETS, default 2 days, 24 hours, 3 hours and 1 hour before).
 *
 * The scheduler runs every minute. Each reminder slot is claimed by inserting a ReminderLog row
 * (unique per student/assignment/offset/deadline), so a slot is sent at most once even across
 * restarts or several server instances. If the server was down past several slots, only the
 * nearest one is sent (with the real remaining time) and the older ones are marked skipped.
 * A slot that was already in the past when the deadline (or the student's schedule) was set is
 * never sent: the "new assignment" notification already covered that moment.
 */
const mongoose = require('mongoose');
const Assignment = require('../models/Assignment');
const Enrollment = require('../models/Enrollment');
const Submission = require('../models/Submission');
const AssignmentReminder = require('../models/AssignmentReminder');
const ReminderLog = require('../models/ReminderLog');
const ApiError = require('../utils/ApiError');
const { createDirectNotification } = require('./notificationService');

const MINUTE = 60 * 1000;
const MIN_OFFSET = 5;                 // 5 minutes
const MAX_OFFSET = 14 * 24 * 60;      // 14 days
const MAX_REMINDERS = 8;
const SLACK_MS = MINUTE;              // tolerance when comparing a slot with the moment it was scheduled
const TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Kolkata';

const parseDefaults = () => {
    const raw = process.env.REMINDER_DEFAULT_OFFSETS; // minutes, comma-separated
    const parsed = String(raw || '')
        .split(',')
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isInteger(v) && v >= MIN_OFFSET && v <= MAX_OFFSET);
    const list = parsed.length ? parsed : [2 * 24 * 60, 24 * 60, 3 * 60, 60];
    return [...new Set(list)].sort((a, b) => b - a);
};
const DEFAULT_OFFSETS = parseDefaults();

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));

/** "2 days", "1 day 3 hours", "45 minutes" */
const humanizeMinutes = (mins) => {
    const m = Math.max(0, Math.round(mins));
    if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
    const days = Math.floor(m / 1440);
    const hours = Math.floor((m % 1440) / 60);
    const minutes = m % 60;
    if (days) return `${days} day${days === 1 ? '' : 's'}${hours ? ` ${hours} hour${hours === 1 ? '' : 's'}` : ''}`;
    return `${hours} hour${hours === 1 ? '' : 's'}${minutes && hours < 3 ? ` ${minutes} min` : ''}`;
};

const formatDue = (date) =>
    new Date(date).toLocaleString('en-IN', {
        timeZone: TIMEZONE, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    });

const baselineFor = (assignment, pref) => {
    const assignmentBase = new Date(assignment.dueDateSetAt || assignment.createdAt || 0).getTime();
    const prefBase = pref && !pref.muted ? new Date(pref.updatedAt || 0).getTime() : 0;
    return Math.max(assignmentBase, prefBase);
};

const offsetsFor = (pref) => {
    if (!pref) return DEFAULT_OFFSETS;
    if (pref.muted) return [];
    return pref.offsetsMinutes;
};

// ── Scheduler ────────────────────────────────────────────────────────────────

const claimSlot = async (row) => {
    try {
        await ReminderLog.create(row);
        return true;
    } catch (e) {
        if (e && e.code === 11000) return false; // already handled by an earlier run or another instance
        throw e;
    }
};

const processAssignment = async (assignment, now) => {
    const due = new Date(assignment.dueDate).getTime();
    const remainingMin = (due - now) / MINUTE;
    if (remainingMin <= 0) return 0;

    const [enrolled, submitted, prefs, logs] = await Promise.all([
        Enrollment.distinct('student', { course: assignment.course._id || assignment.course, status: 'enrolled' }),
        Submission.distinct('student', { assignment: assignment._id }),
        AssignmentReminder.find({ assignment: assignment._id }).lean(),
        ReminderLog.find({ assignment: assignment._id, dueAt: assignment.dueDate }).select('student offsetMinutes').lean(),
    ]);
    if (!enrolled.length) return 0;

    const submittedSet = new Set(submitted.map(String));
    const prefByStudent = new Map(prefs.map((p) => [String(p.student), p]));
    const handled = new Set(logs.map((l) => `${l.student}:${l.offsetMinutes}`));
    const courseName = assignment.course?.title || assignment.course?.code || 'your course';
    const kind = assignment.category && assignment.category !== 'assignment' ? assignment.category : 'assignment';

    let sent = 0;
    for (const studentId of enrolled) {
        const sid = String(studentId);
        if (submittedSet.has(sid)) continue;
        const pref = prefByStudent.get(sid);
        const baseline = baselineFor(assignment, pref);

        // Slots whose time has come and that nobody has handled yet, nearest first.
        const dueSlots = offsetsFor(pref)
            .filter((o) => o >= remainingMin && !handled.has(`${sid}:${o}`))
            .sort((a, b) => a - b);
        if (!dueSlots.length) continue;

        const eligible = dueSlots.filter((o) => due - o * MINUTE >= baseline - SLACK_MS);
        const sendOffset = eligible[0];

        for (const offset of dueSlots) {
            const status = offset === sendOffset ? 'sent' : 'skipped';
            const claimed = await claimSlot({ student: studentId, assignment: assignment._id, offsetMinutes: offset, dueAt: assignment.dueDate, status });
            if (!claimed || status !== 'sent') continue;
            const label = humanizeMinutes(remainingMin);
            await createDirectNotification(
                studentId,
                'assignment_reminder',
                `⏰ Reminder: ${kind} "${assignment.title}" (${courseName}) is due in ${label} — ${formatDue(assignment.dueDate)}. You haven't submitted it yet.`,
                '/student/assignments'
            );
            sent++;
        }
    }
    return sent;
};

/** Send every reminder that is due now. Safe to call as often as you like. */
const processDueReminders = async (now = Date.now()) => {
    const horizon = new Date(now + MAX_OFFSET * MINUTE);
    const assignments = await Assignment.find({ dueDate: { $gt: new Date(now), $lte: horizon } })
        .populate('course', 'title code');
    let total = 0;
    for (const a of assignments) {
        try {
            total += await processAssignment(a, now);
        } catch (e) {
            console.error(`[Reminders] Assignment ${a._id} failed:`, e.message);
        }
    }
    if (total && process.env.NODE_ENV !== 'test') console.log(`[Reminders] Sent ${total} deadline reminder(s).`);
    return total;
};

let timer = null;
const startReminderScheduler = (intervalMs = MINUTE) => {
    if (timer) return timer;
    const tick = () => processDueReminders().catch((e) => console.error('[Reminders] Scheduler error:', e.message));
    setTimeout(tick, 5000); // first pass shortly after boot catches anything missed while the server was down
    timer = setInterval(tick, intervalMs);
    if (timer.unref) timer.unref();
    return timer;
};

// ── Student settings ─────────────────────────────────────────────────────────

const loadForStudent = async (userId, assignmentId) => {
    if (!isId(assignmentId)) throw ApiError.badRequest('Invalid assignment id.');
    const assignment = await Assignment.findById(assignmentId).populate('course', 'title code');
    if (!assignment) throw ApiError.notFound('Assignment not found.');
    const enrolled = await Enrollment.exists({ student: userId, course: assignment.course._id, status: 'enrolled' });
    if (!enrolled) throw ApiError.forbidden('You must be enrolled in this course.');
    return assignment;
};

const describe = async (userId, assignment, pref, now = Date.now()) => {
    const due = new Date(assignment.dueDate).getTime();
    const [submitted, logs] = await Promise.all([
        Submission.exists({ assignment: assignment._id, student: userId }),
        ReminderLog.find({ student: userId, assignment: assignment._id, dueAt: assignment.dueDate }).select('offsetMinutes status').lean(),
    ]);
    const logByOffset = new Map(logs.map((l) => [l.offsetMinutes, l.status]));
    const baseline = baselineFor(assignment, pref);
    const schedule = offsetsFor(pref).map((offset) => {
        const at = due - offset * MINUTE;
        let status = 'scheduled';
        if (logByOffset.get(offset) === 'sent') status = 'sent';
        else if (at < baseline - SLACK_MS) status = 'too_late'; // was already past when the task/schedule was set
        else if (logByOffset.has(offset) || at <= now) status = 'passed';
        return { offsetMinutes: offset, label: humanizeMinutes(offset), at: new Date(at), status };
    }).sort((a, b) => b.offsetMinutes - a.offsetMinutes);
    const next = submitted ? null : schedule.find((s) => s.status === 'scheduled') || null;
    return {
        assignmentId: assignment._id,
        title: assignment.title,
        category: assignment.category || 'assignment',
        maxMarks: assignment.maxMarks,
        course: assignment.course && assignment.course._id
            ? { _id: assignment.course._id, title: assignment.course.title, code: assignment.course.code }
            : assignment.course,
        dueDate: assignment.dueDate,
        isCustom: !!pref && !pref.muted,
        muted: !!pref?.muted,
        submitted: !!submitted,
        offsetsMinutes: offsetsFor(pref),
        defaultOffsetsMinutes: DEFAULT_OFFSETS,
        schedule,
        nextReminderAt: next ? next.at : null,
    };
};

const getSettings = async (userId, assignmentId) => {
    const assignment = await loadForStudent(userId, assignmentId);
    const pref = await AssignmentReminder.findOne({ student: userId, assignment: assignment._id }).lean();
    return describe(userId, assignment, pref);
};

const validateOffsets = (value) => {
    if (!Array.isArray(value)) throw ApiError.badRequest('offsetsMinutes must be a list of minutes.');
    const list = [...new Set(value.map(Number))];
    if (!list.length) throw ApiError.badRequest('Choose at least one reminder, or turn reminders off.');
    if (list.length > MAX_REMINDERS) throw ApiError.badRequest(`At most ${MAX_REMINDERS} reminders per task.`);
    for (const v of list) {
        if (!Number.isInteger(v) || v < MIN_OFFSET || v > MAX_OFFSET) {
            throw ApiError.badRequest('Each reminder must be between 5 minutes and 14 days before the deadline.');
        }
    }
    return list.sort((a, b) => b - a);
};

const setSettings = async (userId, assignmentId, body = {}) => {
    const assignment = await loadForStudent(userId, assignmentId);
    if (new Date(assignment.dueDate).getTime() <= Date.now()) throw ApiError.badRequest('This deadline has already passed.');
    const muted = body.muted === true;
    const offsetsMinutes = muted ? [] : validateOffsets(body.offsetsMinutes);
    const pref = await AssignmentReminder.findOneAndUpdate(
        { student: userId, assignment: assignment._id },
        { $set: { offsetsMinutes, muted } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    return describe(userId, assignment, pref);
};

const resetSettings = async (userId, assignmentId) => {
    const assignment = await loadForStudent(userId, assignmentId);
    await AssignmentReminder.deleteOne({ student: userId, assignment: assignment._id });
    return describe(userId, assignment, null);
};

/** Reminder summary for every upcoming assignment of the student's enrolled courses. */
const getMySummary = async (userId) => {
    const courseIds = await Enrollment.distinct('course', { student: userId, status: 'enrolled' });
    const assignments = await Assignment.find({ course: { $in: courseIds }, dueDate: { $gt: new Date() } })
        .populate('course', 'title code');
    const prefs = await AssignmentReminder.find({ student: userId, assignment: { $in: assignments.map((a) => a._id) } }).lean();
    const prefMap = new Map(prefs.map((p) => [String(p.assignment), p]));
    const out = [];
    for (const a of assignments) out.push(await describe(userId, a, prefMap.get(String(a._id)) || null));
    out.sort((x, y) => new Date(x.dueDate) - new Date(y.dueDate));
    return { defaults: DEFAULT_OFFSETS, reminders: out };
};

module.exports = {
    DEFAULT_OFFSETS,
    humanizeMinutes,
    processDueReminders,
    startReminderScheduler,
    getSettings,
    setSettings,
    resetSettings,
    getMySummary,
    _test: { validateOffsets, baselineFor, offsetsFor },
};
