import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { Award, CalendarCheck, ClipboardList, FileText, ListChecks, NotebookPen, AlertTriangle, TrendingUp, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchStudentAnalytics, StudentAnalytics } from '@/services/analyticsService';
import Skeleton from '@/components/Skeleton';

type Icon = LucideIcon;
type Day = NonNullable<StudentAnalytics['weeklyActivity']>[number];
type Task = NonNullable<StudentAnalytics['upcomingTasks']>[number];
type CourseRow = NonNullable<StudentAnalytics['enrolledCourses']>[number];

const SERIES = [
    { key: 'classes', label: 'Classes attended', color: 'var(--primary)' },
    { key: 'submissions', label: 'Assignments submitted', color: '#0ea5e9' },
    { key: 'quizzes', label: 'Quizzes taken', color: '#10b981' },
] as const;

/* Activity in the last 7 days: real counts from attendance, submissions and quiz attempts. */
const WeeklyChart: React.FC<{ data: Day[] }> = ({ data }) => {
    const [hovered, setHovered] = useState<number | null>(null);
    const chartH = 150;
    const barW = 30;
    const gap = 18;
    const totalW = data.length * (barW + gap) - gap + 40;
    const peak = Math.max(1, ...data.flatMap((d) => [d.classes, d.submissions, d.quizzes]));
    const max = Math.max(4, Math.ceil(peak / 2) * 2);
    const ticks = [0, max / 2, max];
    const label = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' });

    return (
        <svg width="100%" viewBox={`0 0 ${totalW} ${chartH + 30}`} style={{ overflow: 'visible' }} role="img"
            aria-label={`Activity over the last 7 days: ${data.map((d) => `${label(d.date)} ${d.classes} classes, ${d.submissions} submissions, ${d.quizzes} quizzes`).join('; ')}`}>
            {ticks.map((tick) => {
                const y = chartH - (tick / max) * chartH;
                return (
                    <g key={tick}>
                        <line x1={20} y1={y} x2={totalW} y2={y} stroke="var(--border-color)" strokeWidth={1} />
                        <text x={14} y={y + 3} fill="var(--text-muted)" fontSize={8} textAnchor="end">{tick}</text>
                    </g>
                );
            })}
            {data.map((d, i) => {
                const x = 26 + i * (barW + gap);
                const segW = barW / 3 - 1;
                const isHov = hovered === i;
                return (
                    <g key={d.date} onMouseEnter={() => setHovered(i)} onMouseLeave={() => setHovered(null)}>
                        {isHov && <rect x={x - 4} y={0} width={barW + 8} height={chartH} fill="var(--active-menu-bg)" rx={4} />}
                        {SERIES.map((sr, j) => {
                            const h = (d[sr.key] / max) * chartH;
                            return <rect key={sr.key} x={x + j * (segW + 1)} y={chartH - h} width={segW} height={h} fill={sr.color} rx={2} />;
                        })}
                        <text x={x + barW / 2} y={chartH + 15} fill="var(--text-muted)" fontSize={10} textAnchor="middle">{label(d.date)}</text>
                        {isHov && (
                            <g>
                                <rect x={x - 14} y={-46} width={barW + 28} height={42} fill="#111827" rx={4} />
                                <text x={x + barW / 2} y={-33} fill="#fff" fontSize={8} textAnchor="middle">{d.classes} class{d.classes === 1 ? '' : 'es'}</text>
                                <text x={x + barW / 2} y={-22} fill="#fff" fontSize={8} textAnchor="middle">{d.submissions} submitted</text>
                                <text x={x + barW / 2} y={-11} fill="#fff" fontSize={8} textAnchor="middle">{d.quizzes} quiz{d.quizzes === 1 ? '' : 'zes'}</text>
                            </g>
                        )}
                    </g>
                );
            })}
        </svg>
    );
};

const ProgressBar: React.FC<{ label: string; value: number; color: string; icon: Icon; empty?: string }> = ({ label, value, color, icon: I, empty }) => {
    const clamped = Math.min(Math.max(value, 0), 100);
    return (
        <div style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <I size={16} color={color} aria-hidden />
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-main)' }}>{label}</span>
                </div>
                <span style={{ fontSize: 13, fontWeight: 700, color: empty ? 'var(--text-muted)' : color }}>
                    {empty || `${clamped.toFixed(0)}%`}
                </span>
            </div>
            <div style={{ height: 8, background: 'var(--border-color)', borderRadius: 99, overflow: 'hidden' }}
                role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={empty ? undefined : Math.round(clamped)}>
                <div style={{ height: '100%', borderRadius: 99, width: `${empty ? 0 : clamped}%`, background: color, transition: 'width 0.6s ease' }} />
            </div>
        </div>
    );
};

