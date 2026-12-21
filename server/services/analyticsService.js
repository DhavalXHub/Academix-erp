const { uniqueByCourse } = require('../utils/uniqueBy');
const mongoose = require('mongoose');
const AttendanceRecord = require('../models/AttendanceRecord');
const Assignment = require('../models/Assignment');
const Submission = require('../models/Submission');
const QuizAttempt = require('../models/QuizAttempt');
const Quiz = require('../models/Quiz');
const Student = require('../models/Student');
const Faculty = require('../models/Faculty');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const ApiError = require('../utils/ApiError');

/**
 * Student analytics.
 * All refs (Enrollment.student, Submission.student, QuizAttempt.student,
 * AttendanceRecord.records.student) are now User._id.
 */
const getStudentAnalytics = async (userId) => {
    const uid = new mongoose.Types.ObjectId(userId);
    const pct = (num, den) => (den > 0 ? (num / den) * 100 : null);
    const key = (v) => String(v?._id || v || '');

    // 1. Attendance, overall and per course (records.student is User._id)
    const attendanceByCourse = await AttendanceRecord.aggregate([
        { $unwind: '$records' },
        { $match: { 'records.student': uid } },
        {
            $group: {
                _id: '$course',
                total: { $sum: 1 },
                present: { $sum: { $cond: [{ $in: ['$records.status', ['present', 'late', 'excused']] }, 1, 0] } },
            },
        },
    ]);
    const attTotal = attendanceByCourse.reduce((a, c) => a + c.total, 0);
    const attPresent = attendanceByCourse.reduce((a, c) => a + c.present, 0);
    const attendancePercentage = pct(attPresent, attTotal) ?? 0;

    // 2. Graded assignments, overall and per course
    const submissions = await Submission.find({ student: userId }).populate('assignment', 'maxMarks course');
    const asgByCourse = {};
    let totalMarksEarned = 0;
    let totalMaxMarks = 0;
    submissions.forEach((sub) => {
        if (sub.marksAwarded !== undefined && sub.marksAwarded !== null && sub.assignment?.maxMarks) {
            totalMarksEarned += sub.marksAwarded;
            totalMaxMarks += sub.assignment.maxMarks;
            const c = (asgByCourse[key(sub.assignment.course)] ||= { earned: 0, max: 0 });
            c.earned += sub.marksAwarded;
            c.max += sub.assignment.maxMarks;
        }
    });
    const assignmentAverage = pct(totalMarksEarned, totalMaxMarks) ?? 0;

    // 3. Submitted quiz attempts only (an attempt still in progress has no score yet)
    const quizAttempts = await QuizAttempt.aggregate([
        { $match: { student: uid, endTime: { $ne: null } } },
        { $lookup: { from: 'quizzes', localField: 'quiz', foreignField: '_id', as: 'quizDetails' } },
        { $unwind: '$quizDetails' },
    ]);
    const quizByCourse = {};
    let quizEarned = 0;
    let quizMax = 0;
    quizAttempts.forEach((attempt) => {
        const totalQuizMarks = (attempt.quizDetails.questions || []).reduce((sum, q) => sum + (q.marks || 1), 0);
        quizEarned += attempt.score || 0;
        quizMax += totalQuizMarks;
        const c = (quizByCourse[key(attempt.quizDetails.course)] ||= { earned: 0, max: 0 });
        c.earned += attempt.score || 0;
        c.max += totalQuizMarks;
    });
    const quizAverage = pct(quizEarned, quizMax) ?? 0;

    // 4. Overall score: 20% attendance, 40% assignments, 40% quizzes, over the parts that have data
    const weighted = (att, asg, quiz) => {
        const parts = [[att, 0.2], [asg, 0.4], [quiz, 0.4]].filter(([v]) => v !== null);
        const w = parts.reduce((a, [, wt]) => a + wt, 0);
        return w ? parts.reduce((a, [v, wt]) => a + v * wt, 0) / w : null;
    };
    const overallScore = weighted(
        pct(attPresent, attTotal), pct(totalMarksEarned, totalMaxMarks), pct(quizEarned, quizMax)
    ) ?? 0;

    // 5. Enrolled courses with their own progress (not the overall score repeated)
    const enrollments = uniqueByCourse(await Enrollment.find({ student: userId, status: 'enrolled' })
        .populate({ path: 'course', select: 'code title', populate: { path: 'department', select: 'name code' } }));
    const colors = ['var(--primary)', '#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6'];
    const enrolledCourses = enrollments.filter((e) => e.course).map((e, index) => {
        const k = key(e.course);
        const att = attendanceByCourse.find((a) => key(a._id) === k);
        const asg = asgByCourse[k];
        const qz = quizByCourse[k];
        const progress = weighted(att ? pct(att.present, att.total) : null, asg ? pct(asg.earned, asg.max) : null, qz ? pct(qz.earned, qz.max) : null);
        return {
            id: k,
            code: e.course.code,
            name: e.course.title,
            progress: progress === null ? null : Math.round(progress),
            attendance: att ? Math.round(pct(att.present, att.total)) : null,
            color: colors[index % colors.length],
        };
    });

    // 6. Upcoming work: assignments not yet submitted, published quizzes not yet submitted
    const enrolledCourseIds = enrollments.map((e) => e.course?._id).filter(Boolean);
    const now = new Date();
    const submittedAssignmentIds = new Set(submissions.map((sub) => key(sub.assignment)));
    const doneQuizIds = new Set(quizAttempts.map((a) => key(a.quiz)));

    const upcomingAssignments = (await Assignment.find({ course: { $in: enrolledCourseIds }, dueDate: { $gte: now } })
        .populate('course', 'code').sort({ dueDate: 1 }).limit(20))
        .filter((a) => !submittedAssignmentIds.has(key(a._id)));
    const activeQuizzes = (await Quiz.find({ course: { $in: enrolledCourseIds }, isActive: true })
        .populate('course', 'code').sort({ createdAt: -1 }).limit(20))
        .filter((q) => !doneQuizIds.has(key(q._id)));

    const DAY = 24 * 60 * 60 * 1000;
    const priorityFor = (due) => {
        const days = (new Date(due) - now) / DAY;
        return days <= 2 ? 'high' : days <= 5 ? 'medium' : 'low';
    };
    const upcomingTasks = [
        ...upcomingAssignments.map((a) => ({
            id: a._id.toString(), type: 'assignment', title: a.title, course: a.course?.code,
            due: new Date(a.dueDate).toISOString(), priority: priorityFor(a.dueDate),
        })),
        ...activeQuizzes.map((q) => ({
            id: q._id.toString(), type: 'quiz', title: q.title, course: q.course?.code,
            due: null, priority: 'medium',
        })),
    ].slice(0, 6);

    // 7. Activity over the last 7 days (real counts, oldest day first)
    const since = new Date(now.getTime() - 6 * DAY);
    since.setHours(0, 0, 0, 0);
    const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(since.getTime() + i * DAY);
        return { date: d.toISOString().slice(0, 10), classes: 0, submissions: 0, quizzes: 0 };
    });
    const dayIndex = (dt) => {
        const i = Math.floor((new Date(dt).getTime() - since.getTime()) / DAY);
        return i >= 0 && i < 7 ? i : -1;
    };
    const recentAttendance = await AttendanceRecord.aggregate([
        { $match: { date: { $gte: since } } },
        { $unwind: '$records' },
        { $match: { 'records.student': uid, 'records.status': { $in: ['present', 'late', 'excused'] } } },
        { $project: { date: 1 } },
    ]);
    recentAttendance.forEach((r) => { const i = dayIndex(r.date); if (i >= 0) days[i].classes += 1; });
    submissions.forEach((sub) => { const i = dayIndex(sub.submittedAt || sub.createdAt); if (i >= 0) days[i].submissions += 1; });
    quizAttempts.forEach((a) => { const i = dayIndex(a.endTime); if (i >= 0) days[i].quizzes += 1; });

    return {
        attendancePercentage: Math.round(attendancePercentage),
        assignmentAverage: Math.round(assignmentAverage),
        quizAverage: Math.round(quizAverage),
        overallScore: Math.round(overallScore),
        hasData: { attendance: attTotal > 0, assignments: totalMaxMarks > 0, quizzes: quizMax > 0 },
        enrolledCourses,
        upcomingTasks,
        weeklyActivity: days,
    };
};

