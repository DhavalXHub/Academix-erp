/**
 * Deadline reminder scheduler — live test against a local, throwaway MongoDB database.
 *
 *   node tests/e2e/reminders.e2e.js
 *
 * Uses REMINDER_TEST_MONGO_URI (default mongodb://127.0.0.1:27017/academix_reminder_test) and drops
 * that database at the start and the end. Refuses to run against a non-local server.
 * Time is simulated by passing `now` to processDueReminders, so the test runs in seconds.
 */
const mongoose = require('mongoose');

const URI = process.env.REMINDER_TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/academix_reminder_test';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/academix_reminder_test$/.test(URI)) {
    console.error('Refusing to run: REMINDER_TEST_MONGO_URI must be a local academix_reminder_test database.');
    process.exit(2);
}
process.env.NODE_ENV = 'test';

const User = require('../../server/models/User');
const Course = require('../../server/models/Course');
const Enrollment = require('../../server/models/Enrollment');
const Assignment = require('../../server/models/Assignment');
const Submission = require('../../server/models/Submission');
const Notification = require('../../server/models/Notification');
const AssignmentReminder = require('../../server/models/AssignmentReminder');
const ReminderLog = require('../../server/models/ReminderLog');
const reminders = require('../../server/services/reminderService');

const H = 3600 * 1000;
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
    if (cond) { passed++; console.log(`PASS ${name}`); } else { failed++; console.log(`FAIL ${name} ${detail}`); }
};
const countFor = (userId) => Notification.countDocuments({ recipient: userId, type: 'assignment_reminder' });

