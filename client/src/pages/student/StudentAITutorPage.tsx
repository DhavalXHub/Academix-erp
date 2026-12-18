import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchMyEnrollments, Course } from '@/services/courseService';
import { AiStatus, TutorAnswer, askAiTutor, getAiStatus } from '@/services/aiService';
import Skeleton from '@/components/Skeleton';
import { validSourcePage } from '@/utils/aiQuestionMeta';

const uniqueCourses = (list: Course[]) => {
    const seen = new Set<string>();
    return list.filter((c) => c && !seen.has(c._id) && !!seen.add(c._id));
};

interface Turn { id: number; question: string; answer?: TutorAnswer; error?: string }

const StudentAITutorPage: React.FC = () => {
    const { accessToken } = useAuth();
    const token = accessToken || '';
    const [status, setStatus] = useState<AiStatus | null>(null);
    const [statusError, setStatusError] = useState('');
    const [courses, setCourses] = useState<Course[]>([]);
    const [courseId, setCourseId] = useState('');
    const [question, setQuestion] = useState('');
    const [turns, setTurns] = useState<Turn[]>([]);
    const [pending, setPending] = useState(false);
    const endRef = useRef<HTMLDivElement>(null);

    // The AI service sleeps on its free host after a quiet period and needs up to a minute to wake.
    // While it reports offline, keep re-checking for ~2 minutes instead of giving up at once.
    const [waking, setWaking] = useState(false);
    const [retryKey, setRetryKey] = useState(0);
    useEffect(() => {
        if (!token) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let tries = 0;
        const check = () => {
            getAiStatus(token)
                .then((st) => {
                    if (cancelled) return;
                    setStatus(st);
                    const sleeping = st.configured && st.tutorEnabled && !st.serviceOnline;
                    if (sleeping && tries < 24) {
                        tries += 1;
                        setWaking(true);
                        timer = setTimeout(check, 5000);
                    } else {
                        setWaking(false);
                    }
                })
                .catch((e) => { if (!cancelled) { setWaking(false); setStatusError(e.message || 'AI service unavailable.'); } });
        };
        check();
        return () => { cancelled = true; if (timer) clearTimeout(timer); };
    }, [token, retryKey]);

    useEffect(() => {
        if (!token) return;
        fetchMyEnrollments(token)
            .then((r) => setCourses(uniqueCourses(r.enrollments.filter((e) => e.status === 'enrolled').map((e) => e.course))))
            .catch(() => setCourses([]));
    }, [token]);

    useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns]);

    const ask = async (e: React.FormEvent) => {
        e.preventDefault();
        const q = question.trim();
        if (!courseId || q.length < 3 || pending) return;
        const id = Date.now();
        setTurns((t) => [...t, { id, question: q }]);
        setQuestion('');
        setPending(true);
        try {
            const answer = await askAiTutor(token, courseId, q);
            setTurns((t) => t.map((x) => (x.id === id ? { ...x, answer } : x)));
        } catch (err: any) {
            setTurns((t) => t.map((x) => (x.id === id ? { ...x, error: err.message || 'The tutor could not answer.' } : x)));
        } finally {
            setPending(false);
        }
    };

    const disabled = statusError || (status && (!status.configured || !status.tutorEnabled));
    const offline = !disabled && status && !status.serviceOnline;

    return (
        <div style={s.page}>
            <h1 style={s.title}>AI Academic Tutor</h1>
            <p style={s.subtitle}>
                Ask questions about your course materials. Answers are based only on PDFs your faculty uploaded, with page references.
                If the material does not cover your question, the tutor will say so instead of guessing.
            </p>

            {!status && !statusError && <Skeleton height={120} borderRadius={12} />}

            {disabled && (
                <div style={s.notice} role="status">
                    The AI Tutor is not enabled for your institution yet. Use the Doubt Solver to ask your faculty directly.
                </div>
            )}

            {offline && waking && (
                <div style={s.notice} role="status">
                    Starting the AI Tutor service… this can take up to a minute after a quiet period. The page will continue on its own.
                </div>
            )}

            {offline && !waking && (
                <div style={s.notice} role="status">
                    The AI Tutor service is temporarily offline. Please try again shortly, or use the Doubt Solver to ask your faculty directly.
                    <div style={{ marginTop: 12 }}>
                        <button type="button" onClick={() => setRetryKey((k) => k + 1)}
                            style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border-color, #d1d5db)', background: 'var(--card-bg)', color: 'inherit', cursor: 'pointer', font: 'inherit' }}>
                            Try again
                        </button>
                    </div>
                </div>
            )}

            {status && !disabled && !offline && (
                <div style={s.card}>
                    <label htmlFor="tutor-course" style={s.label}>Course</label>
                    <select id="tutor-course" style={s.select} value={courseId} onChange={(e) => { setCourseId(e.target.value); setTurns([]); }}>
                        <option value="">— Choose an enrolled course —</option>
                        {courses.map((c) => <option key={c._id} value={c._id}>{c.code} — {c.title}</option>)}
                    </select>

                    <div style={s.chat} aria-live="polite">
                        {turns.length === 0 && (
                            <p style={s.emptyChat}>{courseId ? 'Ask your first question below.' : 'Select a course to begin.'}</p>
                        )}
                        {turns.map((t) => (
                            <div key={t.id}>
                                <div style={s.userMsg}>{t.question}</div>
                                {!t.answer && !t.error && <div style={s.botMsg}><span style={s.typing}>Searching course material…</span></div>}
                                {t.error && <div style={{ ...s.botMsg, ...s.botError }} role="alert">{t.error}</div>}
                                {t.answer && <AnswerView a={t.answer} />}
                            </div>
                        ))}
                        <div ref={endRef} />
                    </div>

                    <form onSubmit={ask} style={s.askRow}>
                        <label htmlFor="tutor-q" style={s.srOnly}>Your question</label>
                        <input
                            id="tutor-q" style={s.input} value={question} maxLength={1000}
                            placeholder={courseId ? 'e.g. Why is attention scaled by √dₖ?' : 'Select a course first'}
                            disabled={!courseId || pending}
                            onChange={(e) => setQuestion(e.target.value)}
                        />
                        <button type="submit" style={{ ...s.primaryBtn, opacity: !courseId || pending || question.trim().length < 3 ? 0.6 : 1 }}
                            disabled={!courseId || pending || question.trim().length < 3}>
                            {pending ? 'Thinking…' : 'Ask'}
                        </button>
                    </form>
                    <p style={s.hint}>AI answers can be wrong. Check the cited pages, and ask your faculty if something is unclear.</p>
                </div>
            )}
        </div>
    );
};

