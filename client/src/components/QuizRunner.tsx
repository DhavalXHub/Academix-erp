import React, { useState, useEffect, useRef } from 'react';
import type { Quiz, QuizAttempt } from '@/services/quizService';
import { confirmDialog } from '@/components/ConfirmDialog';

interface QuizRunnerProps {
    quiz: Quiz;
    attempt: QuizAttempt;
    onSubmit: (answers: Record<string, number>, autoSubmit?: boolean) => Promise<void>;
    onSaveProgress?: (answers: Record<string, number>) => Promise<void>;
}

const QuizRunner: React.FC<QuizRunnerProps> = ({ quiz, attempt, onSubmit, onSaveProgress }) => {
    const [answers, setAnswers] = useState<Record<string, number>>(attempt.answers || {});
    const answersRef = useRef(answers);
    answersRef.current = answers;
    const [currentIdx, setCurrentIdx] = useState(0);
    const [timeLeftSeconds, setTimeLeftSeconds] = useState(0);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState('');
    const [syncState, setSyncState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const submittingRef = useRef(false);
    const autoSubmittedRef = useRef(false);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); };
    }, []);

    useEffect(() => {
        // Calculate remaining time based on server startTime
        const startTime = new Date(attempt.startTime).getTime();
        const durationMs = quiz.timeLimitMinutes * 60 * 1000;
        const endTime = startTime + durationMs;
        
        // Declared before the first tick: an attempt resumed after its time ran out reaches 0 immediately.
        let interval: ReturnType<typeof setInterval> | undefined;
        const updateTimer = () => {
            const now = Date.now();
            const remaining = Math.max(0, Math.floor((endTime - now) / 1000));
            setTimeLeftSeconds(remaining);
            
            if (remaining === 0) {
                if (interval) clearInterval(interval);
                if (!autoSubmittedRef.current) {
                    autoSubmittedRef.current = true;
                    handleFinalSubmit(answersRef.current, true);
                }
                return true;
            }
            return false;
        };

        if (!updateTimer()) interval = setInterval(updateTimer, 1000);
        return () => { if (interval) clearInterval(interval); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt.startTime, quiz.timeLimitMinutes]);

    const formatTime = (secs: number) => {
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        return `${m}:${s.toString().padStart(2, '0')}`;
    };

    const handleOptionSelect = (qId: string, optIdx: number) => {
        setSubmitError('');
        setAnswers(prev => {
            const next = { ...prev, [qId]: optIdx };
            answersRef.current = next;
            if (onSaveProgress) {
                if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
                setSyncState('saving');
                saveTimerRef.current = setTimeout(() => {
                    onSaveProgress(answersRef.current)
                        .then(() => setSyncState('saved'))
                        .catch(() => setSyncState('error'));
                }, 400);
            }
            return next;
        });
    };

    const handleFinalSubmit = async (finalAnswers: Record<string, number> = answersRef.current, autoSubmit = false) => {
        if (submittingRef.current) return;
        if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
        submittingRef.current = true;
        setIsSubmitting(true);
        setSubmitError('');
        try {
            await onSubmit(finalAnswers, autoSubmit);
        } catch (e: any) {
            setSubmitError(e?.message || 'Submission failed. Your answers are still here — please try again.');
            submittingRef.current = false;
            setIsSubmitting(false); // keep student on page so answers aren't lost
        }
    };

    const currentQuestion = quiz.questions[currentIdx];
    const isLast = currentIdx === quiz.questions.length - 1;
    const answeredCount = quiz.questions.filter(q => answers[q._id || q.questionId!] !== undefined).length;
    const unansweredCount = Math.max(0, quiz.questions.length - answeredCount);

    // Prevent rendering if time is 0 (auto-submit should trigger)
    if (timeLeftSeconds <= 0 && isSubmitting) {
        return <div style={styles.loader}>Submitting your exam...</div>;
    }

    return (
        <div style={styles.container}>
            <div style={styles.topBar}>
                <h2 style={styles.title}>{quiz.title}</h2>
                <div style={timeLeftSeconds < 60 ? styles.timerWarning : styles.timer}>
                    ⏱️ Time Remaining: {formatTime(timeLeftSeconds)}
                </div>
            </div>

            <div style={styles.progressContainer}>
                <div style={styles.progressRow}>
                    <div style={styles.progressText}>Question {currentIdx + 1} of {quiz.questions.length} · Answered {answeredCount} · Unanswered {unansweredCount}</div>
                    {syncState !== 'idle' && (
                        <div style={syncState === 'error' ? styles.syncError : styles.syncOk} role="status">
                            {syncState === 'saving' ? 'Saving…' : syncState === 'saved' ? 'Saved' : 'Offline — answers kept here'}
                        </div>
                    )}
                </div>
                <div style={styles.progressBarBg}>
                    <div style={{ ...styles.progressBarFill, width: `${((currentIdx + 1) / quiz.questions.length) * 100}%` }} />
                </div>
            </div>

            {submitError && (
                <div role="alert" style={styles.errorBanner}>
                    <span>{submitError}</span>
                    <button type="button" style={styles.retryBtn} disabled={isSubmitting} onClick={() => handleFinalSubmit()}>
                        {isSubmitting ? 'Submitting…' : 'Retry Submit'}
                    </button>
                </div>
            )}

            <div style={styles.questionCard}>
                <h3 id={`q-text-${currentIdx}`} style={styles.questionText}>{currentQuestion.text}</h3>
                
                <div style={styles.optionsGrid} role="radiogroup" aria-labelledby={`q-text-${currentIdx}`}>
                    {currentQuestion.options.map((opt, oIdx) => {
                        // eslint-disable-next-line @typescript-eslint/no-non-null-asserted-optional-chain
                        const qId = currentQuestion._id || currentQuestion.questionId!;
                        const isSelected = answers[qId] === oIdx;
                        
                        return (
                            <div 
                                key={oIdx} 
                                role="radio"
                                aria-checked={isSelected}
                                tabIndex={isSelected || (answers[qId] === undefined && oIdx === 0) ? 0 : -1}
                                style={isSelected ? styles.optionSelected : styles.optionBox}
                                onClick={() => handleOptionSelect(qId, oIdx)}
                                onKeyDown={(e) => {
                                    const n = currentQuestion.options.length;
                                    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); handleOptionSelect(qId, oIdx); }
                                    if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) {
                                        e.preventDefault();
                                        const next = (oIdx + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1) + n) % n;
                                        handleOptionSelect(qId, next);
                                        ((e.currentTarget.parentElement?.children[next]) as HTMLElement | undefined)?.focus();
                                    }
                                }}
                            >
                                <div style={styles.optionRadio} aria-hidden>
                                    {isSelected && <div style={styles.optionRadioInner} />}
                                </div>
                                <span style={styles.optionText}>{opt}</span>
                            </div>
                        );
                    })}
                </div>
            </div>

            <div style={styles.footer}>
                <button 
                    disabled={currentIdx === 0} 
                    onClick={() => setCurrentIdx(prev => prev - 1)}
                    style={currentIdx === 0 ? styles.navBtnDisabled : styles.navBtn}
                >
                    ← Previous
                </button>
                
                {isLast ? (
                    <button 
                        onClick={async () => {
                            const note = unansweredCount > 0
                                ? `You have ${unansweredCount} unanswered question${unansweredCount === 1 ? '' : 's'}. You cannot change your answers after submitting.`
                                : 'You cannot change your answers after submitting.';
                            if (await confirmDialog({ title: 'Submit quiz?', message: note, confirmLabel: 'Submit', tone: 'primary' })) {
                                handleFinalSubmit();
                            }
                        }}
                        style={styles.submitBtn}
                        disabled={isSubmitting}
                    >
                        {isSubmitting ? 'Submitting...' : 'Submit Exam'}
                    </button>
                ) : (
                    <button 
                        onClick={() => setCurrentIdx(prev => prev + 1)}
                        style={styles.navBtnPrimary}
                    >
                        Next →
                    </button>
                )}
            </div>
            
            <div style={styles.mapGrid}>
                {quiz.questions.map((q, idx) => {
                    // eslint-disable-next-line @typescript-eslint/no-non-null-asserted-optional-chain
                    const qId = q._id || q.questionId!;
                    const isAnswered = answers[qId] !== undefined;
                    return (
                        <button 
                            key={idx}
                            onClick={() => setCurrentIdx(idx)}
                            style={{
                                ...styles.mapBtn,
                                ...(isAnswered ? styles.mapBtnAnswered : {}),
                                ...(currentIdx === idx ? styles.mapBtnActive : {})
                            }}
                        >
                            {idx + 1}
                        </button>
                    )
                })}
            </div>
        </div>
    );
};

