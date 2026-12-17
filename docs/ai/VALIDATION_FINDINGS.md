# Validation findings and proposed fixes (2026-12-17)

**Update (same day): V1, V2 and L1 were applied with the owner's approval; see section 5.** The other fixes below are still proposals only and need the owner's go-ahead. GenQuiz items touch files that hold the owner's uncommitted changes (`quiz_generator.py`, `llm_service.py`), so they are written as proposals for the owner to apply or approve.

## 1. Data change made today

- **20 published "AI E2E: …" test quizzes in CS601 were unpublished** through the app's own API (`PUT /api/v1/quizzes/:id {isActive:false}` as the owning faculty). Only `isActive` changed.
- Before and after, the DB totals are identical: quizzes 35, attempts 54, notifications 303, drafts 64. All 12 attempts on them remain and still appear in student1's history.
- Why they are test records: the titles come from `tests/e2e/aiWorkflow.e2e.js` (lines 202, 318); every one was created by the demo faculty from the e2e's own material ("AI E2E — Transformers notes") or upload ("uploaded-notes.pdf"); the only student attempts are by `student1@academix.edu`, the e2e's student.
- List and IDs: `docs/ai/e2e-quiz-unpublish-snapshot.json`. To undo, set `isActive:true` for those IDs. Re-publishing through the API **notifies all enrolled students again**.
- Not changed: the 21st test quiz ("AI E2E — Transformers notes — AI Quiz") was already unpublished. The demo quizzes "Block D — Transformers (AI)", "Block C check — Transformers" and "Practice — weak topics" stay published.
- The e2e test still leaves a new published quiz on every run (see fix V6).

## 2. Eval question failures: root causes

