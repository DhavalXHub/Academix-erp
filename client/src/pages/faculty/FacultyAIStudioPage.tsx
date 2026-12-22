import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { fetchTeachingCourses, Course } from '@/services/courseService';
import {
    AiDraft, AiDraftQuestion, AiMaterial, AiStatus, DraftExportFormat,
    approveAiDraft, cancelAiDraft, createAiDraft, createAiDraftFromFile, discardAiDraft, getAiDraft, getAiStatus, getMaterialTopics,
    listAiDrafts, listAiMaterials, regenerateAiQuestion, saveAiDraftQuestions, downloadAiDraft,
} from '@/services/aiService';
import Skeleton from '@/components/Skeleton';
import { confirmDialog } from '@/components/ConfirmDialog';
import { quotaLine, validSourcePage, verificationInfo } from '@/utils/aiQuestionMeta';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const PROVIDER_LABEL: Record<string, string> = {
    local: 'GenQuiz fine-tuned model (local, private)',
    groq: 'Groq cloud LLM',
    openai: 'OpenAI cloud LLM',
    demo: 'Demo dataset (no AI, offline)',
};
const STATUS_STYLE: Record<string, React.CSSProperties> = {
    generating: { background: '#eff6ff', color: '#1d4ed8' },
    ready: { background: '#fef3c7', color: '#92400e' },
    failed: { background: '#fee2e2', color: '#b91c1c' },
    approved: { background: '#d1fae5', color: '#047857' },
    discarded: { background: 'var(--page-bg)', color: 'var(--text-muted)' },
};
const STATUS_TEXT: Record<string, string> = {
    generating: 'Generating', ready: 'Needs review', failed: 'Failed', approved: 'Approved', discarded: 'Discarded',
};

