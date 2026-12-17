import React from 'react';
import { CheckCircle2, XCircle, MinusCircle } from 'lucide-react';
import type { QuestionResult } from '@/services/quizService';
import ExplainPanel from '@/components/ExplainPanel';

interface Props {
    title: string;
    score: number;
    totalQuestions: number;
    timeTakenSeconds?: number;
    questions: QuestionResult[];
    onDone?: () => void;
    doneLabel?: string;
    /** When set (and the AI Tutor is on), wrong answers get an "Explain this topic" button. */
    quizId?: string;
    explainEnabled?: boolean;
}

const fmtTime = (secs?: number) => {
    if (secs == null) return '—';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return m ? `${m} min ${s}s` : `${s}s`;
};

/**
 * Instant result shown to a student right after submitting (and when reviewing a past attempt).
 * Shows the student's own answers and whether each was right; the correct option is not revealed,
 * so the answer key cannot be passed to classmates who have not attempted yet.
 */
const QuizResultSummary: React.FC<Props> = ({ title, score, totalQuestions, timeTakenSeconds, questions, onDone, doneLabel = 'Back to quizzes', quizId, explainEnabled }) => {
    const pct = totalQuestions ? Math.round((score / totalQuestions) * 100) : 0;
    const tone = pct >= 70 ? '#047857' : pct >= 40 ? '#b45309' : '#b91c1c';
    const unanswered = questions.filter((q) => q.selectedIndex === null).length;

    return (
        <section style={s.wrap} aria-labelledby="result-title">
            <div style={s.header}>
                <div>
                    <p style={s.kicker}>Result</p>
                    <h2 id="result-title" style={s.title}>{title}</h2>
                </div>
                <div style={{ ...s.ring, borderColor: tone, color: tone }} aria-label={`Score ${pct} percent`}>{pct}%</div>
            </div>

            <dl style={s.stats}>
                <div style={s.stat}><dt style={s.dt}>Score</dt><dd style={s.dd}>{score} / {totalQuestions}</dd></div>
                <div style={s.stat}><dt style={s.dt}>Correct</dt><dd style={{ ...s.dd, color: '#047857' }}>{score}</dd></div>
                <div style={s.stat}><dt style={s.dt}>Incorrect</dt><dd style={{ ...s.dd, color: '#b91c1c' }}>{totalQuestions - score - unanswered}</dd></div>
                <div style={s.stat}><dt style={s.dt}>Time taken</dt><dd style={s.dd}>{fmtTime(timeTakenSeconds)}</dd></div>
            </dl>

            {questions.length > 0 && (
                <ol style={s.list}>
                    {questions.map((q) => {
                        const Icon = q.selectedIndex === null ? MinusCircle : q.isCorrect ? CheckCircle2 : XCircle;
                        const color = q.selectedIndex === null ? 'var(--text-muted)' : q.isCorrect ? '#047857' : '#b91c1c';
                        return (
                            <li key={q.questionId} style={s.item}>
                                <Icon size={20} color={color} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
                                <div style={{ minWidth: 0 }}>
                                    <p style={s.qText}>{q.number}. {q.text}</p>
                                    <p style={s.answer}>
                                        Your answer: <strong>{q.selectedIndex === null ? 'Not answered' : q.options[q.selectedIndex]}</strong>
                                        <span style={{ color, fontWeight: 600 }}> · {q.selectedIndex === null ? 'No answer' : q.isCorrect ? 'Correct' : 'Incorrect'}</span>
                                    </p>
                                    {q.topic && <p style={s.topic}>Topic: {q.topic}</p>}
                                    {explainEnabled && quizId && !q.isCorrect && <ExplainPanel quizId={quizId} questionId={String(q.questionId)} />}
                                </div>
                            </li>
                        );
                    })}
                </ol>
            )}
            <p style={s.note}>Correct answers are not shown, so classmates who have not attempted yet cannot get them. Ask your faculty to go through the quiz after it closes.</p>
            {onDone && <button type="button" style={s.btn} onClick={onDone}>{doneLabel}</button>}
        </section>
    );
};

const s: Record<string, React.CSSProperties> = {
    wrap: { background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 16, padding: 24, maxWidth: 800, margin: '0 auto' },
    header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' },
    kicker: { margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-muted)' },
    title: { margin: '4px 0 0', fontSize: 20, color: 'var(--text-main)' },
    ring: { width: 76, height: 76, borderRadius: '50%', border: '6px solid', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 18, flexShrink: 0 },
    stats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12, margin: '20px 0' },
    stat: { background: 'var(--page-bg)', borderRadius: 10, padding: '10px 12px' },
    dt: { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)' },
    dd: { margin: '4px 0 0', fontSize: 18, fontWeight: 700, color: 'var(--text-main)' },
    list: { listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 },
    item: { display: 'flex', gap: 12, padding: 12, borderRadius: 10, border: '1px solid var(--border-color)' },
    qText: { margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--text-main)', lineHeight: 1.45 },
    answer: { margin: '6px 0 0', fontSize: 13, color: 'var(--text-muted)' },
    topic: { margin: '4px 0 0', fontSize: 12, color: 'var(--text-muted)' },
    note: { fontSize: 12, color: 'var(--text-muted)', margin: '16px 0 0' },
    btn: { marginTop: 16, padding: '10px 20px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, cursor: 'pointer' },
};

export default QuizResultSummary;