interface StatCardProps { label: string; value: string; color: string; icon: Icon; note?: string }
const StatCard: React.FC<StatCardProps> = ({ label, value, color, icon: I, note }) => (
    <div style={{
        background: 'var(--card-bg)', borderRadius: 14, border: '1px solid var(--border-color)',
        padding: '18px 22px', display: 'flex', alignItems: 'center', gap: 16,
    }}>
        <div style={{
            width: 46, height: 46, borderRadius: 12, flexShrink: 0,
            background: `color-mix(in srgb, ${color} 12%, transparent)`, display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
            <I size={22} color={color} strokeWidth={2} aria-hidden />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: '0 0 4px', fontSize: 12.5, color: 'var(--text-muted)', fontWeight: 600 }}>{label}</p>
            <p style={{ margin: 0, fontSize: 26, fontWeight: 800, color: 'var(--text-main)', lineHeight: 1 }}>{value}</p>
            {note && <p style={{ margin: '4px 0 0', fontSize: 11.5, color: 'var(--text-muted)' }}>{note}</p>}
        </div>
    </div>
);

const PRIORITY_COLORS: Record<string, { bg: string; color: string; label: string }> = {
    high: { bg: '#fee2e2', color: '#b91c1c', label: 'Due soon' },
    medium: { bg: '#fef3c7', color: '#b45309', label: 'This week' },
    low: { bg: '#d1fae5', color: '#047857', label: 'Later' },
};
const formatDue = (iso: string | null) => {
    if (!iso) return 'Open now';
    const d = new Date(iso);
    return `Due ${d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })}`;
};

const TaskItem: React.FC<{ task: Task }> = ({ task }) => {
    const p = task.type === 'quiz' ? { bg: '#eff6ff', color: '#1d4ed8', label: 'Quiz' } : PRIORITY_COLORS[task.priority] || PRIORITY_COLORS.low;
    const I = task.type === 'quiz' ? ListChecks : NotebookPen;
    return (
        <Link to={task.type === 'quiz' ? '/student/quizzes' : '/student/assignments'} style={{
            display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0',
            borderBottom: '1px solid var(--border-color)', textDecoration: 'none', color: 'inherit',
        }}>
            <div style={{
                width: 36, height: 36, borderRadius: 10, flexShrink: 0, background: 'var(--page-bg)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
                <I size={17} color="var(--text-muted)" aria-hidden />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ margin: '0 0 2px', fontSize: 13.5, fontWeight: 600, color: 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {task.title}
                </p>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>{task.course} · {formatDue(task.due)}</p>
            </div>
            <span style={{ background: p.bg, color: p.color, fontSize: 11, fontWeight: 700, borderRadius: 99, padding: '2px 9px', flexShrink: 0 }}>
                {p.label}
            </span>
        </Link>
    );
};

const CourseCard: React.FC<{ course: CourseRow }> = ({ course }) => (
    <div style={{ border: '1px solid var(--border-color)', borderRadius: 12, padding: '14px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
            <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: 'var(--text-main)' }}>{course.name}</p>
                <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 600 }}>
                    {course.code}{course.attendance !== null ? ` · ${course.attendance}% attendance` : ''}
                </p>
            </div>
            <span style={{ marginLeft: 'auto', fontSize: course.progress === null ? 12 : 14, fontWeight: 700, color: course.progress === null ? 'var(--text-muted)' : 'var(--text-main)' }}>
                {course.progress === null ? 'No graded work yet' : `${course.progress}%`}
            </span>
        </div>
        <div style={{ height: 6, background: 'var(--border-color)', borderRadius: 99, overflow: 'hidden' }}>
            <div style={{ height: '100%', borderRadius: 99, width: `${course.progress ?? 0}%`, background: course.color, transition: 'width 0.6s ease' }} />
        </div>
    </div>
);

