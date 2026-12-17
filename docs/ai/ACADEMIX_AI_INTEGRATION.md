# Academix AI — GenQuiz Integration

Academix (MERN) gains two AI features powered by the existing GenQuiz FastAPI service:

1. **AI Assessment Studio** (faculty, P0) — generate MCQs from a course PDF, review/edit/regenerate, approve into an **unpublished** Academix quiz, then publish through the existing quiz workflow.
2. **AI Academic Tutor** (students, P1, **off by default**) — retrieval-grounded answers over the course's PDFs with page citations, refusing when evidence is insufficient.

Both projects remain independently usable: Academix runs unchanged without GenQuiz, and GenQuiz's original app (`backend.app.main:app`) is not modified.

## Architecture

```
Browser (React)
   │  JWT + CSRF  (never talks to GenQuiz)
   ▼
Express  /api/v1/ai/*        ← protect + RBAC + course-ownership / enrollment checks,
   │                           feature flags, provider + cloud-consent policy,
   │                           SSRF-safe PDF fetch, rate limit, MongoDB persistence
   │  X-Service-Token (shared secret, constant-time compared)
   ▼
GenQuiz integration gateway  backend.app.integration_main:app   (ASGI wrapper)
   ├─ /api/integration/*     providers, tutor/ask  (new)
   └─ everything else  ─────► original GenQuiz app (upload, generate, …) unchanged
                               PyMuPDF extraction → BM25+MMR retrieval → Groq / local QLoRA / demo
```

MongoDB stays the source of truth. AI-derived data is stored separately:

| Collection | Purpose |
|---|---|
| `aiquizdrafts` | Generated question sets awaiting review (questions + explanations, page/section citations, evidence, generation stats). Approved drafts are kept for audit. |
| `aimaterialindexes` | CourseMaterial → GenQuiz document id (SHA-256), page count, detected sections. |

The existing `Quiz` schema (`{questionId, text, options[], correctOptionIndex}`), scoring engine and one-attempt rule are untouched. Approval calls the existing `quizService.createQuiz` with `isActive: false`.

### Workflow

1. Faculty → **AI Studio** → course (only courses where they are `primaryFaculty`) → PDF material → topic (sections detected from the PDF) / difficulty / count / provider.
2. Cloud providers require an explicit per-request consent checkbox; the server rejects cloud requests without it (`AI_CLOUD_CONSENT_REQUIRED`) and can disable cloud entirely (`AI_ALLOW_CLOUD_INFERENCE=false`).
3. Generation runs as a background job; the UI polls every 2.5 s. Stale jobs (server restart / timeout) are marked failed.
4. Review: edit text/options/answer key/explanation, remove, add, regenerate a single question. Every question is validated (2–6 distinct non-empty options, a valid answer key, text length) and duplicates are flagged.
5. Approve requires an explicit "I reviewed every question" confirmation; it is atomic (double-clicks cannot create two quizzes).
6. Publish from **Quiz Management** (new Publish/Unpublish button, or the existing editor). Students see it only once published; answer keys are never sent to students.

## Security controls

- Express is the only public entry point; GenQuiz binds to `127.0.0.1` and requires `X-Service-Token` on every `/api/*` route except health. It fails closed (503) if the token is unset or shorter than 32 chars. Swagger/OpenAPI are hidden on the integration entrypoint.
- JWT (`protect`) + RBAC (`authorize`) on every route; ownership checks in the service layer (faculty ↔ `course.primaryFaculty`, student ↔ active `Enrollment`, draft ↔ `draft.faculty`).
- SSRF: material downloads only over HTTPS to hosts in `AI_ALLOWED_DOWNLOAD_HOSTS` (default `res.cloudinary.com`), no credentials/ports/redirects, streamed size cap, `%PDF` magic check. Legacy `/uploads/...` paths go through the existing traversal-safe resolver.
- Uploaded documents are untrusted: tutor passages and the question are wrapped in delimiter blocks with tag-like text neutralised, the system prompt forbids following embedded instructions, and any answer whose citations do not point at retrieved passages is replaced by a refusal.
- Document ids accepted by the tutor must be SHA-256 hex (no path input).
- Separate AI rate limit (`AI_RATE_LIMIT_PER_MINUTE`), per-faculty concurrent-job cap.

## Running locally

```powershell
# 1. GenQuiz integration service (from D:\GenQuiz)
$env:GENQUIZ_SERVICE_TOKEN = "<same 64-hex value as Academix>"
python -m uvicorn backend.app.integration_main:app --host 127.0.0.1 --port 8001
```

```powershell
# 2. Academix API (from D:\Academix) — add GENQUIZ_SERVICE_TOKEN (and optionally AI_TUTOR_ENABLED=true) to .env
npm run dev
```

```powershell
# 3. Academix client
npm run client
```

The standalone GenQuiz app still runs as before: `uvicorn backend.app.main:app --port 8001` (no token required, no integration routes).

## Tests