/**
 * Faculty analytics for a specific course.
 * Course.primaryFaculty = User._id — compare directly.
 */
const getFacultyAnalytics = async (userId, courseId) => {
    const course = await Course.findById(courseId);
    if (!course) throw ApiError.notFound('Course not found.');
    // primaryFaculty = User._id — compare directly
    if (!course.primaryFaculty || course.primaryFaculty.toString() !== userId.toString()) {
        throw ApiError.forbidden('Not authorized to view analytics for this course.');
    }

    const cId = new mongoose.Types.ObjectId(courseId);

    // 1. Class Attendance Trends (the 10 most recent sessions, oldest first)
    const attendanceTrends = await AttendanceRecord.aggregate([
        { $match: { course: cId } },
        { $sort: { date: -1 } },
        { $limit: 10 },
        { $sort: { date: 1 } },
        {
            $project: {
                date: 1,
                presentCount: {
                    $size: {
                        $filter: {
                            input: "$records",
                            as: "record",
                            cond: { $in: ["$$record.status", ["present", "late", "excused"]] }
                        }
                    }
                },
                totalStudents: { $size: "$records" }
            }
        }
    ]);

    // 2. Assignment Completion Rates
    const assignments = await Assignment.find({ course: cId });
    const assignmentStats = await Promise.all(assignments.map(async (assign) => {
        const subCount = await Submission.countDocuments({ assignment: assign._id });
        const enrollCount = (await Enrollment.distinct('student', { course: cId, status: 'enrolled' })).length;
        return {
            title: assign.title,
            completionRate: enrollCount > 0 ? (subCount / enrollCount) * 100 : 0
        };
    }));

    // 3. Quiz Score Distribution
    const quizzes = await Quiz.find({ course: cId });
    const quizDistributions = await Promise.all(quizzes.map(async (quiz) => {
        // Only submitted attempts have a final score.
        const attempts = await QuizAttempt.find({ quiz: quiz._id, endTime: { $ne: null } });
        const maxScore = quiz.questions.reduce((sum, q) => sum + (q.marks || 1), 0);

        let avgScore = 0;
        if (attempts.length > 0) {
            avgScore = attempts.reduce((sum, a) => sum + a.score, 0) / attempts.length;
        }

        return {
            title: quiz.title,
            averageScorePercentage: maxScore > 0 ? (avgScore / maxScore) * 100 : 0,
            attemptCount: attempts.length
        };
    }));

    // 4. Submissions waiting for a grade, and the course's overall quiz average
    const pendingGrading = assignments.length
        ? await Submission.countDocuments({ assignment: { $in: assignments.map((a) => a._id) }, $or: [{ marksAwarded: null }, { marksAwarded: { $exists: false } }] })
        : 0;
    const attempted = quizDistributions.filter((q) => q.attemptCount > 0);
    const quizAverage = attempted.length
        ? Math.round(attempted.reduce((sum, q) => sum + q.averageScorePercentage * q.attemptCount, 0)
            / attempted.reduce((sum, q) => sum + q.attemptCount, 0))
        : null;

    return {
        attendanceTrends,
        assignmentStats,
        quizDistributions,
        pendingGrading,
        quizAverage,
    };
};