const AnswerView: React.FC<{ a: TutorAnswer }> = ({ a }) => {
    const cited = a.sources.filter((src) => a.citations.includes(src.n));
    const shown = a.mode === 'refusal' ? [] : (cited.length ? cited : a.sources);
    return (
        <div style={{ ...s.botMsg, ...(a.insufficientEvidence ? s.botRefusal : {}) }}>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{a.answer}</p>
            {shown.length > 0 && (
                <div style={s.sources}>
                    <span style={s.sourcesTitle}>Sources</span>
                    {shown.map((src) => (
                        <details key={src.n} style={s.source}>
                            <summary style={{ cursor: 'pointer' }}>
                                [{src.n}] {src.materialTitle}{validSourcePage(src.page) != null ? `, p. ${validSourcePage(src.page)}` : ''}{src.section ? ` — ${src.section}` : ''}
                            </summary>
                            <p style={s.excerpt}>{src.excerpt}{src.excerpt.length >= 400 ? '…' : ''}</p>
                        </details>
                    ))}
                </div>
            )}
        </div>
    );
};

const s: Record<string, React.CSSProperties> = {
    page: { padding: 'clamp(1rem, 3vw, 2rem)', maxWidth: 860, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    title: { fontSize: 26, fontWeight: 700, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '4px 0 24px', lineHeight: 1.6 },
    card: { padding: 20, background: 'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' },
    notice: { padding: 16, borderRadius: 10, background: 'var(--page-bg)', border: '1px dashed var(--border-color)', color: 'var(--text-muted)', fontSize: 14 },
    label: { display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-main)', marginBottom: 6 },
    select: { padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 14, background: 'var(--card-bg)', color: 'var(--text-main)', width: '100%', maxWidth: 420 },
    chat: { margin: '16px 0', minHeight: 240, maxHeight: '55vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderRadius: 10, background: 'var(--page-bg)', border: '1px solid var(--border-color)' },
    emptyChat: { margin: 'auto', color: 'var(--text-muted)', fontSize: 14 },
    userMsg: { marginLeft: 'auto', maxWidth: '80%', padding: '10px 14px', borderRadius: '12px 12px 2px 12px', background: 'var(--primary)', color: '#fff', fontSize: 14, width: 'fit-content', marginBottom: 8 },
    botMsg: { maxWidth: '90%', padding: '12px 14px', borderRadius: '12px 12px 12px 2px', background: 'var(--card-bg)', border: '1px solid var(--border-color)', color: 'var(--text-main)', fontSize: 14 },
    botError: { borderColor: '#fecaca', color: '#991b1b', background: '#fef2f2' },
    botRefusal: { borderColor: '#fde68a', background: '#fffbeb', color: '#92400e' },
    typing: { color: 'var(--text-muted)', fontStyle: 'italic' },
    sources: { marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 },
    sourcesTitle: { fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.4, fontSize: 11 },
    source: { color: 'var(--text-main)' },
    excerpt: { margin: '6px 0 4px', padding: '6px 10px', borderLeft: '3px solid var(--primary-light)', color: 'var(--text-muted)', lineHeight: 1.5 },
    askRow: { display: 'flex', gap: 8 },
    input: { flex: 1, padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 14, background: 'var(--card-bg)', color: 'var(--text-main)', minWidth: 0 },
    primaryBtn: { padding: '10px 18px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' },
    hint: { fontSize: 12, color: 'var(--text-muted)', margin: '8px 0 0' },
    srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0,0,0,0)' },
};

export default StudentAITutorPage;
