# AI_IMPLEMENTATION_PROGRESS — Academix AI

_Last updated: 2026-12-17 (ERP workflow + reminders)_

## Status

| Item | Priority | Status |
|---|---|---|
| Safe setup (branches, baseline, no destructive ops) | P0 | Done |
| Secure Express ↔ FastAPI gateway (service token, RBAC, ownership, SSRF, flags) | P0 | Done |
| AI Assessment Studio: generate → review/edit/regenerate → approve | P0 | Done, verified in browser + API E2E |
| Publish via existing quiz workflow (+ Publish/Unpublish button) | P0 | Done |
| Student attempt + scoring + one-attempt rule with AI quizzes | P0 | Verified (API E2E) |
| AI Academic Tutor (BM25 retrieval, citations, refusal) | P1 | Done, behind `AI_TUTOR_ENABLED` (default **off**) |
| AI evaluation (small set) | P1 | Done — `docs/ai/eval_results.json` |
| UI fixes found along the way | P1 | Duplicate courses in student course pickers, top-bar "Ai/Qr" casing, quiz-load error state, responsive quiz grid |
| App-wide UI/UX sweep, Lighthouse, screenshots | P1/P2 | Done (commit `080448f`) |
| ERP workflow: PDF upload → generate → approve & publish → live student notification → instant result → live faculty report | P0 | Done, verified in browser + API E2E (30/30) |
| Deadline reminders: default schedule + per-student custom schedule, skipped once submitted | P0 | Done, verified in browser + `tests/e2e/reminders.e2e.js` (19/19) |

## Original state (recorded before changes)

- Academix: `main` @ `6ad5833`, clean working tree. GenQuiz: `main` @ `54b9cb5` with 11 modified tracked files and many untracked files (incl. all of `backend/`, datasets, `models/genquiz_lora_v2`). None of these were modified.
- `.env` (Academix) points to a remote MongoDB Atlas cluster — **not used for testing**. All tests used local `mongodb://127.0.0.1:27017/academix_ai_dev` (seeded via `server/seedERP.js`).

## Branches

- Academix: `feature/academix-ai`
- GenQuiz: `feature/academix-integration` (only new files added)

## Files

Academix — new: `server/config/aiConfig.js`, `server/services/ai/{genquizClient,questionMapper,materialSource,aiAssessmentService}.js`, `server/models/{AIQuizDraft,AIMaterialIndex}.js`, `server/controllers/aiController.js`, `server/routes/aiRoutes.js`, `client/src/services/aiService.ts`, `client/src/pages/faculty/FacultyAIStudioPage.tsx`, `client/src/pages/student/StudentAITutorPage.tsx`, `tests/aiIntegration.test.js`, `tests/e2e/{aiWorkflow.e2e,aiEval}.js`, `docs/ai/*`.
Academix — modified: `server/server.js` (+1 route mount), `client/src/App.tsx`, `FacultyLayout.tsx`, `StudentLayout.tsx`, `TopBar.tsx`, `index.css`, `FacultyQuizPage.tsx`, `StudentQuizPage.tsx`, `.env.example`.
GenQuiz — new: `backend/app/integration_main.py`, `backend/tests/test_integration_gateway.py`, `.claude/launch.json` (local preview config).

No dependencies added (uses Node 22 built-in `fetch`/`FormData`, existing multer/mongoose; GenQuiz uses existing FastAPI/pydantic).

## Test results (all actually run)

- Academix `npm test`: 17/17 pass.
- Academix client `tsc --noEmit` + `vite build`: pass.
- Live E2E `tests/e2e/aiWorkflow.e2e.js`: 26/26 pass.
- GenQuiz `pytest -c pytest_backend.ini`: 87 pass (77 existing + 10 new).
- Browser (in-app pane): faculty login → AI Studio → consent validation → generate → review → approve → draft appears in Quiz Management; student quiz list (deduped) and AI Tutor with an injection attempt.
- Browser, real clicks after the UI sweep (screenshots in `docs/ai/screenshots/`): faculty **Publish** → in-app confirm → card switches to Published; student **Start Quiz** → in-app confirm (also confirmed with Enter key) → existing QuizRunner → 4 answers → Submit confirm → History shows 4/4. A previously abandoned, time-expired attempt now auto-submits (it used to render a blank page).

