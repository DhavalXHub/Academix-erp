import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { fetchTeachingCourses, Course } from '@/services/courseService';
import {
    BankDifficulty, BankFacets, BankItem, BankQuestionInput,
    addBankQuestion, createQuizFromBank, fetchBank, setBankQuestionRetired, updateBankQuestion,
} from '@/services/questionBankService';
import Skeleton from '@/components/Skeleton';
import { confirmDialog } from '@/components/ConfirmDialog';
import { validSourcePage } from '@/utils/aiQuestionMeta';
import { fetchClassTopics, ClassTopics } from '@/services/insightsService';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const DIFF_LABEL: Record<string, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', '': 'No difficulty' };

const emptyQuestion = (): BankQuestionInput => ({ text: '', options: ['', '', '', ''], correctOptionIndex: -1, explanation: '', topic: '', difficulty: '' });

/** Random sample without replacement. */
const sample = <T,>(arr: T[], n: number): T[] => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a.slice(0, Math.max(0, n));
};

// ─────────────────────────────────────────────────────────────────────────────
// Question editor (add + edit)
// ─────────────────────────────────────────────────────────────────────────────
interface EditorProps {
    initial: BankQuestionInput;
    topics: string[];
    submitLabel: string;
    onSave: (q: BankQuestionInput) => Promise<void>;
    onCancel: () => void;
}

