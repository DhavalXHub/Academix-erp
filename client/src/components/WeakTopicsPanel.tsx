import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { fetchMyTopics, MyTopics } from '@/services/insightsService';
import Skeleton from '@/components/Skeleton';

/** Student's own score per topic across submitted quizzes, weakest first. */
const WeakTopicsPanel: React.FC<{ refreshKey?: number }> = ({ refreshKey = 0 }) => {
    const { accessToken } = useAuth();
    const [data, setData] = useState<MyTopics | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!accessToken) return;
        fetchMyTopics(accessToken).then(setData).catch((e) => setError(e.message || 'Could not load your topics.'));
    }, [accessToken, refreshKey]);

    if (error) return <div role="alert" style={s.notice}>{error}</div>;
    if (!data) return <><Skeleton height={120} borderRadius={12} /><div style={{ height: 12 }} /><Skeleton height={120} borderRadius={12} /></>;

    const withTopics = data.courses.filter((c) => c.topics.length > 0);
    if (!withTopics.length) {
        return <div style={s.empty}>Once you finish a quiz, your score for each topic will show here, so you can see what to revise.</div>;
    }

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <p style={s.intro}>
                Your own results, weakest topics first. A topic below {data.weakPercent}% is marked <strong>Revise</strong>.
                Only you can see this page.
            </p>
            {withTopics.map((c) => (
                <section key={c.courseId} style={s.card} aria-labelledby={`wt-${c.courseId}`}>
                    <div style={s.cardHead}>
                        <h2 id={`wt-${c.courseId}`} style={s.h2}>{c.code ? `${c.code} — ` : ''}{c.title}</h2>
                        <span style={s.muted}>{c.quizzesTaken} quiz{c.quizzesTaken === 1 ? '' : 'zes'} taken</span>
                    </div>
                    <ul style={s.list}>
                        {c.topics.map((t) => {
                            const tone = t.weak ? '#b91c1c' : t.percent < 70 ? '#b45309' : '#047857';
                            return (
                                <li key={t.topic} style={s.row}>
                                    <div style={s.rowHead}>
                                        <span style={s.topic}>{t.topic}</span>
                                        <span style={{ ...s.pct, color: tone }}>
                                            {t.percent}% <span style={s.muted}>({t.correct}/{t.total})</span>
                                            {t.weak && <span style={s.revise}>Revise</span>}
                                        </span>
                                    </div>
                                    <div style={s.track} role="progressbar" aria-valuenow={t.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${t.topic} ${t.percent} percent`}>
                                        <div style={{ ...s.fill, width: `${Math.max(t.percent, 2)}%`, background: tone }} />
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                    {c.topics.some((t) => t.weak) && (
                        <p style={s.tip}>
                            Tip: ask the <Link to="/student/ai-tutor">AI Tutor</Link> about a weak topic, or open a past quiz and use
                            “Explain this topic” on the questions you missed.
                        </p>
                    )}
                    {c.untagged > 0 && <p style={s.muted}>{c.untagged} question{c.untagged === 1 ? '' : 's'} had no topic and are not counted here.</p>}
                </section>
            ))}
        </div>
    );
};

const s: Record<string, React.CSSProperties> = {
    intro: { margin: 0, fontSize: 14, color: 'var(--text-muted)' },
    card: { padding: 20, background: 'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)' },
    cardHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 12 },
    h2: { margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--text-main)' },
    list: { listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 },
    row: { display: 'flex', flexDirection: 'column', gap: 6 },
    rowHead: { display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
    topic: { fontSize: 14, fontWeight: 600, color: 'var(--text-main)' },
    pct: { fontSize: 14, fontWeight: 700 },
    revise: { marginLeft: 8, padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' },
    track: { height: 8, borderRadius: 99, background: 'var(--page-bg)', overflow: 'hidden' },
    fill: { height: '100%', borderRadius: 99 },
    muted: { fontSize: 12, fontWeight: 500, color: 'var(--text-muted)' },
    tip: { margin: '14px 0 0', fontSize: 13, color: 'var(--text-muted)' },
    empty: { padding: '3rem 1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: 14, background: 'var(--card-bg)', borderRadius: 12, border: '1px dashed var(--border-color)' },
    notice: { padding: 14, borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: 14 },
};

export default WeakTopicsPanel;