| Item | What went wrong | Root cause | Where |
|---|---|---|---|
| Q29 "page 0" | GenQuiz correctly **rejected** the model's page and sent `source_page: null`. | **Academix bug:** `Number(null)` is `0`, and `Number.isFinite(0)` is true, so null became page 0. Affects 8 of 140 stored draft questions and 3 bank items; no stored question has `null`. It also inflated the eval's "100% with page reference". | `server/services/ai/questionMapper.js:50` |
| Q29 text | "How does 'Bluesnarfing' differ from 'Bluesnarfing'…"; the key refers to "the other term". | The model dropped the second term (PDF p. 20 contrasts Bluesnarfing with Bluebugging/Bluejacking). No validator checks for a question comparing a term with itself, or for placeholder wording such as "the other term". | GenQuiz `validate_question_answer_alignment`; Academix `validateQuestion` |
| Q29 hidden warning | GenQuiz marked it `verification_status: unverified` (13 of 140 stored questions are). | Academix stores `verificationStatus` but **the AI Studio review screen never shows it**, so the reviewer had no warning. | `client/src/pages/faculty/FacultyAIStudioPage.tsx` (~line 685) |
| Q6 evidence | The quote says "business name … profuring"; the PDF (both PyMuPDF and GenQuiz's own extractor) says "domain name … profiting". | The model **invented the evidence quote**. GenQuiz stores `evidence` exactly as the model wrote it (`quiz_generator.py:1593`) without checking that it appears in the source text it sent. | GenQuiz `quiz_generator.py` (validation loop ~1560–1595) |
| "3 near-duplicate pairs" (Q6/Q9, Q37/Q41/Q43) | **False positives from the review-sheet heuristic.** These are different terms and tools asked with the same stock wording ("According to the provided text, what is the specific function of …"). | The review sheet's word-overlap check matched the repeated stem. The sheet was left unchanged, as asked, so please disregard those flags. | review-sheet generator (scratch script) |
| Real duplicate | Q16/Q21 (Brador Trojan): same key and same evidence sentence, reworded. They are in different runs, so not a problem here, but the same thing inside one quiz would not be caught. | Academix `findDuplicates` compares exact normalised text only. | `questionMapper.js:88` |

### Proposed targeted fixes (not applied)

- **V1 (Academix, 2 lines):** map `source_page` to `null` unless it is an integer ≥ 1. Optionally, after review, set `page: null` on the 8 draft and 3 bank records that hold the fake 0. That last step is a data correction and needs your OK.
- **V2 (Academix UI, small):** show an "Unverified: not tied to the source, check carefully" tag on questions with `verificationStatus === 'unverified'`, and list them first in review. No behaviour change.
- **V3 (GenQuiz, small):** after parsing, check `evidence` against the context sent to the model (normalised substring, or ≥80% of content words). If it fails, set `evidence = None` and `verification_status = 'unverified'`, rather than dropping the question.
- **V4 (either side, small):** reject or flag questions that compare a quoted term with itself (`'X' … (differ|compare|versus|vs) … 'X'`), and options or keys containing placeholders ("the other term", "the latter term", "Term X").
- **V5 (Academix, small):** also flag two questions as duplicates when their normalised **correct-answer text and evidence sentence** both match (catches Q16/Q21-style rewording). Optionally, strip stock stems ("According to the provided text,") before comparing text.
- **V6 (test only):** have `aiWorkflow.e2e.js` unpublish (not delete) the quizzes it creates when it finishes, so demo students never see them.

## 3. Generation latency and Groq calls

Measured from stored drafts, the GenQuiz access log and Groq's response headers:

- **The binding limit is requests per day.** Groq's headers for `qwen/qwen3.8-27b`: **100 requests/day, 8,000 tokens/minute** (at 15:3x: 40 requests left, reset in ~14 h).
- **Time is mostly waiting.** A round takes 4–11 s when Groq is idle, but CCM rounds averaged 94–142 s. 10-question requests took 5 rounds (minimum 3) and 612–709 s.
- **Each Academix round costs 2–3 Groq calls:** generation, a batched answer-verification call (`QUIZ_VERIFIER=auto` uses the cloud model for Groq), and an internal top-up call when anything was rejected (12,000-character context). A 10-question quiz is therefore roughly 10–15 calls, so only ~7–10 such quizzes fit in a day.
- **Wasted retries, measured:** the 8 quota-blocked eval runs produced **16** GenQuiz generate requests (Academix retried each fast 500 once). The browser top-up produced 2 `continue` 500s for one top-up. Inside each request GenQuiz tries up to 4 times, and the Groq SDK (default `max_retries`) retries 429s again underneath. All of these spend the daily allowance and cannot succeed against a daily cap.

### Opportunities that do not reduce quality (not applied)

| # | Change | Where | Effect |
|---|---|---|---|
| L1 | Do not retry the whole generate/continue request when GenQuiz's 500 says "rate limit". Keep the retry for other fast 500s (malformed reply). | Academix `genquizClient.js` (`retry5xxWithinMs`) | Halves calls on rate-limit failures (16 → 8 in the blocked eval). |
| L2 | Create the Groq client with `max_retries=0`; GenQuiz's own loop already honours `retry-after`. | GenQuiz `llm_service.py` (Groq client) | Removes a hidden retry layer. |
| L3 | Fail fast when the error is a **daily** limit (`requests per day` / `tokens per day`) or "request too large". Parse waits like "7m32s", not just seconds. | GenQuiz `llm_service.py` rate-limit branch | No doomed retries; an honest message ("daily Groq limit reached, resets in N h") straight away. |
| L4 | When Academix drives batching, skip GenQuiz's internal one-shot top-up (the gateway's own `continue` rounds already fill shortfalls), via a request flag. | GenQuiz `quiz_generator.py` (~1190) + gateway param | Saves up to one large call per round. |
| L5 | Pace rounds using Groq's `x-ratelimit-remaining-tokens` / `reset-tokens` instead of firing and absorbing 429s. | GenQuiz `llm_service.py` | Fewer failed calls and shorter waits under the per-minute limit. |
| L6 | Before generating, show faculty the remaining daily requests (from the headers) and warn when a request will not fit. | Academix status + AI Studio | Prevents half-finished quizzes late in the day. |

Not proposed: turning off answer verification, raising the batch size above 4, or cutting the evidence requirement, because each would trade quality for speed.

## 4. Resuming the evaluation

Requirements: GenQuiz on 8002 and the Academix API on 5000 are running (both healthy at the time of writing).

1. Check the budget first. An 8-run eval needs roughly **60–80 Groq calls**. Run it only with a fresh daily window (100 requests), ideally after L1–L3.

   ```powershell
   cd D:\GenQuiz; python -W ignore -c "from llm_service import LLMService; from groq import Groq; l=LLMService(provider='groq'); h=Groq(api_key=l.groq_key, max_retries=0).chat.completions.with_raw_response.create(model=l.model, messages=[{'role':'user','content':'OK'}], max_tokens=1).headers; print('requests left today:', h.get('x-ratelimit-remaining-requests'), '| resets in', h.get('x-ratelimit-reset-requests'))"
   ```

