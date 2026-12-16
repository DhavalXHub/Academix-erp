# AI_IMPLEMENTATION_PROGRESS — Academix AI

_Last updated: 2026-12-17_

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
| App-wide UI/UX sweep, Lighthouse, screenshots | P1/P2 | **Not done** |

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

## Remaining / next

1. Remaining Lighthouse items: LCP ~5 s on simulated mobile (308 KB main bundle; route-level code splitting already exists); expected 401 console error from the anonymous silent-refresh call; one landing `heading-order` warning (h4 after h2).
2. ~50 clickable `<div>`s (cards/rows) across pages are mouse-only; converting them is a per-page change best done with each page's owner.
3. Keyboard radio behaviour in QuizRunner is typechecked but was not browser-tested (no unattempted quiz was left in the dev DB).
4. Express CORS list does not include its own origin when it serves the built client (pre-existing; worked around with `CLIENT_ORIGIN`).
5. Semantic duplicate detection; dense retrieval would be a separate, measured upgrade.
6. Queue (e.g. Agenda/BullMQ) if Academix runs multiple instances.