### UI/UX sweep (2026-12-17) — re-run results
- Client `tsc --noEmit` + `vite build`: pass. `npm test`: 17/17. Live E2E: 26/26 (GenQuiz on :8002 because :8001 was held by another local process).
- Lighthouse 12 (headless Chrome, production build served by Express, simulated mobile throttling), public pages only — app pages need an in-memory session:
  - Landing: Performance 74 · Accessibility 98 (was 94) · Best Practices 96 · SEO 92 → robots.txt added after this run.
  - Login: Performance 71 · Accessibility 100 · Best Practices 96 · SEO 92.
  - Reports: `docs/ai/lighthouse-landing.html`, `docs/ai/lighthouse-login.html`.

## Resume commands

```powershell
# GenQuiz service
cd D:\GenQuiz; $env:GENQUIZ_SERVICE_TOKEN="<token>"; python -m uvicorn backend.app.integration_main:app --host 127.0.0.1 --port 8001
# Academix API against local dev DB
cd D:\Academix; $env:MONGO_URI="mongodb://127.0.0.1:27017/academix_ai_dev"; $env:GENQUIZ_SERVICE_TOKEN="<token>"; $env:AI_TUTOR_ENABLED="true"; $env:CLIENT_ORIGIN="http://localhost:5000,http://localhost:5173"; npm start
# Checks
cd D:\Academix; npm test; npm run client:build
$env:MONGO_URI="mongodb://127.0.0.1:27017/academix_ai_dev"; node tests/e2e/aiWorkflow.e2e.js
```

## UI/UX sweep — what changed and why

- `components/ConfirmDialog.tsx` (new): promise-based, accessible confirm dialog (alertdialog role, focus trap, Esc, focus restore) styled like the existing Admin Courses confirm modal. Replaces every native `window.confirm` (quiz publish/delete/start/submit/leave, announcements, timetable, users, calendar, assignments, course materials). Mounted once in `App.tsx`.
- `main.tsx`: the existing alert→toast override now uses an `aria-live` region (errors as `role=alert`), stacks toasts instead of overlapping, and can be dismissed by click.
- Dark mode: 340 hard-coded light neutrals in inline styles (white cards, slate text, light borders) across 53 files mapped to the existing theme tokens (`--card-bg`, `--page-bg`, `--text-main`, `--text-muted`, `--border-color`). Text on coloured/gradient backgrounds, QR canvases and public landing/login/admissions pages were deliberately left alone. Light mode renders the same as before (token values match the replaced colours).
- Accessibility: global `:focus-visible` outline (33 files set `outline: none`); `prefers-reduced-motion`; quiz options are now a keyboard-operable `radiogroup` (arrows/Space/Enter); landing page contrast fixes (muted text, footer).
- Bugs fixed: QuizRunner timer crashed (TDZ) when resuming an expired attempt → blank page, and auto-submit sent stale answers (closure) → now uses a ref; TopBar showed raw Mongo ids as page titles; student quiz page silently swallowed load errors.

## ERP workflow + deadline reminders (2026-12-17)

**Flaws found and fixed**
- AI Studio had no PDF upload in the UI (the API supported it) → "Upload a PDF" source added, with type/size checks.
- Approving an AI quiz always saved it as a draft, so students heard nothing until a separate publish → "Approve & publish" with *Publish now* (default) or *Save as draft*; publish asks for confirmation.
- Quiz/assignment notifications went to department+semester, not enrolment → `notifyCourseStudents(..., { enrolledOnly: true })` for quizzes and assignments (default behaviour unchanged for other callers).
- **Security:** `/attempts/my-attempts` returned the answer key (`correctOptionIndex`), even during an in-progress attempt → attempts are sanitised; students see their own answer and correct/incorrect, never the key.
- After submitting, students got an alert and a redirect → instant result screen (score, %, time, per-question correct/incorrect). "Review my answers" in history.
- Faculty results page was a bare table with an always-empty Roll No column → stats (submitted/enrolled, average, high/low, pass ≥40%, in progress, not attempted), attempts table, per-question correct rate, not-attempted list, CSV export (formula-injection safe), live refresh via Socket.IO.
- Assignment deadline was a date-only field saved as UTC midnight → `datetime-local`; task type (assignment/lab/project/homework/presentation/other).
- Old reminders (24 h and 1 h, every 5 min) also went to students who had submitted → replaced (see below).
- Controllers mapped `ApiError` to 500 (`e.status` vs `statusCode`) → 403/404/400 now returned correctly.
- New: global pop-up toaster for live notifications (`NotificationToaster`), student quiz list refreshes live when a quiz is published.

