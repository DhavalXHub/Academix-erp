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
3. Generation runs as a background job; the UI polls every 2.5 s and shows "X of N ready · batch K". Requests are split into batches (`AI_GENERATION_BATCH_SIZE`, default 4) and topped up with GenQuiz's `continue` endpoint, so large counts are not cut short by the model's output-token cap. Faculty can **Stop generation** at any time. Stale jobs (server restart / timeout) are marked failed.
4. Review: edit text/options/answer key/explanation, remove, add, regenerate a single question. Every question is validated (2–6 distinct non-empty options, a valid answer key, text length) and duplicates are flagged.
5. Approve requires an explicit "I reviewed every question" confirmation; it is atomic (double-clicks cannot create two quizzes).
6. Approve & publish in one step from AI Studio (enrolled students are notified at once), or approve as a draft and publish later from **Quiz Management**. Answer keys are never sent to students.
7. Every approved question is saved to the course **Question Bank** (`/faculty/question-bank`). From there faculty reuse questions, add their own, and build new quizzes, picking by topic and difficulty.
8. Each student gets their own question and option order (stored per attempt; options like "All of the above" are never reordered). Answers are stored by original position, so scoring and reports are unchanged.
9. After submitting, students see their instant result. Each wrong answer has **Explain this topic** (grounded tutor with page citations), and the **My Topics** tab shows their score per topic. A topic below 40% triggers one practice notification. Faculty see the class score per topic and can build a practice quiz on the weak topics in one click.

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

Last results: 2026-12-17, finalization pass.

| Command | What it covers | Result |
|---|---|---|
| `npm test` (Academix) | Unit tests: answer-key mapping (incl. formatting repair & prose rejection), `null`/`""`/`false` option-index guard, validation, duplicates (exact + reworded + same-evidence Q42/Q44), malformed questions, page handling, verification labels, quota line, rate-limit handling (stub GenQuiz), evidence check, SSRF allowlist, PDF magic, provider/consent policy, shuffle mapping, bank keys, topic scores, `approveDraft` published/unpublished messages. | **45/45** |
| `MONGO_URI=mongodb://127.0.0.1:27017/academix_ai_dev node tests/e2e/aiWorkflow.e2e.js` | Live end-to-end run with **Groq** (not re-run in finalization pass to preserve remaining quota: 39/100 requests left today, reset ~14h 38m). | Prior run: 29/32 (3 Groq daily TPD refusals; earlier same day: 31/31). |
| `... node tests/e2e/questionBank.e2e.js` | Bank add/edit/retire, duplicate 409, owner-only 403s, quiz from bank, two students scored in their own option orders, reports. Isolated local MongoDB 8.2 (`27018`). No Groq. | **15/15** |
| `... node tests/e2e/learningLoop.e2e.js` | Topic percentages, no cross-student visibility, class view and 403s, nudge fires once, Explain access rules. Isolated fresh seed DB (`27018`, no PDF uploaded, GenQuiz intentionally offline). | **9/10** (check 10 returned `AI_NO_MATERIALS` — expected on a fresh seed DB without PDFs). Prior run on seeded dev DB with PDF: 10/10. |
| `node tests/e2e/reminders.e2e.js` | Deadline reminders (isolated throwaway `academix_reminder_test` DB on `27018`). | **19/19** |
| `python -m pytest -q -o asyncio_mode=auto backend/tests` (GenQuiz) | 77 original backend tests + gateway (incl. new 429 rate-limit test) + guard/evidence tests. | **98/98** |
| `python -m pytest -q tests/` (GenQuiz, original suite) | GenQuiz's own Streamlit/verifier tests (not touched; prior result). | 726 passed, 9 failed (pre-existing: 6 Streamlit 1.49 `altair_chart(width=...)`; 3 owner's uncommitted `answer_verifier.py` vs tests). |
| `cd client; npx tsc -b; npm run build` | Client type check and production build. | **pass** |
| Browser verification (`http://localhost:5055`, fresh build) | Landing heading order (`h1->h2->h3`, 0 `h4`), dark-mode contrast (TopBar, NotificationBell, Footer, FacultyDashboard timetable/rapid actions), TopBar search (real role-aware pages, Escape), distinct sidebar icons, tablet `786px` KPI wrap, mobile `390px` TopBar fit, AI Studio & AI Tutor offline states, zero 404/console errors on Faculty Dashboard (`/timetable/faculty/:id -> 200`). | **pass** (note: minor Recharts hover tooltip title contrast in dark mode observed). |