(async () => {
    await mongoose.connect(URI);
    await mongoose.connection.db.dropDatabase();
    await Promise.all([ReminderLog.init(), AssignmentReminder.init(), Submission.init()]);

    const T0 = Date.UTC(2030, 0, 10, 6, 0, 0); // fixed "now" for the scenario
    const mk = (name, role) => User.create({ name, email: `${name.toLowerCase()}@test.local`, password: 'x'.repeat(60), role });
    const faculty = await mk('Faculty', 'faculty');
    const [sDefault, sSubmitted, sCustom, sMuted] = await Promise.all(['Default', 'Submitted', 'Custom', 'Muted'].map((n) => mk(n, 'student')));
    const outsider = await mk('Outsider', 'student');
    const course = await Course.create({ code: 'TST101', title: 'Test Course', credits: 3, department: new mongoose.Types.ObjectId(), semester: 1, primaryFaculty: faculty._id });
    await Enrollment.insertMany([sDefault, sSubmitted, sCustom, sMuted].map((s) => ({ student: s._id, course: course._id, academicYear: '2029-2030', semester: 1, status: 'enrolled' })));

    // Assignment set 3 days before T0, due 23h after T0 → 2-day and 24-hour slots have both come.
    const a1 = await Assignment.create({
        course: course._id, faculty: faculty._id, title: 'Lab 1', dueDate: new Date(T0 + 23 * H), maxMarks: 10,
        category: 'lab', dueDateSetAt: new Date(T0 - 72 * H),
    });
    await Submission.create({ assignment: a1._id, student: sSubmitted._id, fileUrl: 'https://example.com/x' });
    await AssignmentReminder.create({ student: sCustom._id, assignment: a1._id, offsetsMinutes: [120] });
    await AssignmentReminder.create({ student: sMuted._id, assignment: a1._id, offsetsMinutes: [], muted: true });
    // Custom schedule was set long ago (simulate) so its 2h slot is eligible later.
    await AssignmentReminder.updateOne({ student: sCustom._id, assignment: a1._id }, { $set: { updatedAt: new Date(T0 - 48 * H) } }, { timestamps: false });

    let sent = await reminders.processDueReminders(T0);
    check('default student gets exactly one reminder when two slots are due (nearest only)', (await countFor(sDefault._id)) === 1, `got ${await countFor(sDefault._id)}`);
    const msg = await Notification.findOne({ recipient: sDefault._id, type: 'assignment_reminder' }).lean();
    check('reminder text names the task, its type and the time left', /lab "Lab 1".*due in 23 hours/i.test(msg?.message || ''), msg?.message);
    check('older due slot is recorded as skipped, not sent', (await ReminderLog.countDocuments({ student: sDefault._id, status: 'skipped' })) === 1);
    check('student who already submitted gets no reminder', (await countFor(sSubmitted._id)) === 0);
    check('custom 2-hour schedule sends nothing 23 hours before', (await countFor(sCustom._id)) === 0);
    check('muted student gets nothing', (await countFor(sMuted._id)) === 0);
    check('student not enrolled in the course gets nothing', (await countFor(outsider._id)) === 0);

    sent = await reminders.processDueReminders(T0 + 60 * 1000);
    check('running again a minute later sends nothing (idempotent)', sent === 0 && (await countFor(sDefault._id)) === 1);

    sent = await reminders.processDueReminders(T0 + 20 * H + 5 * 60 * 1000); // 2h55m before the deadline
    check('3-hour default reminder fires for the default student', (await countFor(sDefault._id)) === 2);
    check('custom student gets their 2-hour reminder only when it comes', (await countFor(sCustom._id)) === 0);
    await reminders.processDueReminders(T0 + 21 * H + 1000); // 1h59m before
    check('custom 2-hour reminder fires', (await countFor(sCustom._id)) === 1);
    check('1-hour default not yet due at 1h59m', (await countFor(sDefault._id)) === 2);

    // Concurrent runs (e.g. two server instances) must not double-send.
    await Promise.all([reminders.processDueReminders(T0 + 22 * H + 1000), reminders.processDueReminders(T0 + 22 * H + 2000)]);
    check('two schedulers running at once send the 1-hour reminder once', (await countFor(sDefault._id)) === 3, `got ${await countFor(sDefault._id)}`);

    // A task created only 20 hours before its deadline: the 2-day and 24-hour slots were already past.
    const a2 = await Assignment.create({
        course: course._id, faculty: faculty._id, title: 'Quick task', dueDate: new Date(T0 + 20 * H), maxMarks: 5, dueDateSetAt: new Date(T0),
    });
    const before = await countFor(sDefault._id);
    await reminders.processDueReminders(T0 + 1000);
    check('no back-filled reminders for slots that passed before the task was created', (await countFor(sDefault._id)) === before);
    await reminders.processDueReminders(T0 + 17 * H + 1000); // 2h59m left
    check('later slot of the short task still fires', (await countFor(sDefault._id)) === before + 1);

    // Deadline extension re-arms reminders.
    await Assignment.updateOne({ _id: a2._id }, { $set: { dueDate: new Date(T0 + 70 * H), dueDateSetAt: new Date(T0 + 18 * H) } });
    await reminders.processDueReminders(T0 + 46 * H + 1000); // 23h59m before the new deadline
    check('extended deadline gets a fresh 24-hour reminder', (await countFor(sDefault._id)) === before + 2);

    // Settings API rules
    const settings = await reminders.getSettings(sDefault._id, a2._id);
    check('settings show the default schedule', !settings.isCustom && settings.offsetsMinutes.length === reminders.DEFAULT_OFFSETS.length);
    let rejected = false;
    try { await reminders.setSettings(sDefault._id, a2._id, { offsetsMinutes: [2] }); } catch (e) { rejected = e.statusCode === 400 || /between/.test(e.message); }
    check('reminder under 5 minutes is rejected', rejected);
    let forbidden = false;
    try { await reminders.getSettings(outsider._id, a2._id); } catch (e) { forbidden = /enrolled/i.test(e.message); }
    check('non-enrolled student cannot read reminder settings', forbidden);

    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
    console.log(`\n${passed}/${passed + failed} checks passed`);
    process.exit(failed ? 1 : 0);
})().catch(async (e) => {
    console.error(e);
    try { await mongoose.connection.db.dropDatabase(); await mongoose.disconnect(); } catch (_) { /* ignore */ }
    process.exit(1);
});
