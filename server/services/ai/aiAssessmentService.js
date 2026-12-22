/**
 * aiAssessmentService.js — AI Assessment Studio + AI Tutor business logic.
 *
 * Flow: faculty selects an owned course + PDF material → Express indexes it in GenQuiz
 * → generation runs as a background job (draft.status = 'generating') polled by the UI
 * → faculty edits / removes / regenerates questions → approval validates every question
 * and creates an UNPUBLISHED Quiz through the existing quizService → faculty publishes
 * via the existing quiz workflow.
 */
const mongoose = require('mongoose');
const Course = require('../../models/Course');
const CourseMaterial = require('../../models/CourseMaterial');
const Enrollment = require('../../models/Enrollment');
const AIQuizDraft = require('../../models/AIQuizDraft');
const AIMaterialIndex = require('../../models/AIMaterialIndex');
const quizService = require('../quizService');
const ApiError = require('../../utils/ApiError');
const { getAiConfig, isCloudProvider } = require('../../config/aiConfig');
const genquiz = require('./genquizClient');
const { fetchMaterialPdf, assertPdf, isPdfMaterial } = require('./materialSource');
const quizExport = require('./quizExport');
const mapper = require('./questionMapper');

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));

// ── Authorization helpers ─────────────────────────────────────────────────────
const assertFacultyOwnsCourse = async (userId, courseId) => {
    if (!isId(courseId)) throw ApiError.badRequest('Invalid course id.');
    const course = await Course.findById(courseId).select('title code primaryFaculty');
    if (!course) throw ApiError.notFound('Course not found.');
    if (!course.primaryFaculty || course.primaryFaculty.toString() !== String(userId)) {
        throw ApiError.forbidden('You can only use AI tools for courses you teach.');
    }
    return course;
};

const assertCanAccessCourse = async (user, courseId) => {
    if (!isId(courseId)) throw ApiError.badRequest('Invalid course id.');
    if (user.role === 'faculty') return assertFacultyOwnsCourse(user.id, courseId);
    if (user.role === 'student') {
        const enrolled = await Enrollment.exists({ student: user.id, course: courseId, status: 'enrolled' });
        if (!enrolled) throw ApiError.forbidden('You must be enrolled in this course.');
        const course = await Course.findById(courseId).select('title code');
        if (!course) throw ApiError.notFound('Course not found.');
        return course;
    }
    throw ApiError.forbidden('Not permitted.');
};

const loadOwnedDraft = async (userId, draftId) => {
    if (!isId(draftId)) throw ApiError.badRequest('Invalid draft id.');
    const draft = await AIQuizDraft.findById(draftId);
    if (!draft) throw ApiError.notFound('AI draft not found.');
    if (draft.faculty.toString() !== String(userId)) throw ApiError.forbidden('This draft belongs to another faculty member.');
    return draft;
};

const assertFlag = (flag) => {
    const cfg = getAiConfig();
    if (!cfg.configured) throw new ApiError(503, 'AI features are not configured on this server.', 'AI_DISABLED');
    if (!cfg[flag]) throw new ApiError(403, 'This AI feature is disabled.', 'AI_FEATURE_DISABLED');
    return cfg;
};

const assertProviderAllowed = (cfg, provider, cloudConsent) => {
    if (!cfg.providers.includes(provider)) {
        throw ApiError.badRequest(`Provider "${provider}" is not enabled. Allowed: ${cfg.providers.join(', ')}.`, 'AI_PROVIDER');
    }
    if (isCloudProvider(provider)) {
        if (!cfg.allowCloud) throw ApiError.badRequest('Cloud inference is disabled by the institution. Use the local model.', 'AI_CLOUD_DISABLED');
        if (cloudConsent !== true) {
            throw ApiError.badRequest('Confirm that this material may be sent to a cloud AI provider.', 'AI_CLOUD_CONSENT_REQUIRED');
        }
    }
};

// ── Status ────────────────────────────────────────────────────────────────────
const getStatus = async () => {
    const cfg = getAiConfig();
    const base = {
        configured: cfg.configured,
        assessmentEnabled: cfg.assessmentEnabled,
        tutorEnabled: cfg.tutorEnabled,
        allowCloud: cfg.allowCloud,
        maxQuestions: cfg.maxQuestions,
        maxPdfMb: Math.round(cfg.maxPdfBytes / (1024 * 1024)),
        generationTimeoutMin: Math.round(cfg.generationTimeoutMs / 60000),
        serviceOnline: false,
        providers: [],
    };
    if (!cfg.configured) return base;
    try {
        const { providers } = await genquiz.providers();
        base.serviceOnline = true;
        base.providers = cfg.providers
            .filter((p) => providers[p])
            .map((p) => ({
                id: p,
                available: !!providers[p].available && (!isCloudProvider(p) || cfg.allowCloud),
                cloud: !!providers[p].cloud,
                model: providers[p].model || null,
                slow: p === 'local' && !cfg.localAccelerated,
                quota: providers[p].quota || null,
            }));
    } catch (_) {
        base.serviceOnline = false;
    }
    return base;
};