const QuestionEditor: React.FC<EditorProps> = ({ initial, topics, submitLabel, onSave, onCancel }) => {
    const [q, setQ] = useState<BankQuestionInput>(initial);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const set = (patch: Partial<BankQuestionInput>) => setQ((prev) => ({ ...prev, ...patch }));

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        const options = q.options.map((o) => o.trim()).filter(Boolean);
        if (q.text.trim().length < 8) return setError('Write the question (at least 8 characters).');
        if (options.length < 2) return setError('Add at least two options.');
        if (q.correctOptionIndex < 0 || !q.options[q.correctOptionIndex]?.trim()) return setError('Mark the correct option.');
        // Keep the marked answer pointing at the same text after empty options are removed.
        const correctText = q.options[q.correctOptionIndex].trim();
        setBusy(true);
        setError('');
        try {
            await onSave({ ...q, text: q.text.trim(), options, correctOptionIndex: options.indexOf(correctText) });
        } catch (err: any) {
            setError(err.message || 'Could not save the question.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <form onSubmit={submit} style={s.editor} noValidate>
            <label htmlFor="bq-text" style={s.label}>Question</label>
            <textarea id="bq-text" style={{ ...s.input, minHeight: 70, resize: 'vertical' }} value={q.text} onChange={(e) => set({ text: e.target.value })} maxLength={1000} />
            <fieldset style={s.fieldset}>
                <legend style={s.label}>Options — select the correct one</legend>
                {q.options.map((o, i) => (
                    <div key={i} style={s.optEditRow}>
                        <input
                            type="radio" name="bq-correct" checked={q.correctOptionIndex === i}
                            onChange={() => set({ correctOptionIndex: i })}
                            aria-label={`Option ${LETTERS[i]} is correct`}
                        />
                        <span style={s.optLetter}>{LETTERS[i]}</span>
                        <input
                            style={s.input} value={o} maxLength={500} aria-label={`Option ${LETTERS[i]}`}
                            onChange={(e) => set({ options: q.options.map((x, j) => (j === i ? e.target.value : x)) })}
                        />
                    </div>
                ))}
                {q.options.length < 6 && (
                    <button type="button" style={s.linkBtn} onClick={() => set({ options: [...q.options, ''] })}>+ Add option</button>
                )}
            </fieldset>
            <div style={s.row2}>
                <div>
                    <label htmlFor="bq-topic" style={s.label}>Topic</label>
                    <input id="bq-topic" style={s.input} list="bq-topics" value={q.topic || ''} maxLength={200} onChange={(e) => set({ topic: e.target.value })} placeholder="e.g. Phishing" />
                    <datalist id="bq-topics">{topics.map((t) => <option key={t} value={t} />)}</datalist>
                </div>
                <div>
                    <label htmlFor="bq-diff" style={s.label}>Difficulty</label>
                    <select id="bq-diff" style={s.select} value={q.difficulty || ''} onChange={(e) => set({ difficulty: e.target.value as BankDifficulty })}>
                        <option value="">Not set</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
                    </select>
                </div>
            </div>
            <label htmlFor="bq-expl" style={s.label}>Explanation <span style={s.optional}>(optional)</span></label>
            <textarea id="bq-expl" style={{ ...s.input, minHeight: 50, resize: 'vertical' }} value={q.explanation || ''} maxLength={2000} onChange={(e) => set({ explanation: e.target.value })} />
            {error && <p role="alert" style={s.errorText}>{error}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                <button type="button" style={s.secondaryBtn} onClick={onCancel} disabled={busy}>Cancel</button>
                <button type="submit" style={s.primaryBtn} disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
            </div>
        </form>
    );
};

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────
const FacultyQuestionBankPage: React.FC = () => {
    const { accessToken } = useAuth();
    const token = accessToken || '';
    const [params, setParams] = useSearchParams();
    const [courses, setCourses] = useState<Course[] | null>(null);
    const [courseId, setCourseId] = useState(params.get('course') || '');
    const [items, setItems] = useState<BankItem[] | null>(null);
    const [facets, setFacets] = useState<BankFacets | null>(null);
    const [error, setError] = useState('');
    const [showRetired, setShowRetired] = useState(false);

    // Filters
    const [topicFilter, setTopicFilter] = useState('');
    const [diffFilter, setDiffFilter] = useState('');
    const [search, setSearch] = useState('');

    // Editing
    const [adding, setAdding] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);

    // Quiz builder
    const [selected, setSelected] = useState<string[]>([]);
    const [pickTopics, setPickTopics] = useState<string[]>([]);
    const [pickCounts, setPickCounts] = useState({ easy: 0, medium: 5, hard: 0 });
    const [pickNote, setPickNote] = useState('');
    const [title, setTitle] = useState('');
    const [timeLimit, setTimeLimit] = useState(15);
    const [shuffle, setShuffle] = useState(true);
    const [publishNow, setPublishNow] = useState(true);
    const [creating, setCreating] = useState(false);
    const [created, setCreated] = useState<{ id: string; title: string; published: boolean } | null>(null);
    const [classTopics, setClassTopics] = useState<ClassTopics | null>(null);

    useEffect(() => {
        if (!token) return;
        fetchTeachingCourses(token)
            .then((r) => {
                const unique = Array.from(new Map((r.courses || []).map((c) => [c._id, c])).values());
                setCourses(unique);
                setCourseId((prev) => prev || unique[0]?._id || '');
            })
            .catch((e) => setError(e.message || 'Could not load your courses.'));
    }, [token]);

    const load = useCallback(async () => {
        if (!token || !courseId) return;
        setError('');
        try {
            const r = await fetchBank(token, courseId, showRetired);
            setItems(r.items);
            setFacets(r.facets);
        } catch (e: any) {
            setError(e.message || 'Could not load the question bank.');
            setItems([]);
        }
    }, [token, courseId, showRetired]);

    useEffect(() => {
        setItems(null);
        setSelected([]);
        setCreated(null);
        if (courseId) setParams({ course: courseId }, { replace: true });
        load();
    }, [courseId]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        setClassTopics(null);
        if (!token || !courseId) return;
        fetchClassTopics(token, courseId).then(setClassTopics).catch(() => setClassTopics(null));
    }, [token, courseId]);

    useEffect(() => { load(); }, [showRetired]); // eslint-disable-line react-hooks/exhaustive-deps

    const topics = useMemo(() => (facets?.topics || []).map((t) => t.name).filter((t) => t !== 'Untagged'), [facets]);
    const active = useMemo(() => (items || []).filter((i) => !i.retired), [items]);
    const visible = useMemo(() => {
        const needle = search.trim().toLowerCase();
        return (items || []).filter((i) =>
            (!topicFilter || (i.topic || 'Untagged') === topicFilter)
            && (!diffFilter || (i.difficulty || 'unset') === diffFilter)
            && (!needle || i.text.toLowerCase().includes(needle) || (i.topic || '').toLowerCase().includes(needle)));
    }, [items, topicFilter, diffFilter, search]);

    const toggle = (id: string) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

    const pickForMe = () => {
        const pool = active.filter((i) => !pickTopics.length || pickTopics.includes(i.topic || 'Untagged'));
        const chosen: string[] = [];
        const short: string[] = [];
        (['easy', 'medium', 'hard'] as const).forEach((d) => {
            const want = pickCounts[d];
            if (!want) return;
            // Questions without a difficulty count as medium when picking.
            const ofLevel = pool.filter((i) => (i.difficulty || 'medium') === d);
            const got = sample(ofLevel, want);
            chosen.push(...got.map((i) => i._id));
            if (got.length < want) short.push(`${DIFF_LABEL[d].toLowerCase()} (${got.length} of ${want})`);
        });
        setSelected(chosen);
        setPickNote(short.length ? `Not enough questions for: ${short.join(', ')}. Add more or change the mix.` : `Picked ${chosen.length} questions.`);
    };

    const weakTopicNames = useMemo(() => (classTopics?.topics || []).filter((t) => t.weak).map((t) => t.topic), [classTopics]);
    const practiceWeak = () => {
        const inBank = new Set((facets?.topics || []).map((t) => t.name.toLowerCase()));
        const names = (facets?.topics || []).map((t) => t.name).filter((n) => weakTopicNames.some((w) => w.toLowerCase() === n.toLowerCase()));
        setPickTopics(names);
        setTitle((prev) => prev || 'Practice — weak topics');
        const missing = weakTopicNames.filter((w) => !inBank.has(w.toLowerCase()));
        setPickNote(names.length
            ? `Selected ${names.length} weak topic(s). Set the mix and press Pick questions.${missing.length ? ` Not in the bank: ${missing.join(', ')}.` : ''}`
            : 'None of the weak topics have questions in the bank yet. Generate some in AI Studio.');
        document.getElementById('builder-h')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    const saveNew = async (q: BankQuestionInput) => {
        await addBankQuestion(token, courseId, q);
        setAdding(false);
        await load();
    };

    const saveEdit = async (id: string, q: BankQuestionInput) => {
        await updateBankQuestion(token, id, q);
        setEditingId(null);
        await load();
    };

    const retire = async (item: BankItem) => {
        const retiring = !item.retired;
        if (retiring && !(await confirmDialog({
            title: 'Retire this question?',
            message: 'It will no longer be offered for new quizzes. Existing quizzes keep it.',
            confirmLabel: 'Retire',
        }))) return;
        try {
            await setBankQuestionRetired(token, item._id, retiring);
            setSelected((prev) => prev.filter((x) => x !== item._id));
            await load();
        } catch (e: any) {
            setError(e.message || 'Could not update the question.');
        }
    };

    const createQuiz = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        if (!selected.length) return setError('Select at least one question.');
        if (title.trim().length < 3) return setError('Give the quiz a title (at least 3 characters).');
        if (publishNow && !(await confirmDialog({
            title: `Publish "${title.trim()}" now?`,
            message: `${selected.length} questions. Every enrolled student is notified and can attempt it immediately.`,
            confirmLabel: 'Publish',
            tone: 'primary',
        }))) return;
        setCreating(true);
        try {
            const { quiz } = await createQuizFromBank(token, courseId, {
                itemIds: selected, title: title.trim(), timeLimitMinutes: timeLimit, publish: publishNow, shuffle,
            });
            setCreated({ id: quiz._id, title: quiz.title, published: publishNow });
            setSelected([]);
            setTitle('');
            await load();
        } catch (err: any) {
            setError(err.message || 'Could not create the quiz.');
        } finally {
            setCreating(false);
        }
    };

    return (
        <div style={s.page}>
            <div style={s.headerRow}>
                <div>
                    <h1 style={s.title}>Question Bank</h1>
                    <p style={s.subtitle}>
                        Every question you approve in AI Studio is saved here. Reuse them, add your own,
                        and build new quizzes by topic and difficulty.
                    </p>
                </div>
                <Link to={`/faculty/ai-studio${courseId ? `?course=${courseId}` : ''}`} style={{ ...s.secondaryBtn, textDecoration: 'none' }}>
                    Generate more in AI Studio
                </Link>
            </div>

            <div style={s.card}>
                <label htmlFor="bank-course" style={{ ...s.label, marginTop: 0 }}>Course</label>
                {courses === null ? <Skeleton height={40} borderRadius={8} /> : courses.length === 0 ? (
                    <p style={s.mutedBox}>You are not assigned to any course yet.</p>
                ) : (
                    <select id="bank-course" style={s.select} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                        {courses.map((c) => <option key={c._id} value={c._id}>{c.code} — {c.title}</option>)}
                    </select>
                )}
            </div>

            {error && <div role="alert" style={s.notice}>{error}</div>}
            {created && (
                <div role="status" style={s.success}>
                    {created.published ? 'Published' : 'Saved as draft'}: “{created.title}”.{' '}
                    {created.published
                        ? <>Students have been notified. <Link to={`/faculty/quizzes/${created.id}/attempts`}>Open live results</Link>.</>
                        : <>Publish it from <Link to="/faculty/quizzes">Quiz Management</Link>.</>}
                </div>
            )}

            {courseId && classTopics && classTopics.topics.length > 0 && (
                <section style={s.card} aria-labelledby="class-topics-h">
                    <div style={s.listHead}>
                        <div>
                            <h2 id="class-topics-h" style={{ ...s.h2, margin: 0 }}>How the class is doing by topic</h2>
                            <p style={s.hint}>
                                From {classTopics.attempts} submitted attempt{classTopics.attempts === 1 ? '' : 's'} by {classTopics.students} student{classTopics.students === 1 ? '' : 's'}.
                                Below {classTopics.weakPercent}% is weak.
                            </p>
                        </div>
                        {weakTopicNames.length > 0 && (
                            <button type="button" style={s.primaryBtn} onClick={practiceWeak}>Build a practice quiz on weak topics</button>
                        )}
                    </div>
                    <div style={{ overflowX: 'auto' }}>
                        <table style={s.table}>
                            <thead>
                                <tr>
                                    <th style={s.th} scope="col">Topic</th>
                                    <th style={s.thNum} scope="col">Class score</th>
                                    <th style={s.thNum} scope="col">Students below {classTopics.weakPercent}%</th>
                                </tr>
                            </thead>
                            <tbody>
                                {classTopics.topics.slice(0, 8).map((t) => (
                                    <tr key={t.topic}>
                                        <td style={s.td}>{t.topic}{t.weak && <span style={s.weakTag}>Weak</span>}</td>
                                        <td style={{ ...s.tdNum, color: t.weak ? '#b91c1c' : t.percent < 70 ? '#b45309' : '#047857' }}>{t.percent}%</td>
                                        <td style={s.tdNum}>{t.weakStudents} of {t.students}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {classTopics.topics.length > 8 && <p style={s.hint}>Showing the 8 weakest of {classTopics.topics.length} topics.</p>}
                </section>
            )}

            {courseId && (
                <div style={s.layout}>
                    {/* ── Bank list ─────────────────────────────────────────── */}
                    <section style={{ ...s.card, minWidth: 0 }} aria-labelledby="bank-list-h">
                        <div style={s.listHead}>
                            <h2 id="bank-list-h" style={{ ...s.h2, margin: 0 }}>
                                Questions {facets ? <span style={s.count}>{facets.total}</span> : null}
                            </h2>
                            {!adding && <button type="button" style={s.primaryBtn} onClick={() => { setAdding(true); setEditingId(null); }}>+ Add question</button>}
                        </div>

                        {adding && (
                            <QuestionEditor initial={emptyQuestion()} topics={topics} submitLabel="Add to bank" onSave={saveNew} onCancel={() => setAdding(false)} />
                        )}

                        <div style={s.filters}>
                            <input style={{ ...s.input, flex: '2 1 180px' }} placeholder="Search questions or topics" aria-label="Search questions" value={search} onChange={(e) => setSearch(e.target.value)} />
                            <select style={{ ...s.select, flex: '1 1 140px', width: 'auto' }} aria-label="Filter by topic" value={topicFilter} onChange={(e) => setTopicFilter(e.target.value)}>
                                <option value="">All topics</option>
                                {(facets?.topics || []).map((t) => <option key={t.name} value={t.name}>{t.name} ({t.count})</option>)}
                            </select>
                            <select style={{ ...s.select, flex: '1 1 120px', width: 'auto' }} aria-label="Filter by difficulty" value={diffFilter} onChange={(e) => setDiffFilter(e.target.value)}>
                                <option value="">All levels</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option><option value="unset">Not set</option>
                            </select>
                            <label style={s.check}><input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired</label>
                        </div>

                        {items === null ? (
                            <><Skeleton height={90} borderRadius={10} /><div style={{ height: 10 }} /><Skeleton height={90} borderRadius={10} /></>
                        ) : items.length === 0 ? (
                            <div style={s.emptySmall}>
                                No questions yet. Approve a question set in <Link to={`/faculty/ai-studio?course=${courseId}`}>AI Studio</Link> or add one yourself.
                            </div>
                        ) : visible.length === 0 ? (
                            <div style={s.emptySmall}>No questions match these filters.</div>
                        ) : (
                            <ul style={s.qList}>
                                {visible.map((item) => {
                                    const isSel = selected.includes(item._id);
                                    if (editingId === item._id) {
                                        return (
                                            <li key={item._id} style={s.qCard}>
                                                <QuestionEditor
                                                    initial={{ text: item.text, options: [...item.options], correctOptionIndex: item.correctOptionIndex, explanation: item.explanation, topic: item.topic, difficulty: item.difficulty }}
                                                    topics={topics} submitLabel="Save" onSave={(q) => saveEdit(item._id, q)} onCancel={() => setEditingId(null)}
                                                />
                                            </li>
                                        );
                                    }
                                    return (
                                        <li key={item._id} style={{ ...s.qCard, ...(isSel ? s.qSelected : {}), ...(item.retired ? { opacity: 0.6 } : {}) }}>
                                            <div style={s.qHead}>
                                                <label style={s.check}>
                                                    <input type="checkbox" checked={isSel} disabled={item.retired} onChange={() => toggle(item._id)} aria-label={`Use in quiz: ${item.text.slice(0, 60)}`} />
                                                    <span style={{ fontWeight: 600 }}>{isSel ? `#${selected.indexOf(item._id) + 1} in quiz` : 'Use in quiz'}</span>
                                                </label>
                                                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                                    {item.topic && <span style={s.tag}>{item.topic}</span>}
                                                    {item.difficulty && <span style={s.tag}>{DIFF_LABEL[item.difficulty]}</span>}
                                                    <span style={item.origin === 'ai' ? s.tagAi : s.tag}>{item.origin === 'ai' ? 'AI · approved' : 'Added by you'}</span>
                                                    {item.retired && <span style={s.tag}>Retired</span>}
                                                </div>
                                            </div>
                                            <p style={s.qText}>{item.text}</p>
                                            <ol style={s.optList}>
                                                {item.options.map((o, i) => (
                                                    <li key={i} style={{ ...s.opt, ...(i === item.correctOptionIndex ? s.optCorrect : {}) }}>
                                                        <span style={s.optLetter}>{LETTERS[i]}</span> {o}
                                                        {i === item.correctOptionIndex && <span style={s.correctLabel}> ✓ Correct</span>}
                                                    </li>
                                                ))}
                                            </ol>
                                            <div style={s.qFoot}>
                                                <span style={s.meta}>
                                                    {item.source?.document ? `${item.source.document}${validSourcePage(item.source.page) != null ? `, p. ${item.source.page}` : ''} · ` : ''}
                                                    {item.timesUsed ? `Used in ${item.timesUsed} quiz${item.timesUsed === 1 ? '' : 'zes'}` : 'Not used yet'}
                                                </span>
                                                <span style={{ display: 'flex', gap: 14 }}>
                                                    {!item.retired && <button type="button" style={s.linkBtn} onClick={() => { setEditingId(item._id); setAdding(false); }}>Edit</button>}
                                                    <button type="button" style={{ ...s.linkBtn, color: item.retired ? 'var(--primary)' : '#dc2626' }} onClick={() => retire(item)}>
                                                        {item.retired ? 'Restore' : 'Retire'}
                                                    </button>
                                                </span>
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </section>

                    {/* ── Quiz builder ──────────────────────────────────────── */}
                    <aside style={{ ...s.card, ...s.builder }} aria-labelledby="builder-h">
                        <h2 id="builder-h" style={s.h2}>Build a quiz</h2>

                        <fieldset style={s.plainFieldset}>
                            <legend style={{ ...s.label, marginTop: 0 }}>Pick for me</legend>
                            <div style={s.chips}>
                                {(facets?.topics || []).map((t) => {
                                    const on = pickTopics.includes(t.name);
                                    return (
                                        <button
                                            key={t.name} type="button" aria-pressed={on}
                                            style={{ ...s.chip, ...(on ? s.chipOn : {}) }}
                                            onClick={() => setPickTopics((prev) => (on ? prev.filter((x) => x !== t.name) : [...prev, t.name]))}
                                        >
                                            {t.name} · {t.count}
                                        </button>
                                    );
                                })}
                            </div>
                            <p style={s.hint}>{pickTopics.length ? `${pickTopics.length} topic(s) selected.` : 'All topics. Tap topics to narrow down.'}</p>
                            <div style={s.row3}>
                                {(['easy', 'medium', 'hard'] as const).map((d) => (
                                    <div key={d}>
                                        <label htmlFor={`pick-${d}`} style={s.smallLabel}>{DIFF_LABEL[d]}</label>
                                        <input
                                            id={`pick-${d}`} type="number" min={0} max={50} style={s.input} value={pickCounts[d]}
                                            onChange={(e) => setPickCounts((prev) => ({ ...prev, [d]: Math.max(0, Math.min(50, Number(e.target.value) || 0)) }))}
                                        />
                                    </div>
                                ))}
                            </div>
                            <button type="button" style={{ ...s.secondaryBtn, width: '100%', marginTop: 10 }} onClick={pickForMe} disabled={!active.length}>
                                Pick questions
                            </button>
                            {pickNote && <p style={s.hint} role="status">{pickNote}</p>}
                        </fieldset>

                        <form onSubmit={createQuiz} style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border-color)' }} noValidate>
                            <p style={{ margin: 0, fontSize: 14, color: 'var(--text-main)' }}>
                                <strong>{selected.length}</strong> question{selected.length === 1 ? '' : 's'} selected
                                {selected.length > 0 && <button type="button" style={{ ...s.linkBtn, marginLeft: 10 }} onClick={() => setSelected([])}>Clear</button>}
                            </p>
                            <label htmlFor="bq-title" style={s.label}>Quiz title</label>
                            <input id="bq-title" style={s.input} value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Unit 2 — Weekly test" />
                            <label htmlFor="bq-time" style={s.label}>Time limit (minutes)</label>
                            <input id="bq-time" type="number" min={1} max={300} style={s.input} value={timeLimit} onChange={(e) => setTimeLimit(Math.max(1, Math.min(300, Number(e.target.value) || 1)))} />
                            <label style={{ ...s.check, marginTop: 12 }}>
                                <input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />
                                Shuffle questions and options for each student
                            </label>
                            <fieldset style={{ ...s.plainFieldset, marginTop: 10 }}>
                                <legend style={s.srOnly}>After creating</legend>
                                <label style={s.check}><input type="radio" name="bq-pub" checked={publishNow} onChange={() => setPublishNow(true)} /> Publish now and notify students</label>
                                <label style={s.check}><input type="radio" name="bq-pub" checked={!publishNow} onChange={() => setPublishNow(false)} /> Save as draft</label>
                            </fieldset>
                            <button type="submit" style={{ ...s.primaryBtn, width: '100%', marginTop: 14 }} disabled={creating || !selected.length}>
                                {creating ? 'Creating…' : publishNow ? `Publish quiz (${selected.length})` : `Save draft (${selected.length})`}
                            </button>
                        </form>
                    </aside>
                </div>
            )}
        </div>
    );
};

const s: Record<string, React.CSSProperties> = {
    page: { padding: 'clamp(1rem, 3vw, 2rem)', maxWidth: 1200, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    headerRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', marginBottom: 24 },
    title: { fontSize: 26, fontWeight: 700, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '4px 0 0', maxWidth: 640 },
    card: { padding: 20, background: 'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', marginBottom: 20 },
    layout: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 20, alignItems: 'start' },
    builder: { position: 'sticky', top: 16 },
    h2: { margin: '0 0 12px', fontSize: 18, fontWeight: 700, color: 'var(--text-main)' },
    count: { marginLeft: 6, padding: '2px 8px', fontSize: 12, borderRadius: 99, background: 'var(--page-bg)', color: 'var(--text-muted)', border: '1px solid var(--border-color)' },
    listHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 },
    label: { display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-main)', margin: '14px 0 6px' },
    smallLabel: { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', margin: '10px 0 4px' },
    optional: { fontWeight: 500, color: 'var(--text-muted)' },
    select: { padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 14, background: 'var(--card-bg)', color: 'var(--text-main)', width: '100%' },
    input: { padding: '9px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 14, background: 'var(--card-bg)', color: 'var(--text-main)', width: '100%', boxSizing: 'border-box', fontFamily: 'inherit' },
    row2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 },
    row3: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 },
    hint: { fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 0', lineHeight: 1.5 },
    check: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-main)', cursor: 'pointer', marginTop: 4 },
    filters: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0 14px' },
    primaryBtn: { padding: '10px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' },
    secondaryBtn: { display: 'inline-block', padding: '8px 14px', background: 'var(--card-bg)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    linkBtn: { background: 'none', border: 'none', padding: '4px 0', color: 'var(--primary)', fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    emptySmall: { padding: '2rem 1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: 14, background: 'var(--page-bg)', borderRadius: 10, border: '1px dashed var(--border-color)' },
    mutedBox: { fontSize: 13, color: 'var(--text-muted)', padding: 12, borderRadius: 8, background: 'var(--page-bg)', margin: 0 },
    notice: { padding: 14, borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: 14, margin: '0 0 16px' },
    success: { padding: 14, borderRadius: 10, background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46', fontSize: 14, margin: '0 0 16px' },
    errorText: { fontSize: 13, color: '#dc2626', margin: '10px 0 0', fontWeight: 500 },
    qList: { listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 },
    qCard: { padding: 14, borderRadius: 10, border: '1px solid var(--border-color)', background: 'var(--card-bg)' },
    qSelected: { borderColor: 'var(--primary)', boxShadow: '0 0 0 1px var(--primary)' },
    qHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' },
    qText: { fontWeight: 600, fontSize: 15, color: 'var(--text-main)', margin: '0 0 8px', lineHeight: 1.5 },
    optList: { listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 4 },
    opt: { padding: '5px 8px', borderRadius: 6, fontSize: 14, color: 'var(--text-main)', border: '1px solid transparent' },
    optCorrect: { background: '#ecfdf5', borderColor: '#a7f3d0', color: '#065f46' },
    optLetter: { fontWeight: 700, fontSize: 13, display: 'inline-block', width: 18, color: 'inherit', opacity: 0.7 },
    correctLabel: { fontSize: 11, fontWeight: 700, color: '#047857' },
    qFoot: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border-color)' },
    meta: { fontSize: 12, color: 'var(--text-muted)' },
    tag: { padding: '2px 8px', fontSize: 11, fontWeight: 600, borderRadius: 6, background: 'var(--page-bg)', color: 'var(--text-muted)', border: '1px solid var(--border-color)' },
    tagAi: { padding: '2px 8px', fontSize: 11, fontWeight: 600, borderRadius: 6, background: 'var(--active-menu-bg)', color: 'var(--primary)' },
    editor: { padding: 14, borderRadius: 10, background: 'var(--page-bg)', border: '1px solid var(--border-color)', marginBottom: 14 },
    fieldset: { border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 },
    optEditRow: { display: 'flex', alignItems: 'center', gap: 8 },
    plainFieldset: { border: 'none', padding: 0, margin: 0, minWidth: 0 },
    chips: { display: 'flex', flexWrap: 'wrap', gap: 6 },
    chip: { padding: '5px 10px', borderRadius: 99, fontSize: 12, fontWeight: 600, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-main)', cursor: 'pointer', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    chipOn: { background: 'var(--primary)', borderColor: 'var(--primary)', color: '#fff' },
    table: { width: '100%', borderCollapse: 'collapse', fontSize: 14 },
    th: { textAlign: 'left', padding: '8px 10px', fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' },
    thNum: { textAlign: 'right', padding: '8px 10px', fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' },
    td: { padding: '8px 10px', color: 'var(--text-main)', borderBottom: '1px solid var(--border-color)' },
    tdNum: { padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: 'var(--text-main)', borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' },
    weakTag: { marginLeft: 8, padding: '1px 6px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' },
    srOnly: { position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0 },
};

export default FacultyQuestionBankPage;
