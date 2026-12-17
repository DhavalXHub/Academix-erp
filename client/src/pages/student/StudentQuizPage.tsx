import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchMyEnrollments, Course } from '@/services/courseService';
import { fetchQuizzes, fetchMyAttempts, startQuiz, Quiz, QuizAttempt } from '@/services/quizService';
import { useNavigate, useLocation } from 'react-router-dom';
import QuizResultCard from '@/components/QuizResultCard';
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
    const [pendingQuiz, setPendingQuiz] = useState<Quiz | null>(null);
    const [startingId, setStartingId] = useState<string | null>(null);
    const [startError, setStartError] = useState('');
    const [deepLinkHandled, setDeepLinkHandled] = useState<string>('');
    useEffect(() => {
        if (!reviewing && !pendingQuiz) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setReviewing(null);
                if (!startingId) { setPendingQuiz(null); setStartError(''); }
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [reviewing, pendingQuiz, startingId]);
    // Honor ?course=... and ?tab=... deep links (e.g. from quiz_created notifications).
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const tabParam = params.get('tab') as TabName | null;
        if (tabParam && ['available', 'history', 'topics'].includes(tabParam)) {
            setTab(tabParam);
        }
        const courseParam = params.get('course');
        if (courseParam && courses.length) {
            const matched = courses.find(c => c._id === courseParam);
            if (matched) setSelectedCourse(matched);
        }
    }, [location.search, courses]);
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

    // Open instructions modal when navigated via ?quiz=<id> notification link (never starts the timer).
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const quizParam = params.get('quiz');
        if (!quizParam || !quizzes.length || deepLinkHandled === quizParam) return;
        const target = quizzes.find(q => q._id === quizParam);
        if (target) {
            setDeepLinkHandled(quizParam);
            setTab('available');
            const completed = myAttempts.some(a => {
                const aq = a.quiz as any;
                return (aq === target._id || aq?._id === target._id) && a.endTime;
            });
            if (!completed) {
                setStartError('');
                setPendingQuiz(target);
            }
        }
    }, [location.search, quizzes, myAttempts, deepLinkHandled]);

    const openQuizInstructions = (quiz: Quiz) => {
        const pastAttempt = myAttempts.find(a => {
            const aQuiz = a.quiz as any;
            return aQuiz === quiz._id || aQuiz?._id === quiz._id;
        });
        if (pastAttempt && pastAttempt.endTime) {
            alert('You have already completed this quiz.');
            return;
        }
        setStartError('');
        setPendingQuiz(quiz);
    };

    const handleConfirmStartQuiz = async (quiz: Quiz) => {
        if (!accessToken || startingId) return;
        setStartingId(quiz._id);
        setStartError('');
        try {
            const res = await startQuiz(accessToken, quiz._id);
            setPendingQuiz(null);
            navigate(`/student/quizzes/attempt/${quiz._id}`, { state: { attemptId: res.attempt._id, quiz } });
        } catch (e: any) {
            setStartError(e.message || 'Could not start quiz.');
        } finally {
            setStartingId(null);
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
                        <label htmlFor="student-quiz-course" style={styles.label}>Filter by Enrolled Course</label>
                        <select
                            id="student-quiz-course"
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

                                const activeAttempt = myAttempts.find(a => {
                                    const aq = a.quiz as any;
                                    return (aq === q._id || aq?._id === q._id) && !a.endTime;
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
                                            <button style={styles.startBtn} onClick={() => openQuizInstructions(q)}>
                                                {activeAttempt ? 'Resume Quiz' : 'View Instructions & Start'}
                                            </button>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </div>
            )}

            {pendingQuiz && (() => {
                const inProgress = myAttempts.some(a => {
                    const aq = a.quiz as any;
                    return (aq === pendingQuiz._id || aq?._id === pendingQuiz._id) && !a.endTime;
                });
                return (
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="quiz-instructions-title"
                        style={styles.reviewOverlay}
                        onClick={(e) => { if (e.target === e.currentTarget && !startingId) { setPendingQuiz(null); setStartError(''); } }}
                    >
                        <div style={styles.instructionsCard}>
                            <h2 id="quiz-instructions-title" style={styles.instructionsTitle}>{pendingQuiz.title}</h2>
                            {selectedCourse && (
                                <p style={styles.instructionsCourse}>{selectedCourse.code} — {selectedCourse.title}</p>
                            )}
                            <div style={styles.instructionsStats}>
                                <div style={styles.instructionStat}><strong>{pendingQuiz.timeLimitMinutes} min</strong><span>Time limit</span></div>
                                <div style={styles.instructionStat}><strong>{pendingQuiz.questions?.length || 0}</strong><span>Questions</span></div>
                                <div style={styles.instructionStat}><strong>{pendingQuiz.questions?.length || 0}</strong><span>Total marks</span></div>
                                <div style={styles.instructionStat}><strong>1</strong><span>Attempt allowed</span></div>
                            </div>
                            <p style={styles.instructionsDesc}>{pendingQuiz.description || 'Read each question carefully and choose the best option.'}</p>
                            <ul style={styles.instructionsList}>
                                <li>{inProgress ? 'Your attempt is already running. Click Resume Quiz to continue.' : 'The timer does not start until you click Start Quiz.'}</li>
                                <li>Once started, the timer is tracked by the server and continues even if you refresh or leave the page.</li>
                                <li>Selected answers are saved automatically during the attempt.</li>
                                <li>When time runs out, your saved answers are submitted and scored automatically.</li>
                            </ul>
                            {startError && <p role="alert" style={styles.instructionsError}>{startError}</p>}
                            <div style={styles.instructionsActions}>
                                <button type="button" style={styles.cancelBtn} disabled={!!startingId} onClick={() => { setPendingQuiz(null); setStartError(''); }}>
                                    Cancel
                                </button>
                                <button type="button" style={styles.confirmStartBtn} disabled={!!startingId} onClick={() => handleConfirmStartQuiz(pendingQuiz)}>
                                    {startingId === pendingQuiz._id ? 'Starting…' : inProgress ? 'Resume Quiz' : 'Start Quiz'}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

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
    select: { padding: '10px 14px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 15, background: 'var(--card-bg)', color: 'var(--text-main)', width: '100%', maxWidth: 400 },
    
    empty: { padding: '4rem', textAlign: 'center', color: 'var(--text-muted)', background: 'var(--page-bg)', borderRadius: 12, border: '1px dashed var(--border-color)' },
    grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(320px, 100%), 1fr))', gap: '1.5rem' },
    
    quizCard: { padding: '20px', background:'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column' },
    qTitle: { margin: '0 0 8px', fontSize: 18, fontWeight: 700, color: 'var(--text-main)' },
    qMeta: { margin: '0 0 12px', fontSize: 13, color: 'var(--primary)', fontWeight: 600 },
    qDesc: { margin: '0 0 20px', fontSize: 14, color: 'var(--text-muted)', flex: 1 },
    startBtn: { padding: '10px', background: '#059669', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer', textAlign: 'center', width: '100%' },
    doneBtn: { padding: '10px', background: 'var(--border-color)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: 8, fontSize: 14, fontWeight: 600, textAlign: 'center', width: '100%', cursor: 'not-allowed' },
    instructionsCard: { background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 16, padding: 28, width: '100%', maxWidth: 500, boxShadow: '0 24px 60px rgba(0,0,0,0.3)' },
    instructionsTitle: { margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--text-main)' },
    instructionsCourse: { margin: '6px 0 16px', fontSize: 13, fontWeight: 600, color: 'var(--primary)' },
    instructionsStats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: 10, margin: '16px 0' },
    instructionStat: { display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '10px 8px', borderRadius: 10, background: 'var(--page-bg)', border: '1px solid var(--border-color)', color: 'var(--text-main)', fontSize: 14 },
    instructionsDesc: { margin: '0 0 12px', fontSize: 14, color: 'var(--text-main)', lineHeight: 1.5 },
    instructionsList: { margin: '0 0 20px', paddingLeft: 20, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.65 },
    instructionsError: { margin: '0 0 14px', padding: '8px 12px', borderRadius: 8, background: '#fee2e2', color: '#b91c1c', fontSize: 13, fontWeight: 600 },
    instructionsActions: { display: 'flex', gap: 12, justifyContent: 'flex-end' },
    cancelBtn: { padding: '10px 18px', background: 'var(--page-bg)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' },
    confirmStartBtn: { padding: '10px 20px', background: '#059669', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 700, cursor: 'pointer' },
};

export default StudentQuizPage;
