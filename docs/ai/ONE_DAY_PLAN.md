# One-day plan: make GenQuiz in Academix reliable, then build on it

_Written 2026-12-17. Branch: `feature/academix-ai`. Progress is logged in `AI_IMPLEMENTATION_PROGRESS.md`._

## The loop every task follows

```
1. DEFINE   what "done" means as a check that passes or fails (written below for each task)
2. BUILD    the smallest change that could pass it
3. CHECK    run that task's own check
4. MEASURE  for generation tasks, re-run the eval set and compare with the baseline
5. FIX      if the check fails: diagnose, fix, back to 3 (at most 3 rounds)
6. GATE     regression gate: unit tests + e2e suites + client build all pass
7. SHIP     commit on its own, note results in AI_IMPLEMENTATION_PROGRESS.md
```

**Stop rules**
- A task that exceeds its timebox ships its *fallback* (listed per task) or is skipped. It never holds up the next block.
- A failing regression gate means the task is reverted, not pushed through. Working P0 features always win.
- Nothing is reported as passing unless it ran and passed.

**Regression gate commands** (step 6)
```
npm test                                                   # 17 unit tests
node tests/e2e/reminders.e2e.js                            # 19 checks, own throwaway DB
$env:MONGO_URI="mongodb://127.0.0.1:27017/academix_ai_dev"; node tests/e2e/aiWorkflow.e2e.js   # 31 checks
npm run client:build
```

## Time budget (about 9 hours of work)

| Block | Time | Goal |
|---|---|---|
| A. Reliable generation | 3 h | Requested questions are actually delivered, and quality is measured |
| B. Question bank + fair quizzes | 2 h | Approved questions are reusable; each student gets a shuffled quiz |
| C. Learning loop | 2 h | Students and faculty see weak topics; wrong answers link to the tutor |
| D. Final verification | 1.5 h | Full browser run of every flow, docs, commit |
| Buffer | 0.5 h | Absorbs one overrun |

---

## Block A: Reliable generation (3 h)

### A1. Eval harness and baseline (45 min)
- **Build:** `tests/eval/generationEval.js`. It runs the AI pipeline through the Academix gateway on a fixed PDF set (the 2 GenQuiz `sample_documents` PDFs + faculty's Lab1 PDF, which was uploaded through the browser and is not on disk, so it must be supplied again) at 5 and 10 questions. It records: delivered/requested, drop reasons, duration, duplicates, and an automatic answer-key check (correct option text found in the cited page). Writes `docs/ai/eval/baseline.json` + a short table.
- **Done when:** the script runs end to end and produces the baseline. Faculty hand-checks 10 random questions for correctness (the only real correctness number).
- **Fallback:** 3 PDFs at 5 questions only.

### A2. Top-up loop (60 min)
- **Build:** in `aiAssessmentService.runGeneration`, after the first GenQuiz call, if delivered < requested: ask again for only the missing count, passing already-generated question texts to skip and steering toward sections not yet covered. Up to 3 rounds, inside the existing 10-minute limit. Dedupe across rounds. The Stop button cancels any round.
- **Done when:** the eval shows delivery ≥ 90% of requested (target, to be measured), no rise in duplicates, and the e2e suite passes.
- **Fallback:** a single top-up round.

### A3. Repair before reject (45 min)
- **Build:** a repair step in `questionMapper` for format faults: blank or lowercase answer letter that can be recovered from the explanation or evidence, numbering and whitespace in options, duplicate options. A question is dropped only when its content is bad (no text, fewer than 2 distinct options, no recoverable answer).
- **Done when:** unit tests for each repair case pass, and the eval drop rate falls from the baseline.
- **Fallback:** repair only the blank-answer-letter case (the most common drop seen).

### A4. Sensible provider defaults (30 min)
- **Build:** Groq is the default when the admin has allowed cloud AI (`AI_ALLOW_CLOUD_INFERENCE`, already an env flag). The per-run consent box remains only when no institution-level consent is set. The local model is hidden unless `AI_LOCAL_ENABLED=true` (for a server with a GPU).
- **Done when:** the AI Studio form opens on a provider that works on this machine, and the e2e "cloud without consent" check still passes.

**Block A exit check:** eval re-run versus baseline is recorded in `docs/ai/eval/`. Faculty's own PDF produces a full quiz in the browser.

---

## Block B: Question bank and fair quizzes (2 h)

### B1. Course question bank (60 min)
- **Build:** a `QuestionBank` collection. On approval, every question is copied in with course, topic, difficulty, source page and origin (AI/faculty). New "Question bank" tab in AI Studio: search/filter by topic and difficulty, edit, retire. Quiz questions gain an optional `topic` field (existing quizzes unaffected).
- **Done when:** approving a draft fills the bank, other faculty get 403, and the e2e suite passes.
- **Fallback:** read-only bank list (no editing).

### B2. Build a quiz from the bank (30 min)
- **Build:** "New quiz from bank": pick topics and an easy/medium/hard count, preview, publish through the existing quiz flow (same notifications and results page).
- **Done when:** a bank-built quiz is published, a student attempts it, and the result appears on the faculty page.

### B3. Per-student shuffle (30 min)
- **Build:** at attempt start, store a question order and an option order for that attempt. Show the student the shuffled version; score by question id and original option index (scoring stays as it is).
- **Done when:** two students see different orders, both are scored correctly (new e2e check), and old attempts still display.
- **Fallback:** shuffle question order only.

---

## Block C: Learning loop (2 h)

### C1. Weak-topic report (60 min)
- **Build:** from submitted attempts and question topics, a per-student topic score. Shown to the student ("Your weak topics"), on the faculty results page (class weakest topics), and to the mentor if the mentorship module can link them cleanly.
- **Done when:** after a seeded attempt, the report shows the right topics with the right percentages (e2e check), and a student can only see their own.
- **Fallback:** faculty class view only.

### C2. "Explain this" for wrong answers (45 min)
- **Build:** on the result screen, each wrong answer gets an "Explain" button that asks the existing AI Tutor about that question's topic, grounded in the course PDF with page citations. The correct option is still not shown (keeps answers from spreading).
- **Done when:** clicking it returns a cited explanation in the browser, and the tutor's enrolment checks still hold.

### C3. Practice-quiz reminder (15 min)
- **Build:** when a student scores below 40% on a topic, they get one notification pointing to their weak topics.
- **Done when:** the notification fires once (no repeats) in a test.
- **Fallback:** skip.

---

## Block D: Final verification (1.5 h)

1. Full regression gate.
2. Browser run as faculty and student: upload PDF → full quiz generated → approve & publish → student notified → shuffled attempt → instant result → Explain → faculty live results + weak topics → question bank → quiz from bank → assignment + reminder.
3. Re-run the eval and write final numbers next to the baseline (measured, not estimated).
4. Secret scan, docs (`ACADEMIX_AI_INTEGRATION.md`, progress file), rollback notes, commit.

## Out of scope for today (written down so it is not forgotten)

Job queue (BullMQ/Redis), email/push reminders, True/False and short-answer questions, GenQuiz's adaptive-learning module, model retraining, Groq cost controls.

## Needed from the owner

- OK to use `D:\GenQuiz\sample_documents` + the Lab1 PDF as the eval set, sent to Groq.
- About 10 minutes after Block A to hand-check 10 questions for correctness.