const styles: Record<string, React.CSSProperties> = {
    loader: { padding: '4rem', textAlign: 'center', fontSize: 18, color: 'var(--primary)', fontWeight: 600 },
    container: { background:'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', maxWidth: 800, margin: '0 auto', overflow: 'hidden' },
    topBar: { background: 'var(--page-bg)', padding: '16px 24px', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
    title: { margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--text-main)' },
    timer: { fontSize: 15, fontWeight: 700, color: '#047857', background: '#d1fae5', padding: '6px 14px', borderRadius: 99, fontVariantNumeric: 'tabular-nums' },
    timerWarning: { fontSize: 15, fontWeight: 700, color: '#b91c1c', background: '#fee2e2', padding: '6px 14px', borderRadius: 99, animation: 'pulse 1s infinite', fontVariantNumeric: 'tabular-nums' },
    
    progressContainer: { padding: '16px 24px 0' },
    progressRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
    progressText: { fontSize: 13, fontWeight: 600, color: 'var(--text-muted)' },
    syncOk: { fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' },
    syncError: { fontSize: 12, fontWeight: 600, color: '#b45309' },
    errorBanner: { margin: '12px 24px 0', padding: '10px 14px', borderRadius: 8, background: '#fee2e2', color: '#991b1b', fontSize: 13, fontWeight: 600, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
    retryBtn: { padding: '6px 12px', borderRadius: 6, border: 'none', background: '#b91c1c', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
    progressBarBg: { height: 6, background: 'var(--border-color)', borderRadius: 3, overflow: 'hidden' },
    progressBarFill: { height: '100%', background: 'var(--primary)', transition: 'width 0.3s ease' },
    
    questionCard: { padding: 'clamp(20px, 4vw, 32px) clamp(16px, 4vw, 24px)' },
    questionText: { margin: '0 0 24px', fontSize: 20, fontWeight: 600, color: 'var(--text-main)', lineHeight: 1.5 },
    optionsGrid: { display: 'flex', flexDirection: 'column', gap: 12 },
    optionBox: { display: 'flex', alignItems: 'center', padding: '16px', border: '2px solid var(--border-color)', borderRadius: 12, cursor: 'pointer', transition: 'all 0.2s', background: 'var(--card-bg)' },
    optionSelected: { display: 'flex', alignItems: 'center', padding: '16px', border: '2px solid var(--primary)', borderRadius: 12, cursor: 'pointer', transition: 'all 0.2s', background: 'var(--active-menu-bg)' },
    optionRadio: { width: 22, height: 22, flexShrink: 0, borderRadius: '50%', border: '2px solid #9ca3af', marginRight: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' },
    optionRadioInner: { width: 12, height: 12, borderRadius: '50%', background: 'var(--primary)' },
    optionText: { fontSize: 16, color: 'var(--text-main)', fontWeight: 500 },
    
    footer: { padding: '16px 24px', background: 'var(--page-bg)', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 },
    navBtn: { padding: '10px 24px', background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 8, fontSize: 15, fontWeight: 600, color: 'var(--text-main)', cursor: 'pointer' },
    navBtnDisabled: { padding: '10px 24px', background: 'var(--border-color)', border: '1px solid var(--border-color)', borderRadius: 8, fontSize: 15, fontWeight: 600, color: 'var(--text-muted)', cursor: 'not-allowed' },
    navBtnPrimary: { padding: '10px 24px', background: 'var(--primary)', border: 'none', borderRadius: 8, fontSize: 15, fontWeight: 600, color: '#fff', cursor: 'pointer' },
    submitBtn: { padding: '10px 24px', background: '#059669', border: 'none', borderRadius: 8, fontSize: 15, fontWeight: 700, color: '#fff', cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(16,185,129,0.3)' },
    
    mapGrid: { padding: '16px 24px', display: 'flex', flexWrap: 'wrap', gap: 8, borderTop: '1px dashed var(--border-color)', background: 'var(--card-bg)' },
    mapBtn: { width: 36, height: 36, borderRadius: 8, background: 'var(--page-bg)', border: '1px solid var(--border-color)', color: 'var(--text-muted)', fontWeight: 600, cursor: 'pointer' },
    mapBtnAnswered: { background: 'var(--active-menu-bg)', color: 'var(--primary)', borderColor: 'var(--primary)' },
    mapBtnActive: { outline: '2px solid var(--primary)', outlineOffset: 1, background: 'var(--primary)', color: '#fff', borderColor: 'var(--primary)' }
};

export default QuizRunner;