// ── Materials ─────────────────────────────────────────────────────────────────
const listPdfMaterials = async (user, courseId) => {
    await assertCanAccessCourse(user, courseId);
    const filter = { course: courseId };
    if (user.role === 'student') filter.isVisible = true;
    const materials = await CourseMaterial.find(filter)
        .select('title fileName fileUrl mimeType isExternalLink module isVisible fileSize uploadedAt')
        .sort({ uploadedAt: -1 })
        .lean();
    const indexed = await AIMaterialIndex.find({ course: courseId }).select('material pageCount topics').lean();
    const byMaterial = new Map(indexed.map((i) => [i.material.toString(), i]));
    return materials.filter(isPdfMaterial).map((m) => ({
        _id: m._id,
        title: m.title,
        fileName: m.fileName,
        module: m.module,
        fileSize: m.fileSize,
        isVisible: m.isVisible,
        indexed: byMaterial.has(m._id.toString()),
        pageCount: byMaterial.get(m._id.toString())?.pageCount || null,
        topics: byMaterial.get(m._id.toString())?.topics || [],
    }));
};

/** Index a material in GenQuiz (idempotent; GenQuiz de-duplicates by SHA-256). */
const ensureMaterialIndexed = async (material, force = false) => {
    if (!force) {
        const existing = await AIMaterialIndex.findOne({ material: material._id });
        if (existing && existing.sourceUrl === material.fileUrl) return existing;
    }
    const pdf = await fetchMaterialPdf(material);
    const doc = await genquiz.uploadPdf(pdf, material.fileName || `${material.title}.pdf`);
    if (!doc?.document_id || !doc.is_valid) {
        throw ApiError.badRequest('This PDF has no extractable text (scanned PDFs are not supported).', 'AI_PDF_NO_TEXT');
    }
    const topics = (doc.topics || []).map((t) => t.heading || t.section).filter(Boolean).slice(0, 40);
    return AIMaterialIndex.findOneAndUpdate(
        { material: material._id },
        {
            material: material._id,
            course: material.course,
            sourceUrl: material.fileUrl,
            genquizDocumentId: doc.document_id,
            pageCount: doc.page_count || 0,
            topics,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
};

// Render free-tier (ephemeral disk) restarts clear GenQuiz's uploaded PDFs while MongoDB keeps
// the cached document id; detect that 404 so callers can re-upload transparently once.
const isDocMissingError = (err) => err?.statusCode === 404 && /not indexed|document.*not found/i.test(String(err.message || ''));

const getMaterialTopics = async (userId, courseId, materialId) => {
    await assertFacultyOwnsCourse(userId, courseId);
    const material = await findCourseMaterial(courseId, materialId);
    const idx = await ensureMaterialIndexed(material);
    return { materialId: material._id, pageCount: idx.pageCount, topics: idx.topics };
};

const findCourseMaterial = async (courseId, materialId) => {
    if (!isId(materialId)) throw ApiError.badRequest('Invalid material id.');
    const material = await CourseMaterial.findOne({ _id: materialId, course: courseId });
    if (!material) throw ApiError.notFound('Material not found in this course.');
    return material;
};

// ── Generation ────────────────────────────────────────────────────────────────
const parseParams = (body, cfg) => {
    const topic = String(body.topic || '').trim().slice(0, 200);
    const difficulty = String(body.difficulty || 'medium').toLowerCase();
    const questionCount = Number(body.questionCount ?? 5);
    const provider = String(body.provider || '').toLowerCase();
    if (!DIFFICULTIES.includes(difficulty)) throw ApiError.badRequest('Difficulty must be easy, medium or hard.');
    if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > cfg.maxQuestions) {
        throw ApiError.badRequest(`Question count must be between 1 and ${cfg.maxQuestions}.`);
    }
    if (!provider) throw ApiError.badRequest('Choose an AI provider.');
    const cloudConsent = body.cloudConsent === true || body.cloudConsent === 'true';
    assertProviderAllowed(cfg, provider, cloudConsent);
    return { topic, difficulty, questionCount, provider, cloudConsent };
};

const buildGenerationPayload = (documentId, params, count) => ({
    document_id: documentId,
    question_count: count,
    difficulty: params.difficulty,
    question_types: ['MCQ'],
    provider: params.provider,
    ...(params.topic ? { topic: params.topic } : {}),
});

/**
 * Check each question's evidence quote against the PDF text held by GenQuiz (no LLM call).
 * A quote that is not in the PDF makes the question "unverified"; a quote found on a
 * different page than cited corrects the page. Mutates `questions`; returns draft notes.
 * Never throws: if the check is unavailable the questions keep GenQuiz's own status.
 */
const applyEvidenceCheck = async (documentId, questions) => {
    if (!documentId || !questions.length) return [];
    let results;
    try {
        ({ results } = await genquiz.checkEvidence(documentId, questions.map((q) => ({
            evidence: q.source?.evidence || null,
            page: q.source?.page ?? null,
        }))));
    } catch (err) {
        return [`Evidence check unavailable (${err?.isOperational ? err.message : 'error'}); review the quotes manually.`.slice(0, 300)];
    }
    if (!Array.isArray(results) || results.length !== questions.length) return ['Evidence check returned an unexpected result; review the quotes manually.'];
    let notFound = 0;
    let corrected = 0;
    questions.forEach((q, i) => {
        const r = results[i] || {};
        q.source = { ...(q.source || {}), evidenceMatch: ['exact', 'close', 'not_found', 'missing'].includes(r.match) ? r.match : null };
        const notes = Array.isArray(q.verificationNotes) ? q.verificationNotes : [];
        const foundPage = Array.isArray(r.pages) ? r.pages.map(mapper.toSourcePage).find((p) => p != null) : null;
        if (r.match === 'not_found') {
            notFound += 1;
            q.verificationStatus = 'unverified';
            notes.unshift('The evidence quote was not found in the PDF.');
        } else if ((r.match === 'exact' || r.match === 'close') && foundPage != null && r.page_ok !== true) {
            const before = q.source.page;
            q.source.page = foundPage;
            corrected += 1;
            notes.unshift(before != null ? `Cited page ${before} corrected to page ${foundPage}, where the quote appears.` : `Page ${foundPage} added from where the quote appears.`);
        }
        q.verificationNotes = notes.slice(0, 5);
    });
    return [
        ...(notFound ? [`Evidence check: ${notFound} quote${notFound === 1 ? ' was' : 's were'} not found in the PDF (marked Unverified).`] : []),
        ...(corrected ? [`Evidence check: ${corrected} page reference${corrected === 1 ? '' : 's'} corrected to where the quote appears.`] : []),
    ];
};

/** Model GenQuiz reported for the most recent generation (sizes the next run's first round). */
let lastGenerationModel = null;

/** In-flight generations in this process, so faculty can stop them. draftId → AbortController */
const runningJobs = new Map();

/** Run generation for an existing draft (background). Never throws. */
const runGeneration = async (draftId, pdfBuffer, filename) => {
    const cfg = getAiConfig();
    const draft = await AIQuizDraft.findById(draftId);
    if (!draft) return;
    const controller = new AbortController();
    runningJobs.set(String(draftId), controller);
    try {
        // A free-tier GenQuiz host may be asleep: wake it first so the real calls do not time out.
        try {
            await genquiz.wake();
        } catch (_) {
            throw new ApiError(503, 'The AI service did not respond. It may still be starting up: wait a minute and try again.', 'AI_UNAVAILABLE');
        }
        let documentId = draft.genquizDocumentId;
        if (!documentId) {
            if (pdfBuffer) {
                const doc = await genquiz.uploadPdf(pdfBuffer, filename);
                if (!doc?.is_valid) throw ApiError.badRequest('This PDF has no extractable text.');
                documentId = doc.document_id;
            } else {
                const material = await CourseMaterial.findById(draft.material);
                if (!material) throw ApiError.notFound('Material no longer exists.');
                documentId = (await ensureMaterialIndexed(material)).genquizDocumentId;
            }
            draft.genquizDocumentId = documentId;
        }

        // Round 1 asks for up to `batch` questions (10 by default: one call on a fast model), then
        // GenQuiz's own "continue" tops up `batch` at a time (it keeps existing questions, excludes
        // them from the prompt and targets uncovered sections). If GenQuiz reports a model with a
        // low output-token cap, top-ups shrink to cfg.cappedModelBatchSize to avoid truncated replies.
        // Stops when the requested count is reached, a round adds nothing twice, or time runs out.
        const requested = draft.params.questionCount;
        // Small rounds only help a model with a low output-token cap. Unless the last model GenQuiz
        // reported was such a model, ask for every question in one call, whatever
        // AI_GENERATION_BATCH_SIZE says (an old deployment may still set it to 3).
        const cappedLast = cfg.cappedModelPattern?.test(lastGenerationModel || '');
        let batch = cappedLast ? Math.min(cfg.generationBatchSize, cfg.cappedModelBatchSize) : Math.max(cfg.generationBatchSize, requested);
        let maxRounds = Math.min(Math.ceil(requested / batch) + 2, 10);
        const deadline = Date.now() + cfg.generationTimeoutMs;
        const remainingMs = () => Math.max(1000, deadline - Date.now());
        const mapAll = (res) => {
            const mapped = (Array.isArray(res?.questions) ? res.questions : []).map(mapper.fromGenQuiz).filter(Boolean);
            const d = mapper.findDuplicates(mapped);
            // Malformed questions (self-comparison, placeholders) are dropped so later rounds replace them.
            const malformed = mapped.filter((q) => !d.has(q.questionId) && mapper.malformedIssues(q).length);
            const bad = new Set(malformed.map((q) => q.questionId));
            return {
                all: res?.questions || [], mapped, dups: d, malformed: malformed.length,
                kept: mapped.filter((q) => !d.has(q.questionId) && !bad.has(q.questionId)),
            };
        };

        let result;
        try {
            result = await genquiz.generateQuiz(
                buildGenerationPayload(documentId, draft.params, Math.min(requested, batch)),
                remainingMs(),
                controller.signal
            );
        } catch (err) {
            if (!isDocMissingError(err) || (!draft.material && !pdfBuffer)) throw err;
            if (pdfBuffer) {
                const doc = await genquiz.uploadPdf(pdfBuffer, filename);
                if (!doc?.is_valid) throw ApiError.badRequest('This PDF has no extractable text.');
                documentId = doc.document_id;
            } else {
                const material = await CourseMaterial.findById(draft.material);
                if (!material) throw err;
                documentId = (await ensureMaterialIndexed(material, true)).genquizDocumentId;
            }
            draft.genquizDocumentId = documentId;
            result = await genquiz.generateQuiz(
                buildGenerationPayload(documentId, draft.params, Math.min(requested, batch)),
                remainingMs(),
                controller.signal
            );
        }
        let pass = mapAll(result);
        let rounds = 1;
        if (result?.model) lastGenerationModel = String(result.model);
        if (cfg.cappedModelPattern?.test(String(result?.model || '')) && batch > cfg.cappedModelBatchSize) {
            batch = cfg.cappedModelBatchSize;
            maxRounds = Math.min(1 + Math.ceil(Math.max(requested - pass.kept.length, 0) / batch) + 2, 10);
        }
        // Live progress for the AI Studio page (only while still generating).
        const reportProgress = () => AIQuizDraft.updateOne(
            { _id: draft._id, status: 'generating' },
            { $set: { 'generation.delivered': Math.min(pass.kept.length, requested), 'generation.rounds': rounds } }
        ).catch(() => {});
        await reportProgress();
        const topUpNotes = [];
        let emptyRounds = 0;
        while (
            pass.kept.length < requested
            && rounds < maxRounds
            && result?.quiz_id
            && deadline - Date.now() > 15000
        ) {
            const before = pass.kept.length;
            try {
                const want = Math.min(requested - before, batch);
                const next = await genquiz.continueQuiz(result.quiz_id, remainingMs(), controller.signal, want);
                rounds += 1;
                const nextPass = mapAll(next);
                if (nextPass.kept.length <= before) {
                    emptyRounds += 1;
                    if (emptyRounds >= 2) { topUpNotes.push('Stopped: two rounds in a row added no new questions.'); break; }
                    continue;
                }
                result = { ...next, generation_duration_s: (result.generation_duration_s || 0) + (next.generation_duration_s || 0) };
                pass = nextPass;
                await reportProgress();
            } catch (err) {
                if (err?.code === 'AI_CANCELLED') throw err;
                // Keep what we already have; a failed top-up must not lose round 1.
                const kept = Math.min(before, requested);
                topUpNotes.push(`Top-up stopped: ${err?.isOperational ? err.message : 'unexpected error'}`
                    + (err?.code === 'AI_RATE_LIMITED' ? ` The ${kept} question${kept === 1 ? '' : 's'} already generated were kept.` : ''));
                break;
            }
        }
        const all = pass.all;
        const mapped = pass.mapped;
        const dups = pass.dups;
        const questions = pass.kept.slice(0, requested);
        const evidenceNotes = await applyEvidenceCheck(documentId, questions);

        draft.questions = questions;
        draft.set('generation', {
            startedAt: draft.generation?.startedAt || null,
            model: result?.model || null,
            provider: result?.provider || draft.params.provider,
            durationSeconds: result?.generation_duration_s ?? null,
            requested: draft.params.questionCount,
            delivered: questions.length,
            rejected: result?.rejected_count ?? null,
            duplicates: (result?.duplicate_count || 0) + dups.size,
            droppedNonMcq: all.length - mapped.length,
            rounds,
            notes: [
                ...(rounds > 1 ? [`Generated in ${rounds} batches of up to ${batch} questions.`] : []),
                ...topUpNotes,
                ...(pass.malformed ? [`Removed ${pass.malformed} malformed question${pass.malformed === 1 ? '' : 's'} (a term compared with itself or placeholder wording).`] : []),
                ...evidenceNotes,
                ...(result?.validation_notes || []).slice(0, 5),
                ...(result?.topic_warning ? [result.topic_warning] : []),
                ...(result?.is_demo_mode ? ['Demo mode: questions come from the prewritten dataset, not this material.'] : []),
                ...(questions.length < draft.params.questionCount
                    ? [`Generated ${questions.length} of ${draft.params.questionCount} requested questions.`] : []),
            ].map((n) => String(n).slice(0, 300)),
            finishedAt: new Date(),
        });
        if (!questions.length) {
            draft.status = 'failed';
            draft.error = 'The AI service returned no usable multiple-choice questions. Try another topic or provider.';
        } else {
            draft.status = 'ready';
            draft.error = null;
        }
    } catch (err) {
        draft.status = 'failed';
        draft.error = err?.isOperational ? err.message : 'AI generation failed unexpectedly.';
        draft.generation.finishedAt = new Date();
        if (!err?.isOperational) console.error('[AI] generation error', err);
    } finally {
        runningJobs.delete(String(draftId));
    }
    // Faculty may have stopped this job while it ran: never overwrite that.
    const current = await AIQuizDraft.findById(draftId).select('status').lean();
    if (!current || current.status !== 'generating') return;
    await draft.save();
};

const createDraft = async (userId, body, file) => {
    const cfg = assertFlag('assessmentEnabled');
    const course = await assertFacultyOwnsCourse(userId, body.courseId);
    const params = parseParams(body, cfg);

    const running = await AIQuizDraft.countDocuments({ faculty: userId, status: 'generating' });
    if (running >= cfg.maxConcurrentJobsPerUser) {
        throw ApiError.conflict('You already have AI generations running. Wait for them to finish.', 'AI_TOO_MANY_JOBS');
    }

    let material = null;
    let pdfBuffer = null;
    if (file) {
        if (file.size > cfg.maxPdfBytes) throw ApiError.badRequest('PDF is too large for AI processing.');
        pdfBuffer = assertPdf(file.buffer);
    } else {
        material = await findCourseMaterial(course._id, body.materialId);
        if (!isPdfMaterial(material)) throw ApiError.badRequest('Only uploaded PDF materials can be used.', 'AI_MATERIAL_NOT_PDF');
    }

    const draft = await AIQuizDraft.create({
        faculty: userId,
        course: course._id,
        material: material?._id || null,
        materialTitle: material?.title || String(file?.originalname || 'Uploaded PDF').slice(0, 200),
        params,
        status: 'generating',
        generation: { startedAt: new Date() },
    });

    setImmediate(() => { runGeneration(draft._id, pdfBuffer, file?.originalname).catch(() => {}); });
    return draft;
};

/** Mark jobs that exceeded the timeout (e.g. server restarted mid-generation) as failed. */
const expireStaleJobs = async (filter = {}) => {
    const cfg = getAiConfig();
    const cutoff = new Date(Date.now() - cfg.generationTimeoutMs - 60 * 1000);
    await AIQuizDraft.updateMany(
        { ...filter, status: 'generating', updatedAt: { $lt: cutoff } },
        { $set: { status: 'failed', error: 'Generation did not finish (timed out or the server restarted).' } }
    );
};

const listDrafts = async (userId, courseId) => {
    const filter = { faculty: userId, status: { $ne: 'discarded' } };
    if (courseId) {
        if (!isId(courseId)) throw ApiError.badRequest('Invalid course id.');
        filter.course = courseId;
    }
    await expireStaleJobs(filter);
    return AIQuizDraft.find(filter)
        .select('-questions.source.evidence')
        .populate('course', 'code title')
        .populate('quiz', 'title isActive')
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
};

const getDraft = async (userId, draftId) => {
    await expireStaleJobs({ _id: draftId });
    const draft = await loadOwnedDraft(userId, draftId);
    await draft.populate([{ path: 'course', select: 'code title' }, { path: 'quiz', select: 'title isActive' }]);
    return withIssues(draft.toObject());
};

const withIssues = (draft) => {
    const dups = mapper.findDuplicates(draft.questions || []);
    draft.questions = (draft.questions || []).map((q) => ({
        ...q,
        issues: [...mapper.validateQuestion(q), ...(dups.has(q.questionId) ? ['Duplicate of another question.'] : [])],
    }));
    return draft;
};

const assertEditable = (draft) => {
    if (draft.status !== 'ready') {
        throw ApiError.badRequest(`This draft cannot be edited (status: ${draft.status}).`, 'AI_DRAFT_LOCKED');
    }
};

const updateQuestions = async (userId, draftId, questions) => {
    const draft = await loadOwnedDraft(userId, draftId);
    assertEditable(draft);
    if (!Array.isArray(questions) || questions.length > 100) throw ApiError.badRequest('Invalid questions payload.');
    const existing = new Map(draft.questions.map((q) => [q.questionId, q.toObject()]));
    draft.questions = questions.map((q) => mapper.sanitizeEditedQuestion(q, existing.get(String(q?.questionId || ''))));
    await draft.save();
    return withIssues(draft.toObject());
};

const regenerateQuestion = async (userId, draftId, questionId) => {
    const cfg = assertFlag('assessmentEnabled');
    const draft = await loadOwnedDraft(userId, draftId);
    assertEditable(draft);
    const idx = draft.questions.findIndex((q) => q.questionId === questionId);
    if (idx < 0) throw ApiError.notFound('Question not found in this draft.');
    if (!draft.genquizDocumentId) throw ApiError.badRequest('Source document is not indexed.');
    assertProviderAllowed(cfg, draft.params.provider, draft.params.cloudConsent);

    const current = draft.questions[idx];
    const others = draft.questions.filter((_, i) => i !== idx);
    const result = await genquiz.generateQuiz(
        buildGenerationPayload(draft.genquizDocumentId, {
            ...draft.params.toObject?.() ?? draft.params,
            topic: current.topic || draft.params.topic,
        }, 3),
        Math.min(cfg.generationTimeoutMs, 180000)
    );
    const candidate = (result?.questions || [])
        .map(mapper.fromGenQuiz)
        .filter(Boolean)
        .find((q) => (
            mapper.validateQuestion(q).length === 0
            && !mapper.isDuplicatePair(current, q)
            && !others.some((o) => mapper.isDuplicatePair(o, q))
        ));
    if (!candidate) throw new ApiError(502, 'The AI could not produce a different valid question. Try again or edit manually.', 'AI_REGEN_EMPTY');
    await applyEvidenceCheck(draft.genquizDocumentId, [candidate]);

    draft.questions.splice(idx, 1, candidate);
    await draft.save();
    return withIssues(draft.toObject());
};

const approveDraft = async (userId, draftId, body) => {
    const draft = await loadOwnedDraft(userId, draftId);
    assertEditable(draft);
    if (!draft.questions.length) throw ApiError.badRequest('Add at least one question before approving.');

    const dups = mapper.findDuplicates(draft.questions);
    const problems = draft.questions
        .map((q, i) => ({ n: i + 1, issues: [...mapper.validateQuestion(q), ...(dups.has(q.questionId) ? ['duplicate'] : [])] }))
        .filter((p) => p.issues.length);
    if (problems.length) {
        throw ApiError.badRequest(
            `Fix ${problems.length} question(s) before approving: ` + problems.slice(0, 5).map((p) => `Q${p.n} (${p.issues[0]})`).join(', '),
            'AI_DRAFT_INVALID'
        );
    }
    if (body?.confirmReviewed !== true) {
        throw ApiError.badRequest('Confirm that you have reviewed every question and answer key.', 'AI_REVIEW_REQUIRED');
    }

    const title = String(body?.title || '').trim();
    const timeLimitMinutes = Number(body?.timeLimitMinutes);
    if (title.length < 3 || title.length > 150) throw ApiError.badRequest('Quiz title must be 3–150 characters.');
    if (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1 || timeLimitMinutes > 300) {
        throw ApiError.badRequest('Time limit must be between 1 and 300 minutes.');
    }

    const Quiz = require('../../models/Quiz');
    const linkExistingQuiz = async (claimedDraft, existingQuiz) => {
        claimedDraft.quiz = existingQuiz._id;
        await claimedDraft.save();
        return { draft: claimedDraft, quiz: existingQuiz };
    };

    // Atomically claim the draft so a double-click cannot create two quizzes.
    const claimed = await AIQuizDraft.findOneAndUpdate(
        { _id: draft._id, status: 'ready' },
        { $set: { status: 'approved', approvedAt: new Date() } },
        { new: true }
    );
    if (!claimed) {
        // Recover idempotently if an earlier attempt created the quiz and timed out before returning.
        const existing = await Quiz.findOne({ sourceDraft: draft._id });
        if (existing) {
            const current = await AIQuizDraft.findById(draft._id);
            if (current && !current.quiz) return linkExistingQuiz(current, existing);
            return { draft: current || draft, quiz: existing };
        }
        throw ApiError.conflict('This draft was already approved.');
    }

    try {
        // Guard against retry after a partial failure where quiz creation succeeded before draft linking failed.
        const existing = await Quiz.findOne({ sourceDraft: draft._id });
        const quiz = existing || await quizService.createQuiz(userId, {
            courseId: draft.course.toString(),
            title,
            description: String(body?.description || '').trim().slice(0, 1000),
            timeLimitMinutes,
            sourceDraft: draft._id,
            // Publishing is the faculty's explicit choice in the approval step (publish: true); otherwise a draft.
            isActive: body?.publish === true,
            questions: draft.questions.map(mapper.toAcademixQuestion),
        });
        claimed.quiz = quiz._id;
        await claimed.save();
        // Approved questions become reusable bank items. Never blocks approval.
        if (!existing) {
            try {
                await require('../questionBankService').addQuestions(userId, draft.course, draft.questions, {
                    origin: 'ai', sourceDraft: draft._id, difficulty: draft.params?.difficulty,
                });
            } catch (e) {
                console.error('[AI] question bank add failed:', e.message);
            }
        }
        return { draft: claimed, quiz };
    } catch (err) {
        const existing = await Quiz.findOne({ sourceDraft: draft._id }).catch(() => null);
        if (existing) {
            if (err?.code === 11000) {
                return linkExistingQuiz(claimed, existing);
            }
            // Keep draft linked to prevent duplicate quiz creation on retry; retry will return it idempotently.
            await AIQuizDraft.updateOne({ _id: draft._id }, { $set: { quiz: existing._id } }).catch(() => {});
            throw err;
        }
        await AIQuizDraft.updateOne({ _id: draft._id }, { $set: { status: 'ready', approvedAt: null } });
        throw err;
    }
};

/** Stop a running generation. The draft becomes 'failed' with a clear reason. */
const cancelDraft = async (userId, draftId) => {
    const draft = await loadOwnedDraft(userId, draftId);
    if (draft.status !== 'generating') throw ApiError.badRequest('This question set is not generating.');
    const res = await AIQuizDraft.updateOne(
        { _id: draft._id, status: 'generating' },
        { $set: { status: 'failed', error: 'Stopped by you before it finished.', 'generation.finishedAt': new Date() } }
    );
    if (!res.modifiedCount) throw ApiError.badRequest('This question set already finished.');
    runningJobs.get(String(draft._id))?.abort();
    return getDraft(userId, draftId);
};

const discardDraft = async (userId, draftId) => {
    const draft = await loadOwnedDraft(userId, draftId);
    if (draft.status === 'approved') throw ApiError.badRequest('Approved drafts are kept for audit and cannot be discarded.');
    if (draft.status === 'generating') throw ApiError.badRequest('Wait for generation to finish before discarding.');
    draft.status = 'discarded';
    await draft.save();
};

// ── Tutor ─────────────────────────────────────────────────────────────────────
const MAX_TUTOR_DOCS = 5;

const askTutor = async (user, body, opts = {}) => {
    const cfg = assertFlag('tutorEnabled');
    const course = await assertCanAccessCourse(user, body.courseId);
    const question = String(body.question || '').trim();
    if (question.length < 3 || question.length > 1000) throw ApiError.badRequest('Ask a question between 3 and 1000 characters.');

    const provider = opts.provider || cfg.tutorProvider;
    if (provider !== 'extractive') assertProviderAllowed(cfg, provider, true); // institution-level consent via env

    const filter = { course: course._id };
    if (user.role === 'student') filter.isVisible = true;
    let materials = (await CourseMaterial.find(filter).sort({ isPinned: -1, uploadedAt: -1 }).limit(50)).filter(isPdfMaterial);
    if (body.materialId) {
        materials = materials.filter((m) => m._id.toString() === String(body.materialId));
        if (!materials.length) throw ApiError.notFound('Material not found or not visible.');
    }
    materials = materials.slice(0, MAX_TUTOR_DOCS);
    if (!materials.length) throw ApiError.badRequest('This course has no PDF materials for the tutor to use.', 'AI_NO_MATERIALS');

    const indexed = [];
    for (const m of materials) {
        try {
            const idx = await ensureMaterialIndexed(m);
            indexed.push({ material: m, documentId: idx.genquizDocumentId });
        } catch (err) {
            if (!err?.isOperational) throw err;
        }
    }
    if (!indexed.length) throw ApiError.badRequest('None of the course PDFs could be read by the AI service.', 'AI_NO_MATERIALS');

    let result;
    try {
        result = await genquiz.tutorAsk({
            document_ids: [...new Set(indexed.map((i) => i.documentId))],
            question,
            provider,
            top_k: 4,
        });
    } catch (err) {
        if (!isDocMissingError(err)) throw err;
        // Re-upload cached materials once after a GenQuiz ephemeral-disk restart.
        const refreshed = [];
        for (const item of indexed) {
            try {
                const idx = await ensureMaterialIndexed(item.material, true);
                refreshed.push({ material: item.material, documentId: idx.genquizDocumentId });
            } catch (reErr) {
                if (!reErr?.isOperational) throw reErr;
            }
        }
        if (!refreshed.length) throw err;
        indexed.length = 0;
        indexed.push(...refreshed);
        result = await genquiz.tutorAsk({
            document_ids: [...new Set(indexed.map((i) => i.documentId))],
            question,
            provider,
            top_k: 4,
        });
    }
    const titleByDoc = new Map(indexed.map((i) => [i.documentId, i.material.title]));
    return {
        answer: result.answer,
        mode: result.mode,
        insufficientEvidence: !!result.insufficient_evidence,
        citations: result.citations || [],
        sources: (result.sources || []).map((s) => ({
            n: s.n,
            page: mapper.toSourcePage(s.page),
            section: s.section || null,
            materialTitle: titleByDoc.get(s.document_id) || 'Course material',
            excerpt: s.excerpt,
            score: s.score,
        })),
        retrieval: result.retrieval,
        latencySeconds: result.latency_s,
    };
};

/**
 * "Explain" for a question the student got wrong (or skipped) in a SUBMITTED attempt.
 * Asks the grounded tutor about the question's concept — the options and the answer key are
 * never sent. If the tutor's model is busy or failing, falls back to cited passages (no LLM).
 */
const FALLBACK_CODES = new Set(['AI_UPSTREAM_ERROR', 'AI_TIMEOUT', 'AI_RATE_LIMITED']);
const explainQuestion = async (user, body) => {
    const { quizId, questionId } = body || {};
    if (!mongoose.Types.ObjectId.isValid(String(quizId || '')) || !mongoose.Types.ObjectId.isValid(String(questionId || ''))) {
        throw ApiError.badRequest('Invalid quiz or question id.');
    }
    const QuizAttempt = require('../../models/QuizAttempt');
    const Quiz = require('../../models/Quiz');
    const attempt = await QuizAttempt.findOne({ quiz: quizId, student: user.id }).lean();
    if (!attempt || !attempt.endTime) throw ApiError.forbidden('Explanations are available after you submit this quiz.');
    const quiz = await Quiz.findById(quizId).select('course questions').lean();
    const q = quiz?.questions.find((x) => String(x._id) === String(questionId));
    if (!q) throw ApiError.notFound('Question not found in this quiz.');
    const answers = attempt.answers || {};
    if (answers[String(q._id)] === q.correctOptionIndex) throw ApiError.badRequest('You answered this question correctly.');

    const question = `${q.topic ? `Explain the concept "${q.topic}". ` : 'Explain the concept behind this question. '}Question: ${q.text}`.slice(0, 1000);
    const askBody = { courseId: String(quiz.course), question };
    try {
        return { ...(await askTutor(user, askBody)), topic: q.topic || '' };
    } catch (err) {
        if (!err?.isOperational || !(FALLBACK_CODES.has(err.code) || err.statusCode === 429)) throw err;
        const res = await askTutor(user, askBody, { provider: 'extractive' });
        return { ...res, topic: q.topic || '', fallback: true, fallbackReason: 'The AI writer is busy right now, so these are the most relevant passages from your course material.' };
    }
};

/**
 * Download a question set as PDF or Word for printing/offline use (owner only).
 * Uses the last saved questions; the answer key is included only when asked for.
 */
const exportDraft = async (userId, draftId, format, includeAnswers) => {
    if (!Object.prototype.hasOwnProperty.call(quizExport.FORMATS, format)) {
        throw ApiError.badRequest('Format must be "pdf" or "docx".', 'EXPORT_FORMAT');
    }
    const draft = await loadOwnedDraft(userId, draftId);
    if (draft.status === 'generating' || draft.status === 'discarded') {
        throw ApiError.badRequest(`This question set cannot be downloaded while it is ${draft.status}.`, 'EXPORT_NOT_READY');
    }
    await draft.populate({ path: 'course', select: 'code title' });
    const file = await quizExport.exportDraft(draft.toObject(), format, { includeAnswers });
    if (!file.questionCount) throw ApiError.badRequest('This question set has no questions to download.', 'EXPORT_EMPTY');
    return file;
};

module.exports = {
    getStatus,
    listPdfMaterials,
    getMaterialTopics,
    createDraft,
    listDrafts,
    getDraft,
    updateQuestions,
    regenerateQuestion,
    approveDraft,
    discardDraft,
    cancelDraft,
    askTutor,
    explainQuestion,
    expireStaleJobs,
    exportDraft,
    _test: { parseParams, assertProviderAllowed, buildGenerationPayload, runGeneration, applyEvidenceCheck, isDocMissingError },
};
