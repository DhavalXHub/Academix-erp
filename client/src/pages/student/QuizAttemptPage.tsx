import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { saveQuizAnswers, startQuiz, submitQuiz, Quiz, QuizAttempt, QuizSubmitResult } from '@/services/quizService';
import QuizResultSummary from '@/components/QuizResultSummary';
import { getAiStatus } from '@/services/aiService';
import QuizRunner from '@/components/QuizRunner';
import { confirmDialog } from '@/components/ConfirmDialog';

const QuizAttemptPage: React.FC = () => {
    const { id } = useParams<{ id: string }>(); // quizId
    const { state } = useLocation();
    const { accessToken } = useAuth();
    const navigate = useNavigate();

    const [quiz, setQuiz] = useState<Quiz | null>(state?.quiz || null);
    const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<QuizSubmitResult | null>(null);
    const [explainEnabled, setExplainEnabled] = useState(false);
    useEffect(() => {
        if (!result || !accessToken) return;
        getAiStatus(accessToken).then((st) => setExplainEnabled(!!(st.configured && st.tutorEnabled))).catch(() => setExplainEnabled(false));
    }, [result, accessToken]);

    useEffect(() => {
        if (!accessToken || !id) return;
        
        const initAttempt = async () => {
            try {
                // startQuiz safely returns the active attempt if already started
                const res = await startQuiz(accessToken, id);
                setAttempt(res.attempt);
                // The server returns this student's own view of the quiz (their question and
                // option order, no answer key). It also makes a page refresh work.
                if (res.quiz) setQuiz(res.quiz);
                else if (!quiz) setError('Could not load this quiz. Please open it again from Quizzes.');
            } catch (e: any) {
                setError(e.message || 'Failed to initialize quiz attempt.');
            } finally {
                setIsLoading(false);
            }
        };

        initAttempt();
    }, [accessToken, id]);

    const handleSaveProgress = async (answers: Record<string, number>) => {
        if (!accessToken || !id) return;
        await saveQuizAnswers(accessToken, id, answers);
    };

    const handleFinalSubmit = async (answers: Record<string, number>, autoSubmit = false) => {
        if (!accessToken || !id) return;
        try {
            const res = await submitQuiz(accessToken, id, answers, autoSubmit);
            setResult(res); // instant result screen
            window.scrollTo(0, 0);
        } catch (e: any) {
            const msg = String(e?.message || 'Error occurred while submitting.');
            if (/already been submitted|already completed/i.test(msg)) {
                navigate('/student/quizzes', { state: { tab: 'history' } });
                return;
            }
            // Rethrow so QuizRunner keeps answers on screen and lets the student retry.
            throw e;
        }
    };

    if (result && quiz) {
        return (
            <div style={{ position: 'fixed', inset: 0, background: 'var(--page-bg)', overflowY: 'auto', padding: '40px 16px', zIndex: 9999 }}>
                {(result.expired || result.submittedAuto) && (
                    <div role="status" style={{ maxWidth: 820, margin: '0 auto 14px', padding: '10px 14px', borderRadius: 10, background: '#fef3c7', color: '#92400e', fontSize: 13, fontWeight: 600 }}>
                        Time limit reached — your answers were submitted and scored automatically.
                    </div>
                )}
                <QuizResultSummary
                    title={quiz.title}
                    score={result.score}
                    totalQuestions={result.totalQuestions}
                    timeTakenSeconds={result.timeTakenSeconds}
                    questions={result.questions || []}
                    quizId={id}
                    explainEnabled={explainEnabled}
                    onDone={() => navigate('/student/quizzes', { state: { tab: 'history' } })}
                    doneLabel="Go to my quiz history"
                />
            </div>
        );
    }

    if (isLoading) {
        return <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: 18 }}>Setting up your exam environment...</div>;
    }

    if (error || !quiz || !attempt) {
        return (
            <div style={{ padding: '4rem', textAlign: 'center' }}>
                <h2 style={{ color: '#ef4444', marginBottom: 16 }}>Unable to load quiz</h2>
                <p style={{ color: 'var(--text-muted)', marginBottom: 24 }}>{error}</p>
                <button 
                    onClick={() => navigate('/student/quizzes')}
                    style={{ padding: '10px 20px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}
                >
                    Return to Dashboard
                </button>
            </div>
        );
    }

    // Full screen takeover container
    return (
        <div style={{ position: 'fixed', inset: 0, background: 'var(--page-bg)', overflowY: 'auto', padding: '40px 16px', zIndex: 9999 }}>
            <div style={{ maxWidth: 800, margin: '0 auto', marginBottom: 20 }}>
                <button 
                    onClick={async () => {
                        if (await confirmDialog({ title: 'Leave the quiz?', message: 'The timer keeps running while you are away.', confirmLabel: 'Leave', tone: 'primary' })) {
                            navigate('/student/quizzes');
                        }
                    }}
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontWeight: 600, cursor: 'pointer', padding: 0 }}
                >
                    ← Exit to Dashboard
                </button>
            </div>
            
            <QuizRunner 
                quiz={quiz} 
                attempt={attempt} 
                onSubmit={handleFinalSubmit}
                onSaveProgress={handleSaveProgress}
            />
        </div>
    );
};

export default QuizAttemptPage;