const StudentDashboard: React.FC = () => {
    const { accessToken, user } = useAuth();
    const [data, setData] = useState<StudentAnalytics | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!accessToken) return;
        fetchStudentAnalytics(accessToken)
            .then((res) => { setData(res); setError(''); })
            .catch((e) => setError(e?.message || 'Could not load your dashboard.'));
    }, [accessToken]);

    const greeting = (() => {
        const h = new Date().getHours();
        if (h < 12) return 'Good morning';
        if (h < 17) return 'Good afternoon';
        return 'Good evening';
    })();
    const firstName = user?.name?.split(' ')[0] || 'there';

    if (error) {
        return (
            <div style={s.page}>
                <h1 style={s.name}>Dashboard</h1>
                <div style={s.errorBox} role="alert">{error} Try reloading the page.</div>
            </div>
        );
    }

    if (!data) {
        return (
            <div style={s.page} aria-busy="true">
                <div style={s.header}>
                    <div>
                        <Skeleton width={120} height={16} style={{ marginBottom: 4 }} />
                        <Skeleton width={200} height={32} style={{ marginBottom: 8 }} />
                    </div>
                </div>
                <div style={s.statsGrid}>{[1, 2, 3, 4].map((i) => <Skeleton key={i} height={90} borderRadius={14} />)}</div>
                <div style={s.row2}><Skeleton height={320} borderRadius={16} /><Skeleton height={320} borderRadius={16} /></div>
            </div>
        );
    }

    const has = data.hasData || { attendance: true, assignments: true, quizzes: true };
    const anyData = has.attendance || has.assignments || has.quizzes;
    const stats: StatCardProps[] = [
        { label: 'Overall score', value: anyData ? `${data.overallScore}%` : '—', color: 'var(--primary)', icon: Award, note: anyData ? undefined : 'Appears after your first graded work' },
        { label: 'Attendance', value: has.attendance ? `${data.attendancePercentage}%` : '—', color: '#10b981', icon: CalendarCheck, note: has.attendance && data.attendancePercentage < 75 ? 'Below the 75% requirement' : undefined },
        { label: 'Assignment average', value: has.assignments ? `${data.assignmentAverage}%` : '—', color: '#f59e0b', icon: FileText },
        { label: 'Quiz average', value: has.quizzes ? `${data.quizAverage}%` : '—', color: '#9333ea', icon: ClipboardList },
    ];

    const perfStatus = !anyData ? null
        : data.overallScore >= 80
            ? { icon: CheckCircle2, msg: 'You are doing well across your courses.', color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' }
            : data.overallScore >= 60
                ? { icon: TrendingUp, msg: 'On track. Your weakest area above is the one to work on next.', color: '#b45309', bg: '#fffbeb', border: '#fde68a' }
                : { icon: AlertTriangle, msg: 'Your scores are low. Talk to your faculty or use the Doubt Solver.', color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' };

    const weekly = data.weeklyActivity || [];
    const weekTotal = weekly.reduce((a, d) => a + d.classes + d.submissions + d.quizzes, 0);
    const tasks = data.upcomingTasks || [];
    const courses = data.enrolledCourses || [];

    return (
        <div style={s.page}>
            <div style={s.header}>
                <div>
                    <p style={s.greeting}>{greeting},</p>
                    <h1 style={s.name}>{firstName}</h1>
                </div>
                <p style={s.dateFull}>{new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
            </div>

            <div style={s.statsGrid}>
                {stats.map((st) => <StatCard key={st.label} {...st} />)}
            </div>

            <div style={s.row2}>
                <section style={s.card} aria-labelledby="perf-title">
                    <h2 id="perf-title" style={s.cardTitle}>Performance</h2>
                    <ProgressBar label="Attendance" value={data.attendancePercentage} color="#10b981" icon={CalendarCheck} empty={has.attendance ? undefined : 'No classes recorded'} />
                    <ProgressBar label="Assignments" value={data.assignmentAverage} color="#f59e0b" icon={FileText} empty={has.assignments ? undefined : 'Nothing graded yet'} />
                    <ProgressBar label="Quizzes" value={data.quizAverage} color="#9333ea" icon={ClipboardList} empty={has.quizzes ? undefined : 'No quizzes taken'} />
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                        Overall score weights attendance 20%, assignments 40% and quizzes 40%.
                    </p>
                    {perfStatus && (
                        <div style={{ ...s.statusBanner, background: perfStatus.bg, border: `1px solid ${perfStatus.border}`, color: perfStatus.color }}>
                            <perfStatus.icon size={18} aria-hidden />
                            <span style={{ fontSize: 13, fontWeight: 600 }}>{perfStatus.msg}</span>
                        </div>
                    )}
                </section>

                <section style={s.card} aria-labelledby="week-title">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, gap: 12, flexWrap: 'wrap' }}>
                        <h2 id="week-title" style={{ ...s.cardTitle, margin: 0 }}>Last 7 days</h2>
                        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                            {SERIES.map((l) => (
                                <span key={l.key} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 600 }}>
                                    <span style={{ width: 8, height: 8, borderRadius: 2, background: l.color }} />{l.label}
                                </span>
                            ))}
                        </div>
                    </div>
                    {weekTotal > 0
                        ? <WeeklyChart data={weekly} />
                        : <p style={s.empty}>No classes, submissions or quizzes recorded in the last 7 days.</p>}
                </section>
            </div>

            <div style={s.row3}>
                <section style={s.card} aria-labelledby="courses-title">
                    <h2 id="courses-title" style={s.cardTitle}>My courses</h2>
                    {courses.length
                        ? <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{courses.map((c) => <CourseCard key={c.id || c.code} course={c} />)}</div>
                        : <p style={s.empty}>You are not enrolled in any courses yet.</p>}
                </section>

                <section style={s.card} aria-labelledby="tasks-title">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <h2 id="tasks-title" style={{ ...s.cardTitle, margin: 0 }}>To do</h2>
                        {tasks.length > 0 && <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>{tasks.length} open</span>}
                    </div>
                    {tasks.length
                        ? <div>{tasks.map((t) => <TaskItem key={t.id} task={t} />)}</div>
                        : <p style={s.empty}>Nothing due. New assignments and quizzes from your faculty will show up here.</p>}
                </section>
            </div>
        </div>
    );
};