2. Run the eval under a **new label**, so the record of the blocked run (`final.json`) is kept:

   ```powershell
   cd D:\Academix; $env:EVAL_PDFS="D:/Sem 7/CCM/CCM_Unit1.pdf;D:/Sem 7/CCM/CCM_Unit2.pdf;D:/Sem 7/CCM/CCM_Unit3.pdf;D:/Sem 7/CCM/CCM_Unit4.pdf"; node tests/eval/generationEval.js final-rerun --reps 1 --counts 5,10 --provider groq
   ```

   If fewer than ~80 requests are left, run a smaller set and say so in the results, e.g. `--counts 5` (4 runs, ~20–25 calls).

3. Compare `docs/ai/eval/final-rerun.json` with `baseline.json` (38%) and the corrected after-batching figure (98%, 44/45 over 6 runs).

## 5. Applied fixes: V1, V2, L1 (owner-approved)

Academix only. GenQuiz was not touched.

- **V1:** `questionMapper.toSourcePage` returns null unless the value is an integer ≥ 1. The UI helper `validSourcePage` (`client/src/utils/aiQuestionMeta.ts`) hides page 0 and other invalid pages on records stored before the fix, in AI Studio (the tag, the evidence footer and the "With page reference" count) and in the Question Bank.
- **V2:** AI Studio shows each AI question's verification status (Source + AI check / Evidence matched / No evidence: check / Unverified) and an "Unverified" count. Unverified and model-only questions get a warning box. The approve form lists them, and approving asks for an extra confirmation that names them.
- **L1:** `genquizClient` recognises provider rate-limit errors (from a 500 detail or a 429) and throws `AI_RATE_LIMITED` (HTTP 429) **without retrying**. The message says when to try again, or that a daily limit resets within 24 hours. Other fast 500s are still retried once. A rate-limited top-up keeps the questions already generated and says so in the draft notes.
- **Tests:** `tests/aiReviewSafety.test.js` adds 10 tests. Run against the previous code, 6 of them fail; the other 4 cover new helpers or existing behaviour.

### Records that held page 0: cleared with the owner's approval (2026-12-17)

The display now hides these pages; the stored values are unchanged.

| Collection | Record | Status | Question |
|---|---|---|---|
| aiquizdrafts | 6b237de5f870c9177d5942db | discarded | Q1–Q4 (CCM_Unit1 eval run) |
| aiquizdrafts | 6b238109b5e15f6ebdd70294 | discarded | Q9 (Bluesnarfing self-comparison, review sheet Q29) |
| aiquizdrafts | 6b238568a2927e1c94a4931d | approved | Q1 (AI E2E Transformers notes) |
| aiquizdrafts | 6b23856aa2927e1c94a493da | approved | Q1, Q2 (AI E2E uploaded-notes.pdf) |
| questionbankitems | 6b23873486f7ecb02bb1a222, …a223, …a224 | n/a | same three e2e questions |

Applied after the owner approved: `source.page` set to null on exactly these 8 draft questions and 3 bank items, and nothing else. Before/after totals: drafts 64, bank items 33, page-0 questions 8 + 3, then 0 + 0. Previous values: `docs/ai/page0-clear-snapshot.json`. To undo, set `source.page` back to 0 using that file (not recommended).

## 6. Final pass: V3–V6 and L2–L6

All applied except L4. Details and test results: `ACADEMIX_AI_INTEGRATION.md`, section "Reliability checks added in the final pass".

- **New measurement (Groq's own 429 bodies):** OTPM 1,000 and TPD 200,000. GenQuiz's loop answered an OTPM error by retrying after 1.5 s, ignoring "try again in 48.6s". The Groq SDK's hidden retries had masked this. The integration guard now waits as Groq says and caps `max_tokens` at the OTPM limit.
- **The four development quizzes** ("Bank test", "Block C check", "Practice — weak topics", "Block D") were unpublished via the API. Snapshot: `docs/ai/dev-quiz-unpublish-snapshot.json`. Their attempts are kept.
- **Automatic flags for the 44 eval questions:** `docs/ai/eval/AUTO_FLAGS_after-batching.md`.