const FacultyAIStudioPage: React.FC = () => {
    const { accessToken } = useAuth();
    const token = accessToken || '';
    const [params, setParams] = useSearchParams();

    const [status, setStatus] = useState<AiStatus | null>(null);
    const [statusError, setStatusError] = useState('');
    const [courses, setCourses] = useState<Course[]>([]);
    const [courseId, setCourseId] = useState(params.get('course') || '');
    const [materials, setMaterials] = useState<AiMaterial[] | null>(null);
    const [drafts, setDrafts] = useState<AiDraft[] | null>(null);

    // Generation form
    const [materialId, setMaterialId] = useState('');
    const [sourceMode, setSourceMode] = useState<'material' | 'upload'>('material');
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const [topics, setTopics] = useState<string[]>([]);
    const [topicsLoading, setTopicsLoading] = useState(false);
    const [topic, setTopic] = useState('');
    const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
    const [count, setCount] = useState(5);
    const [countText, setCountText] = useState('5');
    const [provider, setProvider] = useState('');
    const [consent, setConsent] = useState(false);
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const [activeId, setActiveId] = useState<string | null>(params.get('draft'));

    // ── Initial load ────────────────────────────────────────────────────────
    // The AI service sleeps on its free host after a quiet period and needs up to a minute to wake,
    // so while it reports offline keep re-checking for ~2 minutes.
    useEffect(() => {
        if (!token) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let tries = 0;
        const recheck = () => {
            getAiStatus(token)
                .then((s) => {
                    if (cancelled) return;
                    if (s.configured && !s.serviceOnline && tries < 24) {
                        tries += 1;
                        timer = setTimeout(recheck, 5000);
                        return;
                    }
                    setStatus(s);
                    const usable = s.providers.filter((p) => p.available && p.id !== 'demo');
                    const first = usable.find((p) => !p.cloud && !p.slow) || usable.find((p) => p.cloud) || usable[0]
                        || s.providers.find((p) => p.available);
                    setProvider((prev) => prev || first?.id || '');
                })
                .catch(() => { /* keep the last known status */ });
        };
        getAiStatus(token)
            .then((s) => {
                if (cancelled) return;
                if (s.configured && !s.serviceOnline) timer = setTimeout(recheck, 5000);
                setStatus(s);
                // Prefer a fast on-premise model, then a cloud model (still needs explicit consent per
                // generation), and only then a slow CPU-only local model. Demo is never the default.
                const usable = s.providers.filter((p) => p.available && p.id !== 'demo');
                const firstAvailable = usable.find((p) => !p.cloud && !p.slow)
                    || usable.find((p) => p.cloud)
                    || usable[0]
                    || s.providers.find((p) => p.available);
                setProvider((prev) => prev || firstAvailable?.id || '');
            })
            .catch((e) => setStatusError(e.message || 'Could not reach the AI service.'));
        fetchTeachingCourses(token)
            .then((r) => {
                setCourses(r.courses);
                if (r.courses.length === 1) setCourseId((prev) => prev || r.courses[0]._id);
            })
            .catch(() => setCourses([]));
        return () => { cancelled = true; if (timer) clearTimeout(timer); };
    }, [token]);

    const loadCourseData = useCallback(async () => {
        if (!token || !courseId) return;
        setMaterials(null);
        setDrafts(null);
        const [m, d] = await Promise.allSettled([listAiMaterials(token, courseId), listAiDrafts(token, courseId)]);
        setMaterials(m.status === 'fulfilled' ? m.value.materials : []);
        setDrafts(d.status === 'fulfilled' ? d.value.drafts : []);
    }, [token, courseId]);

    useEffect(() => {
        setMaterialId('');
        setTopics([]);
        loadCourseData();
    }, [loadCourseData]);

    useEffect(() => {
        const next: Record<string, string> = {};
        if (courseId) next.course = courseId;
        if (activeId) next.draft = activeId;
        setParams(next, { replace: true });
    }, [courseId, activeId, setParams]);

    const onMaterialChange = async (id: string) => {
        setMaterialId(id);
        setTopics([]);
        if (!id) return;
        setTopicsLoading(true);
        try {
            const r = await getMaterialTopics(token, courseId, id);
            setTopics(r.topics);
        } catch {
            setTopics([]);
        } finally {
            setTopicsLoading(false);
        }
    };

    const selectedProvider = status?.providers.find((p) => p.id === provider);

    const onGenerate = async (e: React.FormEvent) => {
        e.preventDefault();
        setFormError('');
        if (sourceMode === 'material' && !materialId) return setFormError('Select a PDF material.');
        if (sourceMode === 'upload') {
            if (!uploadFile) return setFormError('Choose a PDF file to upload.');
            if (uploadFile.type !== 'application/pdf' && !/\.pdf$/i.test(uploadFile.name)) return setFormError('Only PDF files are accepted.');
            if (uploadFile.size > (status?.maxPdfMb || 20) * 1024 * 1024) return setFormError(`The PDF is larger than ${status?.maxPdfMb || 20} MB.`);
        }
        if (!provider) return setFormError('Select an AI provider.');
        if (selectedProvider?.cloud && !consent) return setFormError('Confirm that this material may be sent to the cloud provider.');
        setSubmitting(true);
        try {
            const common = { courseId, topic: topic.trim(), difficulty, questionCount: count, provider, cloudConsent: consent };
            const { draft } = sourceMode === 'upload' && uploadFile
                ? await createAiDraftFromFile(token, common, uploadFile)
                : await createAiDraft(token, { ...common, materialId });
            setDrafts((prev) => [draft, ...(prev || [])]);
            setActiveId(draft._id);
        } catch (err: any) {
            setFormError(err.message || 'Could not start generation.');
        } finally {
            setSubmitting(false);
        }
    };

    const onDraftChanged = useCallback((d: AiDraft) => {
        setDrafts((prev) => (prev || []).map((x) => (x._id === d._id ? { ...x, status: d.status, questions: d.questions, quiz: d.quiz, error: d.error, generation: d.generation } : x)));
    }, []);

    // ── Render ──────────────────────────────────────────────────────────────
    const unavailable = statusError || (status && (!status.configured || !status.assessmentEnabled));

    return (
        <div style={s.page}>
            <div style={s.headerRow}>
                <div>
                    <h1 style={s.title}>AI Assessment Studio</h1>
                    <p style={s.subtitle}>Upload a PDF or pick a course material, generate MCQs, review every question, then publish the quiz to your students.</p>
                </div>
                {status && (
                    <span role="status" style={{ ...s.pill, ...(status.serviceOnline ? s.pillOk : s.pillWarn) }}>
                        <span aria-hidden style={{ ...s.dot, background: status.serviceOnline ? '#10b981' : '#f59e0b' }} />
                        {status.serviceOnline ? 'AI service online' : 'AI service offline'}
                    </span>
                )}
            </div>

            {!status && !statusError && <Skeleton height={140} borderRadius={12} />}

            {unavailable && (
                <div style={s.notice} role="alert">
                    <strong>AI Assessment Studio is not available.</strong>
                    <p style={{ margin: '6px 0 0' }}>
                        {statusError || (!status?.configured
                            ? 'The GenQuiz AI service has not been configured for this server. Ask an administrator to set GENQUIZ_SERVICE_URL and GENQUIZ_SERVICE_TOKEN.'
                            : 'This feature has been disabled by an administrator.')}
                    </p>
                    <p style={{ margin: '6px 0 0' }}>You can still create quizzes manually from <Link to="/faculty/quizzes">Quiz Management</Link>.</p>
                </div>
            )}

            {status && !unavailable && (
                <>
                    <div style={s.card}>
                        <label htmlFor="ai-course" style={s.label}>Course</label>
                        <select id="ai-course" style={s.select} value={courseId} onChange={(e) => { setCourseId(e.target.value); setActiveId(null); }}>
                            <option value="">— Choose a course you teach —</option>
                            {courses.map((c) => <option key={c._id} value={c._id}>{c.code} — {c.title}</option>)}
                        </select>
                        {!status.serviceOnline && (
                            <p style={s.warnText}>The AI service is starting or not responding. After a quiet period it can take up to a minute to wake; this page reconnects on its own. Existing drafts can still be reviewed.</p>
                        )}
                    </div>

                    {!courseId && <div style={s.empty}>Select a course to start generating questions.</div>}

                    {courseId && (
                        <div className={activeId ? undefined : 'ai-studio-layout'}>
                            {/* ── Generate form ── */}
                            {!activeId && <form style={{ ...s.card, ...s.formCard }} onSubmit={onGenerate} noValidate aria-labelledby="gen-title">
                                <h2 id="gen-title" style={s.h2}>Generate questions</h2>

                                <fieldset style={{ ...s.fieldset, ...s.plainFieldset }}>
                                    <legend style={s.label}>Source PDF</legend>
                                    <div role="radiogroup" style={s.segment}>
                                        {(['material', 'upload'] as const).map((m) => (
                                            <label key={m} style={{ ...s.segmentBtn, ...(sourceMode === m ? s.segmentOn : {}) }}>
                                                <input type="radio" name="ai-source" value={m} checked={sourceMode === m} onChange={() => { setSourceMode(m); setFormError(''); }} style={s.srOnly} />
                                                {m === 'material' ? 'Course material' : 'Upload a PDF'}
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>
                                {sourceMode === 'upload' ? (
                                    <>
                                        <label htmlFor="ai-file" style={s.label}>PDF file <span style={s.optional}>(max {status.maxPdfMb || 20} MB)</span></label>
                                        <input id="ai-file" type="file" accept="application/pdf,.pdf" style={s.input}
                                            onChange={(e) => { setUploadFile(e.target.files?.[0] || null); setFormError(''); }} />
                                        {uploadFile && <p style={s.hint}>{uploadFile.name} · {(uploadFile.size / 1024 / 1024).toFixed(2)} MB. Used only to generate this quiz; it is not added to course materials.</p>}
                                    </>
                                ) : materials === null ? <Skeleton height={40} borderRadius={8} /> : materials.length === 0 ? (
                                    <p style={s.mutedBox}>
                                        This course has no PDF materials yet. Choose <strong>Upload a PDF</strong> above, or add one from the{' '}
                                        <Link to={`/faculty/courses/${courseId}`}>course page</Link>.
                                    </p>
                                ) : (
                                    <select id="ai-material" aria-label="Course material PDF" style={s.select} value={materialId} onChange={(e) => onMaterialChange(e.target.value)}>
                                        <option value="">— Choose a PDF —</option>
                                        {materials.map((m) => (
                                            <option key={m._id} value={m._id}>{m.title}{m.module && m.module !== 'General' ? ` · ${m.module}` : ''}</option>
                                        ))}
                                    </select>
                                )}

                                <label htmlFor="ai-topic" style={s.label}>Topic <span style={s.optional}>(optional)</span></label>
                                <input
                                    id="ai-topic" style={s.input} value={topic} maxLength={200} list="ai-topic-list"
                                    placeholder={topicsLoading ? 'Reading document sections…' : 'e.g. Self-attention'}
                                    onChange={(e) => setTopic(e.target.value)}
                                />
                                <datalist id="ai-topic-list">{topics.map((t) => <option key={t} value={t} />)}</datalist>
                                {topics.length > 0 && <p style={s.hint}>{topics.length} sections detected in this PDF — start typing to pick one.</p>}

                                <div style={s.row2}>
                                    <div>
                                        <label htmlFor="ai-diff" style={s.label}>Difficulty</label>
                                        <select id="ai-diff" style={s.select} value={difficulty} onChange={(e) => setDifficulty(e.target.value as any)}>
                                            <option value="easy">Easy</option>
                                            <option value="medium">Medium</option>
                                            <option value="hard">Hard</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label htmlFor="ai-count" style={s.label}>Questions</label>
                                        <input
                                            id="ai-count" type="number" style={s.input} min={1} max={status.maxQuestions} value={countText}
                                            onChange={(e) => {
                                                const v = e.target.value;
                                                setCountText(v);
                                                const n = parseInt(v, 10);
                                                if (Number.isInteger(n) && n >= 1) setCount(Math.min(status.maxQuestions, n));
                                            }}
                                            onBlur={() => {
                                                const n = parseInt(countText, 10);
                                                const clamped = Math.max(1, Math.min(status.maxQuestions, Number.isInteger(n) ? n : 1));
                                                setCount(clamped);
                                                setCountText(String(clamped));
                                            }}
                                        />
                                    </div>
                                </div>

                                <label htmlFor="ai-provider" style={s.label}>AI provider</label>
                                <select id="ai-provider" style={s.select} value={provider} onChange={(e) => { setProvider(e.target.value); setConsent(false); }}>
                                    {status.providers.map((p) => (
                                        <option key={p.id} value={p.id} disabled={!p.available}>
                                            {PROVIDER_LABEL[p.id] || p.id}{!p.available ? ' — unavailable' : p.slow ? ' — slow on this server (no GPU)' : ''}
                                        </option>
                                    ))}
                                </select>
                                {provider === 'local' && (
                                    <p style={s.hint}>
                                        Runs on the institution's server; nothing leaves it. Can be slow without a GPU
                                        {count > 5 ? `: ${count} questions may take 10 minutes or more on CPU, so start with 3–5.` : '.'}
                                    </p>
                                )}
                                {provider === 'demo' && <p style={s.hint}>Uses prewritten sample questions — not generated from your PDF.</p>}
                                {(() => {
                                    const ql = quotaLine(selectedProvider?.quota);
                                    return ql ? <p role={ql.warn ? 'status' : undefined} style={ql.warn ? s.warnText : s.hint}>{ql.text}</p> : null;
                                })()}
                                {selectedProvider?.cloud && (
                                    <label style={s.consent}>
                                        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                                        <span>I confirm this material may be sent to <strong>{PROVIDER_LABEL[provider]}</strong> ({selectedProvider.model}) for processing.</span>
                                    </label>
                                )}

                                {formError && <p role="alert" style={s.errorText}>{formError}</p>}
                                <button type="submit" style={{ ...s.primaryBtn, width: '100%', marginTop: 16, opacity: submitting ? 0.7 : 1 }} disabled={submitting || (sourceMode === 'material' && !materials?.length)}>
                                    {submitting ? 'Starting…' : 'Generate questions'}
                                </button>
                                <p style={s.hint}>Nothing is shown to students until you review and approve the questions.</p>
                            </form>}

                            {/* ── Drafts + review ── */}
                            <div style={{ minWidth: 0 }}>
                                {activeId ? (
                                    <DraftReview
                                        key={activeId} token={token} draftId={activeId}
                                        onBack={() => { setActiveId(null); loadCourseData(); }}
                                        onChanged={onDraftChanged}
                                        timeoutMin={status?.generationTimeoutMin}
                                    />
                                ) : (
                                    <div style={s.card}>
                                        <h2 style={s.h2}>Question sets</h2>
                                        {drafts === null ? (
                                            <><Skeleton height={56} borderRadius={10} /><div style={{ height: 8 }} /><Skeleton height={56} borderRadius={10} /></>
                                        ) : drafts.length === 0 ? (
                                            <div style={s.emptySmall}>No AI question sets yet for this course. Generate one to get started.</div>
                                        ) : (
                                            <ul style={s.list}>
                                                {drafts.map((d) => (
                                                    <li key={d._id}>
                                                        <button type="button" style={s.draftRow} onClick={() => setActiveId(d._id)}>
                                                            <span style={{ minWidth: 0 }}>
                                                                <span style={s.draftTitle}>{d.params.topic || d.materialTitle}</span>
                                                                <span style={s.draftMeta}>
                                                                    {d.materialTitle} · {d.params.difficulty} · {d.status === 'generating' ? `${d.params.questionCount} requested` : `${d.questions?.length ?? 0} questions`} · {new Date(d.createdAt).toLocaleString()}
                                                                </span>
                                                            </span>
                                                            <span style={{ ...s.badge, ...STATUS_STYLE[d.status] }}>{STATUS_TEXT[d.status]}</span>
                                                        </button>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

const formatElapsed = (sec: number) => {
    const m = Math.floor(sec / 60);
    const r = sec % 60;
    return m ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`;
};

// ─────────────────────────────────────────────────────────────────────────────
// Draft review & approval
// ─────────────────────────────────────────────────────────────────────────────
interface ReviewProps { token: string; draftId: string; onBack: () => void; onChanged: (d: AiDraft) => void; timeoutMin?: number }

const DraftReview: React.FC<ReviewProps> = ({ token, draftId, onBack, onChanged, timeoutMin }) => {
    const [draft, setDraft] = useState<AiDraft | null>(null);
    const [questions, setQuestions] = useState<AiDraftQuestion[]>([]);
    const unverifiedNums = questions.map((q, i) => (verificationInfo(q.verificationStatus, q.origin, q.source?.evidenceMatch)?.needsCheck ? i + 1 : 0)).filter(Boolean);
    const unverifiedCount = unverifiedNums.length;
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [title, setTitle] = useState('');
    const [timeLimit, setTimeLimit] = useState(15);
    const [description, setDescription] = useState('');
    const [reviewed, setReviewed] = useState(false);
    const [publishNow, setPublishNow] = useState(true);
    const [includeKey, setIncludeKey] = useState(true);
    const pollRef = useRef<number | null>(null);
    const [elapsed, setElapsed] = useState(0);
    const approveLockRef = useRef(false);

    const apply = useCallback((d: AiDraft) => {
        setDraft(d);
        setQuestions(d.questions || []);
        setDirty(false);
        onChanged(d);
    }, [onChanged]);

    const load = useCallback(async () => {
        try {
            const { draft: d } = await getAiDraft(token, draftId);
            apply(d);
            if (!title) setTitle(`${(d.params.topic || d.materialTitle || 'Quiz').replace(/\.(pdf|docx?|pptx?|txt|md)$/i, '').replace(/[_]+/g, ' ').trim()} quiz`.slice(0, 150));
            return d;
        } catch (e: any) {
            setError(e.message || 'Could not load the draft.');
            return null;
        }
    }, [token, draftId, apply]); // eslint-disable-line react-hooks/exhaustive-deps

    // Lightweight polling while generation runs (retries transient errors up to 3 times).
    useEffect(() => {
        let cancelled = false;
        let transientErrors = 0;
        const tick = async () => {
            const d = await load();
            if (cancelled) return;
            if (d?.status === 'generating') {
                transientErrors = 0;
                pollRef.current = window.setTimeout(tick, 2500);
            } else if (!d && transientErrors < 3) {
                transientErrors += 1;
                pollRef.current = window.setTimeout(tick, 2500 * transientErrors);
            }
        };
        tick();
        return () => { cancelled = true; if (pollRef.current) window.clearTimeout(pollRef.current); };
    }, [load]);

    // Elapsed time since the job started on the server (survives reloads and navigation).
    const startedAt = draft?.generation?.startedAt || draft?.createdAt;
    useEffect(() => {
        if (draft?.status !== 'generating' || !startedAt) return;
        const start = new Date(startedAt).getTime();
        const update = () => setElapsed(Math.max(0, Math.round((Date.now() - start) / 1000)));
        update();
        const t = window.setInterval(update, 1000);
        return () => window.clearInterval(t);
    }, [draft?.status, startedAt]);

    const stopGeneration = async () => {
        if (!(await confirmDialog({
            title: 'Stop generating?',
            message: 'Nothing will be saved from this run. You can start a new one with fewer questions or another provider.',
            confirmLabel: 'Stop generation',
        }))) return;
        setBusy('cancel');
        setError('');
        try {
            const { draft: d } = await cancelAiDraft(token, draftId);
            apply(d);
        } catch (e: any) {
            setError(e.message || 'Could not stop the generation.');
            await load();
        } finally {
            setBusy(null);
        }
    };

    // Warn before leaving with unsaved edits.
    useEffect(() => {
        if (!dirty) return;
        const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', h);
        return () => window.removeEventListener('beforeunload', h);
    }, [dirty]);

    const update = (i: number, patch: Partial<AiDraftQuestion>) => {
        setQuestions((qs) => qs.map((q, idx) => (idx === i ? { ...q, ...patch, issues: undefined } : q)));
        setDirty(true);
        setNotice('');
    };

    const save = async (): Promise<boolean> => {
        setBusy('save'); setError('');
        try {
            const { draft: d } = await saveAiDraftQuestions(token, draftId, questions);
            apply(d);
            setNotice('Changes saved.');
            return true;
        } catch (e: any) {
            setError(e.message || 'Could not save changes.');
            return false;
        } finally { setBusy(null); }
    };

    // Download as Word/PDF. Unsaved edits are saved first so the file matches the screen.
    const download = async (format: DraftExportFormat) => {
        if (dirty && !(await save())) return;
        setBusy(`download-${format}`); setError(''); setNotice('');
        try {
            const name = await downloadAiDraft(token, draftId, format, includeKey);
            setNotice(`Downloaded ${name}${includeKey ? ' (with answer key)' : ''}.`);
        } catch (e: any) {
            setError(e.message || 'Download failed.');
        } finally { setBusy(null); }
    };

    const remove = (i: number) => {
        confirmDialog({ title: `Remove question ${i + 1}?`, confirmLabel: 'Remove' }).then((ok) => {
            if (!ok) return;
            setQuestions((qs) => qs.filter((_, idx) => idx !== i));
            setDirty(true);
        });
    };

    const addBlank = () => {
        setQuestions((qs) => [...qs, {
            questionId: (crypto as any).randomUUID ? crypto.randomUUID() : String(Date.now()),
            text: '', options: ['', '', '', ''], correctOptionIndex: -1, explanation: '', origin: 'faculty', edited: true,
        }]);
        setDirty(true);
    };

    const regenerate = async (q: AiDraftQuestion) => {
        if (dirty && !(await save())) return;
        setBusy(`regen:${q.questionId}`); setError(''); setNotice('');
        try {
            const { draft: d } = await regenerateAiQuestion(token, draftId, q.questionId);
            apply(d);
            setNotice('Question regenerated — review the new version.');
        } catch (e: any) {
            setError(e.message || 'Regeneration failed.');
        } finally { setBusy(null); }
    };

    const approve = async (e: React.FormEvent) => {
        e.preventDefault();
        if (approveLockRef.current) return;
        setError(''); setNotice('');
        if (dirty && !(await save())) return;
        if (!reviewed) return setError('Tick the confirmation that you have reviewed every question.');
        approveLockRef.current = true;
        try {
            if (unverifiedCount && !(await confirmDialog({
                title: `${unverifiedCount} unverified question${unverifiedCount === 1 ? '' : 's'}`,
                message: `${unverifiedNums.map((n) => `Q${n}`).join(', ')}: the answer key was not checked against the material. Continue only if you have checked ${unverifiedCount === 1 ? 'it' : 'them'} yourself.`,
                confirmLabel: 'I checked them, continue',
            }))) { return; }
            if (publishNow && !(await confirmDialog({
                title: 'Publish this quiz?',
                message: `${title.trim()} (${questions.length} question${questions.length === 1 ? '' : 's'}) goes live now. Students enrolled in the course get a notification and can start it straight away.`,
                confirmLabel: 'Publish', tone: 'primary',
            }))) { return; }
            setBusy('approve');
            await approveAiDraft(token, draftId, { title: title.trim(), description, timeLimitMinutes: timeLimit, confirmReviewed: true, publish: publishNow });
            await load();
        } catch (err: any) {
            setError(err.message || 'Approval failed.');
            await load();
        } finally {
            approveLockRef.current = false;
            setBusy(null);
        }
    };

    const discard = async () => {
        if (!(await confirmDialog({ title: 'Discard this question set?', message: 'It will no longer be listed. Approved quizzes are not affected.', confirmLabel: 'Discard' }))) return;
        setBusy('discard');
        try { await discardAiDraft(token, draftId); onBack(); } catch (e: any) { setError(e.message); setBusy(null); }
    };

    const invalidCount = useMemo(() => questions.filter((q) => clientIssues(q).length || q.issues?.length).length, [questions]);

    if (!draft) {
        return <div style={s.card}>{error ? <p role="alert" style={s.errorText}>{error}</p> : <Skeleton height={220} borderRadius={10} />}<BackBtn onBack={onBack} /></div>;
    }

    const editable = draft.status === 'ready';
    const g = draft.generation;

    return (
        <div style={s.card}>
            <div style={s.reviewHead}>
                <BackBtn onBack={onBack} />
                <span style={{ ...s.badge, ...STATUS_STYLE[draft.status] }}>{STATUS_TEXT[draft.status]}</span>
            </div>
            <h2 style={{ ...s.h2, marginTop: 8 }}>{draft.params.topic || draft.materialTitle}</h2>
            <p style={s.draftMeta}>
                Source: {draft.materialTitle} · {draft.params.difficulty} · provider: {draft.params.provider}
                {g?.model ? ` (${g.model})` : ''}
            </p>

            <div aria-live="polite">
                {draft.status === 'generating' && (
                    <div style={s.progress}>
                        <div style={s.spinner} aria-hidden />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <strong>Generating {draft.params.questionCount} questions…</strong>
                            {!!draft.generation?.delivered && (
                                <span style={{ marginLeft: 8, fontSize: 13 }}>
                                    {draft.generation.delivered} of {draft.params.questionCount} ready
                                    {draft.generation.rounds && draft.generation.rounds > 1 ? ` · batch ${draft.generation.rounds}` : ''}
                                </span>
                            )}
                            <p style={{ margin: '4px 0 0', fontSize: 13 }}>
                                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatElapsed(elapsed)}</span> elapsed
                                {timeoutMin ? ` · stops automatically after ${timeoutMin} min` : ''}.
                                {' '}Questions are generated in small batches so none get cut off; 10 questions can take a few minutes on the free cloud tier. You can leave this page and come back.
                            </p>
                            {draft.params.provider === 'local' && elapsed >= 120 && (
                                <p style={{ margin: '6px 0 0', fontSize: 13 }}>
                                    Taking long? Stop it and try fewer questions (e.g. 3–5), or the cloud provider if this material may be sent outside.
                                </p>
                            )}
                        </div>
                        <button type="button" style={s.dangerBtn} onClick={stopGeneration} disabled={busy === 'cancel'}>
                            {busy === 'cancel' ? 'Stopping…' : 'Stop generation'}
                        </button>
                    </div>
                )}
                {draft.status === 'failed' && (
                    <div style={s.notice} role="alert">
                        <strong>{draft.error?.startsWith('Stopped by you') ? 'Generation stopped.' : 'Generation failed.'}</strong>
                        <p style={{ margin: '6px 0 0' }}>{draft.error}</p>
                    </div>
                )}
                {draft.status === 'approved' && (
                    <div style={s.success}>
                        {draft.quiz?.isActive ? (
                            <>
                                <strong>Published{draft.quiz ? `: “${draft.quiz.title}”` : ''}.</strong>
                                <p style={{ margin: '6px 0 0' }}>
                                    Enrolled students have been notified and can attempt it now. Open{' '}
                                    <Link to={`/faculty/quizzes?course=${typeof draft.course === 'object' ? draft.course._id : draft.course}`}>Quiz Management</Link>
                                    {draft.quiz?._id ? <> or view <Link to={`/faculty/quizzes/${draft.quiz._id}/attempts`}>live quiz results</Link></> : null}.
                                </p>
                            </>
                        ) : (
                            <>
                                <strong>Approved and saved as an unpublished quiz{draft.quiz ? `: “${draft.quiz.title}”` : ''}.</strong>
                                <p style={{ margin: '6px 0 0' }}>
                                    Students cannot see it yet. Publish it from{' '}
                                    <Link to={`/faculty/quizzes?course=${typeof draft.course === 'object' ? draft.course._id : draft.course}`}>Quiz Management</Link> when you are ready.
                                </p>
                            </>
                        )}
                    </div>
                )}
                {notice && <p style={s.okText}>{notice}</p>}
                {error && <p role="alert" style={s.errorText}>{error}</p>}
            </div>

            {g && draft.status !== 'generating' && draft.status !== 'failed' && (
                <dl style={s.stats}>
                    <div style={s.statItem}><dt style={s.statTerm}>Delivered</dt><dd style={s.statVal}>{g.delivered ?? questions.length} / {g.requested ?? draft.params.questionCount}</dd></div>
                    <div style={s.statItem}><dt style={s.statTerm}>Time</dt><dd style={s.statVal}>{g.durationSeconds != null ? `${g.durationSeconds.toFixed(1)} s` : '—'}</dd></div>
                    <div style={s.statItem}><dt style={s.statTerm}>With page reference</dt><dd style={s.statVal}>{questions.filter((q) => validSourcePage(q.source?.page) != null).length} / {questions.length}</dd></div>
                    <div style={s.statItem}><dt style={s.statTerm}>Unverified</dt><dd style={{ ...s.statVal, ...(unverifiedCount ? { color: '#92400e' } : {}) }}>{unverifiedCount} / {questions.length}</dd></div>
                    <div style={s.statItem}><dt style={s.statTerm}>Duplicates removed</dt><dd style={s.statVal}>{g.duplicates ?? 0}</dd></div>
                </dl>
            )}
            {editable && questions.length < draft.params.questionCount && (
                <p role="status" style={s.partialWarn}>
                    Partial delivery: {questions.length} of {draft.params.questionCount} requested questions are ready.
                    {g?.notes?.find((n) => /rate limit|Top-up stopped/i.test(n))
                        ? ` ${g.notes.find((n) => /rate limit|Top-up stopped/i.test(n))}`
                        : ' You can review and approve these, or add more questions manually.'}
                </p>
            )}
            {g?.notes?.length ? (
                <ul style={s.notes}>{g.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            ) : null}

            {questions.length > 0 && (
                <ol style={s.qList}>
                    {questions.map((q, i) => (
                        <QuestionEditor
                            key={q.questionId} q={q} index={i} editable={editable}
                            busy={busy} onChange={(p) => update(i, p)} onRemove={() => remove(i)} onRegenerate={() => regenerate(q)}
                        />
                    ))}
                </ol>
            )}

            {questions.length > 0 && (draft.status === 'ready' || draft.status === 'approved') && (
                <div style={s.downloadBar} role="group" aria-label="Download question set">
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-main)' }}>Download</span>
                    <label style={s.downloadCheck}>
                        <input type="checkbox" checked={includeKey} onChange={(e) => setIncludeKey(e.target.checked)} />
                        Include answer key
                    </label>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
                        <button type="button" style={s.secondaryBtn} onClick={() => download('docx')} disabled={!!busy}>
                            {busy === 'download-docx' ? 'Preparing…' : 'Word (.docx)'}
                        </button>
                        <button type="button" style={s.secondaryBtn} onClick={() => download('pdf')} disabled={!!busy}>
                            {busy === 'download-pdf' ? 'Preparing…' : 'PDF'}
                        </button>
                    </div>
                </div>
            )}

            {editable && (
                <>
                    <div style={s.toolbar}>
                        <button type="button" style={s.secondaryBtn} onClick={addBlank}>+ Add question</button>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <button type="button" style={s.dangerBtn} onClick={discard} disabled={!!busy}>Discard set</button>
                            <button type="button" style={s.secondaryBtn} onClick={save} disabled={!dirty || !!busy}>
                                {busy === 'save' ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
                            </button>
                        </div>
                    </div>

                    <form style={s.approveBox} onSubmit={approve} aria-labelledby="approve-title">
                        <h3 id="approve-title" style={{ margin: '0 0 12px', fontSize: 16, color: 'var(--text-main)' }}>Approve &amp; publish</h3>
                        {unverifiedCount > 0 && (
                            <p role="status" style={{ ...s.verifyWarn, margin: '0 0 12px' }}>
                                {unverifiedCount} of {questions.length} question{questions.length === 1 ? '' : 's'} {unverifiedCount === 1 ? 'is' : 'are'} unverified ({unverifiedNums.map((n) => `Q${n}`).join(', ')}). Check {unverifiedCount === 1 ? 'it' : 'them'} against the material before approving.
                            </p>
                        )}
                        <div style={s.row2}>
                            <div>
                                <label htmlFor="q-title" style={s.label}>Quiz title</label>
                                <input id="q-title" style={s.input} value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} required />
                            </div>
                            <div>
                                <label htmlFor="q-time" style={s.label}>Time limit (minutes)</label>
                                <input id="q-time" type="number" min={1} max={300} style={s.input} value={timeLimit}
                                    onChange={(e) => setTimeLimit(Math.max(1, Math.min(300, Number(e.target.value) || 1)))} />
                            </div>
                        </div>
                        <label htmlFor="q-desc" style={s.label}>Description <span style={s.optional}>(optional)</span></label>
                        <textarea id="q-desc" style={{ ...s.input, minHeight: 60 }} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
                        <label style={s.consent}>
                            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
                            <span>I have reviewed every question, its options and the answer key.</span>
                        </label>
                        <fieldset style={{ ...s.fieldset, marginTop: 12 }}>
                            <legend style={s.label}>After approval</legend>
                            <label style={s.consent}>
                                <input type="radio" name="publish-mode" checked={publishNow} onChange={() => setPublishNow(true)} />
                                <span><strong>Publish now</strong> — enrolled students are notified and can attempt it immediately.</span>
                            </label>
                            <label style={s.consent}>
                                <input type="radio" name="publish-mode" checked={!publishNow} onChange={() => setPublishNow(false)} />
                                <span><strong>Save as draft</strong> — publish later from Quiz Management.</span>
                            </label>
                        </fieldset>
                        {invalidCount > 0 && <p style={s.errorText}>{invalidCount} question(s) need fixing before approval.</p>}
                        <button type="submit" style={{ ...s.primaryBtn, marginTop: 12 }} disabled={!!busy || invalidCount > 0 || questions.length === 0}>
                            {busy === 'approve' ? (publishNow ? 'Publishing…' : 'Saving…') : `${publishNow ? 'Approve & publish' : 'Approve & save'} ${questions.length} question${questions.length === 1 ? '' : 's'}`}
                        </button>
                    </form>
                </>
            )}
        </div>
    );
};

const clientIssues = (q: AiDraftQuestion): string[] => {
    const issues: string[] = [];
    if (q.text.trim().length < 8) issues.push('Question text is too short.');
    const opts = q.options.map((o) => o.trim());
    if (opts.length < 2) issues.push('Add at least two options.');
    if (opts.some((o) => !o)) issues.push('Options cannot be empty.');
    if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) issues.push('Options must be distinct.');
    if (q.correctOptionIndex < 0 || q.correctOptionIndex >= opts.length) issues.push('Select the correct answer.');
    return issues;
};

interface QEProps {
    q: AiDraftQuestion; index: number; editable: boolean; busy: string | null;
    onChange: (p: Partial<AiDraftQuestion>) => void; onRemove: () => void; onRegenerate: () => void;
}

const QuestionEditor: React.FC<QEProps> = ({ q, index, editable, busy, onChange, onRemove, onRegenerate }) => {
    const issues = Array.from(new Set([...(q.issues || []), ...clientIssues(q)]));
    const regenBusy = busy === `regen:${q.questionId}`;
    const name = `correct-${q.questionId}`;
    const page = validSourcePage(q.source?.page);
    const vinfo = verificationInfo(q.verificationStatus, q.origin, q.source?.evidenceMatch);
    const vnotes = (q.verificationNotes || []).filter((n) => /evidence quote|page/i.test(n)).slice(0, 2);
    return (
        <li style={{ ...s.qCard, borderColor: issues.length ? '#fca5a5' : 'var(--border-color)', opacity: regenBusy ? 0.6 : 1 }}>
            <div style={s.qHead}>
                <span style={s.qNum}>Q{index + 1}</span>
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {q.origin === 'faculty' ? <span style={s.tag}>Written by you</span> : q.edited ? <span style={s.tag}>AI · edited</span> : <span style={s.tagAi}>AI generated</span>}
                    {page != null && <span style={s.tag} title={q.source?.section || undefined}>p. {page}{q.source?.section ? ` · ${q.source.section.slice(0, 40)}` : ''}</span>}
                    {vinfo && <span style={vinfo.tone === 'warn' ? s.tagWarn : vinfo.tone === 'ok' ? s.tagOk : s.tag} title={vinfo.detail}>{vinfo.tone === 'warn' ? '' : ''}{vinfo.label}</span>}
                </span>
            </div>
            {vinfo?.needsCheck && <p style={s.verifyWarn}>{vinfo.detail}</p>}
            {vnotes.length > 0 && !q.edited && <p style={s.hint}>{vnotes.join(' ')}</p>}

            {editable ? (
                <>
                    <label htmlFor={`qt-${q.questionId}`} style={s.srOnly}>Question {index + 1} text</label>
                    <textarea id={`qt-${q.questionId}`} style={{ ...s.input, minHeight: 56, fontWeight: 600 }} value={q.text} maxLength={1000}
                        onChange={(e) => onChange({ text: e.target.value, edited: true })} />
                </>
            ) : <p style={s.qText}>{q.text}</p>}

            <fieldset style={s.fieldset}>
                <legend style={s.srOnly}>Options for question {index + 1}; choose the correct answer</legend>
                {q.options.map((opt, oi) => (
                    <div key={oi} style={{ ...s.optRow, ...(q.correctOptionIndex === oi ? s.optCorrect : {}) }}>
                        <input
                            type="radio" name={name} id={`${name}-${oi}`} checked={q.correctOptionIndex === oi} disabled={!editable}
                            onChange={() => onChange({ correctOptionIndex: oi, edited: true })}
                            aria-label={`Mark option ${LETTERS[oi]} as correct`}
                        />
                        <span style={s.optLetter}>{LETTERS[oi]}</span>
                        {editable ? (
                            <input style={{ ...s.input, margin: 0 }} value={opt} maxLength={500} aria-label={`Option ${LETTERS[oi]}`}
                                onChange={(e) => onChange({ options: q.options.map((o, k) => (k === oi ? e.target.value : o)), edited: true })} />
                        ) : <span style={{ fontSize: 14 }}>{opt}</span>}
                        {q.correctOptionIndex === oi && <span style={s.correctLabel}>Correct</span>}
                    </div>
                ))}
            </fieldset>

            {(q.explanation || editable) && (
                <details style={s.details}>
                    <summary style={s.summary}>Explanation{q.source?.evidence ? ' & source evidence' : ''}</summary>
                    {editable ? (
                        <textarea style={{ ...s.input, minHeight: 50 }} aria-label="Explanation" value={q.explanation || ''} maxLength={2000}
                            onChange={(e) => onChange({ explanation: e.target.value })} />
                    ) : <p style={s.explain}>{q.explanation}</p>}
                    {q.source?.evidence && (
                        <blockquote style={s.evidence}>
                            “{q.source.evidence}”
                            <footer style={{ marginTop: 4, fontStyle: 'normal' }}>
                                — {q.source.document || 'source'}{page != null ? `, page ${page}` : ''}. Verify that the evidence supports the marked answer.
                            </footer>
                        </blockquote>
                    )}
                </details>
            )}

            {issues.length > 0 && <ul style={s.issueList} role="alert">{issues.map((x) => <li key={x}>{x}</li>)}</ul>}

            {editable && (
                <div style={s.qActions}>
                    {q.origin !== 'faculty' && (
                        <button type="button" style={s.linkBtn} onClick={onRegenerate} disabled={!!busy}>
                            {regenBusy ? 'Regenerating…' : '↻ Regenerate'}
                        </button>
                    )}
                    <button type="button" style={{ ...s.linkBtn, color: '#dc2626' }} onClick={onRemove} disabled={!!busy}>Remove</button>
                </div>
            )}
        </li>
    );
};

const BackBtn: React.FC<{ onBack: () => void }> = ({ onBack }) => (
    <button type="button" style={s.linkBtn} onClick={onBack}>← All question sets</button>
);

const s: Record<string, React.CSSProperties> = {
    page: { padding: 'clamp(1rem, 3vw, 2rem)', maxWidth: 1200, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    headerRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', marginBottom: 24 },
    title: { fontSize: 26, fontWeight: 700, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '4px 0 0', maxWidth: 640 },
    pill: { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 12px', borderRadius: 99, fontSize: 12, fontWeight: 700 },
    pillOk: { background: '#ecfdf5', color: '#047857' },
    pillWarn: { background: '#fffbeb', color: '#92400e' },
    dot: { width: 8, height: 8, borderRadius: 99, display: 'inline-block' },
    card: { padding: 20, background: 'var(--card-bg)', borderRadius: 12, border: '1px solid var(--border-color)', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', marginBottom: 20 },
    formCard: { alignSelf: 'start' },
    h2: { margin: '0 0 12px', fontSize: 18, fontWeight: 700, color: 'var(--text-main)' },
    label: { display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-main)', margin: '14px 0 6px' },
    optional: { fontWeight: 500, color: 'var(--text-muted)' },
    select: { padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 14, background: 'var(--card-bg)', color: 'var(--text-main)', width: '100%' },
    input: { padding: '9px 12px', borderRadius: 8, border: '1px solid var(--border-color)', fontSize: 14, background: 'var(--card-bg)', color: 'var(--text-main)', width: '100%', boxSizing: 'border-box', fontFamily: 'inherit' },
    row2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 },
    hint: { fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 0', lineHeight: 1.5 },
    consent: { display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13, color: 'var(--text-main)', marginTop: 12, padding: 10, borderRadius: 8, background: 'var(--page-bg)', border: '1px solid var(--border-color)', lineHeight: 1.5, cursor: 'pointer' },
    primaryBtn: { padding: '10px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' },
    downloadBar: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 16, padding: '10px 12px', border: '1px solid var(--border-color)', borderRadius: 10, background: 'var(--card-bg)' },
    downloadCheck: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--text-main)', cursor: 'pointer' },
    secondaryBtn: { padding: '8px 14px', background: 'var(--card-bg)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    dangerBtn: { padding: '8px 14px', background: 'var(--card-bg)', color: '#ef4444', border: '1px solid #fecaca', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    linkBtn: { background: 'none', border: 'none', padding: '4px 0', color: 'var(--primary)', fontSize: 13, fontWeight: 600, cursor: 'pointer' },
    empty: { padding: '3rem', textAlign: 'center', color: 'var(--text-muted)', background: 'var(--page-bg)', borderRadius: 12, border: '1px dashed var(--border-color)' },
    emptySmall: { padding: '2rem 1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: 14, background: 'var(--page-bg)', borderRadius: 10, border: '1px dashed var(--border-color)' },
    mutedBox: { fontSize: 13, color: 'var(--text-muted)', padding: 12, borderRadius: 8, background: 'var(--page-bg)', margin: 0 },
    notice: { padding: 14, borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: 14, margin: '12px 0' },
    success: { padding: 14, borderRadius: 10, background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46', fontSize: 14, margin: '12px 0' },
    progress: { display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', padding: 16, borderRadius: 10, background: 'var(--active-menu-bg)', color: 'var(--text-main)', margin: '12px 0' },
    spinner: { width: 24, height: 24, flexShrink: 0, borderRadius: '50%', border: '3px solid rgba(var(--primary-rgb),0.25)', borderTopColor: 'var(--primary)', animation: 'spin 0.9s linear infinite' },
    warnText: { fontSize: 13, color: '#92400e', margin: '10px 0 0' },
    errorText: { fontSize: 13, color: '#dc2626', margin: '10px 0 0', fontWeight: 500 },
    okText: { fontSize: 13, color: '#047857', margin: '10px 0 0', fontWeight: 500 },
    list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 },
    draftRow: { width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 10, border: '1px solid var(--border-color)', background: 'var(--card-bg)', cursor: 'pointer', textAlign: 'left' },
    draftTitle: { display: 'block', fontWeight: 600, fontSize: 14, color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    draftMeta: { display: 'block', fontSize: 12, color: 'var(--text-muted)', marginTop: 2 },
    badge: { padding: '4px 10px', fontSize: 12, fontWeight: 700, borderRadius: 99, whiteSpace: 'nowrap' },
    reviewHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
    stats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 10, margin: '14px 0', fontSize: 12, color: 'var(--text-muted)' },
    statItem: { padding: '8px 10px', borderRadius: 8, background: 'var(--page-bg)', border: '1px solid var(--border-color)' },
    statTerm: { fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', margin: 0 },
    statVal: { fontSize: 14, fontWeight: 700, color: 'var(--text-main)', margin: '2px 0 0', fontVariantNumeric: 'tabular-nums' },
    partialWarn: { margin: '0 0 12px', padding: '10px 12px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: 13, lineHeight: 1.5 },
    notes: { fontSize: 12, color: 'var(--text-muted)', margin: '0 0 12px', paddingLeft: 18 },
    qList: { listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'flex', flexDirection: 'column', gap: 14 },
    qCard: { padding: 16, borderRadius: 10, border: '1px solid var(--border-color)', background: 'var(--card-bg)' },
    qHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' },
    qNum: { fontWeight: 800, fontSize: 13, color: 'var(--primary)' },
    qText: { fontWeight: 600, fontSize: 15, color: 'var(--text-main)', margin: '0 0 8px' },
    tag: { padding: '2px 8px', fontSize: 11, fontWeight: 600, borderRadius: 6, background: 'var(--page-bg)', color: 'var(--text-muted)', border: '1px solid var(--border-color)' },
    tagWarn: { padding: '2px 8px', fontSize: 11, fontWeight: 700, borderRadius: 6, background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' },
    tagOk: { padding: '2px 8px', fontSize: 11, fontWeight: 600, borderRadius: 6, background: '#d1fae5', color: '#047857' },
    verifyWarn: { margin: '8px 0 0', padding: '8px 10px', fontSize: 12, lineHeight: 1.5, borderRadius: 8, background: '#fffbeb', color: '#92400e', border: '1px solid #fde68a' },
    tagAi: { padding: '2px 8px', fontSize: 11, fontWeight: 600, borderRadius: 6, background: 'var(--active-menu-bg)', color: 'var(--primary)' },
    fieldset: { border: 'none', padding: 0, margin: '10px 0 0', display: 'flex', flexDirection: 'column', gap: 6 },
    optRow: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 8, border: '1px solid transparent' },
    optCorrect: { background: '#ecfdf5', borderColor: '#a7f3d0' },
    optLetter: { fontWeight: 700, fontSize: 13, width: 16, color: 'var(--text-muted)' },
    correctLabel: { fontSize: 11, fontWeight: 700, color: '#047857', whiteSpace: 'nowrap' },
    details: { marginTop: 10, fontSize: 13 },
    summary: { cursor: 'pointer', color: 'var(--text-muted)', fontWeight: 600 },
    explain: { margin: '8px 0 0', color: 'var(--text-main)', lineHeight: 1.6 },
    evidence: { margin: '8px 0 0', padding: '8px 12px', borderLeft: '3px solid var(--primary-light)', background: 'var(--page-bg)', color: 'var(--text-muted)', fontStyle: 'italic', fontSize: 12, lineHeight: 1.6 },
    issueList: { margin: '10px 0 0', paddingLeft: 18, color: '#dc2626', fontSize: 12 },
    qActions: { display: 'flex', gap: 16, justifyContent: 'flex-end', marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-color)' },
    toolbar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 16 },
    plainFieldset: { border: 'none', padding: 0, margin: 0, minWidth: 0 },
    segment: { display: 'flex', gap: 4, padding: 4, borderRadius: 10, background: 'var(--page-bg)', border: '1px solid var(--border-color)' },
    segmentBtn: { flex: 1, textAlign: 'center', padding: '8px 10px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', color: 'var(--text-muted)' },
    segmentOn: { background: 'var(--card-bg)', color: 'var(--primary)', boxShadow: '0 1px 3px rgba(0,0,0,0.08)' },
    approveBox: { marginTop: 20, padding: 16, borderRadius: 10, background: 'var(--page-bg)', border: '1px solid var(--border-color)' },
    srOnly: { position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0 },
};

export default FacultyAIStudioPage;
