import React, { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { explainQuestion, ExplainAnswer } from '@/services/insightsService';

/**
 * "Explain this" for a question the student got wrong. Calls the grounded AI Tutor through the
 * gateway; shows the answer with page citations from the course material.
 */
const ExplainPanel: React.FC<{ quizId: string; questionId: string }> = ({ quizId, questionId }) => {
    const { accessToken } = useAuth();
    const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
    const [data, setData] = useState<ExplainAnswer | null>(null);
    const [error, setError] = useState('');

    const run = async () => {
        if (!accessToken) return;
        setState('loading');
        setError('');
        try {
            setData(await explainQuestion(accessToken, quizId, questionId));
            setState('done');
        } catch (e: any) {
            setError(e.message || 'Could not get an explanation right now.');
            setState('error');
        }
    };

    if (state === 'idle') {
        return <button type="button" style={s.btn} onClick={run}>Explain this topic</button>;
    }
    if (state === 'loading') {
        return <p style={s.muted} role="status">Looking this up in your course material…</p>;
    }
    if (state === 'error') {
        return (
            <p style={s.error} role="alert">
                {error} <button type="button" style={s.link} onClick={run}>Try again</button>
            </p>
        );
    }
    if (!data) return null;
    return (
        <div style={s.box} aria-live="polite">
            {data.fallback && <p style={s.muted}>{data.fallbackReason}</p>}
            {data.insufficientEvidence ? (
                <p style={s.text}>{data.answer}</p>
            ) : (
                <>
                    {data.mode !== 'extractive' && <p style={s.text}>{data.answer}</p>}
                    {data.sources.length > 0 && (
                        <ul style={s.sources}>
                            {data.sources.slice(0, data.mode === 'extractive' ? 3 : 4).map((src) => (
                                <li key={src.n} style={s.source}>
                                    <span style={s.cite}>[{src.n}] {src.materialTitle}{src.page != null ? `, p. ${src.page}` : ''}</span>
                                    {data.mode === 'extractive' && <span style={s.excerpt}>{src.excerpt}</span>}
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
            <p style={s.note}>AI-generated from your course material. Check the cited pages if anything seems off.</p>
        </div>
    );
};

const s: Record<string, React.CSSProperties> = {
    btn: { marginTop: 8, padding: '6px 12px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
    link: { background: 'none', border: 'none', padding: 0, color: 'var(--primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
    muted: { margin: '8px 0 0', fontSize: 13, color: 'var(--text-muted)' },
    error: { margin: '8px 0 0', fontSize: 13, color: '#b91c1c' },
    box: { marginTop: 10, padding: 12, borderRadius: 10, background: 'var(--page-bg)', border: '1px solid var(--border-color)' },
    text: { margin: 0, fontSize: 14, lineHeight: 1.55, color: 'var(--text-main)', whiteSpace: 'pre-wrap' },
    sources: { listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'flex', flexDirection: 'column', gap: 6 },
    source: { display: 'flex', flexDirection: 'column', gap: 2 },
    cite: { fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' },
    excerpt: { fontSize: 13, color: 'var(--text-main)', lineHeight: 1.5 },
    note: { margin: '10px 0 0', fontSize: 11, color: 'var(--text-muted)' },
};

export default ExplainPanel;