/* ─────────────────────────────────────────────
   Styles
───────────────────────────────────────────── */
const s: Record<string, React.CSSProperties> = {
    page: {
        maxWidth: 1280,
        margin: '0 auto',
        fontFamily: "'Inter', sans-serif",
    },

    /* Loader */
    loaderWrap: {
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        height: '60vh', gap: 16,
    },
    spinner: {
        width: 40, height: 40, borderRadius: '50%',
        border: '3px solid var(--border-color)', borderTop: '3px solid var(--primary)',
        animation: 'spin 0.8s linear infinite',
    },
    loaderText: { fontSize: 15, color: 'var(--text-muted)', fontWeight: 500, margin: 0 },

    errorBox: {
        background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10,
        padding: '12px 16px', marginTop: 12, fontSize: 13.5, color: '#b91c1c', fontWeight: 600,
    },
    empty: { margin: '8px 0 0', fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.5 },

    /* Header */
    header: {
        display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end',
        marginBottom: 28, flexWrap: 'wrap', gap: 12,
    },
    greeting: { margin: '0 0 2px', fontSize: 14, color: 'var(--text-muted)', fontWeight: 600 },
    name: { margin: '0 0 4px', fontSize: 28, fontWeight: 800, color: 'var(--text-main)', letterSpacing: '-0.5px' },
    subtitle: { margin: 0, fontSize: 14, color: 'var(--text-muted)' },
    headerDate: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end' },
    dateDay: { fontSize: 14, fontWeight: 700, color: 'var(--primary)' },
    dateFull: { fontSize: 13, color: 'var(--text-muted)', fontWeight: 500 },

    /* Stat cards grid */
    statsGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        gap: 16,
        marginBottom: 24,
    },

    /* Card base */
    card: {
        background:'var(--card-bg)',
        borderRadius: 16,
        border: '1px solid var(--border-color)',
        padding: '22px 22px 18px',
    },
    cardTitle: {
        margin: '0 0 20px', fontSize: 16, fontWeight: 700, color: 'var(--text-main)', letterSpacing: '-0.3px',
    },

    /* Row layouts */
    row2: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))',
        gap: 20,
        marginBottom: 24,
    },
    row3: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))',
        gap: 20,
    },

    /* Status banner inside card */
    statusBanner: {
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '12px 14px', borderRadius: 10, marginTop: 20,
    },
};

export default StudentDashboard;