The seed script (`MONGO_URI=... node server/seedERP.js`) **wipes** the target database; only run it against a dev DB.

## Generation delivery: before and after batching (2026-12-17, Groq, 4 CCM unit PDFs, 5 and 10 questions each)

Measured with `tests/eval/generationEval.js`; raw results in `docs/ai/eval/`.

| Run | Runs that generated | Delivered / requested | Complete runs | Avg / max time | Evidence supports key (heuristic) |
|---|---|---|---|---|---|
| Baseline (one call per quiz) | 8 of 8 | 23 / 60 (**38%**) | 0 / 8 | 39 s / 56 s | 87% |
| After batching (Block A) | 6 of 8 | 44 / 45 (**98%**) | 5 / 6 | 238 s / 612 s | 94% (runs 1–5) |
| Final re-run | not run | — | — | — | — |

How the after-batching figures were worked out (raw data: `docs/ai/eval/after-batching.json`, plus draft `6b23827b…0572` in the dev DB):
- **Runs 1–5 completed normally:** 5+10+5+9+5 = 34 delivered of 5+10+5+10+5 = 35 requested. This is the "34/35 = 97%" the eval script printed.
- **Run 6 (CCM_Unit3, 10 requested) finished with 10/10**, but the eval's login token expired while it was polling, so the script recorded "0 delivered, status unknown" and left it out of the rate. The draft in the database shows the real result: 10 questions, all with valid keys and page references, generated in 5 batches over **612 s**. Including it gives 44/45 = 98%.
- **Runs 7–8 (CCM_Unit4) never started:** the expired token made the create request fail. This was a test-harness failure, not a Groq or Academix one. The eval now logs in again before each run and on any 401.
- **Final re-run:** all 8 runs were refused by Groq on the first call ("API Rate limit reached (groq)") because the free daily token budget was used up (`docs/ai/eval/final.json`, uncommitted). It measures nothing about quality or delivery.

Batching gets nearly every requested question delivered, but it takes much longer: up to 10 minutes for 10 questions on the free tier.

**Automatic checks & verified PDF audit on the 44 delivered questions** (`docs/ai/eval/AUTO_FLAGS_after-batching.md`, `docs/ai/eval/MANUAL_REVIEW_after-batching.md`):
- Evidence quotes: 40 exact in the PDF, 3 close (extraction/PDF typo noise: Q27, Q39), **1 not in the PDF (Q6)**.
- Page references: 0 wrong; 1 missing (Q29, previously stored as page 0; real page CCM_Unit2 p. 20).
- Malformed: **1 (Q29)**, a term compared with itself, placeholder wording ("the other term"), and spliced Car Whisperer evidence.
- Duplicates inside one quiz: **1 pair (Q42 / Q44 in run 6, CCM_Unit3 p. 14)** — exact same evidence sentence, reworded question & key. Previously missed by the older `AUTO_FLAGS_after-batching.md` and `questionMapper.isDuplicatePair`; now caught by the updated `isDuplicatePair`. The earlier heuristic's Q6/Q9, Q37/Q41, Q37/Q43, Q41/Q43 flags were false positives.
- PDF content audit: **42/44** answer keys supported by the cited PDF (31 clean, 11 minor caveats incl. Q2/Q10/Q15/Q17/Q19/Q22/Q24/Q27/Q33/Q39/Q40), **1 misquoted/typo (Q6: "business name" / "profuring" vs "domain name" / "profiting")**, **1 defective (Q29)**. Owner sign-off checkboxes remain open in `MANUAL_REVIEW_after-batching.md` for final scoring policy and Q27 syllabus caveat.

**Final re-run: not run, to avoid wasting quota.** Measured on 2026-12-17 from Groq's own responses, this account allows 100 requests/day, **200,000 tokens/day (TPD)**, 8,000 tokens/minute and **1,000 output tokens/minute (OTPM)**. TPD is the binding limit. The 8-run eval needs roughly 220k tokens, so it cannot finish inside one day's allowance; run it in two halves (commands below), each in a fresh quota window.

