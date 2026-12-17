import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchMyEnrollments, Course } from '@/services/courseService';
import { fetchQuizzes, fetchMyAttempts, startQuiz, Quiz, QuizAttempt } from '@/services/quizService';
import { useNavigate, useLocation } from 'react-router-dom';
import QuizResultCard from '@/components/QuizResultCard';
import { confirmDialog } from '@/components/ConfirmDialog';
import QuizResultSummary from '@/components/QuizResultSummary';
import { useSocket } from '@/contexts/SocketContext';
import WeakTopicsPanel from '@/components/WeakTopicsPanel';
import { getAiStatus } from '@/services/aiService';

const StudentQuizPage: React.FC = () => {
    const { accessToken } = useAuth();
    const navigate = useNavigate();
    
    // State
    const [courses, setCourses] = useState<Course[]>([]);
    const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
    const [quizzes, setQuizzes] = useState<Quiz[]>([]);
    const [myAttempts, setMyAttempts] = useState<QuizAttempt[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const location = useLocation();
    
    // UI Tabs. ?tab=topics comes from the weak-topic notification link.
    type TabName = 'available' | 'history' | 'topics';
    const initialTab = (new URLSearchParams(location.search).get('tab') || location.state?.tab || 'available') as TabName;
    const [tab, setTab] = useState<TabName>(['available', 'history', 'topics'].includes(initialTab) ? initialTab : 'available');
    const [explainEnabled, setExplainEnabled] = useState(false);
    useEffect(() => {
        if (!accessToken) return;
        getAiStatus(accessToken).then((st) => setExplainEnabled(!!(st.configured && st.tutorEnabled))).catch(() => setExplainEnabled(false));
    }, [accessToken]);

    // Init
    useEffect(() => {
        if (!accessToken) return;
        fetchMyEnrollments(accessToken).then(res => {
            // A student can hold several enrollment rows for one course (e.g. per academic year): list each course once.
            const seen = new Set<string>();
            setCourses(res.enrollments.map(e => e.course).filter(c => c && !seen.has(c._id) && seen.add(c._id)));
        }).catch(() => alert('Could not load your courses. Please refresh the page.'));
        fetchMyAttempts(accessToken).then(res => setMyAttempts(res.attempts)).catch(console.error);
    }, [accessToken]);

    const [reviewing, setReviewing] = useState<QuizAttempt | null>(null);
    useEffect(() => {
        if (!reviewing) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setReviewing(null); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [reviewing]);
    const [refreshKey, setRefreshKey] = useState(0);
    const { socket } = useSocket();

    const reloadAttempts = useCallback(() => {
        if (!accessToken) return;
        fetchMyAttempts(accessToken).then(res => setMyAttempts(res.attempts)).catch(() => {});
    }, [accessToken]);

    // Live updates: a newly published quiz appears without a page refresh; results refresh after a submission.
    useEffect(() => {
        if (!socket) return;
        const onNotif = (n: { type?: string }) => {
            if (n?.type === 'quiz_created') setRefreshKey(k => k + 1);
            if (n?.type === 'quiz_result' || n?.type === 'quiz_created') reloadAttempts();
        };
        socket.on('newNotification', onNotif);
        return () => { socket.off('newNotification', onNotif); };
    }, [socket, reloadAttempts]);

    // Fetch active quizzes when course changes
    useEffect(() => {
        if (!accessToken || !selectedCourse) {
            setQuizzes([]);
            return;
        }
        setIsLoading(true);
        fetchQuizzes(accessToken, selectedCourse._id)
            .then(res => setQuizzes(res.quizzes))
            .catch(() => { setQuizzes([]); alert('Could not load quizzes for this course. Please try again.'); })
            .finally(() => setIsLoading(false));
    }, [accessToken, selectedCourse, refreshKey]);

    const handleStartQuiz = async (quiz: Quiz) => {
        if (!accessToken) return;
        
        // Check if already attempted
        const pastAttempt = myAttempts.find(a => {
            const aQuiz = a.quiz as any;
            return aQuiz === quiz._id || aQuiz?._id === quiz._id;
        });

        if (pastAttempt && pastAttempt.endTime) {
            alert('You have already completed this quiz.');
            return;
        }

        if (await confirmDialog({ title: `Start "${quiz.title}"?`, message: `Time limit: ${quiz.timeLimitMinutes} minutes.\nThe timer starts immediately and you have one attempt.`, confirmLabel: 'Start quiz', tone: 'primary' })) {
            try {
                const res = await startQuiz(accessToken, quiz._id);
                // Redirect to the dedicated attempt runner page
                navigate(`/student/quizzes/attempt/${quiz._id}`, { state: { attemptId: res.attempt._id, quiz } });
            } catch (e: any) {
                alert(e.message || 'Could not start quiz.');
            }
        }
    };

    return (
        <div style={styles.page}>
            <div style={styles.headerRow}>
                <div>
                    <h1 style={styles.title}>My Assessments</h1>
                    <p style={styles.subtitle}>Take active quizzes and review your past performance</p>
                </div>
            </div>

            <div style={styles.tabsMenu}>
                <button style={tab === 'available' ? styles.activeTab : styles.tab} onClick={() => setTab('available')}>Available Quizzes</button>
                <button style={tab === 'history' ? styles.activeTab : styles.tab} onClick={() => setTab('history')}>My History</button>
                <button style={tab === 'topics' ? styles.activeTab : styles.tab} onClick={() => setTab('topics')}>My Topics</button>
            </div>

            {tab === 'available' && (
                <div>
                    <div style={{ marginBottom: 32 }}>
                        <label style={styles.label}>Filter by Enrolled Course</label>
                        <select
                            style={styles.select}
                            value={selectedCourse?._id || ''}
                            onChange={e => {
                                const c = courses.find(x => x._id === e.target.value);
                                setSelectedCourse(c || null);
                            }}
                        >
                            <option value="">-- Choose a Course --</option>
                            {courses.map(c => <option key={c._id} value={c._id}>{c.code} - {c.title}</option>)}
                        </select>
                    </div>

                    {!selectedCourse ? (
                        <div style={styles.empty}>Select a course to see its active modules.</div>
                    ) : isLoading ? (
                        <div style={styles.empty}>Loading active modules...</div>
                    ) : quizzes.length === 0 ? (
                        <div style={styles.empty}>No active quizzes exist for this course.</div>
                    ) : (
                        <div style={styles.grid}>
                            {quizzes.map(q => {
                                const isAttempted = myAttempts.some(a => {
                                    const aq = a.quiz as any;
                                    return (aq === q._id || aq?._id === q._id) && a.endTime; // finished
                                });

                                return (
                                    <div key={q._id} style={styles.quizCard}>
                                        <h3 style={styles.qTitle}>{q.title}</h3>
                                        <p style={styles.qMeta}>
                                            ⏱️ {q.timeLimitMinutes} Mins &nbsp; • &nbsp; 📝 {q.questions?.length || 0} Questions
                                        </p>
                                        <p style={styles.qDesc}>{q.description || 'No instructions provided.'}</p>
                                        
                                        {isAttempted ? (
                                            <button style={styles.doneBtn} disabled>Completed ✅</button>
                                        ) : (
                                            <button style={styles.startBtn} onClick={() => handleStartQuiz(q)}>Start Quiz</button>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </div>
            )}

            {reviewing && typeof reviewing.quiz === 'object' && (
                <div role="dialog" aria-modal="true" aria-label="Quiz result" style={styles.reviewOverlay} onClick={(e) => { if (e.target === e.currentTarget) setReviewing(null); }}>
                    <div style={{ width: '100%', maxWidth: 820, maxHeight: '90vh', overflowY: 'auto' }}>
                        <QuizResultSummary
                            title={(reviewing.quiz as Quiz).title}
                            score={reviewing.score}
                            totalQuestions={(reviewing.quiz as Quiz).questions.length}
                            timeTakenSeconds={reviewing.endTime ? Math.round((new Date(reviewing.endTime).getTime() - new Date(reviewing.startTime).getTime()) / 1000) : undefined}
                            questions={(reviewing.quiz as Quiz).questions.map((q: any, i: number) => ({
                                number: q.number || i + 1, questionId: q._id, text: q.text, options: q.options,
                                selectedIndex: q.selectedIndex ?? null, isCorrect: !!q.isCorrect, topic: q.topic || '',
                            }))}
                            quizId={(reviewing.quiz as Quiz)._id}
                            explainEnabled={explainEnabled}
                            onDone={() => setReviewing(null)}
                            doneLabel="Close"
                        />
                    </div>
                </div>
            )}

            {tab === 'topics' && <WeakTopicsPanel refreshKey={myAttempts.length} />}

            {tab === 'history' && (
                <div style={styles.grid}>
                    {myAttempts.length === 0 ? (
                        <div style={{ ...styles.empty, gridColumn: '1 / -1' }}>You have not completed any quizzes yet.</div>
                    ) : myAttempts.map(attempt => (
                        <div key={attempt._id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <QuizResultCard attempt={attempt} />
                            {attempt.endTime && typeof attempt.quiz === 'object' && (attempt.quiz as any)?.questions?.length > 0 && (
                                <button type="button" style={styles.reviewBtn} onClick={() => setReviewing(attempt)}>Review my answers</button>
                            )}
                        </div>
                    ))}
                </div>
            )}
            
        </div>
    );
};

const styles: Record<string, React.CSSProperties> = {
    page: { padding: 'clamp(1rem, 3vw, 2rem)', maxWidth: 1000, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    headerRow: { marginBottom: 32 },
    reviewBtn: { alignSelf: 'flex-start', padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
    reviewOverlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 1000 },
    title: { fontSize: 26, fontWeight: 700, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '4px 0 0' },
    
    tabsMenu: { display: 'flex', gap: 12, borderBottom: '2px solid var(--border-color)', marginBottom: '2rem' },
    tab: { background: 'none', border: 'none', padding: '0 16px 12px', fontSize: 15, fontWeight: 600, color: 'var(--text-muted)', cursor: 'pointer', marginBottom: -2 },
    activeTab: { background: 'none', border: 'none', padding: '0 16px 12px', fontSize: 15, fontWeight: 700, color: 'var(--primary)', cursor: 'pointer', borderBottom: '3px solid var(--primary)', marginBottom: -2 },
    
    label: { display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-main)', marginBottom: 8 },
    select: { padding: '10px 14px', borderRadius: 8, border: '1px solid #d1d5db', fontSize: 15, background:'var(--card-bg)', width: '100%', maxWidth: 400 },
    
    empty: { padding: '4rem', textAlign: 'center', color: 'var(--text-muted)', background: 'var(--page-bg)', borderRadius: 12, border: '1px dashed #d1d5db' },
    grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '1.5rem' },
    
    quizCard: { padding: '20px', background:'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column' },
    qTitle: { margin: '0 0 8px', fontSize: 18, fontWeight: 700, color: 'var(--text-main)' },
    qMeta: { margin: '0 0 12px', fontSize: 13, color: 'var(--primary)', fontWeight: 600 },
    qDesc: { margin: '0 0 20px', fontSize: 14, color: 'var(--text-muted)', flex: 1 },
    startBtn: { padding: '10px', background: '#10b981', color:'var(--card-bg)', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer', textAlign: 'center', width: '100%' },
    doneBtn: { padding: '10px', background: 'var(--border-color)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: 8, fontSize: 14, fontWeight: 600, textAlign: 'center', width: '100%', cursor: 'not-allowed' },
};

export default StudentQuizPage;
