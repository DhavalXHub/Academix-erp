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
- Browser (in-app pane): faculty login → AI Studio → consent validation → generate → review → approve → draft appears in Quiz Management; student quiz list (deduped) and AI Tutor with an injection attempt. `confirm()` dialogs cannot be accepted in the pane, so publish/start were verified via the API E2E instead.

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

## Remaining / next

1. Application-wide UI/UX audit (forms, tables, modals, mobile) and Lighthouse pass.
2. Replace native `confirm()`/`alert()` in quiz pages with accessible in-app dialogs.
3. Semantic duplicate detection; dense retrieval would be a separate, measured upgrade.
4. Queue (e.g. Agenda/BullMQ) if Academix runs multiple instances.
