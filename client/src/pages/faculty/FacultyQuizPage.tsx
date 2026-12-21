import React, { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchTeachingCourses, Course } from '@/services/courseService';
import { fetchQuizzes, deleteQuiz, createQuiz, updateQuiz, Quiz } from '@/services/quizService';
import QuizBuilder from '@/components/QuizBuilder';
import { useNavigate, useLocation } from 'react-router-dom';
import { confirmDialog } from '@/components/ConfirmDialog';

const FacultyQuizPage: React.FC = () => {
    const { accessToken } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    
    const [courses, setCourses] = useState<Course[]>([]);
    const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
    const [quizzes, setQuizzes] = useState<Quiz[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [togglingId, setTogglingId] = useState<string | null>(null);
    
    const [isBuilding, setIsBuilding] = useState(false);
    const [editingQuiz, setEditingQuiz] = useState<Quiz | undefined>(undefined);

    useEffect(() => {
        if (!accessToken) return;
        fetchTeachingCourses(accessToken).then(res => setCourses(res.courses)).catch(() => {});
    }, [accessToken]);

    useEffect(() => {
        if (!courses.length) return;
        const courseParam = new URLSearchParams(location.search).get('course');
        const matched = courseParam ? courses.find(c => c._id === courseParam) : undefined;
        // Open the course from the link, else the first one, so quizzes show straight away.
        setSelectedCourse(prev => matched || prev || courses[0]);
    }, [location.search, courses]);

    useEffect(() => {
        if (!accessToken || !selectedCourse) return;
        loadQuizzes();
    }, [selectedCourse]);

    const loadQuizzes = async () => {
        if (!accessToken || !selectedCourse) return;
        setIsLoading(true);
        setLoadError('');
        try {
            const res = await fetchQuizzes(accessToken, selectedCourse._id);
            setQuizzes(res.quizzes);
        } catch (e: any) {
            setLoadError(e?.message || 'Could not load quizzes.');
        } finally {
            setIsLoading(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!accessToken || !(await confirmDialog({ title: 'Delete this quiz?', message: 'The quiz and all student attempts will be permanently deleted.', confirmLabel: 'Delete quiz' }))) return;
        try {
            await deleteQuiz(accessToken, id);
            loadQuizzes();
        } catch (e: any) { alert(e.message || 'Deletion failed'); }
    };

    const handleTogglePublish = async (q: Quiz) => {
        if (!accessToken) return;
        const publishing = !q.isActive;
        if (publishing && !(q.questions?.length)) { alert('Add at least one question before publishing.'); return; }
        if (!(await confirmDialog(publishing
            ? { title: `Publish "${q.title}"?`, message: 'Enrolled students will be notified and can attempt it.', confirmLabel: 'Publish', tone: 'success' }
            : { title: `Unpublish "${q.title}"?`, message: 'Students will no longer see it.', confirmLabel: 'Unpublish', tone: 'primary' }))) return;
        setTogglingId(q._id);
        try {
            await updateQuiz(accessToken, q._id, { isActive: publishing });
            setQuizzes(prev => prev.map(x => x._id === q._id ? { ...x, isActive: publishing } : x));
        } catch (e: any) {
            alert(e.message || 'Could not update the quiz.');
        } finally {
            setTogglingId(null);
        }
    };

    const handleSaveQuiz = async (quizData: Partial<Quiz>) => {
        if (!accessToken) return;
        if (editingQuiz) {
            await updateQuiz(accessToken, editingQuiz._id, quizData);
        } else {
            await createQuiz(accessToken, quizData);
        }
        setIsBuilding(false);
        setEditingQuiz(undefined);
        loadQuizzes();
    };

    if (isBuilding && selectedCourse) {
        return (
            <div style={styles.page}>
                <QuizBuilder 
                    courseId={selectedCourse._id} 
                    initialData={editingQuiz} 
                    onSave={handleSaveQuiz} 
                    onCancel={() => { setIsBuilding(false); setEditingQuiz(undefined); }} 
                />
            </div>
        );
    }

    return (
        <div style={styles.page}>
            <div style={styles.headerRow}>
                <div>
                    <h1 style={styles.title}>Quizzes</h1>
                    <p style={styles.subtitle}>Create, publish and review quizzes for your courses.</p>
                </div>
            </div>
            
            <div style={{ marginBottom: 32 }}>
                <label htmlFor="faculty-quiz-course" style={styles.label}>Select Course</label>
                <select
                    id="faculty-quiz-course"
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

            {selectedCourse && (
                <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                        <h2 style={{ margin: 0, fontSize: 18, color: 'var(--text-main)' }}>Quizzes Available</h2>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <button style={styles.editBtn} onClick={() => navigate(`/faculty/ai-studio?course=${selectedCourse._id}`)}>Generate with AI</button>
                            <button style={styles.createBtn} onClick={() => setIsBuilding(true)}>+ New Quiz</button>
                        </div>
                    </div>

                    {loadError && <div role="alert" style={{ ...styles.empty, padding: '1rem', marginBottom: 16, color: '#b91c1c', borderColor: '#fecaca' }}>{loadError} <button style={styles.actionBtn} onClick={loadQuizzes}>Retry</button></div>}
                    {isLoading ? <div style={styles.empty}>Loading quizzes...</div> : (
                        <div style={styles.grid}>
                            {quizzes.length === 0 ? (
                                <div style={{ ...styles.empty, gridColumn: '1 / -1' }}>No quizzes created for this course.</div>
                            ) : quizzes.map(q => (
                                <div key={q._id} style={styles.quizCard}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <h3 style={styles.qTitle}>{q.title}</h3>
                                        <span style={q.isActive ? styles.badgeActive : styles.badgeDraft}>
                                            {q.isActive ? 'Published' : 'Draft'}
                                        </span>
                                    </div>
                                    <p style={styles.qMeta}>{q.questions?.length || 0} Questions • {q.timeLimitMinutes} Mins</p>
                                    
                                    <div style={styles.qActions}>
                                        <button 
                                            style={styles.actionBtn} 
                                            onClick={() => navigate(`/faculty/quizzes/${q._id}/attempts`)}
                                        >
                                            View Results
                                        </button>
                                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                                            <button
                                                style={q.isActive ? styles.editBtn : styles.publishBtn}
                                                disabled={togglingId === q._id}
                                                onClick={() => handleTogglePublish(q)}
                                            >
                                                {togglingId === q._id ? '…' : q.isActive ? 'Unpublish' : 'Publish'}
                                            </button>
                                            <button style={styles.editBtn} onClick={() => { setEditingQuiz(q); setIsBuilding(true); }}>Edit</button>
                                            <button style={styles.deleteBtn} onClick={() => handleDelete(q._id)}>Delete</button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
            
            {!selectedCourse && (
                <div style={styles.empty}>Please select a course to load quizzes.</div>
            )}
        </div>
    );
};

const styles: Record<string, React.CSSProperties> = {
    page: { padding: 'clamp(1rem, 3vw, 2rem)', maxWidth: 1000, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    headerRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 32 },
    title: { fontSize: 26, fontWeight: 700, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '4px 0 0' },
    label: { display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-main)', marginBottom: 8 },
    select: { padding: '10px 14px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 15, background: 'var(--card-bg)', color: 'var(--text-main)', width: '100%', maxWidth: 400 },
    
    createBtn: { padding: '10px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' },
    
    empty: { padding: '4rem', textAlign: 'center', color: 'var(--text-muted)', background: 'var(--page-bg)', borderRadius: 12, border: '1px dashed #d1d5db' },
    grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(320px, 100%), 1fr))', gap: '1.5rem' },
    
    quizCard: { padding: '20px', background:'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' },
    qTitle: { margin: '0 0 8px', fontSize: 18, fontWeight: 700, color: 'var(--text-main)' },
    badgeActive: { padding: '4px 8px', background: '#d1fae5', color: '#047857', fontSize: 12, fontWeight: 700, borderRadius: 99, height: 'fit-content' },
    badgeDraft: { padding: '4px 8px', background: 'var(--page-bg)', color: 'var(--text-muted)', fontSize: 12, fontWeight: 700, borderRadius: 99, height: 'fit-content' },
    qMeta: { margin: '0 0 20px', fontSize: 13, color: 'var(--text-muted)', fontWeight: 500 },
    
    qActions: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingTop: 16, borderTop: '1px solid var(--border-color)' },
    publishBtn: { padding: '8px 12px', background: '#047857', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    actionBtn: { padding: '8px 12px', background: '#eff6ff', color: '#1d4ed8', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    editBtn: { padding: '8px 12px', background:'var(--card-bg)', color: 'var(--text-main)', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    deleteBtn: { padding: '8px 12px', background:'var(--card-bg)', color: '#ef4444', border: '1px solid #fecaca', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }
};

export default FacultyQuizPage;
