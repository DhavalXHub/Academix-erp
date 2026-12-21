import React, { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import api from '@/services/api';
import { fetchFacultyAnalytics, FacultyAnalytics } from '@/services/analyticsService';
import AttendanceTrendChart from '@/components/analytics/AttendanceTrendChart';
import PerformanceChart from '@/components/analytics/PerformanceChart';
import EmptyState from '@/components/EmptyState';
import { BookOpen, Users, Clock, Edit3, Calendar, HelpCircle, Briefcase, Megaphone, Bell } from 'lucide-react';
import { Link } from 'react-router-dom';

const FacultyDashboard: React.FC = () => {
    const { accessToken, user } = useAuth();
    const [courses, setCourses] = useState<any[]>([]);
    const [selectedCourseId, setSelectedCourseId] = useState<string>('');
    const [analytics, setAnalytics] = useState<FacultyAnalytics | null>(null);
    const [announcements, setAnnouncements] = useState<any[]>([]);
    const [timetable, setTimetable] = useState<any[]>([]);
    const [stats, setStats] = useState({ totalStudents: 0 });

    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');

    // 1. Load basic ERP info (Assigned courses & Announcements & Schedule)
    useEffect(() => {
        if (!accessToken) return;
        setIsLoading(true);

        const loadERPData = async () => {
            try {
                // Fetch Courses
                const courseRes = await api.get('/courses/my-courses', accessToken);
                const fetchedCourses = courseRes.data?.courses || courseRes.courses || [];
                setCourses(fetchedCourses);
                
                if (fetchedCourses.length > 0) {
                    const firstCourseId = fetchedCourses[0]._id;
                    setSelectedCourseId(firstCourseId);
                    
                    // Fetch roster counts to sum total student base
                    let studentsCount = 0;
                    for (const c of fetchedCourses) {
                        try {
                            const rosterRes = await api.get(`/courses/${c._id}/roster`, accessToken);
                            const roster = rosterRes.data?.roster || rosterRes.roster || [];
                            studentsCount += roster.length;
                        } catch (err) {
                            console.warn('Roster read failed for', c.code);
                        }
                    }
                    setStats(prev => ({ ...prev, totalStudents: studentsCount }));
                }

                // Fetch Announcements
                const announcementsRes = await api.get('/announcements', accessToken);
                setAnnouncements(announcementsRes.data?.announcements?.slice(0, 3) || announcementsRes.announcements?.slice(0, 3) || []);

                // Fetch Schedule (real route: GET /api/v1/timetable/faculty/:facultyId)
                const facultyId = (user as any)?._id || user?.id;
                if (facultyId) {
                    const timetableRes = await api.get(`/timetable/faculty/${facultyId}`, accessToken);
                    const entries = timetableRes.data?.timetable || timetableRes.timetable || [];
                    setTimetable(entries.slice(0, 4));
                }
            } catch (err) {
                console.error('Could not compile ERP dashboard metrics:', err);
            } finally {
                setIsLoading(false);
            }
        };

        loadERPData();
    }, [accessToken, user]);

    // 2. Load Course specific Analytics
    useEffect(() => {
        if (!accessToken || !selectedCourseId) return;
        fetchFacultyAnalytics(accessToken, selectedCourseId)
            .then(setAnalytics)
            .catch(err => console.warn('Could not compile course analytics trends:', err));
    }, [accessToken, selectedCourseId]);

    const activeCourse = courses.find(c => c._id === selectedCourseId);
    const activeCourseName = activeCourse?.title || 'Selected Course';

    // Chart trend datasets
    const attendanceData = analytics?.attendanceTrends || [];
    const assignmentData = analytics?.assignmentStats || [];
    const quizData = (analytics?.quizDistributions || []).filter((q: any) => q.attemptCount > 0);
    const displaySchedule = timetable;

    return (
        <div style={styles.page}>
            {/* Header Greeting */}
            <div style={styles.header}>
                <div>
                    <h1 style={styles.title}>Welcome back, {user?.name}</h1>
                    <p style={styles.subtitle}>Your courses, timetable and how each class is doing.</p>
                </div>
                {courses.length > 0 && (
                    <div style={styles.selectGroup}>
                        <label htmlFor="fd-course-select" style={styles.selectLabel}>Course:</label>
                        <select
                            id="fd-course-select"
                            style={styles.select}
                            value={selectedCourseId}
                            onChange={(e) => setSelectedCourseId(e.target.value)}
                        >
                            {courses.map(c => (
                                <option key={c._id} value={c._id}>{c.code} - {c.title}</option>
                            ))}
                        </select>
                    </div>
                )}
            </div>

            {/* Quick Stats Grid */}
            <div style={styles.statsGrid}>
                <div style={styles.statCard}>
                    <div style={{ ...styles.statIconWrap, background: 'rgba(37,99,235,0.12)', color: '#3b82f6' }}><BookOpen size={20} /></div>
                    <div>
                        <div style={styles.statLabel}>My courses</div>
                        <div style={styles.statVal}>{courses.length}</div>
                    </div>
                </div>
                <div style={styles.statCard}>
                    <div style={{ ...styles.statIconWrap, background: 'rgba(16,185,129,0.12)', color: '#10b981' }}><Users size={20} /></div>
                    <div>
                        <div style={styles.statLabel}>Students</div>
                        <div style={styles.statVal}>{stats.totalStudents}</div>
                    </div>
                </div>
                <div style={styles.statCard}>
                    <div style={{ ...styles.statIconWrap, background: 'rgba(245,158,11,0.14)', color: '#d97706' }}><Edit3 size={20} /></div>
                    <div>
                        <div style={styles.statLabel}>Ungraded submissions</div>
                        <div style={styles.statVal}>{analytics ? analytics.pendingGrading ?? 0 : '—'}</div>
                    </div>
                </div>
                <div style={styles.statCard}>
                    <div style={{ ...styles.statIconWrap, background: 'rgba(139,92,246,0.12)', color: '#8b5cf6' }}><Clock size={20} /></div>
                    <div>
                        <div style={styles.statLabel}>Quiz average</div>
                        <div style={styles.statVal}>{analytics?.quizAverage != null ? `${analytics.quizAverage}%` : '—'}</div>
                    </div>
                </div>
            </div>

            {/* Main Content Sections split in two columns */}
            <div className="responsive-split-grid" style={styles.mainGrid}>
                {/* LEFT COLUMN: Insights Charts */}
                <div style={styles.leftCol}>
                    {courses.length === 0 ? (
                        <EmptyState
                            title="No courses assigned yet"
                            message="An administrator needs to set you as the faculty for a course."
                        />
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                            {/* Attendance Trends */}
                            <div style={styles.chartCard}>
                                <h3 style={styles.cardTitle}>Attendance, last 10 classes — {activeCourseName}</h3>
                                {attendanceData.length
                                    ? <AttendanceTrendChart data={attendanceData} />
                                    : <div style={styles.emptySmall}>No attendance taken for this course yet.</div>}
                            </div>

                            {/* Two-split metrics graph */}
                            <div style={styles.chartSplitRow}>
                                <div style={styles.chartCard}>
                                    <h3 style={styles.cardTitle}>Assignments submitted (%)</h3>
                                    {assignmentData.length === 0 ? <div style={styles.emptySmall}>No assignments yet.</div> : <PerformanceChart
                                        data={assignmentData}
                                        nameKey="title"
                                        dataKey="completionRate"
                                        fillColor="#3b82f6"
                                    />}
                                </div>
                                <div style={styles.chartCard}>
                                    <h3 style={styles.cardTitle}>Average quiz score (%)</h3>
                                    {quizData.length === 0 ? <div style={styles.emptySmall}>No quiz attempts yet.</div> : <PerformanceChart
                                        data={quizData}
                                        nameKey="title"
                                        dataKey="averageScorePercentage"
                                        fillColor="#f59e0b"
                                    />}
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* RIGHT COLUMN: Timetables and Notices */}
                <div style={styles.rightCol}>
                    {/* Weekly Timetable Widget */}
                    <div style={styles.sectionCard}>
                        <div style={styles.sectionHeaderRow}>
                            <h3 style={styles.cardTitle}>Timetable</h3>
                            <Link to="/faculty/calendar" style={styles.actionLink}>View Timetable</Link>
                        </div>
                        {displaySchedule.length === 0 && <div style={styles.emptySmall}>No timetable slots assigned to you yet.</div>}
                        <div style={styles.timetableList}>
                            {displaySchedule.map((slot, idx) => (
                                <div key={idx} style={styles.timetableItem}>
                                    <div style={styles.timeBadge}>
                                        <span style={styles.timeBadgeDay}>{slot.dayOfWeek.substring(0, 3)}</span>
                                    </div>
                                    <div style={styles.timetableInfo}>
                                        <div style={styles.timetableSubject}>{slot.course?.title || slot.subject?.name || slot.courseName || 'Class Session'}</div>
                                        <div style={styles.timetableDetails}>
                                            <span>{slot.startTime}–{slot.endTime}</span>
                                            <span>•</span>
                                            <span>{slot.classroom || slot.room || 'Room not set'}</span>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Admin Announcements Widget */}
                    <div style={styles.sectionCard}>
                        <div style={styles.sectionHeaderRow}>
                            <h3 style={styles.cardTitle}>Announcements</h3>
                            <Link to="/faculty/announcements" style={styles.actionLink}>View all</Link>
                        </div>
                        {announcements.length === 0 ? (
                            <div style={styles.emptySmall}>No announcements yet.</div>
                        ) : (
                            <div style={styles.noticesList}>
                                {announcements.map((ann, idx) => (
                                    <div key={idx} style={styles.noticeItem}>
                                        <div style={styles.noticeIcon}><Megaphone size={14} color="#6366f1" /></div>
                                        <div>
                                            <div style={styles.noticeTitle}>{ann.title}</div>
                                            <p style={styles.noticeContent}>{ann.content}</p>
                                            <span style={styles.noticeDate}>
                                                Posted {new Date(ann.createdAt).toLocaleDateString()}
                                            </span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Quick Access Addons Panels */}
                    <div style={styles.sectionCard}>
                        <h3 style={styles.cardTitle}>Shortcuts</h3>
                        <div style={styles.rapidGrid}>
                            <Link to="/faculty/leaves" style={styles.rapidItem}>
                                <Briefcase size={16} /> Apply for leave
                            </Link>
                            <Link to="/faculty/doubts" style={styles.rapidItem}>
                                <HelpCircle size={16} /> Student doubts
                            </Link>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

const styles: Record<string, React.CSSProperties> = {
    page: { padding: '2rem', maxWidth: 1400, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28, flexWrap: 'wrap', gap: 16 },
    title: { fontSize: 26, fontWeight: 800, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '4px 0 0' },
    
    selectGroup: { display: 'flex', alignItems: 'center', gap: 10 },
    selectLabel: { fontSize: 13, fontWeight: 700, color: 'var(--text-muted)' },
    select: { padding: '10px 16px', borderRadius: 10, border: '1px solid #d1d5db', fontSize: 13, fontWeight: 600, background: 'var(--card-bg)', outline: 'none', minWidth: 200, color: 'var(--text-main)' },
    
    // Stats cards
    statsGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 18, marginBottom: 28 },
    statCard: { display: 'flex', alignItems: 'center', gap: 16, background: 'var(--card-bg)', padding: '20px', borderRadius: 14, border: '1px solid var(--border-color)', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.02)' },
    statIconWrap: { width: 44, height: 44, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
    statLabel: { fontSize: 12, color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' },
    statVal: { fontSize: 22, fontWeight: 800, color: 'var(--text-main)', marginTop: 4 },

    // Grid split
    mainGrid: { display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 24, alignItems: 'start' },
    leftCol: { display: 'flex', flexDirection: 'column', gap: 24 },
    rightCol: { display: 'flex', flexDirection: 'column', gap: 24 },
    
    chartCard: { background: 'var(--card-bg)', borderRadius: 16, border: '1px solid var(--border-color)', padding: 24, boxShadow: '0 4px 6px -1px rgba(0,0,0,0.01)' },
    chartSplitRow: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 20 },
    cardTitle: { margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--text-main)' },
    
    sectionCard: { background: 'var(--card-bg)', borderRadius: 16, border: '1px solid var(--border-color)', padding: 20, boxShadow: '0 4px 6px -1px rgba(0,0,0,0.01)' },
    sectionHeaderRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
    actionLink: { fontSize: 12, color: '#3b82f6', textDecoration: 'none', fontWeight: 600 },
    emptySmall: { padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 },
    
    // Timetable List
    timetableList: { display: 'flex', flexDirection: 'column', gap: 12 },
    timetableItem: { display: 'flex', gap: 12, padding: 12, background: 'var(--page-bg)', border: '1px solid var(--border-color)', borderRadius: 10, alignItems: 'center' },
    timeBadge: { width: 44, height: 44, borderRadius: 8, background: '#eff6ff', color: '#1d4ed8', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontWeight: 800 },
    timeBadgeDay: { fontSize: 12, textTransform: 'uppercase' },
    timetableInfo: { flex: 1, minWidth: 0 },
    timetableSubject: { fontSize: 14, fontWeight: 700, color: 'var(--text-main)', marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
    timetableDetails: { display: 'flex', gap: 8, fontSize: 12, color: 'var(--text-muted)' },
    
    // Notices List
    noticesList: { display: 'flex', flexDirection: 'column', gap: 12 },
    noticeItem: { display: 'flex', gap: 10, paddingBottom: 12, borderBottom: '1px solid var(--border-color)' },
    noticeIcon: { width: 28, height: 28, borderRadius: '50%', background: '#f5f3ff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
    noticeTitle: { fontSize: 13, fontWeight: 700, color: 'var(--text-main)' },
    noticeContent: { margin: '4px 0', fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' },
    noticeDate: { fontSize: 10, color: 'var(--text-muted)', fontWeight: 500 },

    // Rapid Panel
    rapidGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 14 },
    rapidItem: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 12, border: '1px solid var(--border-color)', borderRadius: 10, textDecoration: 'none', fontSize: 13, fontWeight: 600, color: 'var(--text-main)', background: 'var(--page-bg)', transition: 'all 0.15s' },
};

export default FacultyDashboard;