/**
 * Admin analytics (global).
 * Department is now ObjectId — populate for display names.
 */
const getAdminAnalytics = async () => {
    const [totalStudents, totalFaculty, totalCourses] = await Promise.all([
        Student.countDocuments(),
        Faculty.countDocuments(),
        Course.countDocuments({ isActive: true }),
    ]);

    // Revenue
    const revenueData = await Payment.aggregate([
        { $group: { _id: null, totalRevenue: { $sum: "$amount" } } }
    ]);
    const totalRevenue = revenueData.length > 0 ? revenueData[0].totalRevenue : 0;

    const invoiceData = await Invoice.aggregate([
        { $match: { status: { $ne: 'paid_full' } } },
        { $group: { _id: null, totalPending: { $sum: { $subtract: ["$amountDue", "$amountPaid"] } } } }
    ]);
    const pendingDues = invoiceData.length > 0 ? invoiceData[0].totalPending : 0;

    // Department Performance — department is now ObjectId, need $lookup
    const deptPerformance = await Course.aggregate([
        { $match: { isActive: true } },
        {
            $lookup: {
                from: "enrollments",
                localField: "_id",
                foreignField: "course",
                as: "enrollments"
            }
        },
        {
            $lookup: {
                from: "departments",
                localField: "department",
                foreignField: "_id",
                as: "deptInfo"
            }
        },
        { $unwind: { path: "$deptInfo", preserveNullAndEmptyArrays: true } },
        {
            $group: {
                _id: "$department",
                departmentName: { $first: "$deptInfo.name" },
                departmentCode: { $first: "$deptInfo.code" },
                totalEnrollments: { $sum: { $size: "$enrollments" } }
            }
        },
        { $sort: { totalEnrollments: -1 } }
    ]);

    // Monthly Revenue Trend (past 6 months)
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const revenueTrend = await Payment.aggregate([
        { $match: { paymentDate: { $gte: sixMonthsAgo } } },
        {
            $group: {
                _id: { month: { $month: "$paymentDate" }, year: { $year: "$paymentDate" } },
                revenue: { $sum: "$amount" }
            }
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } }
    ]);

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const formattedTrend = revenueTrend.map(r => ({
        label: monthNames[r._id.month - 1],
        revenue: r.revenue
    }));

    return {
        totalStudents,
        totalFaculty,
        totalCourses,
        totalRevenue,
        pendingDues,
        deptPerformance: deptPerformance.map(d => ({
            department: d.departmentName || 'Unassigned',
            departmentCode: d.departmentCode || '',
            enrollments: d.totalEnrollments
        })),
        revenueTrend: formattedTrend
    };
};

module.exports = {
    getStudentAnalytics,
    getFacultyAnalytics,
    getAdminAnalytics
};
