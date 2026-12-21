import api from './api';

export interface StudentAnalytics {
    attendancePercentage: number;
    assignmentAverage: number;
    quizAverage: number;
    overallScore: number;
    hasData?: { attendance: boolean; assignments: boolean; quizzes: boolean };
    enrolledCourses?: { id?: string; code: string; name: string; progress: number | null; attendance: number | null; color: string }[];
    upcomingTasks?: { id: string; type: 'assignment' | 'quiz'; title: string; course: string; due: string | null; priority: 'high' | 'medium' | 'low' }[];
    weeklyActivity?: { date: string; classes: number; submissions: number; quizzes: number }[];
}

export interface FacultyAnalytics {
    attendanceTrends: any[];
    assignmentStats: any[];
    quizDistributions: any[];
    pendingGrading?: number;
    quizAverage?: number | null;
}

export interface AdminAnalytics {
    totalStudents: number;
    totalFaculty: number;
    totalCourses: number;
    totalRevenue: number;
    pendingDues: number;
    deptPerformance: { department: string; enrollments: number }[];
    revenueTrend: { label: string; revenue: number }[];
}

export const fetchStudentAnalytics = (token: string): Promise<StudentAnalytics> =>
    api.get('/analytics/student', token);

export const fetchFacultyAnalytics = (token: string, courseId: string): Promise<FacultyAnalytics> =>
    api.get(`/analytics/faculty/${courseId}`, token);

export const fetchAdminAnalytics = (token: string): Promise<AdminAnalytics> =>
    api.get('/analytics/admin', token);
