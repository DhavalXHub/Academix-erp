import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useSocket } from '@/contexts/SocketContext';
import { fetchQuizAttemptsForFaculty, QuizAttempt, QuizReport } from '@/services/quizService';

const fmtDuration = (start: string, end: string | null) => {
    if (!end) return 'In progress';
    const secs = Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000));
    return secs < 60 ? `${secs} sec` : `${Math.floor(secs / 60)} min ${secs % 60 ? `${secs % 60} sec` : ''}`.trim();
};

const csvCell = (v: unknown) => {
    const s = String(v ?? '');
    // Prefix cells that a spreadsheet would treat as a formula.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
};

const FacultyQuizAttemptsPage: React.FC = () => {
    const { quizId } = useParams<{ quizId: string }>();
    const { accessToken } = useAuth();
    const { socket } = useSocket();
    const navigate = useNavigate();

    const [report, setReport] = useState<QuizReport | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [lastUpdate, setLastUpdate] = useState<string | null>(null);
    const [selectedAttempt, setSelectedAttempt] = useState<QuizAttempt | null>(null);

    useEffect(() => {
        if (!selectedAttempt) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelectedAttempt(null); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [selectedAttempt]);

    const load = useCallback(async () => {
        if (!accessToken || !quizId) return;
        try {
            const res = await fetchQuizAttemptsForFaculty(accessToken, quizId);
            setReport(res);
            setError(null);
        } catch (e: any) {
            setError(e.message || 'Failed to fetch results.');
        } finally {
            setIsLoading(false);
        }
    }, [accessToken, quizId]);

    useEffect(() => { load(); }, [load]);

    // Live: refresh when any student submits this quiz.
    useEffect(() => {
        if (!socket || !quizId) return;
        const onSubmit = (p: { quizId?: string; studentName?: string; score?: number; totalQuestions?: number }) => {
            if (String(p?.quizId) !== quizId) return;
            setLastUpdate(`${p.studentName || 'A student'} just submitted (${p.score}/${p.totalQuestions}).`);
            load();
        };
        socket.on('quiz_attempt_submitted', onSubmit);
        return () => { socket.off('quiz_attempt_submitted', onSubmit); };
    }, [socket, quizId, load]);

    const total = report?.quiz.totalQuestions || 0;
    const gradeColor = (score: number) => {
        if (!total) return 'var(--text-main)';
        const p = (score / total) * 100;
        if (p < 40) return '#dc2626';
        if (p < 70) return '#d97706';
        return '#047857';
    };

    const exportCsv = () => {
        if (!report) return;
        const rows = [['Name', 'Email', 'Status', 'Submission Mode', 'Score', 'Out of', 'Percentage', 'Correct', 'Incorrect', 'Unanswered', 'Time taken', 'Started at', 'Submitted at']];
        report.attempts.forEach((a) => {
            const st = a.student as any;
            const modeLabel = !a.endTime ? 'In progress' : a.submittedAuto ? 'Auto-submitted (expired)' : 'Manual';
            rows.push([
                st?.name, st?.email, a.endTime ? 'Completed' : 'In progress', modeLabel,
                String(a.score), String(total), total ? `${Math.round((a.score / total) * 100)}%` : '',
                a.endTime ? String(a.correctCount ?? a.score) : '',
                a.endTime ? String(a.incorrectCount ?? '') : '',
                a.endTime ? String(a.unansweredCount ?? '') : '',
                fmtDuration(a.startTime, a.endTime),
                a.startTime ? new Date(a.startTime).toLocaleString() : '',
                a.endTime ? new Date(a.endTime).toLocaleString() : '',
            ]);
        });
        report.notAttempted.forEach((st) => rows.push([st.name, st.email, 'Not attempted', '', '', String(total), '', '', '', '', '', '', '']));
        const blob = new Blob([rows.map((r) => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${(report.quiz.title || 'quiz').replace(/[^\w-]+/g, '_')}_results.csv`;
        link.click();
        URL.revokeObjectURL(url);
    };

    const st = report?.stats;

    return (
        <div style={styles.page}>
            <div style={{ marginBottom: 24 }}>
                <button style={styles.backBtn} onClick={() => navigate('/faculty/quizzes')}>← Back to Quizzes</button>
            </div>

            <div style={styles.headRow}>
                <div>
                    <h1 style={styles.title}>Results: {report?.quiz.title || (isLoading ? 'Loading…' : 'Quiz')}</h1>
                    <p style={styles.subtitle}>
                        {report?.quiz.course?.code ? `${report.quiz.course.code} · ` : ''}
                        {total} questions · {report?.quiz.timeLimitMinutes ?? '—'} min ·{' '}
                        {report ? (report.quiz.isActive ? 'Published' : 'Draft (students cannot see it)') : ''}
                        {' '}· updates live as students submit
                    </p>
                </div>
                {report && report.attempts.length > 0 && <button style={styles.secondaryBtn} onClick={exportCsv}>Export CSV</button>}
            </div>

            <div aria-live="polite">{lastUpdate && <p style={styles.live}>{lastUpdate}</p>}</div>

            {isLoading ? (
                <div style={styles.empty}>Loading results…</div>
            ) : error ? (
                <div style={styles.emptyError} role="alert">{error} <button style={styles.linkBtn} onClick={load}>Retry</button></div>
            ) : report && st && (
                <>
                    <dl style={styles.stats}>
                        <div style={styles.stat}><dt style={styles.dt}>Submitted</dt><dd style={styles.dd}>{st.submitted} / {st.enrolled}</dd></div>
                        <div style={styles.stat}><dt style={styles.dt}>Average</dt><dd style={styles.dd}>{st.submitted ? `${st.averageScore} (${st.averagePercentage}%)` : '—'}</dd></div>
                        <div style={styles.stat}><dt style={styles.dt}>Highest / lowest</dt><dd style={styles.dd}>{st.submitted ? `${st.highestScore} / ${st.lowestScore}` : '—'}</dd></div>
                        <div style={styles.stat}><dt style={styles.dt}>Passed (≥40%)</dt><dd style={styles.dd}>{st.submitted ? `${st.passCount} / ${st.submitted}` : '—'}</dd></div>
                        <div style={styles.stat}><dt style={styles.dt}>In progress</dt><dd style={styles.dd}>{st.inProgress}</dd></div>
                        <div style={styles.stat}><dt style={styles.dt}>Not attempted</dt><dd style={styles.dd}>{st.notAttempted}</dd></div>
                    </dl>

                    <h2 style={styles.h2}>Student attempts</h2>
                    {report.attempts.length === 0 ? (
                        <div style={styles.empty}>No students have attempted this quiz yet. {report.quiz.isActive ? 'Results will appear here as soon as they submit.' : 'Publish it from Quiz Management so students can attempt it.'}</div>
                    ) : (
                        <div style={styles.tableWrapper}>
                            <table style={styles.table}>
                                <thead>
                                    <tr>
                                        <th style={styles.th}>Name</th>
                                        <th style={styles.th}>Email</th>
                                        <th style={styles.th}>Status</th>
                                        <th style={styles.th}>Time taken</th>
                                        <th style={styles.th}>Correct / Wrong / Skipped</th>
                                        <th style={styles.th}>Submitted at</th>
                                        <th style={styles.th}>Score</th>
                                        <th style={styles.th}>Details</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {report.attempts.map((a) => {
                                        const stu = a.student as any;
                                        const done = !!a.endTime;
                                        const corr = a.correctCount ?? a.score;
                                        const unans = a.unansweredCount ?? 0;
                                        const wrong = a.incorrectCount ?? Math.max(0, total - corr - unans);
                                        return (
                                            <tr key={a._id} style={styles.tr}>
                                                <td style={{ ...styles.td, fontWeight: 600 }}>{stu?.name || 'Student'}</td>
                                                <td style={{ ...styles.td, color: 'var(--text-muted)' }}>{stu?.email || '—'}</td>
                                                <td style={styles.td}>
                                                    <span style={done ? styles.badgeDone : styles.badgeRunning}>
                                                        {!done ? 'In progress' : a.submittedAuto ? 'Auto-submitted' : 'Completed'}
                                                    </span>
                                                </td>
                                                <td style={styles.td}>{fmtDuration(a.startTime, a.endTime)}</td>
                                                <td style={styles.td}>{done ? `${corr} / ${wrong} / ${unans}` : '—'}</td>
                                                <td style={{ ...styles.td, color: 'var(--text-muted)', fontSize: 12 }}>
                                                    {done && a.endTime ? new Date(a.endTime).toLocaleString() : '—'}
                                                </td>
                                                <td style={{ ...styles.td, fontWeight: 700, color: done ? gradeColor(a.score) : 'var(--text-muted)' }}>
                                                    {done ? `${a.score} / ${total} (${total ? Math.round((a.score / total) * 100) : 0}%)` : '—'}
                                                </td>
                                                <td style={styles.td}>
                                                    {done && a.questionResults?.length ? (
                                                        <button type="button" style={styles.reviewBtn} onClick={() => setSelectedAttempt(a)}>Review answers</button>
                                                    ) : (
                                                        <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>—</span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {report.questionStats.length > 0 && st.submitted > 0 && (
                        <>
                            <h2 style={styles.h2}>Question analysis</h2>
                            <p style={styles.hint}>Share of submitted students who answered each question correctly. A very low rate can mean a confusing question or a wrong answer key.</p>
                            <ol style={styles.qList}>
                                {report.questionStats.map((q) => (
                                    <li key={q.number} style={styles.qItem}>
                                        <span style={styles.qText}>{q.number}. {q.text}</span>
                                        <span style={styles.barWrap} aria-hidden><span style={{ ...styles.bar, width: `${q.correctRate}%`, background: q.correctRate < 40 ? '#dc2626' : q.correctRate < 70 ? '#d97706' : '#10b981' }} /></span>
                                        <span style={styles.qRate}>{q.correctRate}% ({q.correct}/{st.submitted})</span>
                                    </li>
                                ))}
                            </ol>
                        </>
                    )}

                    {report.notAttempted.length > 0 && (
                        <>
                            <h2 style={styles.h2}>Not attempted yet ({report.notAttempted.length})</h2>
                            <ul style={styles.chips}>
                                {report.notAttempted.map((s) => <li key={s._id} style={styles.chip} title={s.email}>{s.name}</li>)}
                            </ul>
                        </>
                    )}
                </>
            )}

            {selectedAttempt && report && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="attempt-review-title"
                    style={styles.modalOverlay}
                    onClick={(e) => { if (e.target === e.currentTarget) setSelectedAttempt(null); }}
                >
                    <div style={styles.modalCard}>
                        <div style={styles.modalHead}>
                            <div>
                                <h2 id="attempt-review-title" style={styles.modalTitle}>
                                    {(selectedAttempt.student as any)?.name || 'Student'} — {report.quiz.title}
                                </h2>
                                <p style={styles.modalMeta}>
                                    {(selectedAttempt.student as any)?.email || ''}
                                    {report.quiz.course?.code ? ` · ${report.quiz.course.code} — ${report.quiz.course.title || ''}` : ''}
                                </p>
                            </div>
                            <button type="button" style={styles.backBtn} onClick={() => setSelectedAttempt(null)}>Close</button>
                        </div>

                        <dl style={styles.modalStats}>
                            <div style={styles.stat}><dt style={styles.dt}>Score</dt><dd style={{ ...styles.dd, color: gradeColor(selectedAttempt.score) }}>{selectedAttempt.score} / {total} ({selectedAttempt.percentage ?? (total ? Math.round((selectedAttempt.score / total) * 100) : 0)}%)</dd></div>
                            <div style={styles.stat}><dt style={styles.dt}>Correct</dt><dd style={{ ...styles.dd, color: '#047857' }}>{selectedAttempt.correctCount ?? selectedAttempt.score}</dd></div>
                            <div style={styles.stat}><dt style={styles.dt}>Incorrect</dt><dd style={{ ...styles.dd, color: '#dc2626' }}>{selectedAttempt.incorrectCount ?? 0}</dd></div>
                            <div style={styles.stat}><dt style={styles.dt}>Unanswered</dt><dd style={styles.dd}>{selectedAttempt.unansweredCount ?? 0}</dd></div>
                            <div style={styles.stat}><dt style={styles.dt}>Mode</dt><dd style={{ ...styles.dd, fontSize: 14 }}>{selectedAttempt.submittedAuto ? 'Auto-submitted (expired)' : 'Manual submission'}</dd></div>
                            <div style={styles.stat}><dt style={styles.dt}>Time taken</dt><dd style={{ ...styles.dd, fontSize: 14 }}>{fmtDuration(selectedAttempt.startTime, selectedAttempt.endTime)}</dd></div>
                        </dl>

                        <p style={styles.timingRow}>
                            Started: {new Date(selectedAttempt.startTime).toLocaleString()}
                            {selectedAttempt.endTime ? ` · Submitted: ${new Date(selectedAttempt.endTime).toLocaleString()}` : ''}
                        </p>

                        <ol style={styles.reviewList}>
                            {(selectedAttempt.questionResults || []).map((q) => {
                                const statusLabel = q.selectedIndex === null ? 'Unanswered' : q.isCorrect ? 'Correct' : 'Incorrect';
                                const statusColor = q.selectedIndex === null ? 'var(--text-muted)' : q.isCorrect ? '#047857' : '#dc2626';
                                return (
                                    <li key={q.questionId} style={styles.reviewItem}>
                                        <div style={styles.reviewItemHead}>
                                            <span style={styles.reviewQText}>{q.number}. {q.text}</span>
                                            <span style={{ fontSize: 12, fontWeight: 700, color: statusColor, flexShrink: 0 }}>{statusLabel}</span>
                                        </div>
                                        {q.topic && <p style={styles.reviewTopic}>Topic: {q.topic}</p>}
                                        <ul style={styles.optList}>
                                            {q.options.map((opt, idx) => {
                                                const isChosen = q.selectedIndex === idx;
                                                const isKey = q.correctOptionIndex === idx;
                                                return (
                                                    <li
                                                        key={idx}
                                                        style={{
                                                            ...styles.optRow,
                                                            ...(isKey ? styles.optCorrect : isChosen ? styles.optWrong : {}),
                                                        }}
                                                    >
                                                        <span>{String.fromCharCode(65 + idx)}. {opt}</span>
                                                        <span style={styles.optTags}>
                                                            {isChosen && <span style={styles.tagChoice}>Student answer</span>}
                                                            {isKey && <span style={styles.tagKey}>Correct answer</span>}
                                                        </span>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </li>
                                );
                            })}
                        </ol>
                    </div>
                </div>
            )}
        </div>
    );
};

const styles: Record<string, React.CSSProperties> = {
    page: { padding: '2rem', maxWidth: 1100, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    backBtn: { padding: '8px 16px', borderRadius: 8, background: 'var(--card-bg)', color: 'var(--text-main)', fontWeight: 600, border: '1px solid var(--border-color)', cursor: 'pointer' },
    headRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' },
    title: { fontSize: 26, fontWeight: 700, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '4px 0 16px' },
    secondaryBtn: { padding: '9px 16px', borderRadius: 8, background: 'var(--card-bg)', color: 'var(--primary)', fontWeight: 600, border: '1px solid var(--border-color)', cursor: 'pointer' },
    linkBtn: { background: 'none', border: 'none', color: 'var(--primary)', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' },
    live: { margin: '0 0 12px', padding: '8px 12px', borderRadius: 8, background: 'rgba(var(--primary-rgb), 0.08)', color: 'var(--primary)', fontSize: 13, fontWeight: 600 },
    h2: { fontSize: 17, fontWeight: 700, color: 'var(--text-main)', margin: '28px 0 12px' },
    hint: { fontSize: 13, color: 'var(--text-muted)', margin: '-6px 0 12px' },

    stats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, margin: 0 },
    stat: { background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 12, padding: '12px 14px' },
    dt: { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)' },
    dd: { margin: '6px 0 0', fontSize: 18, fontWeight: 700, color: 'var(--text-main)' },

    empty: { padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)', background: 'var(--page-bg)', borderRadius: 12, border: '1px dashed var(--border-color)' },
    emptyError: { padding: '2.5rem', textAlign: 'center', color: '#dc2626', background: '#fef2f2', borderRadius: 12, border: '1px dashed #fecaca' },

    tableWrapper: { overflowX: 'auto', background: 'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)' },
    table: { width: '100%', borderCollapse: 'collapse', fontSize: 14, textAlign: 'left' },
    th: { padding: '12px 16px', color: 'var(--text-muted)', fontWeight: 600, borderBottom: '2px solid var(--border-color)', background: 'var(--page-bg)', whiteSpace: 'nowrap' },
    tr: { borderBottom: '1px solid var(--border-color)' },
    td: { padding: '12px 16px', color: 'var(--text-main)', verticalAlign: 'middle' },
    badgeDone: { padding: '4px 8px', borderRadius: 6, fontWeight: 700, background: '#d1fae5', color: '#047857', fontSize: 12 },
    badgeRunning: { padding: '4px 8px', borderRadius: 6, fontWeight: 700, background: '#fef3c7', color: '#b45309', fontSize: 12 },

    qList: { listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 },
    qItem: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 160px 110px', gap: 12, alignItems: 'center', padding: '10px 14px', background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 10 },
    qText: { fontSize: 13, color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    barWrap: { height: 8, borderRadius: 4, background: 'var(--page-bg)', overflow: 'hidden' },
    bar: { display: 'block', height: '100%', borderRadius: 4 },
    qRate: { fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', textAlign: 'right' },

    chips: { listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexWrap: 'wrap', gap: 8 },
    chip: { padding: '6px 12px', borderRadius: 999, background: 'var(--card-bg)', border: '1px solid var(--border-color)', fontSize: 13, color: 'var(--text-main)' },
    reviewBtn: { padding: '6px 12px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--page-bg)', color: 'var(--primary)', fontWeight: 600, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' },
    modalOverlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 1000 },
    modalCard: { width: '100%', maxWidth: 820, maxHeight: '90vh', overflowY: 'auto', background: 'var(--card-bg)', borderRadius: 16, border: '1px solid var(--border-color)', padding: 24, boxShadow: '0 24px 60px rgba(0,0,0,0.3)' },
    modalHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 16 },
    modalTitle: { margin: 0, fontSize: 20, fontWeight: 700, color: 'var(--text-main)' },
    modalMeta: { margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' },
    modalStats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, margin: '0 0 12px' },
    timingRow: { margin: '0 0 16px', fontSize: 12, color: 'var(--text-muted)' },
    reviewList: { listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 },
    reviewItem: { padding: 14, borderRadius: 10, border: '1px solid var(--border-color)', background: 'var(--page-bg)' },
    reviewItemHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
    reviewQText: { fontSize: 14, fontWeight: 600, color: 'var(--text-main)', lineHeight: 1.45 },
    reviewTopic: { margin: '4px 0 0', fontSize: 12, color: 'var(--text-muted)' },
    optList: { listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'flex', flexDirection: 'column', gap: 6 },
    optRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '7px 10px', borderRadius: 8, fontSize: 13, background: 'var(--card-bg)', border: '1px solid var(--border-color)', color: 'var(--text-main)' },
    optCorrect: { borderColor: '#10b981', background: 'rgba(16, 185, 129, 0.12)' },
    optWrong: { borderColor: '#ef4444', background: 'rgba(239, 68, 68, 0.12)' },
    optTags: { display: 'flex', gap: 6, flexWrap: 'wrap' },
    tagChoice: { padding: '2px 7px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: 'var(--active-menu-bg)', color: 'var(--primary)' },
    tagKey: { padding: '2px 7px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: '#d1fae5', color: '#047857' },
};

export default FacultyQuizAttemptsPage;