```powershell
# Half A (CCM Units 1-2), then later Half B (Units 3-4). Same settings as the baseline: 4 PDFs × {5, 10} questions, 1 rep, Groq.
cd D:\Academix; $env:MONGO_URI="mongodb://127.0.0.1:27017/academix_ai_dev"
$env:EVAL_PDFS="D:/Sem 7/CCM/CCM_Unit1.pdf;D:/Sem 7/CCM/CCM_Unit2.pdf"; node tests/eval/generationEval.js final-rerun-a --reps 1 --counts 5,10 --provider groq
$env:EVAL_PDFS="D:/Sem 7/CCM/CCM_Unit3.pdf;D:/Sem 7/CCM/CCM_Unit4.pdf"; node tests/eval/generationEval.js final-rerun-b --reps 1 --counts 5,10 --provider groq
node tests/eval/compareEval.js baseline final-rerun-a final-rerun-b
```

Runs refused by the quota are now recorded as `quotaBlocked`, left out of the delivery rate and counted separately, so a blocked run can no longer look like a quality result.

## Earlier evaluation (2026-12-17, Groq `qwen/qwen3.8-27b`, 2 sample PDFs)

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

## Reliability checks added in the final pass

| Fix | Where | What it does |
|---|---|---|
| V1 | `questionMapper.toSourcePage`, `utils/aiQuestionMeta.ts` | A missing or invalid page stays null (it used to become page 0). The UI never shows page 0. The 11 stored page-0 records were corrected with the owner's approval (`docs/ai/page0-clear-snapshot.json`). |
| V2 | AI Studio | Verification tag on every AI question, an Unverified count, a warning box, a list in the approve form, and an extra confirmation before approving unverified questions. |
| V3 | GenQuiz `POST /api/integration/evidence/check` + `applyEvidenceCheck` | After generation, each evidence quote is checked against the PDF text (exact, or ≥80% of word trigrams on one page; no LLM call). A quote that isn't in the PDF makes the question Unverified ("Quote not in PDF"); a quote found on another page corrects the page, with a note. |
| V4 | `questionMapper.malformedIssues` | A term compared with itself and placeholder wording ("the other term") block approval, and are dropped during generation so later rounds replace them. |
| V5 | `questionMapper.isDuplicatePair` | Duplicates now include reworded repeats: the same correct answer backed by the same evidence (≥0.6 word overlap) or a similar stem, after ignoring stock lead-ins like "According to the provided text". Different terms asked with the same wording are not flagged. |
| V6 | `tests/e2e/aiWorkflow.e2e.js` | Unpublishes (does not delete) every quiz it created when it finishes, including after a crash. |
| L1 | `genquizClient` | Rate-limit errors become `AI_RATE_LIMITED` (HTTP 429) with no retry from Academix; already-generated questions are kept. |
| L2, L3, L5 | GenQuiz `backend/app/integration_guard.py` (integration process only) | No hidden Groq SDK retries. Daily limits (RPD/TPD) fail at once, and later calls skip Groq until the reset, with "try again in …". Per-minute limits wait as long as Groq says (≤65 s) and retry once. Requests are capped at the learned OTPM limit. Calls are paced using the `x-ratelimit-*` headers. Patches the Groq client and `LLMService.generate_json` at runtime; no GenQuiz source file is changed. |
| L4 | not applied | Skipping GenQuiz's internal top-up would need edits to `quiz_generator.py`, which holds the owner's uncommitted work, and the saved call would be replaced by an extra Academix round. |
| L6 | providers endpoint → AI Studio | Shows "N of 100 requests left today" or "daily limit reached, resets in about …" from the last Groq response. No extra request is made. |
| Batch size | `AI_GENERATION_BATCH_SIZE` default 3 (was 4) | 4 MCQs with explanations exceed the measured 1,000 output-tokens-per-minute limit. |

## Deadline reminders

Assignments, lab work and other tasks get reminders until the student submits:

- Default: 2 days, 24 h, 3 h and 1 h before the deadline (`REMINDER_DEFAULT_OFFSETS=2880,1440,180,60`, minutes).
- Students choose their own times per task on the Assignments page (e.g. "2 days, 2 hrs and 30 min before"), revert to defaults, or turn them off.
- Delivered as a bell notification, a live pop-up and (if allowed) a browser desktop notification. Not by email or SMS.
- Env: `REMINDER_DEFAULT_OFFSETS`, `APP_TIMEZONE` (default `Asia/Kolkata`).
- Test: `node tests/e2e/reminders.e2e.js` (uses and drops its own `academix_reminder_test` database).

## Known limitations

- **Explain may give the answer away**: the tutor explains the concept behind a missed question, which can make the right answer easy to work out. It is only available after the student has submitted.
- **Topic scores depend on tags**: questions without a topic (hand-written quizzes made before the bank) are left out of topic scores. `node server/scripts/backfillQuestionBank.js` tags older AI questions from the bank.

- **Groq limits (measured)**: 100 requests/day, 200k tokens/day, 8k tokens/minute, 1k output tokens/minute. A 10-question quiz takes about 4 rounds and minutes, not seconds. The token-per-day limit allows only a few such quizzes a day. A paid key or the local model on a GPU removes this.
- **Local QLoRA on CPU**: this machine has no CUDA; the local provider works but is slow (minutes). The UI warns about it.
- **Under-delivery**: GenQuiz often returns fewer questions than requested on short PDFs; the UI reports "Generated X of Y".
- Only text PDFs (no OCR), only MCQs are imported (True/False & Short Answer are dropped because the Academix quiz schema is MCQ-only).
- Duplicate detection is word-overlap based (exact, reworded stems, same answer + same evidence); paraphrases with different wording and evidence can still slip through.
- Tutor is single-turn (no conversation memory) and limited to the 5 most recent/pinned PDFs per course.
- Reminders are in-app only (no email/SMS/push). The scheduler lives in the Express process: run one API instance, or move it to a queue before scaling out.
- Students never see the correct answers after a quiz (by design, so answers do not spread to classmates who have not attempted); they see which of their answers were right or wrong.
- Background jobs run in the Express process (no queue): a restart marks in-flight jobs as failed; acceptable for single-instance deployments.
- When the daily limit is used up, generation and the LLM tutor fail straight away with "daily rate limit … try again in …" (Explain falls back to cited passages).
- Pre-existing: `npm run lint` in `client/` fails because ESLint 9 is installed without an `eslint.config.js` (and `typescript-eslint` is not installed). Kept unchanged to avoid adding unnecessary dev dependencies or risking widespread unrelated lint edits; `tsc -b` and `vite build` pass.
- Automatic checks catch self-comparisons, placeholders, duplicate rewordings (incl. Q42/Q44), and quotes that are not in the PDF; they do not prove an answer key is right. Faculty review before publishing is required, not optional.
- Express's CORS list now includes `http://localhost:${PORT}` and `http://127.0.0.1:${PORT}` automatically when `NODE_ENV !== 'production'` (production still requires explicit `CLIENT_ORIGIN` / `RENDER_EXTERNAL_URL`).
- GenQuiz README credits the `rank-bm25` package; BM25 is actually implemented in `pdf_processor.calculate_bm25_scores` (package not installed). README left untouched because it has uncommitted user edits.

## Rollback

- Academix: all work is on branch `feature/academix-ai`; `main` is untouched → `git checkout main`. Each block is its own commit (`git log main..HEAD`), so one feature can be reverted with `git revert <sha>`. To disable AI at runtime without code changes, unset `GENQUIZ_SERVICE_TOKEN` (or set `AI_ASSESSMENT_ENABLED=false` / `AI_TUTOR_ENABLED=false`).
- New collections, all safe to drop: `aiquizdrafts`, `aimaterialindexes`, `questionbankitems`, `weaktopicnudges`, `assignmentreminders`, `reminderlogs`. Approved and bank-built quizzes are ordinary `Quiz` documents. The new fields (`Quiz.shuffleQuestions/shuffleOptions`, `questions.topic`, `QuizAttempt.questionOrder/optionOrders`) are optional, and old code ignores them. Shuffled attempts still store answers by original position, so they stay valid after a rollback.
- GenQuiz: only new files (`backend/app/integration_main.py`, `backend/tests/test_integration_gateway.py`) on branch `feature/academix-integration`; the original app and all user changes/datasets/checkpoints are untouched. Delete those two files to roll back.