**Reminder design** (`server/services/reminderService.js`)
- Default schedule for every enrolled student: 2 days, 24 h, 3 h, 1 h before the deadline (`REMINDER_DEFAULT_OFFSETS`, minutes, comma-separated). Times shown in `APP_TIMEZONE` (default Asia/Kolkata).
- A student can replace it per task (preset chips or custom value, 5 min – 14 days, up to 8), go back to defaults, or turn reminders off. API: `GET /api/v1/reminders/my`, `GET|PUT|DELETE /api/v1/reminders/assignments/:id` (student role + enrolment checked).
- Scheduler runs every 60 s in the API process. Each (student, task, offset, due date) is claimed once through a unique index in `ReminderLog`, so restarts or overlapping runs never send twice. If several slots are overdue at once (e.g. server was down) only the nearest is sent. Slots that were already past when the task or schedule was set are not sent. A changed deadline gets a fresh schedule. Submitted students get nothing more.

**Browser check (2026-12-17, local dev DB)**: faculty uploaded `bigdata_coursework_report.pdf`, generated with Groq (2 of 4 questions passed GenQuiz's answer verification), approved & published → student tab showed the pop-up and the quiz without reload → student answered (one option chosen with arrow keys) → instant 1/2 (50%) result + result notification → faculty page updated live to 1/10 submitted. Faculty created a lab task due in 68 min → student notified instantly → set a 65-min reminder → reminder pop-up arrived at the scheduled minute → after submitting, the 60-min default slot sent nothing.

## Stuck "Generating…" with the local model (2026-12-17)

- **Cause:** Node's built-in `fetch` (undici) stops waiting for response headers after 300 s and throws a network error. The gateway reported it as "AI service is unreachable", retried, and so ran the whole local CPU generation a second time; at 10 min the job was marked failed. GenQuiz's result arrived afterwards and was discarded.
- **Fix:** JSON calls to GenQuiz use `node:http`, so only `AI_GENERATION_TIMEOUT_MS` (default 10 min) limits a generation. A timeout now says so. A 500 is retried only if it came back within 60 s (bad LLM output), never after a slow run. Verified with a stand-in server: a 310 s response succeeds, cancel aborts in ~1 s, quick 500 retried once, slow 500 not retried.
- **Stop button:** `POST /api/v1/ai/drafts/:id/cancel` (owner only). The draft becomes "Stopped by you before it finished."; a late result never overwrites it. Elapsed time is computed from the server start time (it used to restart at 0 on every page load), and the time limit is shown. The form warns that more than 5 local questions can take 10+ minutes on CPU.
- **Limitation:** GenQuiz has no cancel endpoint, so a stopped *local* generation keeps using CPU in GenQuiz until that run ends; its output is simply ignored.

## One-day plan — Block A: reliable generation (2026-12-17)

**Root cause of "fewer questions than asked":** GenQuiz caps Groq replies at ~2900 tokens for Qwen (`llm_service.py:269`) and shrinks that 30% on each output-tokens-per-minute error (line 332). At ~250–300 tokens per MCQ with explanation and evidence, a 10-question reply is cut off: the model writes ~4, and the last (truncated, blank answer) is dropped by GenQuiz's validator. Validation itself was not the problem: at most one drop per run.

**Fix (Academix only; GenQuiz code untouched — its files carry uncommitted owner changes):** ask in batches of `AI_GENERATION_BATCH_SIZE` (default 4), then top up with GenQuiz's own `POST /api/quizzes/{id}/continue` (`additional_count`), which keeps existing questions, excludes them from the prompt and targets uncovered sections. Stops at the target, after two empty rounds, or at the time limit; a failed top-up keeps what was already generated. Live "X of N ready · batch K" on the AI Studio page.

**Provider default:** the slow CPU-only local model is labelled "slow on this server (no GPU)" and never the default unless `AI_LOCAL_ACCELERATED=true`. The per-generation cloud consent checkbox is unchanged (privacy rule).

**Measured** (`tests/eval/generationEval.js`, CCM Unit 1–4 PDFs, Groq `qwen/qwen3.8-27b`, medium difficulty):

| | Baseline | With batching |
|---|---|---|
| Delivered / requested | 23 / 60 (38%) | 34 / 35 (97%)* |
| Runs with the full count | 0 / 8 | 4 / 5* |
| Evidence supports key (heuristic, not correctness) | 87% | 94% |
| Time, 10 questions | ~50 s | ~4 min (free-tier rate-limit waits between batches) |

\* 3 of the 8 batching runs did not run (eval login expired, fixed); re-runs then hit Groq's daily free-tier quota. Files: `docs/ai/eval/baseline.json`, `docs/ai/eval/after-batching.json`, questions for hand-checking in `docs/ai/eval/after-batching_questions.md`.

**Not yet verified:** the 31-check Groq e2e suite after batching (blocked by the Groq daily quota; demo provider is not a valid substitute because it returns random True/False items). Re-run when the quota resets:
`$env:MONGO_URI="mongodb://127.0.0.1:27017/academix_ai_dev"; node tests/e2e/aiWorkflow.e2e.js`

**Known limits:** speed and availability depend on the Groq free tier (per-minute output limit slows batches; the daily cap stops generation entirely until reset). A paid Groq key, or a GPU for the local model, removes this. No answer keys are invented: questions GenQuiz drops for a missing answer stay dropped.

## One-day plan — Block B: question bank + fair quizzes (2026-12-17)

**B1 — Course question bank.** Every approved AI question set is copied into the course bank
(`QuestionBankItem`, deduplicated by normalised question text per course). Faculty can also add,
edit, retire and restore questions by hand. Owner-only: `/api/v1/question-bank/*` requires the
faculty role AND `Course.primaryFaculty`, so other faculty and students get 403.
`node server/scripts/backfillQuestionBank.js` copies already-approved drafts. It is safe to re-run:
the first run on the dev DB added 24 questions and the second added 0.

**B2 — Build a quiz from the bank.** New page *Faculty → Question Bank* (`/faculty/question-bank`).
It has search, topic and difficulty filters, and checkboxes to pick questions. "Pick for me" draws
N easy / medium / hard questions from chosen topics; questions with no difficulty count as medium.
The quiz can be published now (with a confirmation step; enrolled students are notified) or saved
as a draft. It goes through the existing `quizService.createQuiz`, so scoring, notifications and
the one-attempt rule are unchanged.

**B3 — Per-student shuffle.** New `Quiz.shuffleQuestions` / `shuffleOptions` fields (default on).
Each attempt stores its own `questionOrder` and `optionOrders` on start, so resume and refresh show
the same order. Answers are mapped back and **stored as original option indexes**, so faculty reports,
the student review and older attempts are unaffected. Questions with positional options
("All of the above", "A and B", …) keep their option order. `POST /attempts/:id/start` now returns
`{attempt, quiz}` (the student view, without answer keys); this also fixes the
"Invalid navigation state" error when the quiz page is refreshed.

Tests (all actually run):
- `npm test`: 23/23, including 6 new shuffle/bank unit tests.
- `tests/e2e/questionBank.e2e.js`: 15/15 (403s, duplicate 409, retired items blocked, two students
  scored correctly in their own orders, report correct rates 50%).
- Reminders e2e: 19/19.
- Client tsc + build: pass.
- Browser, as faculty: Pick for me → publish. As student: start → refresh mid-quiz (same order,
  timer kept running) → submit → 4/4 with the instant result and notification.

Not re-run: the Groq AI e2e (`tests/e2e/aiWorkflow.e2e.js`), because the Groq daily quota is used
up. It was updated to answer from the student's shuffled view; re-run it once the quota resets.

## One-day plan — Block C: learning loop (2026-12-17)

**C1 — Weak topics.** A student's score per topic, from their submitted attempts (below 40% = weak).
- Students: a *My Topics* tab on the quizzes page, weakest first. The API takes the student from the
  JWT, so they can only ever see their own scores.
- Faculty: a "How the class is doing by topic" card on the Question Bank page (course owner only;
  other faculty and students get 403). Its "Build a practice quiz on weak topics" button pre-selects
  those topics in "Pick for me".
- Older quiz questions got topics from the matching bank questions (backfill script; 46 tagged).
  Questions with no topic are left out of topic scores and counted separately.

**C2 — Explain.** On the result screen and in "Review my answers", each wrong or skipped question
has an "Explain this topic" button. `POST /api/v1/ai/tutor/explain` checks that the student
submitted the quiz and got that question wrong, then asks the grounded AI Tutor with the question
text and topic only (no options, no answer key), using the tutor's existing enrolment checks. If the
model errors or is rate-limited, it falls back to cited passages (no LLM). The button only shows
when the tutor is enabled. **Known limit:** a good explanation can make the right answer easy to
work out. This was accepted because it only shows after the student has submitted.

**C3 — Practice nudge.** After a submit, one `practice_nudge` notification lists topics that are now
weak (at least 2 questions). It links to *My Topics*. A unique (student, course, topic) record means
each topic is nudged at most once.

Tests (all actually run):
- `npm test`: 24/24.
- `tests/e2e/learningLoop.e2e.js`: 10/10 (exact percentages, no cross-student visibility, class view
  plus 403s, the nudge fires once and doesn't repeat after another weak result, Explain access rules).
- questionBank e2e: 15/15. Reminders e2e: 19/19. Client tsc + build: pass.
- Browser:
  - As the demo student: a quiz of real AI-generated questions → 0/3 → Explain gave an LLM answer
    citing the Transformers notes, pp. 1–2 → *My Topics* showed real history.
  - As faculty: class card → practice quiz on weak topics → published.
  - As the student again: the nudge toast arrived live with the result.
- Fixed during the check: both e2e cleanups now remove nudges created during the run. Before, the
  cleanup could swallow a real student's nudge that was bundled into the test notification.

## One-day plan — Block D: final verification (2026-12-17)

All of these actually ran today:

| Check | Result |
|---|---|
| `npm test` | 24/24 |
| Groq AI e2e (`aiWorkflow.e2e.js`) | 31/31. The first run was 30/31: an exact field-list assertion predated the intentional `topic` field, so the assertion was updated and the test re-run. |
| questionBank / learningLoop / reminders e2e | 15/15, 10/10, 19/19 |
| GenQuiz pytest | 87/87 |
| Client tsc + build | pass. `npm run lint` is broken before this work (no ESLint 9 config). |
| Secret scan of `main..HEAD` diff | no keys or tokens; only `.env.example` is tracked (placeholders). No gitleaks installed. |
| GenQuiz untouched | HEAD still `8d0f487`; the same 11 user-modified files as at session start; datasets (21 MB), models (281 MB) and LoRA adapters present |
| Generation eval re-run | **Not measured**: Groq daily token budget used up, all 8 runs rejected on the first call. A single tiny Groq call still succeeds. Numbers stay at baseline 38% vs after batching **98% (44/45 over the 6 runs that generated)**. The earlier "97% (34/35)" left out run 6, which really finished 10/10 in 612 s. Runs 7–8 never started (harness token expiry). |

Browser run (faculty + student, real Groq):
- Upload the sample Transformers PDF → generation delivered 3 of 5, with a clear message when Groq refused the top-up batch.
- All 3 answer keys hand-checked correct → Approve & publish → 10 students notified, quiz shuffled, topics set.
- Bank: 2 new questions; the 3rd was already there word for word (deduplication).
- Student: bell notification → shuffled order (question 3 first, correct option moved A→D) → 1/3 → Explain fell back to cited passages ("AI writer is busy").
- Faculty: live results 1/10 submitted, per-question analysis correct despite the shuffle.

Left in the dev DB from browser checks: "Block D — Transformers (AI)", "Block C check — Transformers", "Practice — weak topics" (+ the demo student's attempts).

## Remaining / next

1. Remaining Lighthouse items: LCP ~5 s on simulated mobile (308 KB main bundle; route-level code splitting already exists); expected 401 console error from the anonymous silent-refresh call; one landing `heading-order` warning (h4 after h2).
2. Done 2026-12-22: the 12 remaining mouse-only cards/rows use `pressable()` (`client/src/utils/a11y.ts`): focusable, Enter/Space activate.
3. Reminders are in-app only (bell, Socket.IO pop-up, browser desktop notification while a tab is open). There is no email/SMS/mobile push: no mailer or push service is configured. A student with no Academix tab open sees the reminder in the bell next time they sign in.
4. Express CORS list does not include its own origin when it serves the built client (pre-existing; worked around with `CLIENT_ORIGIN`).
5. Semantic duplicate detection; dense retrieval would be a separate, measured upgrade.
6. Queue (e.g. Agenda/BullMQ) if Academix runs multiple instances.
7. Re-run the generation eval once the Groq daily quota resets, to get a final measured delivery rate on all 8 runs.
8. Owner: work through `docs/ai/eval/MANUAL_REVIEW_after-batching.md` (all 44 delivered questions, with PDF evidence checks; Q29 defective, Q6 misquoted).
9. Done 2026-12-22: `client/eslint.config.js` (ESLint 9 flat config); `npm run lint` passes with 0 errors and runs in CI.

### Resume commands

```powershell
# GenQuiz integration service (D:\GenQuiz); token must match Academix GENQUIZ_SERVICE_TOKEN
$env:GENQUIZ_SERVICE_TOKEN = "<64-hex token>"; python -m uvicorn backend.app.integration_main:app --host 127.0.0.1 --port 8002
# Academix API (D:\Academix)
$env:GENQUIZ_SERVICE_URL="http://127.0.0.1:8002"; $env:AI_TUTOR_ENABLED="true"; npm run dev
# Tests
npm test
$env:MONGO_URI="mongodb://127.0.0.1:27017/academix_ai_dev"; node tests/e2e/aiWorkflow.e2e.js; node tests/e2e/questionBank.e2e.js; node tests/e2e/learningLoop.e2e.js
node tests/e2e/reminders.e2e.js
# Eval (after the Groq quota resets). Needs ~60-80 Groq calls; check remaining requests first (docs/ai/VALIDATION_FINDINGS.md, section 4).
$env:EVAL_PDFS="D:/Sem 7/CCM/CCM_Unit1.pdf;D:/Sem 7/CCM/CCM_Unit2.pdf;D:/Sem 7/CCM/CCM_Unit3.pdf;D:/Sem 7/CCM/CCM_Unit4.pdf"; node tests/eval/generationEval.js final-rerun --reps 1 --counts 5,10 --provider groq
```

## Validation pass (2026-12-17, after Block D)

- Unpublished the 20 published "AI E2E" test quizzes via the API. Attempts and records are unchanged (snapshot: `docs/ai/e2e-quiz-unpublish-snapshot.json`).
- Root causes and proposed fixes (none applied) for Q29, Q6, the duplicate check and Groq call waste: `docs/ai/VALIDATION_FINDINGS.md`.
- Groq limits from response headers: 100 requests/day and 8,000 tokens/min for `qwen/qwen3.8-27b`. Requests per day is the binding limit.
- Applied V1 (no fake page 0), V2 (verification status and unverified warnings in AI Studio) and L1 (no retry on provider rate limits; partial questions kept), with 10 regression tests in `tests/aiReviewSafety.test.js`. The 11 stored page-0 records were then set to null with the owner's approval (snapshot: docs/ai/page0-clear-snapshot.json).

## Final pass (2026-12-17)

- V3–V6, L2/L3/L5/L6 applied, plus the default batch size changed to 3 (measured OTPM 1,000). L4 was not applied because it is in the owner's uncommitted `quiz_generator.py`.
- GenQuiz: `backend/app/integration_guard.py` (new), evidence-check endpoint and quota in `integration_main.py`, tests in `backend/tests/test_integration_guard.py`.
- The four development quizzes are unpublished; no test quiz is visible to students. The page-0 records are still corrected (0 remaining).
- Eval not re-run: Groq's TPD of 200k is used up, and the full eval needs ~220k tokens, so it is split into two halves (commands in ACADEMIX_AI_INTEGRATION.md).
- Tests: Academix unit 41/41; e2e questionBank 15/15, learningLoop 10/10, reminders 19/19; AI e2e 29/32 (3 Groq TPD refusals); GenQuiz backend 97/97; client tsc and build pass.

### Resume
1. Start GenQuiz with `GENQUIZ_SERVICE_TOKEN` set: `python -m uvicorn backend.app.integration_main:app --host 127.0.0.1 --port 8002`.
2. Start Academix with `GENQUIZ_SERVICE_URL=http://127.0.0.1:8002`, the same token, and `MONGO_URI` set to the dev DB: `node server/server.js`.
3. Re-run `tests/e2e/aiWorkflow.e2e.js` in a fresh Groq window, then run the eval halves A/B and `compareEval.js`.

## Finalization & production-quality pass (2026-12-17)

- **44-question PDF audit (`docs/ai/eval/MANUAL_REVIEW_after-batching.md`):** checked all 44 items against original CCM Unit 1–3 PDFs. Found **Q29** defective (self-comparison, placeholder, fake page 0 -> p. 20, spliced quote), **Q6** misquoted/typos ("business name" / "profuring" vs "domain name" / "profiting"), and **Q42/Q44** as a previously missed **within-quiz duplicate** in run 6. 42/44 keys supported by cited PDFs (31 clean, 11 minor caveats incl. Q27 syllabus claim). Historical eval JSONs untouched; owner sign-off checkboxes left open.
- **Reliability & security fixes:**
  - `questionMapper.js`: `isDuplicatePair` now catches Q42/Q44-style same-evidence + overlapping-answer/stem duplicates without false positives; `fromGenQuiz` repairs minor `question_type`/option-key casing slips; `resolveAnswerIndex` no longer maps plain prose starting with `"A "` to option A; `toOptionIndex` rejects `null`/`""`/`false` instead of coercing to `0` (also applied in `questionBankService.js`, plus `toSourcePage`).
  - `aiAssessmentService.js`: `regenerateQuestion` rejects reworded duplicates via `isDuplicatePair`; `askTutor` uses `toSourcePage` on source pages.
  - `aiController.js`: `approveDraft` returns accurate published vs unpublished confirmation message.
  - `server.js`: non-production CORS now allows `http://localhost:${PORT}` and `http://127.0.0.1:${PORT}` automatically.
  - `opsMiddleware.js`: case-insensitive redaction of sensitive audit fields and bounded memory pruning on in-memory rate limiter `hits` Map.
  - `.env.example`: documented `AI_GENERATION_BATCH_SIZE`, `AI_LOCAL_ACCELERATED`, `REMINDER_DEFAULT_OFFSETS`, and `APP_TIMEZONE`.
  - GenQuiz `backend/app/integration_main.py`: `tutor_ask` returns HTTP `429` (instead of `502`) on provider rate-limit errors.
- **UI/UX, dark-mode & responsive fixes (verified in browser on `localhost:5055`):**
  - `LandingPage.tsx` + `Footer.tsx` + `landing.css`: fixed heading hierarchy (`h1 -> h2 -> h3`, 0 `h4`) and dark-mode footer heading contrast (`#f9fafb`).
  - `TopBar.tsx` + `index.css`: fixed dark-mode avatar contrast (`#fff`), replaced mock CS101/MA201/PH101 search suggestions with role-aware pages (incl. AI Studio, Question Bank, AI Tutor), converted `SearchResultItem` to `<button>`, added Escape & `aria-expanded`/`aria-haspopup`, and fixed `390px` mobile TopBar clipping.
  - `NotificationBell.tsx` & `FacultyMessagesPage.tsx`: fixed dark-mode badge/avatar text contrast (`#fff`) + Escape/`aria-expanded` on bell.
  - `FacultyLayout.tsx` & `StudentLayout.tsx`: distinct nav icons (`ClipboardList`, `QrCode`, `Award`).
  - `FacultyDashboard.tsx`: fixed 404 `/timetable/my-schedule` -> `/timetable/faculty/:id` (200 OK), dark-mode timetable/rapid-action card backgrounds (`var(--page-bg)`), `htmlFor` label, and responsive KPI/chart/main grids (`786px` verified).
  - `FacultyAIStudioPage.tsx`: `aria-label` on `#ai-material`, partial-success banner, uncontrolled `<details>`, styled `<dt>/<dd>` stat cards, responsive `row2`, transient poll retries (3x), smoother `ai-count` input.
  - `StudentAITutorPage.tsx`: offline banner when `serviceOnline === false` + `validSourcePage` on citations.
  - `StudentQuizPage.tsx`: Escape closes review modal + responsive `clamp` padding.
- **Tests run:** Academix `npm test` **45/45**, client `tsc -b && vite build` **pass**, GenQuiz `backend/tests` **98/98**, `reminders.e2e.js` **19/19**, `questionBank.e2e.js` **15/15**, `learningLoop.e2e.js` **9/10** (`AI_NO_MATERIALS` on fresh seed DB without PDFs), RBAC/CSRF/CORS/null-key/non-AI-quiz smoke checks **pass**, browser verification on fresh build **pass** (all 4 live issues re-verified fixed).
- **Groq quota:** single 1-token probe showed **39/100 requests/day left** (reset in ~14h 38m); large eval halves A/B were intentionally skipped to avoid exhausting quota.
- **ESLint:** verified `typescript-eslint` is not installed (`@eslint/js` is); left unconfigured to avoid adding new dev packages.

## Overnight cleanup and QA pass (2026-12-22)

Rollback point: tag `checkpoint-2026-12-22` (Academix `8955147`, GenQuiz `02eeba1`); `checkpoint-2026-12-22-worktree` also snapshots the uncommitted files that existed then.

- **AI Studio / Tutor reliability** (`8955147`, `76d7749`): keep-warm ping to GenQuiz every 10 min (`AI_KEEP_WARM=false` disables it); pages retry every 5 s for ~2 min while the host wakes; `genquizClient` treats proxy 502/503/504 and connection resets as "starting up" (retried with backoff, `AI_UNAVAILABLE`), and generation wakes the service first. 5 new resilience tests.
- **Data correctness** (`de843bf`, `3e7eb23`, `7766ab0`, `3e1a9b7`):
  - Auto-enrollment no longer re-enrolls students for a new academic year, which had duplicated courses/assignments; reads de-duplicate by course/student.
  - Student, faculty and admin dashboards show only database values: mock charts, "4 pending / 82% / 42 students" placeholders and an invented timetable are gone; the server now returns `pendingGrading` and `quizAverage`.
  - Mentorship pages computed fake GPA/attendance/notes; the server now returns attendance %, published-result average and failed finals.
  - The profile page invented attendance, streaks, achievements and an activity log; those sections are removed. Self-service profile updates can no longer change department or semester.
  - All money is shown in ₹ (en-IN) via `client/src/utils/money.ts`.
- **De-slop** (`7766ab0`, `3e1a9b7`, `4f7b1da`): emoji in headings, buttons and toasts removed; icon-only emoji replaced with lucide-react; landing, login, navbar and footer rewritten in plain, specific copy (no fake stats, "Inc.", dead legal links or SaaS pricing link); hero shows a real screenshot (`client/public/screenshots/faculty-dashboard.webp`); 96 px logo replaces the 319 KB favicon in the UI.
- **Tests run (all against a throwaway local DB `academix_qa` on port 27018):**
  - `npm test` 67/67; client `tsc -b` and `vite build` pass.
  - e2e: quizLifecycle 14/14 (real Groq generation), questionBank 15/15, learningLoop 10/10, reminders 19/19.
  - Playwright crawl of all 46 role pages, desktop and 390 px mobile: no console errors, failed requests or horizontal overflow. The click-through of course pages, tabs, quiz attempts and AI Studio sets is clean. Dark mode was checked on the dashboards and the landing page.
  - API probe: profile lock, mentorship metrics, faculty analytics fields, 403s for students on faculty data.
  - Lighthouse (production build, mobile preset): landing 85 / 100 / 96 / 100, login 82 / 100 / 96 / 100 (perf / a11y / best practices / SEO). The best-practices deduction is the session check failing when there is no backend.
  - autocannon: `/health` ~6.4k req/s (p99 41 ms); `/api/v1/admissions/public/programs` ~2.4k req/s (p99 13 ms), 0 errors. Rate limiting is off in development by design.
  - gitleaks: new commits clean. History has 2 old findings; `.continue/config.json` (a Google API key) is still tracked and pushed, so **the key should be rotated by the owner**.
- **Known limits:** GenQuiz on Render (`autoDeploy: false`) sleeps on the free tier; the first AI call after idle can take ~1 min. Groq free tier: 100 requests/day, slow generation. `PricingPage` still exists at `/pricing` but is no longer linked.

### Quiz generation speed (2026-12-22)
- Cause of multi-minute generation: Groq caps `qwen/qwen3.8-27b` on this account at 1,000 output tokens/min; 10 MCQs need ~3,000 (with verification), so rounds after the first wait on 429s. Measured locally: 165 s over 4 rounds.
- GenQuiz `653f28c`: `openai/gpt-oss-*` requests use `reasoning_effort=low` plus token headroom (qwen path unchanged). Academix `052f90b`: 10 questions per round by default; top-ups drop to 3 when GenQuiz reports qwen.
- Measured locally with `openai/gpt-oss-120b`: 10 MCQs in 3.2-3.7 s in one round (about 4,000 of the 8,000 tokens/min); a second quiz started within the same minute waits up to ~30 s. Lifecycle e2e 14/14, unit 67/67, GenQuiz backend 107/107.
- Production still on qwen until GenQuiz on Render gets `GROQ_MODEL=openai/gpt-oss-120b` and a manual deploy of `feature/academix-integration`.
- Confirm dialog restyled (`f36386d`).