| Command | What it covers |
|---|---|
| `npm test` (Academix) | Unit tests incl. `tests/aiIntegration.test.js`: answer-key mapping, validation, duplicates, SSRF allowlist, PDF magic, provider/consent policy, parameter bounds. |
| `MONGO_URI=mongodb://127.0.0.1:27017/academix_ai_dev node tests/e2e/aiWorkflow.e2e.js` | 26 live checks against the running stack: 401/403 paths, consent, generation, edit, invalid-edit blocking, regenerate, approval confirmation, unpublished quiz, double-approval, publish, student visibility without keys, attempt + scoring, one-attempt rule, results, tutor citations/refusal/enrollment. Refuses to run against a non-local DB. Seed the DB first with `MONGO_URI=... node server/seedERP.js` (this **wipes** that database). |
| `GENQUIZ_SERVICE_TOKEN=... node tests/e2e/aiEval.js` | Evaluation harness (below). Writes `docs/ai/eval_results.json`. |
| `python -m pytest -c pytest_backend.ini` (GenQuiz) | Existing 77 backend tests + 10 new gateway tests (`backend/tests/test_integration_gateway.py`). |

## Evaluation (2026-12-17, Groq `qwen/qwen3.8-27b`, 2 sample PDFs)

Small sample — indicative only, not a benchmark.

| Metric | Result |
|---|---|
| Questions delivered / requested | 12 / 25 (48%) — GenQuiz's validators drop candidates; one run returned 0 because the requested topic ("MapReduce") is not in that PDF (correct topic-mismatch rejection) |
| Delivered questions mapping to a valid Academix MCQ | 12 / 12 |
| Answer key resolvable | 12 / 12 |
| With page reference + evidence quote | 12 / 12 |
| Exact/near-exact duplicates | 0 |
| **Manual answer-key check** (author verified each answer against the cited page) | 12 / 12 correct |
| Semantic near-duplicates (manual) | 1 pair ("main function of MHA" / "capability MHA provides") — not caught by the lexical duplicate check |
| Tutor: answer-with-citation on answerable / refuse on unanswerable+injection | 8 / 8 (4 answerable, 2 off-topic, 1 injection, 1 off-task) |
| Generation latency | 3–5 s when Groq is idle; ~40–50 s after bursts (see limitations) |

Notes on honesty: "evidence" is the quote GenQuiz attaches; Academix shows it so faculty can verify, it is **not** proof of correctness. Retrieval is **lexical BM25 + MMR**, not dense/hybrid RAG. `verification_status: source_only` means GenQuiz's automated verifier did not independently confirm the answer.

## Deadline reminders

Assignments, lab work and other tasks get reminders until the student submits:

- Default: 2 days, 24 h, 3 h and 1 h before the deadline (`REMINDER_DEFAULT_OFFSETS=2880,1440,180,60`, minutes).
- Students choose their own times per task on the Assignments page (e.g. "2 days, 2 hrs and 30 min before"), revert to defaults, or turn them off.
- Delivered as a bell notification, a live pop-up and (if allowed) a browser desktop notification. Not by email or SMS.
- Env: `REMINDER_DEFAULT_OFFSETS`, `APP_TIMEZONE` (default `Asia/Kolkata`).
- Test: `node tests/e2e/reminders.e2e.js` (uses and drops its own `academix_reminder_test` database).

## Known limitations

- **Groq free-tier rate limits**: after several generations in a minute, calls slow to ~45–50 s (the GenQuiz client retries up to 4× and the SDK honours `retry-after`). Not a failure, but visible latency.
- **Local QLoRA on CPU**: this machine has no CUDA; the local provider works but is slow (minutes). The UI warns about it.
- **Under-delivery**: GenQuiz often returns fewer questions than requested on short PDFs; the UI reports "Generated X of Y".
- Only text PDFs (no OCR), only MCQs are imported (True/False & Short Answer are dropped because the Academix quiz schema is MCQ-only).
- Duplicate detection is lexical; semantic duplicates need faculty review.
- Tutor is single-turn (no conversation memory) and limited to the 5 most recent/pinned PDFs per course.
- Reminders are in-app only (no email/SMS/push). The scheduler lives in the Express process: run one API instance, or move it to a queue before scaling out.
- Students never see the correct answers after a quiz (by design, so answers do not spread to classmates who have not attempted); they see which of their answers were right or wrong.
- Background jobs run in the Express process (no queue): a restart marks in-flight jobs as failed; acceptable for single-instance deployments.
- Pre-existing: Express's CORS list does not include its own origin, so the built client served from `:5000` cannot log in unless `CLIENT_ORIGIN` includes it (normal dev uses Vite on `:5173`). Not changed.
- GenQuiz README credits the `rank-bm25` package; BM25 is actually implemented in `pdf_processor.calculate_bm25_scores` (package not installed). README left untouched because it has uncommitted user edits.

## Rollback

- Academix: all work is on branch `feature/academix-ai`; `main` is untouched → `git checkout main`. To disable at runtime without code changes, unset `GENQUIZ_SERVICE_TOKEN` (or set `AI_ASSESSMENT_ENABLED=false` / `AI_TUTOR_ENABLED=false`). The two new collections can be dropped safely; approved quizzes are ordinary `Quiz` documents.
- GenQuiz: only new files (`backend/app/integration_main.py`, `backend/tests/test_integration_gateway.py`) on branch `feature/academix-integration`; the original app and all user changes/datasets/checkpoints are untouched. Delete those two files to roll back.
